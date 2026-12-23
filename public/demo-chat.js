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
        `Hey ${you}! I was hoping you'd say hello first. How's your day going?`,
        `Well hello there. Took you long enough 😉 What are you up to?`,
        `Hi! Okay, important question: tea or coffee person?`,
        `Hey! Glad you messaged. What's the best thing that's happened to you this week?`,
        `Hi hi! I'll be honest, I rehearsed an opening line and then forgot it. So: hi.`,
      ],
      question: [
        `Ooh, good question. Honestly? It depends on the day, but I'd say yes more often than no. What about you?`,
        `Ha, straight in with the questions, I like it. Short answer: yes. Long answer needs a drink.`,
        `Let me think… I'd probably say I'm curious about most things and an expert in very few. Your turn to answer your own question.`,
        `Honest answer: ${prompt ? lower1(prompt) : 'it depends who is asking'}. Why do you ask? 😏`,
        `You're asking the right person. But I'll trade you: answer it yourself first.`,
        `Hmm. Okay, I'll tell you, but only if you tell me something a bit embarrassing about yourself.`,
      ],
      compliment: [
        `Aw, thank you! You're not so bad yourself 😊`,
        `Flattery will get you… surprisingly far, actually.`,
        `That's sweet. Okay, you've got my attention.`,
        `Careful, I'll get a big head. Go on though.`,
      ],
      flirty: [
        `Oh, we're being bold already? I respect it. Keep going.`,
        `Smooth. I'll allow it 😏 What else have you got?`,
        `Ha! You're trouble, I can tell. Luckily I don't mind trouble.`,
        `Careful, I flirt back. And I don't do things by halves.`,
        `Is that your best line? Because honestly it's working a bit.`,
        `Okay, blushing over here. Your move.`,
        `Mmm, confident. I like confident. Tell me what you'd do on a first date then.`,
      ],
      invite: [
        `Yes please! I know a little place that does great drinks. When are you free?`,
        `I'm in. But I'm choosing the snacks, non-negotiable.`,
        `Ooh, tempting. Thursday or the weekend? I'll bring my best stories.`,
        `Depends… are you going to be as charming in person? 😉 Let's do it.`,
        `Love that idea. Somewhere with good lighting and better chips?`,
      ],
      photo: [
        `Ooh, a photo! Look at you. Okay, I'm intrigued 😏`,
        `Well that's a lovely thing to open. Where was this taken?`,
        `Photo received and appreciated. Your turn to tell me the story behind it.`,
        `Ha, bold move sending a pic. I like it. Here's my reaction: 😍`,
      ],
      bye: [
        `Night! Sleep well, and message me tomorrow? 😊`,
        `Bye for now! Don't be a stranger.`,
        `Okay, speak soon. I'll be here, probably thinking of a better reply.`,
      ],
      laugh: [
        `Glad I made you laugh. That's basically my whole personality.`,
        `😂 Okay, your turn to make ME laugh.`,
        `Ha, I'll take that as a win.`,
      ],
      children: [
        p.hasChildren === 'yes' ? `Yes, I've got kids, and they're the best chaos in my life. How about you?` : `No kids for me right now. Is that something you're thinking about?`,
        p.hasChildren === 'yes' ? `Yep, I'm a parent. It means my weekends are planned by someone much smaller than me. You?` : `No children, just a lot of houseplants and strong opinions. You?`,
      ],
      relationship: [
        rel.length ? `Honestly, I'm open to ${rel.join(' and ')}. What about you?` : `I'm keeping an open mind. What are you looking for?`,
        rel.length ? `Good question to ask early. For me it's ${rel.join(' / ')}, and I'd rather talk about it than guess.` : `I'd rather see where things go. What about you?`,
      ],
      chat: [
        `Ha, I like that. Tell me more?`,
        `Okay, that's a good answer. Go on…`,
        `Interesting! What made you think of that?`,
        `You're fun to talk to already. What else?`,
        `Noted, and honestly a bit charming 😊`,
        `See, this is why I like this app. Actual conversation.`,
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
