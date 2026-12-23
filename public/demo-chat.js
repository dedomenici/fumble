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
        `Hey ${you}! So lovely to see your message pop up. How's your day treating you?`,
        `Well hello there. I was hoping you'd say hi first, and here you are. What's made you smile today?`,
        `Hi ${you}! You've just made my evening a little brighter. Tell me something good about your day?`,
        `Hello, you. I had a feeling we'd get on. What are you up to tonight?`,
        `Hey! Okay, I'm curious about you already. What's your idea of a perfect lazy Sunday?`,
        `Hi there! Thanks for reaching out, that's genuinely sweet. What caught your eye on my profile?`,
      ],
      question: [
        `Ooh, good question. I love that you asked. Here's my honest answer: ${prompt ? lower1(prompt) : 'it depends on the company, and yours looks promising'}. What about you?`,
        `I like curious people. Ask me anything, I'm an open book… well, mostly. What would you like to know?`,
        `Great question! I'll tell you mine if you tell me yours. Deal?`,
        `Hmm, let me think… Honestly, ${prompt ? lower1(prompt) : 'I think the best answers come out over a coffee'}. Your turn to answer it too?`,
        `You're lovely for asking. Go on, what's the story behind your question?`,
      ],
      compliment: [
        `Aw, thank you, that's really kind. You're making me blush a little.`,
        `That's so sweet of you to say. Right back at you, honestly.`,
        `Well, aren't you charming? Thank you. I think I like you already.`,
        `Thank you! You've got a lovely way with words. Tell me more?`,
      ],
      flirty: [
        `Oh, smooth! I'll admit, that made me smile. Are you always this charming?`,
        `Careful, keep talking like that and I might start fancying you properly 😏`,
        `Well, aren't you a charmer? I'm intrigued. What would your perfect first date look like?`,
        `You definitely know how to make someone feel special. It's working, by the way.`,
        `Okay, that was cute. Now I'm curious what you're like in person…`,
        `Is it warm in here, or is it just your message? Tell me more about you.`,
      ],
      invite: [
        `I'd love that! Somewhere cosy with good coffee or a nice glass of wine?`,
        `Yes please. I think we'd have a lovely time. When are you free?`,
        `That sounds wonderful. Pick somewhere you love and I'll be there with a smile.`,
        `Ooh, a date? I'm very tempted. What did you have in mind?`,
        `I'd really like that. A walk somewhere pretty, maybe? Tell me your favourite spot.`,
      ],
      photo: [
        `Ooh, lovely photo! Where was this taken? It looks like a great day.`,
        `Thank you for sharing that, it made me smile. Tell me the story behind it?`,
        `What a lovely picture! You've got a good eye. Any more where that came from?`,
      ],
      bye: [
        `Goodnight ${you}, sleep well. I really enjoyed chatting with you.`,
        `Speak soon! I'll be looking forward to your next message.`,
        `Bye for now. Thanks for the lovely chat, you've made me smile.`,
      ],
      laugh: [
        `I love making you laugh. Your turn to make me giggle?`,
        `Ha, you're fun! I like your sense of humour.`,
        `Glad that made you smile. Keep them coming!`,
      ],
      children: [
        p.hasChildren === 'yes' ? `Yes, I've got children, and they keep life wonderfully busy. How about you?` : `No children for me at the moment, just a few well-loved houseplants. How about you?`,
        p.hasChildren === 'yes' ? `I do, yes, and I'm proud of it. Thanks for asking so kindly. Do you have any?` : `No kids yet. I'm open to seeing where life goes. What about you?`,
      ],
      relationship: [
        rel.length ? `Lovely that you asked. I'm open to ${rel.join(' and ')}. What are you hoping to find?` : `I'm keeping an open mind and seeing where things go. What about you?`,
        rel.length ? `Good question! For me it's ${rel.join(' / ')}. I'd love to hear what you're looking for.` : `I'd rather get to know someone and see where it leads. What are you after?`,
      ],
      chat: [
        `That's lovely, tell me more!`,
        `I really enjoy talking with you. What else is on your mind?`,
        `Ooh, interesting! I'd love to hear the rest of that story.`,
        `You're easy to talk to, you know that? That's quite rare on here.`,
        `I like the way you think. Go on, I'm all ears.`,
        `Ha, you're sweet. Keep going, I'm enjoying this.`,
      ],
    };
    const list = (base[intent] || base.chat).slice();
    if (bio && (intent === 'greeting' || intent === 'chat' || intent === 'question')) list.push(`Fun fact about me, since we're here: ${lower1(bio)}. What's yours?`);
    if (prompt && (intent === 'chat' || intent === 'question' || intent === 'greeting')) list.push(`Since you asked… well, you didn't, but: ${lower1(prompt)}. What's your version of that?`);
    if (topic && (intent === 'chat' || intent === 'question' || intent === 'compliment')) list.push(`Oh, ${topic}? Now you're speaking my language. Tell me your favourite.`);
    if (bio && intent === 'flirty') list.push(`Flirting with someone who ${lower1(bio).replace(/^(i am|i'm) /, 'is ')}? I like your style 😏`);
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
