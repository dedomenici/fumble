// Built-in persona reply engine for demo-match chats.
// Works with no API keys: picks a context-aware, in-character reply for a seeded @fumble.app demo profile,
// reacting to greetings, questions, compliments, flirty banter, date/drink invites, photos, bio/prompt
// references, goodbyes and more, and avoiding the demo's own recent replies so it doesn't repeat itself.
// Shared by the server (src/demo-chatbot.js) and the static preview (loaded as a <script>).
(function (root) {
  const REL_WORDS = {
    long_term: ['long-term', 'long term', 'serious'],
    short_term: ['short-term', 'short term', 'casual', 'fling'],
    enm: ['ethical non-monogamy', 'non-monogamy', 'non monogamy', 'enm', 'non-monogamous', 'nonmonogamous'],
    open: ['open relationship', 'open'],
    polyamory: ['polyamory', 'poly', 'polyamorous'],
    friends_first: ['friends first', 'friends'],
    figuring_it_out: ['figuring it out', 'not sure'],
  };
  const REL_LABEL = { long_term: 'something long-term', short_term: 'something short-term and fun', enm: 'ethical non-monogamy', open: 'an open relationship', polyamory: 'polyamory', friends_first: 'friends first', figuring_it_out: 'still figuring it out' };

  const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  const lower1 = s => s ? s.charAt(0).toLowerCase() + s.slice(1) : s;
  const strip = s => String(s || '').trim().replace(/[.!\s]+$/, '');
  function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

  // persona: { key, name, bio, prompts, relationshipTypes, hasChildren, city }
  // history: [{ mine: bool, body: string, hasPhoto: bool }] oldest first, INCLUDING the message being replied to (last item, mine=true)
  function detectIntent(text, hasPhoto) {
    const t = String(text || '').toLowerCase();
    if (hasPhoto && !t) return 'photo';
    if (/\b(bye|goodnight|good night|gn|gotta go|talk later|speak soon|gtg|night night|sleep well|night|nite)\b/.test(t)) return 'bye';
    if (/\b(drinks?|pint|beer|wine|cocktail|pub|bar|coffee|dinner|lunch|date|meet( up)?|hang out|go out|cinema|walk)\b/.test(t) && /\b(want|wanna|fancy|shall|should|let'?s|lets|up for|free|down for|keen|how about|would you|could we|can we|go for|grab)\b/.test(t)) return 'invite';
    if (/\b(sexy|hot|cute|gorgeous|beautiful|handsome|pretty|fit|stunning|adorable|attractive|lovely|kiss|cuddle|bed|naughty|cheeky|flirt|crush|fancy you|turn(s)? me on|into you|🥵|😘|😏|😍|🔥|💋)\b/.test(t)) return 'flirty';
    if (/\b(kids?|children|child)\b/.test(t)) return 'children';
    if (Object.values(REL_WORDS).some(ws => ws.some(w => t.includes(w))) && /\b(you|your|looking|want|after|open|poly|monogam)/.test(t)) return 'relationship';
    if (/\b(lol|lmao|haha+|hehe+|😂|🤣)\b/.test(t) && t.length < 40) return 'laugh';
    if (/\?/.test(t) || /^(what|how|why|where|when|who|which|do|does|did|are|is|can|could|would|will|have|has|tell me)\b/.test(t)) return 'question';
    if (/^(hi|hey+|hello|hiya|yo|heya|howdy|good (morning|afternoon|evening)|morning|evening|oi|sup|what'?s up)\b/.test(t)) return 'greeting';
    if (hasPhoto) return 'photo';
    if (/\b(nice|cool|great|awesome|amazing|wow|love (that|it|this)|sounds good|brilliant|fab)\b/.test(t)) return 'compliment';
    return 'chat';
  }

  function bioBit(p) {
    const bio = strip(strip(p.bio).split(/(?<=[.!?])\s+/)[0] || '');
    return bio;
  }
  function promptBits(p) {
    const pr = p.prompts || {};
    return Object.values(pr).map(strip).filter(Boolean);
  }

  function templates(intent, p, text, theirName) {
    const n = p.name || 'me';
    const you = theirName ? theirName : 'you';
    const bio = bioBit(p);
    const pb = promptBits(p);
    const prompt = pb.length ? pb[hash(n + text) % pb.length] : '';
    const rel = (p.relationshipTypes || []).map(r => REL_LABEL[r]).filter(Boolean);
    const t = String(text || '').toLowerCase();
    const topic = (t.match(/\b(music|film|movie|food|cook|book|travel|dog|cat|plant|climb|run|football|art|gig|danc|pub|coffee|wine|beer)\w*/)?.[0]) || '';
    const base = {
      greeting: [
        `"Hey"? That's it? I've seen more effort in a fridge magnet. Go on, try again.`,
        `Oh look, a "hey". Bold. Revolutionary, even. What else have you got, ${you}?`,
        `Hi. I'll be honest, that opener didn't exactly set the Thames on fire. Impress me.`,
        `Hello ${you}. One word, no question. Are you always this much hard work, or is it a special occasion?`,
        `Hey yourself. Right, your turn to say something that isn't on every dating app in London.`,
        `Well hello. Took you long enough, and that's what you came up with? Cheeky.`,
      ],
      question: [
        `Straight in with the questions. Fine, but I'm charging for the good answers.`,
        `Nosy, aren't you? Short answer: yes. Long answer: buy me a pint first.`,
        `Hmm. I'll answer, but only if you tell me something a bit embarrassing about yourself. Don't be boring about it.`,
        `Honest answer: ${prompt ? lower1(prompt) : 'it depends who is asking, and so far the jury is out'}. Why, what are you after?`,
        `You ask a lot of questions for someone who opened with that. Your turn.`,
        `Ha. I'll trade you: answer your own question first, and make it good.`,
      ],
      compliment: [
        `Oh, cheers. Did you practise that one in the mirror, or is it the free sample?`,
        `Flattery will get you somewhere, but not with that level of effort.`,
        `Aw, sweet. A bit generic, mind. Try again with something you actually noticed.`,
        `Careful, I'll get a big head. Go on though, I'm not stopping you.`,
        `Thanks. You're not so bad yourself, I suppose. Don't let it go to your head.`,
      ],
      flirty: [
        `Oh, we're being bold already? Brave. Let's see if you can keep it up.`,
        `Smooth. For a Tuesday. I'll allow it, just about.`,
        `Ha! You're trouble. Luckily I've got the patience of a saint. Not really, but I'll pretend.`,
        `Is that your best line? Bless. Honestly, it's working a tiny bit, don't get cocky.`,
        `Confident, aren't we? Fine, I'll bite. What would you actually do on a first date, then?`,
        `Cheeky bastard. Okay, you've got my attention. Don't waste it.`,
      ],
      invite: [
        `Maybe. Depends if you're as charming in person, because online you're a bit of a handful.`,
        `Go on then. But I'm choosing the snacks, non-negotiable, and if you're late I'll leave.`,
        `Tempting. Thursday or the weekend? Bring better chat than "hey", yeah?`,
        `Alright, I'll give you a chance. Somewhere with decent chips and no awkward silences.`,
        `Fine, yes. But if you spend the whole time on your phone, I'm off. Fair warning.`,
      ],
      photo: [
        `Ooh, a photo. Look at you, finally putting in some effort.`,
        `Well, that's better than another "hey". Where was this taken, then?`,
        `Photo received. Bold move. Now tell me the story, and make it interesting.`,
        `Ha, sending pics already? Confident. Go on, explain yourself.`,
      ],
      bye: [
        `Off already? Rude. Fine, night. Don't be a stranger, or do, I'm not your mum.`,
        `Bye then. Try a better opener next time.`,
        `Okay, speak soon. I'll be here, judging other people's opening lines.`,
      ],
      laugh: [
        `Glad I made you laugh. Not that I was trying that hard.`,
        `Laughing already? Your turn to make ME laugh, and I don't laugh easily.`,
        `Ha. I'll take that as a win, since you're clearly easily pleased.`,
      ],
      children: [
        p.hasChildren === 'yes' ? `Yes, I've got kids, and they're better at conversation than most people on here. You?` : `No kids for me. Just houseplants, and they don't answer back. You?`,
        p.hasChildren === 'yes' ? `Yep, I'm a parent. My weekends are run by someone much smaller and bossier than me. Problem?` : `No children, just strong opinions. Got any of your own?`,
      ],
      relationship: [
        rel.length ? `Good of you to ask before wasting my time. I'm open to ${rel.join(' and ')}. You?` : `I'm keeping an open mind, which is more than most. What are you after?`,
        rel.length ? `Straight to the point, I like it. For me it's ${rel.join(' / ')}. Don't be weird about it.` : `I'd rather see where things go. What about you?`,
      ],
      chat: [
        `Ha. Okay, that's slightly better than I expected. Go on.`,
        `Right. Is that all, or is there a follow-up coming?`,
        `Interesting. Well, interesting-ish. What made you think of that?`,
        `You're alright to talk to, I'll give you that.`,
        `Noted. Bit charming, annoyingly.`,
        `See, actual conversation. Was that so bloody hard?`,
      ],
    };
    const list = (base[intent] || base.chat).slice();
    if (bio && (intent === 'greeting' || intent === 'chat' || intent === 'question')) list.push(`Fun fact about me, since we're here: ${lower1(bio)}. What's yours?`);
    if (prompt && (intent === 'chat' || intent === 'question' || intent === 'greeting')) list.push(`Since you asked… well, you didn't, but: ${lower1(prompt)}. What's your version of that?`);
    if (topic && (intent === 'chat' || intent === 'question' || intent === 'compliment')) list.push(`Oh, ${topic}? Now you're speaking my language. Tell me your favourite.`);
    if (bio && intent === 'flirty') list.push(`Flirting with someone who ${lower1(bio).replace(/^(i am|i'm) /, 'is ')}? Brave. I like it 😏`);
    return list;
  }

  function builtinReply(persona, history, opts = {}) {
    const h = Array.isArray(history) ? history : [];
    const last = h[h.length - 1] || { body: '', hasPhoto: false };
    const text = String(last.body || '');
    const intent = detectIntent(text, !!last.hasPhoto);
    const recentMine = h.filter(m => !m.mine).map(m => String(m.body || ''));
    const theirName = opts.theirName || '';
    const list = templates(intent, persona || {}, text, theirName);
    const fresh = list.filter(x => !recentMine.includes(x));
    const pool = fresh.length ? fresh : list;
    const seed = hash((persona && (persona.key || persona.name) || '') + '|' + text + '|' + h.length + '|' + recentMine.length);
    return { text: pool[seed % pool.length], intent, engine: 'builtin' };
  }

  const api = { builtinReply, detectIntent };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FumbleDemoChat = api;
})(typeof self !== 'undefined' ? self : this);
