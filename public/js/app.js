// Fumble UI: gate, welcome/auth, profile + photos, preferences, discover (swipe), matches and chat.
(function () {
  const O = window.FUMBLE_OPTIONS;
  const root = document.getElementById('app');
  let B = {};                 // brand
  let api = null;             // backend client (live or local)
  let me = null;              // logged-in user
  let view = 'discover';
  let chatId = null;
  let deck = [];
  let pollTimer = null;
  const state = { authTab: 'signup' };

  // ---------- helpers ----------
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (sel, el = root) => el.querySelector(sel);
  const $$ = (sel, el = root) => [...el.querySelectorAll(sel)];
  let toastT;
  function toast(msg) { const t = document.getElementById('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
  const promptLabel = id => (O.prompts.find(p => p.id === id) || { label: id }).label;
  const lookingLabel = id => (O.lookingFor.find(p => p.id === id) || { label: id }).label;
  const photo = (u, i = 0) => (u && u.photos && u.photos[i] && u.photos[i].url) || 'icons/icon.svg';
  function timeLabel(iso) { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
  function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }

  function modeBar() {
    return api.mode === 'local'
      ? '<div class="modebar local" data-mode="local"><b>Local preview</b> · saved only in this browser. Connect a live server for real multi-user dating.</div>'
      : '<div class="modebar live" data-mode="live"><b>Live server</b> · connected to ' + esc(api.base || location.host) + '</div>';
  }
  function shell(inner, { nav = false, cls = '' } = {}) {
    root.innerHTML = '<div class="shell">' + modeBar() + '<main class="main ' + (nav ? '' : 'nonav') + ' ' + cls + '">' + inner + '</main>' + (nav ? navHtml() : '') + '</div>';
    if (nav) $$('.nav button').forEach(b => b.onclick = () => go(b.dataset.view));
  }
  function navHtml() {
    const item = (v, ico, label) => '<button data-view="' + v + '" ' + (view === v ? 'aria-current="page"' : '') + '><span class="ico" aria-hidden="true">' + ico + '</span>' + label + '</button>';
    return '<nav class="nav" aria-label="Main">' + item('discover', '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="6" y="3" width="13" height="18" rx="2" transform="rotate(8 12 12)"/><rect x="4" y="3" width="13" height="18" rx="2" fill="var(--card)"/></svg>', 'Discover') + item('matches', '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>', 'Matches') + item('profile', '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>', 'You') + '</nav>';
  }
  function topBar(right = '') {
    return '<div class="top" style="padding-left:0;padding-right:0"><div class="logo">' + esc(B.name) + '</div>' + right + '</div>';
  }

  // ---------- boot ----------
  async function boot() {
    try { B = await (await fetch('brand.json', { cache: 'no-cache' })).json(); } catch { B = { name: 'Fumble' }; }
    window.FUMBLE_BRAND = B; document.title = B.name;
    api = await window.FumbleConnect();
    window.addEventListener('fumble:locked', () => renderGate());
    if (!(await api.gateStatus())) return renderGate();
    await afterGate();
  }
  async function afterGate() {
    const r = await api.me().catch(() => ({ user: null }));
    me = r.user;
    if (!me) return renderWelcome();
    if (!me.profileComplete) { view = 'profile'; state.onboarding = true; }
    go(view);
  }

  // ---------- gate ----------
  function renderGate(msg) {
    stopPolling();
    shell('<section class="gate">' +
      '<div class="stamp">Private preview</div>' +
      '<h1>' + esc(B.name) + '</h1>' +
      '<p class="tag">' + esc(B.tagline || '') + '</p>' +
      '<p class="sub">Enter the password to come in.</p>' +
      '<form id="gateform" novalidate><label for="gpw">Password</label>' +
      '<input id="gpw" name="password" type="password" autocomplete="current-password" required>' +
      (msg ? '<div class="error" role="alert">' + esc(msg) + '</div>' : '') +
      '<div style="margin-top:16px"><button class="btn primary block" type="submit">Come in</button></div></form>' +
      '</section>');
    $('#gateform').onsubmit = async e => {
      e.preventDefault();
      const pw = $('#gpw').value;
      try { await api.unlock(pw); await afterGate(); }
      catch (err) { renderGate(err.message); }
    };
    setTimeout(() => $('#gpw') && $('#gpw').focus(), 50);
  }

  // ---------- welcome / auth ----------
  function renderWelcome(msg) {
    stopPolling();
    const signup = state.authTab === 'signup';
    shell('<section class="welcome">' +
      '<h1>' + esc(B.name) + '</h1>' +
      '<p class="hero">' + esc(B.hero || '') + '</p>' +
      '<p class="tag">' + esc(B.tagline || '') + '</p>' +
      '<ul class="promises"><li>🌱 No boosts, no paywalls, no "who liked you" upsells.</li><li>📝 Profiles written by humans, prompts that mean something.</li><li>💬 Chat only when you both say yes.</li></ul>' +
      '<div class="tabs" role="tablist"><button role="tab" data-tab="signup" aria-selected="' + signup + '">Create account</button><button role="tab" data-tab="login" aria-selected="' + !signup + '">Log in</button></div>' +
      '<form id="authform" novalidate>' +
      (signup ? '<label for="aname">Your name</label><input id="aname" name="displayName" type="text" autocomplete="given-name" maxlength="40">' : '') +
      '<label for="aemail">Email</label><input id="aemail" name="email" type="email" autocomplete="email">' +
      '<label for="apw">Password</label><input id="apw" name="password" type="password" autocomplete="' + (signup ? 'new-password' : 'current-password') + '">' +
      (signup ? '<div class="hint">At least 8 characters. Avoid common passwords.</div>' : '') +
      (msg ? '<div class="error" role="alert">' + esc(msg) + '</div>' : '') +
      '<div style="margin-top:18px"><button class="btn primary block" type="submit">' + (signup ? 'Start fumbling' : 'Log in') + '</button></div>' +
      '</form>' +
      '<div class="demo-note">Just looking? <button class="linkbtn" id="demologin" type="button">Log in as the demo user</button><br>Demo login: <code>demo@fumble.app</code> / <code>fumble123</code>. Maya and Jonah have already liked the demo user, and Priya and Sam are already matches with chats.</div>' +
      '</section>');
    $$('.tabs button').forEach(b => b.onclick = () => { state.authTab = b.dataset.tab; renderWelcome(); });
    $('#demologin').onclick = () => doAuth('login', { email: 'demo@fumble.app', password: 'fumble123' });
    $('#authform').onsubmit = e => {
      e.preventDefault();
      const f = e.target;
      doAuth(signup ? 'signup' : 'login', { email: f.email.value, password: f.password.value, displayName: signup ? f.displayName.value : undefined });
    };
  }
  async function doAuth(kind, body) {
    try {
      const r = kind === 'signup' ? await api.signup(body) : await api.login(body);
      me = r.user;
      if (kind === 'signup' || !me.profileComplete) { state.onboarding = true; view = 'profile'; } else view = 'discover';
      go(view);
    } catch (e) { renderWelcome(e.message); state.authTab = kind; }
  }

  // ---------- navigation ----------
  function go(v, arg) {
    stopPolling();
    view = v;
    if (v === 'discover') return renderDiscover();
    if (v === 'matches') return renderMatches();
    if (v === 'profile') return renderProfile();
    if (v === 'prefs') return renderPrefs();
    if (v === 'chat') { chatId = arg; return renderChat(arg); }
  }

  // ---------- discover ----------
  async function renderDiscover() {
    shell(topBar('<button class="iconbtn" id="toprefs">Preferences</button>') + '<div id="deckwrap"><p class="hint">Finding people…</p></div>', { nav: true });
    $('#toprefs').onclick = () => go('prefs');
    let data;
    try { data = await api.discover(); } catch (e) { if (e.status === 401) return renderWelcome('Please log in.'); toast(e.message); return; }
    if (!data.profileComplete) {
      $('#deckwrap').innerHTML = '<div class="empty"><h2>Finish your profile first</h2><p>Add your birthday, gender and at least one photo so people know who they’re meeting.</p><button class="btn primary" id="goprofile">Complete profile</button></div>';
      $('#goprofile').onclick = () => go('profile');
      return;
    }
    deck = data.candidates;
    drawDeck();
  }
  function cardHtml(c, behind) {
    const prompts = Object.entries(c.prompts || {}).slice(0, 3).map(([k, v]) => '<div class="prompt"><div class="q">' + esc(promptLabel(k)) + '</div><div class="a">' + esc(v) + '</div></div>').join('');
    const dots = c.photos.length > 1 ? '<div class="dots">' + c.photos.map((_, i) => '<i class="' + (i === 0 ? 'on' : '') + '"></i>').join('') + '</div>' : '';
    const dist = c.distanceKm != null ? ' · ' + (c.distanceKm < 1 ? 'under 1' : c.distanceKm) + ' km away' : '';
    const lf = (c.lookingFor || []).length ? '<div class="meta">Looking for: ' + esc(c.lookingFor.map(lookingLabel).join(', ')) + '</div>' : '';
    return '<article class="card ' + (behind ? 'behind' : 'top') + '" data-id="' + c.id + '" aria-label="' + esc(c.displayName) + '">' +
      '<div class="photo"><img src="' + esc(photo(c)) + '" alt="Photo of ' + esc(c.displayName) + '" data-idx="0">' + dots +
      (c.photos.length > 1 && !behind ? '<button class="tap prev" aria-label="Previous photo"></button><button class="tap next" aria-label="Next photo"></button>' : '') +
      '<div class="stamp-like" aria-hidden="true">Hello</div><div class="stamp-pass" aria-hidden="true">Pass</div></div>' +
      '<div class="info"><div class="name">' + esc(c.displayName) + (c.age ? ' <small>' + c.age + '</small>' : '') + '</div>' +
      '<div class="meta">' + esc(c.city || '') + dist + '</div>' + lf + (c.bio ? '<p class="bio">' + esc(c.bio) + '</p>' : '') + prompts + '</div></article>';
  }
  function drawDeck() {
    const wrap = $('#deckwrap');
    if (!wrap) return;
    if (!deck.length) {
      wrap.innerHTML = '<div class="empty"><h2>That’s everyone for now</h2><p>You’ve seen all the people who fit your preferences. Widen them, or take another look at the people you passed.</p>' +
        '<button class="btn" id="resetpasses">Revisit people I passed</button> <button class="btn ghost" id="editprefs">Edit preferences</button></div>';
      $('#resetpasses').onclick = async () => { const r = await api.resetPasses(); toast(r.restored ? 'Brought back ' + r.restored + ' people.' : 'No passes to revisit.'); renderDiscover(); };
      $('#editprefs').onclick = () => go('prefs');
      return;
    }
    wrap.innerHTML = '<div class="deck" id="deck">' + (deck[1] ? cardHtml(deck[1], true) : '') + cardHtml(deck[0], false) + '</div>' +
      '<div class="actions"><button class="round pass" id="btnpass" aria-label="Pass on ' + esc(deck[0].displayName) + '">✕</button>' +
      '<button class="round like" id="btnlike" aria-label="Like ' + esc(deck[0].displayName) + '">♥</button></div>' +
      '<p class="hint" style="text-align:center">Swipe left to pass, right to say hello. Or use the buttons.</p>';
    $('#btnpass').onclick = () => decide('pass');
    $('#btnlike').onclick = () => decide('like');
    attachSwipe($('#deck .card.top'));
  }
  function attachSwipe(card) {
    if (!card) return;
    const c = deck[0];
    let sx = 0, sy = 0, dx = 0, dragging = false, moved = false, pid = null;
    card.addEventListener('pointerdown', e => {
      if (e.target.closest('.info') && e.target.closest('.info').scrollHeight > e.target.closest('.info').clientHeight) return;
      dragging = true; moved = false; pid = e.pointerId; sx = e.clientX; sy = e.clientY; dx = 0;
      card.setPointerCapture(pid); card.classList.add('dragging');
    });
    card.addEventListener('pointermove', e => {
      if (!dragging || e.pointerId !== pid) return;
      dx = e.clientX - sx; const dy = e.clientY - sy;
      if (Math.abs(dx) > 6) moved = true;
      card.style.transform = 'translate(' + dx + 'px,' + dy * 0.25 + 'px) rotate(' + dx / 18 + 'deg)';
      card.querySelector('.stamp-like').style.opacity = Math.max(0, Math.min(1, dx / 90));
      card.querySelector('.stamp-pass').style.opacity = Math.max(0, Math.min(1, -dx / 90));
    });
    const end = e => {
      if (!dragging || (pid != null && e.pointerId !== pid)) return;
      dragging = false; card.classList.remove('dragging');
      if (dx > 90) decide('like'); else if (dx < -90) decide('pass');
      else { card.style.transform = ''; card.querySelector('.stamp-like').style.opacity = 0; card.querySelector('.stamp-pass').style.opacity = 0; }
    };
    card.addEventListener('pointerup', end);
    card.addEventListener('pointercancel', end);
    let sxTap = 0;
    $$('.tap', card).forEach(t => t.addEventListener('pointerdown', ev => { sxTap = ev.clientX; }));
    $$('.tap', card).forEach(t => t.addEventListener('click', ev => {
      ev.stopPropagation();
      if (Math.abs(ev.clientX - sxTap) > 6) return; // it was a swipe, not a tap
      const img = card.querySelector('.photo img');
      let i = Number(img.dataset.idx) + (t.classList.contains('next') ? 1 : -1);
      i = (i + c.photos.length) % c.photos.length;
      img.dataset.idx = i; img.src = c.photos[i].url;
      $$('.dots i', card).forEach((d, k) => d.classList.toggle('on', k === i));
    }));
  }
  document.addEventListener('keydown', e => {
    if (view !== 'discover' || !deck.length || /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
    if (e.key === 'ArrowLeft') decide('pass');
    if (e.key === 'ArrowRight') decide('like');
  });
  let deciding = false;
  async function decide(direction) {
    if (deciding || !deck.length) return;
    deciding = true;
    const c = deck[0];
    const card = $('#deck .card.top');
    if (card) {
      card.classList.add('fly');
      const dir = direction === 'like' ? 1 : -1;
      card.style.transform = 'translate(' + dir * 520 + 'px, 40px) rotate(' + dir * 24 + 'deg)';
      card.style.opacity = '0';
    }
    try {
      const r = await api.swipe(c.id, direction);
      await new Promise(res => setTimeout(res, 220));
      deck.shift();
      drawDeck();
      if (r.matched) showMatch(r.match);
    } catch (e) { toast(e.message); if (card) { card.style.transform = ''; card.style.opacity = ''; } }
    deciding = false;
  }
  function showMatch(match) {
    const o = document.createElement('div');
    o.className = 'overlay'; o.id = 'matchoverlay'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true');
    const colors = ['#0b6b6f', '#14b8a6', '#ffd23f', '#f97316', '#e0417a'];
    let conf = '';
    for (let i = 0; i < 26; i++) conf += '<i class="confetti" style="left:' + Math.random() * 100 + '%;background:' + colors[i % 4] + ';animation-delay:' + (Math.random() * .5) + 's"></i>';
    o.innerHTML = '<div class="match">' + conf + '<h2>' + esc(B.matchTitle || "It's a match!") + '</h2>' +
      '<div class="pair"><img src="' + esc(photo(me)) + '" alt="You"><img src="' + esc(photo(match.user)) + '" alt="' + esc(match.user.displayName) + '"></div>' +
      '<p>You and ' + esc(match.user.displayName) + '. ' + esc(B.matchLine || '') + '</p>' +
      '<button class="btn primary block" id="matchsay">Say hello to ' + esc(match.user.displayName) + '</button>' +
      '<button class="btn ghost block" id="matchkeep">Keep looking</button></div>';
    document.body.appendChild(o);
    $('#matchsay', o).onclick = () => { o.remove(); go('chat', match.id); };
    $('#matchkeep', o).onclick = () => o.remove();
    $('#matchsay', o).focus();
  }

  // ---------- matches ----------
  async function renderMatches() {
    shell(topBar() + '<h2 class="section-title">Matches</h2><div id="matchlist"><p class="hint">Loading…</p></div>', { nav: true });
    let data;
    try { data = await api.matches(); } catch (e) { toast(e.message); return; }
    const list = $('#matchlist');
    if (!data.matches.length) { list.innerHTML = '<div class="empty"><h2>No matches yet</h2><p>When you and someone both say hello, they’ll show up here.</p><button class="btn primary" id="godisc">Start looking</button></div>'; $('#godisc').onclick = () => go('discover'); return; }
    const fresh = data.matches.filter(m => !m.lastMessage);
    list.innerHTML = (fresh.length ? '<div class="matchrow">' + fresh.map(m => '<button data-id="' + m.id + '"><img src="' + esc(photo(m.user)) + '" alt=""><div>' + esc(m.user.displayName) + '</div></button>').join('') + '</div>' : '') +
      data.matches.map(m => '<button class="thread" data-id="' + m.id + '"><img src="' + esc(photo(m.user)) + '" alt=""><div class="t-body"><div class="t-name">' + esc(m.user.displayName) + '</div>' +
        '<div class="t-last">' + (m.lastMessage ? (m.lastMessage.mine ? 'You: ' : '') + esc(m.lastMessage.body) : 'Say hello 👋') + '</div></div></button>').join('');
    $$('[data-id]', list).forEach(b => b.onclick = () => go('chat', Number(b.dataset.id)));
  }

  // ---------- chat ----------
  async function renderChat(id) {
    shell(topBar() + '<div class="chat-head"><button class="iconbtn" id="backmatches" aria-label="Back to matches">‹</button><img id="chatavatar" src="icons/icon.svg" alt=""><div class="nm" id="chatname"></div></div><div class="msgs" id="msgs"></div>' +
      '<form class="composer" id="composer"><label class="sr-only" for="msginput">Message</label><input id="msginput" type="text" maxlength="2000" placeholder="Write something human…" autocomplete="off"><button class="btn primary" type="submit">Send</button></form>');
    $('.main').style.paddingBottom = '90px';
    $('#backmatches').onclick = () => go('matches');
    let lastId = 0;
    const seen = new Set();
    const append = msgs => {
      const box = $('#msgs'); if (!box) return;
      let added = false;
      for (const m of msgs) {
        if (seen.has(m.id)) continue;
        seen.add(m.id); lastId = Math.max(lastId, m.id); added = true;
        const el = document.createElement('div');
        el.className = 'msg ' + (m.mine ? 'mine' : 'them');
        el.innerHTML = esc(m.body) + '<time>' + esc(timeLabel(m.createdAt)) + '</time>';
        box.appendChild(el);
      }
      if (added) window.scrollTo(0, document.body.scrollHeight);
    };
    const load = async first => {
      try {
        const r = await api.messages(id, first ? 0 : lastId);
        if (first) { $('#chatname').textContent = r.match.user.displayName; $('#chatavatar').src = photo(r.match.user); }
        append(r.messages);
        if (!$('#msgs').children.length && first) $('#msgs').innerHTML = '<p class="hint" style="text-align:center">You’re matched! Someone has to go first…</p>';
      } catch (e) { if (e.status === 404) { toast('Match not found.'); go('matches'); } }
    };
    await load(true);
    pollTimer = setInterval(() => { if (view === 'chat') load(false); }, 2500);
    $('#composer').onsubmit = async e => {
      e.preventDefault();
      const input = $('#msginput'); const body = input.value.trim();
      if (!body) return;
      input.value = '';
      try {
        const r = await api.sendMessage(id, body);
        const hint = $('#msgs .hint'); if (hint) hint.remove();
        append([r.message]);
      } catch (err) { toast(err.message); input.value = body; }
    };
  }

  // ---------- profile ----------
  function chipsHtml(name, options, selected, multi) {
    return '<div class="chips" data-chips="' + name + '" data-multi="' + (multi ? 1 : 0) + '">' + options.map(o =>
      '<button type="button" class="chip" data-val="' + esc(o.id != null ? o.id : o.km) + '" aria-pressed="' + selected.includes(o.id != null ? o.id : o.km) + '">' + esc(o.label) + '</button>').join('') + '</div>';
  }
  function bindChips(scope) {
    $$('[data-chips]', scope).forEach(group => $$('.chip', group).forEach(ch => ch.onclick = () => {
      const multi = group.dataset.multi === '1';
      if (!multi) $$('.chip', group).forEach(c => c.setAttribute('aria-pressed', 'false'));
      ch.setAttribute('aria-pressed', ch.getAttribute('aria-pressed') === 'true' && multi ? 'false' : 'true');
    }));
  }
  const chipValues = (name, scope = root) => $$('[data-chips="' + name + '"] .chip[aria-pressed="true"]', scope).map(c => c.dataset.val);

  async function renderProfile(msg) {
    const onboarding = state.onboarding;
    shell(topBar(onboarding ? '' : '<button class="iconbtn" id="logout">Log out</button>') +
      '<h2 class="section-title">' + (onboarding ? 'Make yourself at home' : 'Your profile') + '</h2>' +
      (onboarding ? '<p class="hint">Add a photo and a few details, then set your preferences.</p>' : '') +
      '<h3 style="margin-top:14px">Photos</h3><p class="hint">Up to 5. The first one is your main photo. Use ‹ › to reorder.</p><div class="photos" id="photos"></div>' +
      '<input type="file" id="photofile" accept="image/*" multiple hidden>' +
      '<form id="profileform" novalidate>' +
      '<label for="pname">Display name</label><input id="pname" type="text" maxlength="40" value="' + esc(me.displayName) + '">' +
      '<label for="pdob">Date of birth</label><input id="pdob" type="date" value="' + esc(me.birthdate || '') + '">' +
      '<label>I am</label>' + chipsHtml('gender', O.genders, me.gender ? [me.gender] : [], false) +
      '<label for="pcity">City</label><input id="pcity" type="text" maxlength="60" value="' + esc(me.city || '') + '" placeholder="e.g. London">' +
      '<label for="pbio">About you</label><textarea id="pbio" maxlength="600" placeholder="A few honest sentences. No need to be clever.">' + esc(me.bio || '') + '</textarea>' +
      O.prompts.map(p => '<label for="pp_' + p.id + '">' + esc(p.label) + '</label><input id="pp_' + p.id + '" type="text" maxlength="300" data-prompt="' + p.id + '" value="' + esc((me.prompts || {})[p.id] || '') + '">').join('') +
      (msg ? '<div class="error" role="alert">' + esc(msg) + '</div>' : '') +
      '<div style="margin-top:20px"><button class="btn primary block" type="submit">' + (onboarding ? 'Save and set preferences' : 'Save profile') + '</button></div>' +
      '</form>' +
      (onboarding ? '' : '<div style="margin-top:12px"><button class="btn ghost block" id="goprefs">Preferences</button></div>') +
      settingsHtml(), { nav: !onboarding });
    bindChips(root);
    drawPhotos();
    if ($('#logout')) $('#logout').onclick = async () => { await api.logout(); me = null; state.onboarding = false; renderWelcome(); };
    if ($('#goprefs')) $('#goprefs').onclick = () => go('prefs');
    bindSettings();
    $('#photofile').onchange = async e => {
      let files = [...e.target.files];
      if (!files.length) return;
      const room = 5 - (me.photos || []).length;
      if (room <= 0) { toast('You can have up to 5 photos.'); e.target.value = ''; return; }
      if (files.length > room) { files.splice(room); toast('Only ' + room + ' more photo' + (room === 1 ? '' : 's') + ' fit (5 max).'); }
      showPendingPreviews(files);
      try { files = await Promise.all(files.map(f => window.FumbleImage.compressPhoto(f))); }
      catch (err) { toast(err.message); drawPhotos(); e.target.value = ''; return; }
      try { const r = await api.uploadPhotos(files); me.photos = r.photos; toast(files.length > 1 ? 'Photos added.' : 'Photo added.'); }
      catch (err) { toast(err.message); }
      drawPhotos(); e.target.value = '';
    };
    $('#profileform').onsubmit = async e => {
      e.preventDefault();
      const prompts = {};
      $$('[data-prompt]').forEach(i => { if (i.value.trim()) prompts[i.dataset.prompt] = i.value.trim(); });
      try {
        const r = await api.updateProfile({ displayName: $('#pname').value, birthdate: $('#pdob').value || undefined, gender: chipValues('gender')[0] || '', city: $('#pcity').value, bio: $('#pbio').value, prompts });
        me = r.user; toast('Profile saved.');
        if (onboarding) go('prefs'); else renderProfile();
      } catch (err) { renderProfile(err.message); }
    };
  }
  function showPendingPreviews(files) {
    const box = $('#photos');
    files.forEach(f => { const d = document.createElement('div'); d.className = 'ph pending'; d.innerHTML = '<img alt="Uploading preview" src="' + URL.createObjectURL(f) + '" style="opacity:.55">'; box.appendChild(d); });
  }
  function drawPhotos() {
    const box = $('#photos'); if (!box) return;
    const ps = me.photos || [];
    box.innerHTML = ps.map((p, i) => '<div class="ph" data-id="' + esc(p.id) + '"><img src="' + esc(p.url) + '" alt="Your photo ' + (i + 1) + '">' + (i === 0 ? '<span class="first">Main</span>' : '') +
      '<button class="del" data-del="' + esc(p.id) + '" aria-label="Delete photo ' + (i + 1) + '">✕</button>' +
      '<div class="ctrls"><button data-move="-1" aria-label="Move photo ' + (i + 1) + ' earlier" ' + (i === 0 ? 'disabled' : '') + '>‹</button><button data-move="1" aria-label="Move photo ' + (i + 1) + ' later" ' + (i === ps.length - 1 ? 'disabled' : '') + '>›</button></div></div>').join('') +
      (ps.length < 5 ? '<button class="ph add" id="addphoto" aria-label="Add photos">+</button>' : '');
    if ($('#addphoto')) $('#addphoto').onclick = () => $('#photofile').click();
    $$('[data-del]', box).forEach(b => b.onclick = async () => { try { me.photos = (await api.deletePhoto(b.dataset.del)).photos; toast('Photo deleted.'); } catch (e) { toast(e.message); } drawPhotos(); });
    $$('[data-move]', box).forEach(b => b.onclick = async () => {
      const id = b.closest('.ph').dataset.id; const ids = me.photos.map(p => p.id);
      const i = ids.indexOf(id), j = i + Number(b.dataset.move);
      if (j < 0 || j >= ids.length) return;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      try { me.photos = (await api.reorderPhotos(ids)).photos; } catch (e) { toast(e.message); }
      drawPhotos();
    });
  }
  function settingsHtml() {
    return '<details class="settings"><summary>Settings</summary>' +
      '<p>Mode: ' + (api.mode === 'local' ? 'local preview (this browser only)' : 'live server') + '</p>' +
      (api.mode === 'local' ? '<p><button class="btn small ghost" id="resetlocal">Reset local preview data</button></p><p>Have a live server? Open this page with <code>?api=https://your-server</code> to connect to it.</p>' : '') +
      '<p><button class="linkbtn" id="locksite">Lock the site again</button></p></details>';
  }
  function bindSettings() {
    if ($('#resetlocal')) $('#resetlocal').onclick = async () => { if (confirm('Reset the local preview? This clears accounts, swipes and chats saved in this browser.')) { await api.resetLocal(); me = null; renderWelcome(); } };
    if ($('#locksite')) $('#locksite').onclick = async () => { await api.lock(); renderGate(); };
  }

  // ---------- preferences ----------
  async function renderPrefs(msg) {
    const p = me.prefs || O.defaultPrefs;
    shell(topBar() + '<h2 class="section-title">Preferences</h2>' +
      '<form id="prefsform" novalidate>' +
      '<label>Interested in</label>' + chipsHtml('interested', O.interestedIn, p.interestedIn || ['everyone'], true) +
      '<label for="agemin">Age range: <span id="agelabel">' + p.ageMin + ' – ' + p.ageMax + '</span></label>' +
      '<div class="range-row"><span>18</span><input id="agemin" type="range" min="18" max="99" value="' + p.ageMin + '" aria-label="Minimum age"><input id="agemax" type="range" min="18" max="99" value="' + p.ageMax + '" aria-label="Maximum age"><span>99</span></div>' +
      '<label>Looking for</label>' + chipsHtml('looking', O.lookingFor, p.lookingFor || [], true) + '<div class="hint">Leave empty to see everyone.</div>' +
      '<label>Distance</label>' + chipsHtml('distance', O.distances.map(d => ({ id: d.km, label: d.label })), [p.maxDistanceKm || 0], false) +
      (msg ? '<div class="error" role="alert">' + esc(msg) + '</div>' : '') +
      '<div style="margin-top:22px"><button class="btn primary block" type="submit">' + (state.onboarding ? 'Save and start looking' : 'Save preferences') + '</button></div>' +
      '</form>', { nav: !state.onboarding });
    bindChips(root);
    // "Everyone" is exclusive of the other interested-in chips.
    $$('[data-chips="interested"] .chip').forEach(ch => ch.addEventListener('click', () => {
      const all = $$('[data-chips="interested"] .chip');
      if (ch.dataset.val === 'everyone' && ch.getAttribute('aria-pressed') === 'true') all.forEach(c => { if (c !== ch) c.setAttribute('aria-pressed', 'false'); });
      else if (ch.dataset.val !== 'everyone' && ch.getAttribute('aria-pressed') === 'true') all.forEach(c => { if (c.dataset.val === 'everyone') c.setAttribute('aria-pressed', 'false'); });
    }));
    const upd = () => { let a = +$('#agemin').value, b = +$('#agemax').value; $('#agelabel').textContent = Math.min(a, b) + ' – ' + Math.max(a, b); };
    $('#agemin').oninput = upd; $('#agemax').oninput = upd;
    $('#prefsform').onsubmit = async e => {
      e.preventDefault();
      const a = +$('#agemin').value, b = +$('#agemax').value;
      try {
        const r = await api.updatePreferences({ interestedIn: chipValues('interested'), ageMin: Math.min(a, b), ageMax: Math.max(a, b), lookingFor: chipValues('looking'), maxDistanceKm: Number(chipValues('distance')[0] || 0) });
        me.prefs = r.prefs; toast('Preferences saved.');
        state.onboarding = false;
        go('discover');
      } catch (err) { renderPrefs(err.message); }
    };
  }

  boot();
})();
