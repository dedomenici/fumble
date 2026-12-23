// Demo-match chatbots are polite, warm and very flirty (strictly non-explicit), and still only reply to demo matches.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { builtinReply } = require('../public/demo-chat.js');

const RUDE = /\b(bloody|bastard|bollocks|piss|arse|damn|shit|fuck|rude|boring|bless|whatever)\b/i;
const EXPLICIT = /\b(sex|sexy|nude|naked|horny|dick|cock|pussy|boobs|tits|cum)\b/i;

test('built-in demo replies are polite and non-explicit across every kind of message', () => {
  const personas = [
    { key: 'maya', name: 'Maya', bio: 'Loves ceramics.', prompts: { done: 'Ghosting' }, relationshipTypes: ['long_term'], hasChildren: 'no' },
    { key: 'ben', name: 'Ben', bio: 'Dad of two.', prompts: {}, relationshipTypes: [], hasChildren: 'yes' },
  ];
  const msgs = ['hey', 'you look gorgeous', 'fancy a drink?', 'do you have kids?', 'lol', 'bye', 'are you looking for something long-term?', 'nice', 'what do you do?', ''];
  let count = 0;
  for (const p of personas) for (const body of msgs) for (let k = 0; k < 6; k++) {
    const history = Array.from({ length: k }, () => ({ mine: false, body: 'x' + Math.random() })).concat([{ mine: true, body, hasPhoto: !body }]);
    const r = builtinReply(p, history, { theirName: 'Riley' });
    assert.ok(r.text && r.text.length > 3);
    assert.doesNotMatch(r.text, RUDE, r.text);
    assert.doesNotMatch(r.text, EXPLICIT, r.text);
    count++;
  }
  assert.ok(count > 50);
});

test('external LLM system prompt asks for polite, warm, very flirty, strictly non-explicit replies', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'demo-chatbot.js'), 'utf8');
  assert.match(src, /POLITE, warm, charming and very flirty/);
  assert.match(src, /strictly non-explicit/);
  assert.doesNotMatch(src, /RUDER than usual/);
});
