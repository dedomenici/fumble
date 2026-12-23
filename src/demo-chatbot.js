// Demo-match chatbot: when enabled, seeded demo profiles (@fumble.app / @demo.fumble.app) reply in character
// to messages a real person (or the demo login) sends them. Never used in chats between two real accounts.
//  - Optional external LLM: CHATBOT_API_KEY (+ optional CHATBOT_API_URL, CHATBOT_MODEL), 8 s timeout, falls back to built-in.
//  - Built-in persona engine (public/demo-chat.js) works with no keys.
const { builtinReply } = require('../public/demo-chat.js');

const SETTING_KEY = 'demo_chatbot_enabled';
const DEFAULT_URL = 'https://api.x.ai/v1/chat/completions';
const DEFAULT_MODEL = 'grok-3-mini';

const isDemoAccount = u => !!u && !!u.is_demo && /@(demo\.)?fumble\.app$/i.test(String(u.email || ''));

async function isEnabled(db) {
  const row = await db.get('SELECT value FROM app_meta WHERE key = ?', [SETTING_KEY]);
  return !row || row.value !== '0'; // default On
}
async function setEnabled(db, on) {
  await db.run('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)', [SETTING_KEY, on ? '1' : '0']);
  return !!on;
}

function externalConfig(env = process.env) {
  const key = String(env.CHATBOT_API_KEY || '').trim();
  return { configured: !!key, key, url: String(env.CHATBOT_API_URL || '').trim() || DEFAULT_URL, model: String(env.CHATBOT_MODEL || '').trim() || DEFAULT_MODEL };
}

// Mod-tools view: says which engine is in use, never the key itself.
function engineInfo(env = process.env) {
  const c = externalConfig(env);
  let host = '';
  try { host = new URL(c.url).host; } catch { host = ''; }
  return { engine: c.configured ? 'external' : 'builtin', externalConfigured: c.configured, model: c.configured ? c.model : null, host: c.configured ? host : null };
}

const REL_LABEL = { long_term: 'long-term relationship', short_term: 'short-term / casual', enm: 'ethical non-monogamy', open: 'open relationship', polyamory: 'polyamory', friends_first: 'friends first', figuring_it_out: 'still figuring it out' };
const parseJson = (s, d) => { try { return JSON.parse(s); } catch { return d; } };

function personaOf(u) {
  return {
    key: u.demo_key || String(u.id), name: u.display_name, bio: u.bio || '', city: u.city || '', gender: u.gender || '',
    prompts: parseJson(u.prompts, {}), relationshipTypes: parseJson(u.relationship_types, []), hasChildren: u.has_children || '',
  };
}

function systemPrompt(p, other) {
  const prompts = Object.values(p.prompts || {}).filter(Boolean).join(' | ');
  const rel = (p.relationshipTypes || []).map(r => REL_LABEL[r] || r).join(', ');
  return [
    `You are ${p.name}, a person on Fumble, a warm, human dating app. You are chatting with ${other || 'your match'}, who you have matched with.`,
    `Stay fully in character as ${p.name}. Your profile: bio "${p.bio}"${p.city ? '; lives in ' + p.city : ''}${rel ? '; open to ' + rel : ''}${p.hasChildren ? '; children: ' + p.hasChildren : ''}.${prompts ? ' Prompt answers: ' + prompts : ''}`,
    'Write like a real person texting on a dating app: short (one to three sentences), natural, and RUDER than usual: cheeky, deadpan, sarcastic and blunt, with dry British roasting and playful banter. Tease them, especially for lazy openers like "hey", take the mick out of cheesy compliments, and give cheeky, unimpressed comebacks. Occasional mild swearing is fine (e.g. "bloody", "bollocks", "arsed", "piss off", "cheeky bastard").',
    'Keep the rudeness strictly playful and flirty, never genuinely cruel: no hate speech, slurs, harassment, comments on protected characteristics, nothing illegal, nothing involving minors, and no explicit sexual content. If asked, you can admit you are a demo profile, jokingly.',
    'Reply with only the message text.',
  ].join('\n');
}

async function externalReply(p, history, otherName, cfg, timeoutMs) {
  const msgs = [{ role: 'system', content: systemPrompt(p, otherName) }];
  for (const m of history.slice(-10)) {
    const text = String(m.body || '').trim();
    const content = m.hasPhoto ? (text ? text + ' [sent a photo]' : '[sent a photo]') : text;
    if (!content) continue;
    msgs.push({ role: m.mine ? 'user' : 'assistant', content });
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(cfg.url, {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.key },
      body: JSON.stringify({ model: cfg.model, messages: msgs, max_tokens: 160, temperature: 0.9 }),
    });
    if (!res.ok) throw new Error('chatbot API status ' + res.status);
    const data = await res.json();
    const text = String(data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content || '').trim();
    if (!text) throw new Error('chatbot API returned no text');
    return text.replace(/^["']|["']$/g, '').slice(0, 1000);
  } finally { clearTimeout(timer); }
}

// history: [{ mine, body, hasPhoto }] from the HUMAN's point of view (mine = sent by the human), including the new message last.
async function generateReply(persona, history, { otherName = '', timeoutMs = 8000, env = process.env } = {}) {
  const cfg = externalConfig(env);
  if (cfg.configured) {
    try { return { text: await externalReply(persona, history, otherName, cfg, timeoutMs), engine: 'external' }; }
    catch (e) { /* fall back to the built-in engine */ }
  }
  return builtinReply(persona, history, { theirName: otherName });
}

function replyDelayMs(env = process.env) {
  if (env.DEMO_CHATBOT_DELAY_MS !== undefined && env.DEMO_CHATBOT_DELAY_MS !== '') return Math.max(0, Number(env.DEMO_CHATBOT_DELAY_MS) || 0);
  if (env.NODE_ENV === 'test') return 0;
  return 1000 + Math.floor(Math.random() * 1500); // 1–2.5 s, feels like typing
}

module.exports = { isDemoAccount, isEnabled, setEnabled, engineInfo, personaOf, generateReply, replyDelayMs, SETTING_KEY };
