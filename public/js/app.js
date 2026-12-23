// Fumble UI: optional gate, welcome/auth (invite code), invites, moderator messages, admin tools, profile + photos, preferences, discover (swipe), matches and chat.
(function () {
  const O = window.FUMBLE_OPTIONS;
  const root = document.getElementById('app');
  let B = {};                 // brand
  let api = null;             // backend client (live or local)
  let me = null;              // logged-in user
  let view = 'discover';
  let chatId = null;
  let deck = [];
  let canUndo = false;
  let pollTimer = null;
  const state = { authTab: 'signup', inviteCode: '', requireInvite: false, modThread: null };
  try { const q = new URLSearchParams(location.search).get('invite'); if (q && q.trim()) { state.inviteCode = q.trim().slice(0, 64); state.inviteFromLink = true; state.authTab = 'signup'; } } catch {}

  // ---------- helpers ----------
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (sel, el = root) => el.querySelector(sel);
  const $$ = (sel, el = root) => [...el.querySelectorAll(sel)];
  let toastT;
  function toast(msg) { const t = document.getElementById('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
  const promptLabel = id => (O.prompts.find(p => p.id === id) || { label: id }).label;
  const MANDATORY_PROMPT = O.mandatoryPrompt || 'done';
  const SH = window.FUMBLE_SHARED;
  // Prompt answers in display order: the mandatory prompt 1 first, then prompts 2 & 3 as arranged.
  const promptEntries = prompts => SH.promptEntries(prompts || {});
  const genderLabel = id => ((O.genders || []).find(g => g.id === id) || { label: id }).label;
  const orientationLabel = id => ((O.sexualOrientations || []).find(g => g.id === id) || { label: id }).label;
  // Clean click-down <select> for a single choice (Profile setup: gender, sexual orientation).
  function selectHtml(id, label, options, value, placeholder) {
    return '<select id="' + id + '" aria-label="' + esc(label) + '"><option value="">' + esc(placeholder) + '</option>' +
      options.map(o => '<option value="' + esc(o.id) + '"' + (o.id === value ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('') + '</select>';
  }
  function selectOptionsHtml(id, label, options, value) {
    const v = value == null ? '' : String(value);
    return '<select id="' + esc(id) + '" aria-label="' + esc(label) + '">' +
      options.map(o => '<option value="' + esc(o.id) + '"' + (String(o.id) === v ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('') + '</select>';
  }
  const normalizeYesNoPref = v => (v === 'yes' || v === 'no' ? v : 'any');
  const politicalLabel = id => ((O.politicalViews || []).find(p => p.id === id) || { label: id }).label;
  function politicsPrefChipsHtml(groupName, selected) {
    const arr = Array.isArray(selected) ? selected.filter(x => x && x !== 'any') : [];
    const active = arr.length ? arr : ['any'];
    return chipsHtml(groupName, O.politicalViewsPrefs || [
      { id: 'any', label: "Don't care" },
      { id: 'left', label: 'Left' },
      { id: 'centre', label: 'Centre' },
      { id: 'right', label: 'Right' },
      { id: 'anarchist', label: 'Anarchist' },
    ], active, true);
  }
  function bindPoliticsPref(container, groupName) {
    const btns = [...(container || root).querySelectorAll('[data-chips="' + groupName + '"] .chip')];
    btns.forEach(ch => ch.addEventListener('click', () => {
      const pressed = ch.getAttribute('aria-pressed') === 'true';
      if (ch.dataset.val === 'any') {
        ch.setAttribute('aria-pressed', 'true');
        btns.forEach(c => { if (c !== ch) c.setAttribute('aria-pressed', 'false'); });
      } else {
        const anyBtn = btns.find(c => c.dataset.val === 'any');
        if (pressed) {
          if (anyBtn) anyBtn.setAttribute('aria-pressed', 'false');
        } else {
          const remaining = btns.some(c => c.dataset.val !== 'any' && c.getAttribute('aria-pressed') === 'true');
          if (!remaining && anyBtn) anyBtn.setAttribute('aria-pressed', 'true');
        }
      }
    }));
  }
  function readPoliticsPref(container, groupName) {
    const vals = [...(container || root).querySelectorAll('[data-chips="' + groupName + '"] .chip[aria-pressed="true"]')].map(c => c.dataset.val);
    return vals.filter(v => v && v !== 'any');
  }
  function lookingForLifestyleHtml(prefix, u) {
    const opts = O.yesNoPref || [{ id: 'any', label: "Don't mind" }, { id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }];
    return '<div class="lifestyle-grid">' +
      '<div class="field-item"><label for="' + prefix + 'children">Do they have children?</label>' + selectOptionsHtml(prefix + 'children', 'Do they have children?', opts, normalizeYesNoPref(u && u.prefChildren)) + '</div>' +
      '<div class="field-item"><label for="' + prefix + 'smokes">Do they smoke?</label>' + selectOptionsHtml(prefix + 'smokes', 'Do they smoke?', opts, normalizeYesNoPref(u && u.prefSmokes)) + '</div>' +
      '<div class="field-item"><label for="' + prefix + 'drinks">Do they drink?</label>' + selectOptionsHtml(prefix + 'drinks', 'Do they drink?', opts, normalizeYesNoPref(u && u.prefDrinks)) + '</div>' +
      '<div class="field-item"><label for="' + prefix + 'drugs">Do they use drugs?</label>' + selectOptionsHtml(prefix + 'drugs', 'Do they use drugs?', opts, normalizeYesNoPref(u && u.prefDrugs)) + '</div>' +
      '<div class="field-item"><label for="' + prefix + 'religious">Are they religious?</label>' + selectOptionsHtml(prefix + 'religious', 'Are they religious?', opts, normalizeYesNoPref(u && u.prefReligious)) + '</div>' +
      '</div>' +
      '<label>Political views</label>' + politicsPrefChipsHtml(prefix + 'politics', (u && u.prefPolitics) || []) +
      '<div class="hint">Tap one or more views, or leave on Don’t care to see everyone.</div>';
  }
  function readLookingForLifestyle(prefix, container) {
    const q = sel => (container || root).querySelector(sel);
    const val = id => normalizeYesNoPref((q('#' + prefix + id) || {}).value);
    return {
      prefChildren: val('children'),
      prefSmokes: val('smokes'),
      prefDrinks: val('drinks'),
      prefDrugs: val('drugs'),
      prefReligious: val('religious'),
      prefPolitics: readPoliticsPref(container || root, prefix + 'politics'),
    };
  }
  function activeDiscoverFilters(u) {
    const parts = [];
    const yn = (v, label) => { if (v === 'yes') parts.push(label + ': Yes'); else if (v === 'no') parts.push(label + ': No'); };
    yn(normalizeYesNoPref(u && u.prefChildren), 'Children');
    yn(normalizeYesNoPref(u && u.prefSmokes), 'Smoking');
    yn(normalizeYesNoPref(u && u.prefDrinks), 'Drinking');
    yn(normalizeYesNoPref(u && u.prefDrugs), 'Drugs');
    yn(normalizeYesNoPref(u && u.prefReligious), 'Religion');
    const pol = Array.isArray(u && u.prefPolitics) ? u.prefPolitics.filter(x => x && x !== 'any') : [];
    if (pol.length) parts.push('Politics: ' + pol.map(politicalLabel).join(', '));
    return parts;
  }
  // Saved "interested in" values (incl. legacy women / men) -> chips in the "Looking for: gender types" picker.
  function genderPrefSelection(list) {
    const legacy = { women: 'woman', men: 'man' };
    const arr = (Array.isArray(list) ? list : []).map(x => legacy[x] || x);
    return !arr.length || arr.includes('everyone') ? ['everyone'] : arr;
  }
  // Children visibility preference ('any' | 'no' | 'yes'): dedicated section shared by Preferences, Profile and Discover Filters.
  const normalizeChildrenPref = pc => (pc === 'yes' || pc === 'no' ? pc : 'any');
  const childrenPrefShort = pc => (pc === 'no' ? 'Without children' : pc === 'yes' ? 'With children' : 'Everyone');
  const childrenPrefToast = pc => (pc === 'no' ? 'Showing people without children.' : pc === 'yes' ? 'Showing people with children.' : 'Showing everyone.');
  function childrenPrefSectionHtml(selected, { id = 'children-pref-section', heading = 'Children — who you want to see' } = {}) {
    const cur = normalizeChildrenPref(selected);
    const opts = (O.childrenPrefs || [
      { id: 'any', label: 'Everyone', hint: 'Show profiles of people with or without children' },
      { id: 'no', label: 'People without children', hint: 'Hide profiles of people with children' },
      { id: 'yes', label: 'People with children', hint: 'Only show profiles of people with children' },
    ]);
    return '<fieldset class="children-pref" id="' + esc(id) + '">' +
      '<legend>' + esc(heading) + '</legend>' +
      '<p class="hint children-pref-lead">Choose whether you want to see profiles of people with children or not.</p>' +
      '<div class="pref-options" role="radiogroup" aria-label="' + esc(heading) + '" data-children-pref>' +
      opts.map(o => '<button type="button" class="pref-opt" role="radio" data-val="' + esc(o.id) + '" aria-checked="' + (o.id === cur ? 'true' : 'false') + '">' +
        '<span class="pref-opt-dot" aria-hidden="true"></span>' +
        '<span class="pref-opt-text"><strong>' + esc(o.label) + '</strong>' + (o.hint ? '<small>' + esc(o.hint) + '</small>' : '') + '</span>' +
        '</button>').join('') +
      '</div></fieldset>';
  }
  function bindChildrenPref(container, onChange) {
    const group = container && container.querySelector('[data-children-pref]');
    if (!group) return;
    const btns = [...group.querySelectorAll('.pref-opt')];
    const select = (b, trigger) => {
      btns.forEach(x => x.setAttribute('aria-checked', x === b ? 'true' : 'false'));
      if (trigger && onChange) onChange(normalizeChildrenPref(b.dataset.val));
    };
    btns.forEach((b, i) => {
      b.addEventListener('click', () => select(b, true));
      b.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); const n = btns[(i + 1) % btns.length]; n.focus(); select(n, true); }
        else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); const n = btns[(i - 1 + btns.length) % btns.length]; n.focus(); select(n, true); }
      });
    });
  }
  function childrenPrefSelected(container) {
    const el = container && container.querySelector('[data-children-pref] .pref-opt[aria-checked="true"]');
    return normalizeChildrenPref(el && el.dataset.val);
  }
  const lookingLabel = id => (O.lookingFor.find(p => p.id === id) || { label: id }).label;
  const relType = id => (O.relationshipTypes || []).find(p => p.id === id);
  const relLabel = id => (relType(id) || { label: id }).short || relType(id).label;
  // Compact badges for a Discover card: children status + relationship types the person is open to.
  function traitBadgesHtml(c) {
    const b = [];
    if (c.violentSexualOffence === 'yes') b.push('<span class="badge safety-notice">Disclosed violent or sexual offence conviction</span>');
    if (c.hasChildren === 'yes') b.push('<span class="badge kids">Has children</span>');
    else if (c.hasChildren === 'no') b.push('<span class="badge kids">No children</span>');
    if (c.smokes === 'yes') b.push('<span class="badge kids">Smokes</span>');
    else if (c.smokes === 'no') b.push('<span class="badge kids">Non-smoker</span>');
    if (c.drinks === 'yes') b.push('<span class="badge kids">Drinks</span>');
    else if (c.drinks === 'no') b.push('<span class="badge kids">Doesn’t drink</span>');
    if (c.drugs === 'yes') b.push('<span class="badge kids">Uses drugs</span>');
    else if (c.drugs === 'no') b.push('<span class="badge kids">No drugs</span>');
    if (c.religious === 'yes') b.push('<span class="badge kids">Religious</span>');
    else if (c.religious === 'no') b.push('<span class="badge kids">Not religious</span>');
    if (c.politicalViews && c.politicalViews !== 'prefer_not') b.push('<span class="badge kids">' + esc(politicalLabel(c.politicalViews)) + '</span>');
    (c.relationshipTypes || []).forEach(id => b.push('<span class="badge rel">' + esc(relLabel(id)) + '</span>'));
    return b.length ? '<div class="badges traitbadges">' + b.join('') + '</div>' : '';
  }
  const photo = (u, i = 0) => (u && u.photos && u.photos[i] && u.photos[i].url) || 'icons/icon.svg';
  function timeLabel(iso) { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
  function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }

  // Debug status is admin-only now: it lives in the Mod tab (Debug & Demo Mode). Only the static
  // local preview keeps its banner, so people know their data stays in this browser.
  function modeBar() {
    if (api.mode !== 'local') return '';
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
    return '<nav class="nav' + (me && me.isAdmin ? ' nav-admin' : ' nav-4') + '" aria-label="Main">' + item('discover', '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="6" y="3" width="13" height="18" rx="2" transform="rotate(8 12 12)"/><rect x="4" y="3" width="13" height="18" rx="2" fill="var(--card)"/></svg>', 'Discover') + item('matches', '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>', 'Matches') + item('invites', '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="8" width="18" height="13" rx="2"/><path d="M3 12h18M12 8v13M12 8c-2-4-6-4-6-1.5S9 8 12 8zm0 0c2-4 6-4 6-1.5S15 8 12 8z"/></svg>', 'Invites') + (me && me.isAdmin ? item('mod', '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/></svg>', 'Mod') : '') + item('profile', '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>', 'You') + '</nav>';
  }
  function topBar(right = '') {
    return '<div class="top" style="padding-left:0;padding-right:0"><div class="logo">' + esc(B.name) + '</div>' + right + '</div>';
  }

  // ---------- cold-start wake-up banner ----------
  function setWakeupBanner(detail) {
    const el = document.getElementById('wakeup-banner');
    if (!el) return;
    if (!detail || !detail.waking) {
      el.classList.remove('show', 'stalled');
      el.setAttribute('aria-hidden', 'true');
      return;
    }
    const msg = detail.message || 'Waking up the server\u2026 this can take ~20 seconds the first time';
    el.classList.toggle('stalled', !!detail.stalled);
    el.innerHTML = '<span class="wakeup-dot" aria-hidden="true"></span><span class="wakeup-msg">' + esc(msg) + '</span>' +
      (detail.stalled ? '<button type="button" class="wakeup-retry" id="wakeup-retry">Try again</button>' : '');
    el.setAttribute('aria-hidden', 'false');
    el.classList.add('show');
    const retryBtn = document.getElementById('wakeup-retry');
    if (retryBtn) retryBtn.onclick = () => { setWakeupBanner({ waking: true }); boot(); };
  }
  window.addEventListener('fumble:wakeup', e => setWakeupBanner(e.detail));
  window.addEventListener('fumble:locked', () => renderGate());

  // ---------- boot ----------
  async function boot() {
    try { B = await (await fetch('brand.json', { cache: 'no-cache' })).json(); } catch { B = { name: 'Fumble' }; }
    window.FUMBLE_BRAND = B; document.title = B.name;
    api = await window.FumbleConnect();
    try { const cfg = await api.siteConfig(); state.requireInvite = !!(cfg && cfg.requireInvite); } catch {}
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

  const EYE_OPEN = '<svg class="ico-show" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg class="ico-hide" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.1"/><path d="M6.6 6.6A17.3 17.3 0 0 0 2 12s3.6 7 10 7a10.4 10.4 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
  // Password field with an accessible Show / Hide toggle (type=button so it never submits the form).
  function pwField(attrs) {
    const id = /id="([^"]+)"/.exec(attrs)[1];
    return '<div class="pwwrap"><input ' + attrs + ' type="password">' +
      '<button type="button" class="pwtoggle" data-pw-for="' + id + '" aria-label="Show password" aria-pressed="false" aria-controls="' + id + '">' + EYE_OPEN + EYE_OFF + '</button></div>';
  }
  function bindPwToggles(scope) {
    $$('.pwtoggle', scope || root).forEach(b => b.onclick = () => {
      const inp = document.getElementById(b.dataset.pwFor); if (!inp) return;
      const show = inp.type === 'password';
      const start = inp.selectionStart, end = inp.selectionEnd;
      inp.type = show ? 'text' : 'password';
      b.setAttribute('aria-pressed', String(show));
      b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      b.classList.toggle('on', show);
      try { inp.focus({ preventScroll: true }); if (start != null) inp.setSelectionRange(start, end); } catch {}
    });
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
      pwField('id="gpw" name="password" autocomplete="current-password" required') +
      (msg ? '<div class="error" role="alert">' + esc(msg) + '</div>' : '') +
      '<div style="margin-top:16px"><button class="btn primary block" type="submit">Come in</button></div></form>' +
      '</section>');
    $('#gateform').onsubmit = async e => {
      e.preventDefault();
      const pw = $('#gpw').value;
      try { await api.unlock(pw); await afterGate(); }
      catch (err) { renderGate(err.message); }
    };
    bindPwToggles();
    setTimeout(() => $('#gpw') && $('#gpw').focus(), 50);
  }

  // ---------- welcome / auth ----------
  function renderWelcome(msg) {
    stopPolling();
    const signup = state.authTab === 'signup';
    // Invite code box: only when invites are required, or when arriving via an invite link (?invite=CODE).
    const showInvite = signup && (state.requireInvite || !!state.inviteFromLink);
    shell('<section class="welcome">' +
      '<h1>' + esc(B.name) + '</h1>' +
      '<p class="hero">' + esc(B.hero || '') + '</p>' +
      '<p class="tag">' + esc(B.tagline || '') + '</p>' +
      '<img class="howanim" src="anim/how-fumble-works.svg" width="320" height="230" alt="How Fumble works: swipe left on Maya to pass, swipe right on Sam to like, and when you both say yes, it\'s a fumble!" decoding="async">' +
      '<ul class="promises"><li>🌱 No boosts, no paywalls, no "who liked you" upsells.</li><li>💬 Chat only when you both say yes.</li></ul>' +
      '<div class="tabs" role="tablist"><button role="tab" data-tab="signup" aria-selected="' + signup + '">Create account</button><button role="tab" data-tab="login" aria-selected="' + !signup + '">Log in</button></div>' +
      '<form id="authform" novalidate>' +
      (signup ? '<label for="aname">Your name</label><input id="aname" name="displayName" type="text" autocomplete="given-name" maxlength="40">' : '') +
      '<label for="aemail">Email</label><input id="aemail" name="email" type="email" autocomplete="email">' +
      '<label for="apw">Password</label>' + pwField('id="apw" name="password" autocomplete="' + (signup ? 'new-password' : 'current-password') + '"') +
      (signup ? '<div class="hint">At least 8 characters. Avoid common passwords.</div>' : '') +
      (showInvite ? '<label for="ainvite">Invite code' + (state.requireInvite ? '' : ' <span class="hint">(optional)</span>') + '</label>' +
        '<input id="ainvite" name="inviteCode" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="64" value="' + esc(state.inviteCode) + '" placeholder="e.g. ABCDE-FGHIJ">' +
        (state.requireInvite ? '<div class="hint">' + esc(B.name) + ' is invite-only. Ask a member for an invite link.</div>' : '<div class="hint">You were invited. This code links your account to the person who invited you.</div>') : '') +
      (signup && !showInvite && state.inviteCode ? '<input type="hidden" name="inviteCode" value="' + esc(state.inviteCode) + '">' : '') +
      (msg ? '<div class="error" role="alert">' + esc(msg) + '</div>' : '') +
      '<div style="margin-top:18px"><button class="btn primary block" type="submit">' + (signup ? 'Start fumbling' : 'Log in') + '</button></div>' +
      '</form>' +
      '</section>');
    $$('.tabs button').forEach(b => b.onclick = () => { state.authTab = b.dataset.tab; renderWelcome(); });
    bindPwToggles();
    $('#authform').onsubmit = e => {
      e.preventDefault();
      const f = e.target;
      const body = { email: f.email.value, password: f.password.value, displayName: signup ? f.displayName.value : undefined };
      if (signup) { body.inviteCode = f.inviteCode ? f.inviteCode.value : (state.inviteCode || ''); state.inviteCode = body.inviteCode; }
      doAuth(signup ? 'signup' : 'login', body);
    };
  }
  async function doAuth(kind, body) {
    try {
      const r = kind === 'signup' ? await api.signup(body) : await api.login(body);
      me = r.user;
      state.inviteCode = '';
      try { if (new URLSearchParams(location.search).has('invite')) history.replaceState(null, '', location.pathname + location.hash); } catch {}
      if (kind === 'signup' || !me.profileComplete) { state.onboarding = true; view = 'profile'; } else view = 'discover';
      go(view);
    } catch (e) { state.authTab = kind; renderWelcome(e.message); }
  }

  // ---------- navigation ----------
  function go(v, arg, opts) {
    stopPolling();
    stopAllPhotoReels();
    view = v;
    if (v === 'discover') return renderDiscover();
    if (v === 'matches') return renderMatches();
    if (v === 'profile') return renderProfile();
    if (v === 'invites') return renderInvites();
    if (v === 'mod') { if (!me || !me.isAdmin) return renderDiscover(); return state.modUser ? renderModUser(state.modUser) : renderMod(); }
    if (v === 'modchat') return renderModChat();
    if (v === 'prefs') return renderPrefs();
    if (v === 'chat') { chatId = arg; return renderChat(arg, opts); }
  }

  // ---------- discover ----------
  function openDiscoverFiltersSheet() {
    const prev = document.getElementById('discover-children-modal');
    if (prev) prev.remove();
    const wrap = document.createElement('div');
    wrap.className = 'overlay';
    wrap.id = 'discover-children-modal';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-label', 'Discover filters');
    wrap.innerHTML = '<div class="sheet children-filter-sheet">' +
      '<h2>Discover filters</h2>' +
      '<p class="hint" style="margin-top:-6px">Choose who you want to see in Discover.</p>' +
      lookingForLifestyleHtml('df-', me) +
      '<div class="sheetbtns">' +
      '<button type="button" class="btn ghost small" id="dfilter-reset">Reset</button>' +
      '<button type="button" class="btn ghost small" id="dfilter-allprefs">All preferences</button>' +
      '<button type="button" class="btn primary small" id="dfilter-apply">Apply</button>' +
      '</div></div>';
    document.body.appendChild(wrap);
    bindChips(wrap);
    bindPoliticsPref(wrap, 'df-politics');
    const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    wrap.addEventListener('click', e => { if (e.target === wrap) close(); });
    wrap.querySelector('#dfilter-allprefs').onclick = () => { close(); go('prefs'); };
    const applyFilters = async payload => {
      try {
        const r = await api.updatePreferences(payload);
        if (me) {
          if (r.prefs) me.prefs = r.prefs;
          if (r.prefChildren !== undefined) me.prefChildren = r.prefChildren;
          if (r.prefSmokes !== undefined) me.prefSmokes = r.prefSmokes;
          if (r.prefDrinks !== undefined) me.prefDrinks = r.prefDrinks;
          if (r.prefDrugs !== undefined) me.prefDrugs = r.prefDrugs;
          if (r.prefReligious !== undefined) me.prefReligious = r.prefReligious;
          if (r.prefPolitics !== undefined) me.prefPolitics = r.prefPolitics;
        }
        close();
        toast('Filters updated.');
        renderDiscover();
      } catch (err) { toast(err.message || 'Could not save filters.'); }
    };
    wrap.querySelector('#dfilter-apply').onclick = () => applyFilters(readLookingForLifestyle('df-', wrap));
    wrap.querySelector('#dfilter-reset').onclick = () => applyFilters({ prefChildren: 'any', prefSmokes: 'any', prefDrinks: 'any', prefDrugs: 'any', prefReligious: 'any', prefPolitics: [] });
  }

  async function renderDiscover() {
    const active = activeDiscoverFilters(me);
    const pillText = active.length === 0 ? 'Everyone' : (active.length === 1 ? active[0] : active.length + ' active');
    const filterBar = '<div class="discover-filters" id="discover-filters">' +
      '<button type="button" class="filter-pill' + (active.length ? ' active' : '') + '" id="discover-children-btn" aria-haspopup="dialog">' +
      '<span class="filter-pill-k">Filters:</span> <strong id="discover-children-val">' + esc(pillText) + '</strong> <span aria-hidden="true">▾</span>' +
      '</button></div>';
    shell(topBar('<button class="iconbtn" id="toprefs">Preferences</button>') + filterBar + '<div id="deckwrap"><p class="hint">Finding people…</p></div>', { nav: true });
    $('#toprefs').onclick = () => go('prefs');
    $('#discover-children-btn').onclick = () => openDiscoverFiltersSheet();
    let data;
    try { data = await api.discover(); } catch (e) { if (e.status === 401) return renderWelcome('Please log in.'); toast(e.message); return; }
    if (!data.profileComplete) {
      $('#deckwrap').innerHTML = '<div class="empty"><h2>Finish your profile first</h2><p>Add your birthday, gender and at least one photo so people know who they’re meeting.</p><button class="btn primary" id="goprofile">Complete profile</button></div>';
      $('#goprofile').onclick = () => go('profile');
      return;
    }
    deck = data.candidates;
    canUndo = !!data.canUndo;
    drawDeck();
  }
  function cardHtml(c, behind, preview) {
    const prompts = promptEntries(c.prompts).slice(0, 3).map(([k, v]) => '<div class="prompt"><div class="q">' + esc(promptLabel(k)) + '</div><div class="a">' + esc(v) + '</div></div>').join('');
    const multi = c.photos.length > 1;
    const slides = (c.photos.length ? c.photos : [{ url: photo(c), caption: '' }]).map((p, i) =>
      '<div class="photoslide" data-i="' + i + '"><img src="' + esc(p.url) + '" alt="Photo ' + (i + 1) + ' of ' + Math.max(1, c.photos.length) + ' of ' + esc(c.displayName) + '" draggable="false" loading="' + (i ? 'lazy' : 'eager') + '">' +
      (p.caption ? '<div class="photocaption"><span>' + esc(p.caption) + '</span></div>' : '') + '</div>').join('');
    const reel = '<div class="photoreel' + (multi ? ' multi' : '') + '" data-count="' + c.photos.length + '"' + (multi ? ' tabindex="0" role="group" aria-label="Photos of ' + esc(c.displayName) + '. Scroll up or down to see more."' : '') + '>' + slides + '</div>';
    const vind = multi ? '<div class="vind" aria-label="Photo position">' + c.photos.map((_, i) => '<button type="button" class="' + (i === 0 ? 'on' : '') + '" data-goto="' + i + '" aria-label="Show photo ' + (i + 1) + ' of ' + c.photos.length + '"' + (i === 0 ? ' aria-current="true"' : '') + '></button>').join('') + '</div>' : '';
    const vhint = multi ? '<div class="vhint" aria-hidden="true"><i></i></div>' : '';
    const dist = c.distanceKm != null ? ' · ' + (c.distanceKm < 1 ? 'under 1' : c.distanceKm) + ' km away' : '';
    const lf = (c.lookingFor || []).length ? '<div class="meta">Looking for: ' + esc(c.lookingFor.map(lookingLabel).join(', ')) + '</div>' : '';
    return '<article class="card ' + (behind ? 'behind' : 'top') + '" data-id="' + c.id + '" aria-label="' + esc(c.displayName) + '">' +
      '<div class="photo">' + reel + vind + vhint +
      (behind || preview ? '' : '<button class="reportflag" type="button" data-report="' + c.id + '" aria-label="Report ' + esc(c.displayName) + '" title="Report"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/></svg><span>Report</span></button>') +
      '<div class="stamp-like" aria-hidden="true">Hello</div><div class="stamp-pass" aria-hidden="true">Pass</div></div>' +
      '<div class="info"><div class="name">' + esc(c.displayName) + (c.age ? ' <small>' + c.age + '</small>' : '') + '</div>' +
      '<div class="meta">' + esc(c.city || '') + dist + '</div>' + identityHtml(c) + lf + traitBadgesHtml(c) + (c.bio ? '<p class="bio">' + esc(c.bio) + '</p>' : '') + prompts + interestsHtml(c) + '</div></article>';
  }

  // Gender and sexual orientation as a quiet text line in the card header (no bubbles).
  function identityHtml(c) {
    const bits = [];
    if (c.gender) bits.push(genderLabel(c.gender));
    if (c.sexualOrientation) bits.push(orientationLabel(c.sexualOrientation));
    return bits.length ? '<div class="meta identity">' + esc(bits.join(' · ')) + '</div>' : '';
  }

  // ---------- vertical photo reel (Discover cards, View profile preview, interest profile cards) ----------
  // Photos scroll vertically inside the 3:4 frame (scroll-snap), so browsing photos never swipes the card.
  // Multi-photo reels gently auto-scroll upwards, pausing ~1.4 s on each photo, for ONE full pass through
  // all photos, then return to the first photo and stop. Any tap, swipe or scroll stops it immediately.
  const photoReels = new Set();
  const REEL_PAUSE_MS = 1400;
  function stopAllPhotoReels() { [...photoReels].forEach(r => r.stop(false)); photoReels.clear(); }
  function setupPhotoReel(card, { auto = true } = {}) {
    if (!card) return null;
    const reel = card.querySelector('.photoreel');
    if (!reel) return null;
    const slides = $$('.photoslide', reel);
    const n = slides.length;
    const dots = $$('.vind button', card);
    const hint = card.querySelector('.vhint');
    let timer = null, stopped = false, programmatic = false, progTimer = null, lastIdx = 0;
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const idxNow = () => Math.max(0, Math.min(n - 1, Math.round(reel.scrollTop / Math.max(1, reel.clientHeight))));
    const paint = () => {
      const i = idxNow(); lastIdx = i;
      dots.forEach((d, k) => { d.classList.toggle('on', k === i); if (k === i) d.setAttribute('aria-current', 'true'); else d.removeAttribute('aria-current'); });
      reel.dataset.idx = i;
    };
    const goTo = (i, smooth = true) => {
      programmatic = true; clearTimeout(progTimer);
      reel.scrollTo({ top: i * reel.clientHeight, behavior: smooth && !reduceMotion ? 'smooth' : 'auto' });
      progTimer = setTimeout(() => { programmatic = false; paint(); }, smooth && !reduceMotion ? 700 : 50);
    };
    const ctl = {
      stop(user) {
        stopped = true; clearTimeout(timer); timer = null;
        reel.classList.remove('autoplaying');
        if (user && hint) hint.classList.add('gone');
        if (user) reel.dataset.autoscroll = 'stopped';
      },
      get stopped() { return stopped; },
    };
    const alive = () => card.isConnected && reel.isConnected;
    const schedule = () => {
      clearTimeout(timer);
      if (stopped || !auto || n < 2 || reduceMotion) return;
      timer = setTimeout(() => {
        if (stopped || !alive()) { ctl.stop(false); photoReels.delete(ctl); return; }
        const i = idxNow();
        if (i + 1 < n) { goTo(i + 1); schedule(); return; }
        // One full pass done: return to the main (first) photo and stop, without looping again.
        goTo(0);
        ctl.stop(false);
        reel.dataset.autoscroll = 'done';
        photoReels.delete(ctl);
      }, REEL_PAUSE_MS + (idxNow() + 1 < n ? 0 : 0));
    };
    paint();
    if (n < 2) return ctl;
    photoReels.add(ctl);
    reel.dataset.autoscroll = auto && !reduceMotion ? 'on' : 'off';
    if (auto && !reduceMotion) reel.classList.add('autoplaying');
    // Any viewer interaction stops auto-scroll for this card.
    const userStop = () => ctl.stop(true);
    reel.addEventListener('pointerdown', userStop, { passive: true });
    reel.addEventListener('wheel', userStop, { passive: true });
    reel.addEventListener('touchstart', userStop, { passive: true });
    reel.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'PageDown' || e.key === 'PageUp') {
        e.preventDefault(); userStop();
        goTo(Math.max(0, Math.min(n - 1, idxNow() + (e.key === 'ArrowDown' || e.key === 'PageDown' ? 1 : -1))));
      }
    });
    let scrollTick = null;
    reel.addEventListener('scroll', () => {
      if (!programmatic && !stopped) ctl.stop(true);
      clearTimeout(scrollTick); scrollTick = setTimeout(paint, 60);
      paint();
    }, { passive: true });
    // Tap on a photo: top part goes back to the previous photo, bottom part advances (and stops auto-scroll).
    let tapX = 0, tapY = 0, tapTop = 0, tapOk = false;
    reel.addEventListener('pointerdown', e => { tapOk = e.isPrimary !== false; tapX = e.clientX; tapY = e.clientY; tapTop = card.scrollTop; }, { passive: true });
    reel.addEventListener('pointermove', e => { if (Math.abs(e.clientX - tapX) > 8 || Math.abs(e.clientY - tapY) > 8) tapOk = false; }, { passive: true });
    reel.addEventListener('pointercancel', () => { tapOk = false; }, { passive: true });
    reel.addEventListener('pointerup', e => {
      if (!tapOk || Math.abs(card.scrollTop - tapTop) > 2 || Math.abs(e.clientX - tapX) > 8 || Math.abs(e.clientY - tapY) > 8) return;
      tapOk = false;
      const r = reel.getBoundingClientRect();
      reel._tapPhoto(e.clientY < r.top + r.height / 2 ? -1 : 1);
    });
    reel._tapPhoto = dir => {
      ctl.stop(true);
      const i = idxNow();
      const next = i + dir;
      if (next >= 0 && next < n) { goTo(next); return; }
      // Past the last / first photo: carry on scrolling the whole card so the profile text comes into view.
      if (dir > 0 && card.scrollHeight > card.clientHeight) card.scrollBy({ top: Math.round(card.clientHeight * 0.6), behavior: reduceMotion ? 'auto' : 'smooth' });
      else if (dir < 0 && card.scrollTop > 0) card.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    };
    dots.forEach((d, k) => {
      d.addEventListener('pointerdown', e => e.stopPropagation());
      d.addEventListener('click', e => { e.stopPropagation(); ctl.stop(true); goTo(k); });
    });
    let chainY = null, chainFrom = 0, chainCard0 = 0, chainOn = false;
    reel.addEventListener('touchstart', e => {
      if (e.touches.length !== 1) { chainY = null; return; }
      chainY = e.touches[0].clientY; chainFrom = idxNow(); chainCard0 = card.scrollTop; chainOn = false;
    }, { passive: true });
    reel.addEventListener('touchmove', e => {
      if (chainY == null || e.touches.length !== 1) return;
      const dy = chainY - e.touches[0].clientY; // > 0: finger moved up, wants to go further down the profile
      const atEnd = reel.scrollTop >= reel.scrollHeight - reel.clientHeight - 2;
      const atStart = reel.scrollTop <= 2;
      if (!chainOn && ((dy > 6 && atEnd && card.scrollHeight > card.clientHeight) || (dy < -6 && atStart && card.scrollTop > 0))) chainOn = true;
      if (chainOn) {
        if (e.cancelable) e.preventDefault();
        card.scrollTop = chainCard0 + dy;
      }
    }, { passive: false });
    reel.addEventListener('touchend', () => { chainY = null; chainOn = false; }, { passive: true });
    // Start after the first pause, so the first photo is seen before anything moves.
    schedule();
    return ctl;
  }

  // Interests: neat clickable bubbles at the bottom of a profile card. Tap one to see who else shares it.
  function interestsHtml(c) {
    const list = Array.isArray(c.interests) ? c.interests : [];
    if (!list.length) return '';
    return '<div class="interests" aria-label="Interests"><div class="interests-title">Interests</div>' + list.map(t =>
      '<button type="button" class="interest" data-interest="' + esc(t) + '" aria-label="See people into ' + esc(t) + '">' + esc(t) + '</button>').join('') + '</div>';
  }
  const distanceText = p => p.distanceKm != null ? (p.distanceKm < 1 ? 'under 1' : p.distanceKm) + ' km away' : (p.sameCity ? 'same area' : '');

  // Interest sheet: everyone else with the same interest, nearest first.
  async function openInterestSheet(tag) {
    $$('.overlay.interestoverlay').forEach(o => o.remove());
    const o = document.createElement('div');
    o.className = 'overlay interestoverlay'; o.id = 'interestsheet';
    o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-labelledby', 'interesttitle');
    o.innerHTML = '<div class="previewsheet interestsheet">' +
      '<div class="previewhead"><h2 id="interesttitle">' + esc(tag) + '</h2><button type="button" class="previewclose" id="interestclose" aria-label="Close">×</button></div>' +
      '<p class="hint previewhint" id="interestsub">Finding people who share this interest…</p>' +
      '<div class="interestlist" id="interestlist"></div></div>';
    document.body.appendChild(o);
    const close = () => { o.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape' && !document.querySelector('.interestprofile')) close(); };
    document.addEventListener('keydown', onKey);
    o.addEventListener('click', e => { if (e.target === o) close(); });
    $('#interestclose', o).onclick = close;
    $('#interestclose', o).focus();
    let data;
    try { data = await api.interestProfiles(tag); }
    catch (e) { $('#interestsub', o).textContent = e.message || 'Could not load people with this interest.'; return; }
    if (!o.isConnected) return;
    const list = data.profiles || [];
    const title = data.tag || tag;
    $('#interesttitle', o).textContent = title + (list.length ? ' · ' + list.length + (list.length === 1 ? ' person' : ' people') : '');
    $('#interestsub', o).textContent = list.length ? 'People who share this interest, nearest first. Tap someone to see their profile.' : 'Nobody else has added this interest yet.';
    $('#interestlist', o).innerHTML = list.map((p, i) => {
      const d = distanceText(p);
      const bio = String(p.bio || '').replace(/\s+/g, ' ').trim();
      return '<button type="button" class="interestperson" data-i="' + i + '">' +
        '<img src="' + esc(photo(p)) + '" alt="Photo of ' + esc(p.displayName) + '">' +
        '<span class="ip-body"><span class="ip-name">' + esc(p.displayName) + (p.age ? ' <small>' + p.age + '</small>' : '') + (p.matched ? ' <span class="pill">Match</span>' : '') + '</span>' +
        '<span class="ip-meta">' + esc([p.city, d].filter(Boolean).join(' · ')) + '</span>' +
        (bio ? '<span class="ip-bio">' + esc(bio.length > 110 ? bio.slice(0, 107).trim() + '…' : bio) + '</span>' : '') + '</span></button>';
    }).join('');
    $$('.interestperson', o).forEach(b => b.onclick = () => openInterestProfile(list[Number(b.dataset.i)], o));
  }

  // Full profile card for someone from the interest sheet, with a quick action.
  function openInterestProfile(c, sheet) {
    const o = document.createElement('div');
    o.className = 'overlay previewoverlay interestprofile';
    o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true');
    const inDeck = deck.some(x => x.id === c.id);
    const action = c.matched && c.matchId
      ? '<button class="btn primary block" id="ipchat">Open chat with ' + esc(c.displayName) + '</button>'
      : '<div class="ipactions"><button class="btn ghost" id="ippass">Pass</button><button class="btn primary" id="iplike">Say hello ♥</button></div>' +
        (c.swiped ? '<p class="hint" style="text-align:center;margin:6px 0 0">You previously ' + (c.swiped === 'like' ? 'said hello to' : 'passed on') + ' ' + esc(c.displayName) + '.</p>' : '');
    o.innerHTML = '<div class="previewsheet">' +
      '<div class="previewhead"><h2>' + esc(c.displayName) + '</h2><button type="button" class="previewclose" id="ipclose" aria-label="Back to the list">×</button></div>' +
      '<div class="deck previewdeck">' + cardHtml(Object.assign({}, c), false, true) + '</div>' +
      '<div class="ipaction">' + action + '</div></div>';
    document.body.appendChild(o);
    const close = () => { o.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('keydown', onKey);
    o.addEventListener('click', e => { if (e.target === o) close(); });
    $('#ipclose', o).onclick = close;
    const card = $('.card', o);
    setupPhotoReel(card, { auto: true });
    const refreshDiscover = () => { if (view === 'discover' && inDeck) { deck = deck.filter(x => x.id !== c.id); drawDeck(); } };
    if ($('#ipchat', o)) $('#ipchat', o).onclick = () => { close(); if (sheet) sheet.remove(); go('chat', c.matchId); };
    const swipeFrom = async dir => {
      try {
        const r = await api.swipe(c.id, dir);
        c.swiped = dir;
        refreshDiscover();
        close();
        if (r.matched) { if (sheet) sheet.remove(); showMatch(r.match); }
        else toast(dir === 'like' ? 'You said hello to ' + c.displayName + '.' : 'Passed on ' + c.displayName + '.');
      } catch (e) { toast(e.message); }
    };
    if ($('#iplike', o)) $('#iplike', o).onclick = () => swipeFrom('like');
    if ($('#ippass', o)) $('#ippass', o).onclick = () => swipeFrom('pass');
    $('#ipclose', o).focus();
  }

  // Interest bubbles: tap opens the sheet. Stop pointer events so a tap on a Discover card never starts a swipe.
  document.addEventListener('pointerdown', e => { if (e.target.closest && e.target.closest('.interest')) e.stopPropagation(); }, true);
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('.interest[data-interest]');
    if (!b || b.closest('#interestpicker')) return;
    e.preventDefault(); e.stopPropagation();
    openInterestSheet(b.dataset.interest);
  }, true);
  function drawDeck() {
    stopAllPhotoReels();
    const wrap = $('#deckwrap');
    if (!wrap) return;
    const undoBtn = '<button class="round undo' + (canUndo ? '' : ' off') + '" id="btnundo" aria-label="Undo last swipe" title="Undo last swipe" aria-disabled="' + (!canUndo) + '"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg></button>';
    if (!deck.length) {
      wrap.innerHTML = '<div class="empty"><h2>That’s everyone for now</h2><p>You’ve seen all the people who fit your preferences. Widen them, or take another look at the people you passed.</p>' +
        '<button class="btn" id="resetpasses">Revisit people I passed</button> <button class="btn ghost" id="editprefs">Edit preferences</button></div>' +
        (canUndo ? '<div class="actions has-undo solo">' + undoBtn + '</div>' : '');
      $('#resetpasses').onclick = async () => { const r = await api.resetPasses(); toast(r.restored ? 'Brought back ' + r.restored + ' people.' : 'No passes to revisit.'); renderDiscover(); };
      $('#editprefs').onclick = () => go('prefs');
      if ($('#btnundo')) $('#btnundo').onclick = undoSwipe;
      return;
    }
    wrap.innerHTML = '<div class="deck" id="deck">' + (deck[1] ? cardHtml(deck[1], true) : '') + cardHtml(deck[0], false) + '</div>' +
      '<div class="actions has-undo">' + undoBtn + '<button class="round pass" id="btnpass" aria-label="Pass on ' + esc(deck[0].displayName) + '">✕</button>' +
      '<button class="round like" id="btnlike" aria-label="Like ' + esc(deck[0].displayName) + '">♥</button></div>' +
      '<p class="hint" style="text-align:center">Swipe left to pass, right to say hello. Or use the buttons.</p>';
    $('#btnpass').onclick = () => decide('pass');
    $('#btnlike').onclick = () => decide('like');
    $('#btnundo').onclick = undoSwipe;
    const flag = $('.reportflag', wrap);
    if (flag) {
      flag.addEventListener('pointerdown', e => e.stopPropagation());
      flag.onclick = e => { e.stopPropagation(); openReportModal({ userId: deck[0].id, name: deck[0].displayName, context: 'profile' }); };
    }
    attachSwipe($('#deck .card.top'));
    setupPhotoReel($('#deck .card.top'), { auto: true });
  }
  function attachSwipe(card) {
    if (!card) return;
    const c = deck[0];
    let sx = 0, sy = 0, dx = 0, dragging = false, moved = false, pid = null;
    let axis = null, touch = false, scrollTop0 = 0, captured = false;
    card.addEventListener('pointerdown', e => {
      // Direction is decided first: vertical gestures scroll the card (photo + profile text together) or the
      // photos, and never drag the card sideways. The pointer is only captured once a horizontal drag starts,
      // so native vertical scrolling is never blocked.
      axis = null; touch = e.pointerType !== 'mouse'; scrollTop0 = card.scrollTop; captured = false;
      dragging = true; moved = false; pid = e.pointerId; sx = e.clientX; sy = e.clientY; dx = 0;
      if (!touch) { try { card.setPointerCapture(pid); captured = true; } catch {} }
    });
    card.addEventListener('pointermove', e => {
      if (!dragging || e.pointerId !== pid) return;
      dx = e.clientX - sx; const dy = e.clientY - sy;
      if (!axis) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (Math.abs(dy) >= Math.abs(dx)) { axis = 'v'; dragging = false; dx = 0; card.classList.remove('dragging'); return; }
        axis = 'h';
        if (!captured) { try { card.setPointerCapture(pid); captured = true; } catch {} }
        card.classList.add('dragging');
      }
      if (Math.abs(dx) > 6) moved = true;
      card.style.transform = 'translate(' + dx + 'px,' + dy * 0.25 + 'px) rotate(' + dx / 18 + 'deg)';
      card.querySelector('.stamp-like').style.opacity = Math.max(0, Math.min(1, dx / 90));
      card.querySelector('.stamp-pass').style.opacity = Math.max(0, Math.min(1, -dx / 90));
    });
    const end = e => {
      if (pid != null && e.pointerId !== pid) return;
      const wasDrag = dragging && axis === 'h';
      const wasTap = dragging && !axis && Math.abs(e.clientX - sx) < 8 && Math.abs(e.clientY - sy) < 8 && Math.abs(card.scrollTop - scrollTop0) < 2;
      dragging = false; card.classList.remove('dragging');
      if (wasDrag) {
        if (dx > 90) decide('like'); else if (dx < -90) decide('pass');
        else { card.style.transform = ''; card.querySelector('.stamp-like').style.opacity = 0; card.querySelector('.stamp-pass').style.opacity = 0; }
      } else {
        dx = 0; card.style.transform = '';
        const like = card.querySelector('.stamp-like'), pass = card.querySelector('.stamp-pass');
        if (like) like.style.opacity = 0; if (pass) pass.style.opacity = 0;
      }
    };
    card.addEventListener('pointerup', end);
    card.addEventListener('pointercancel', end);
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
      canUndo = true;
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

  let undoing = false;
  async function undoSwipe() {
    if (undoing || deciding) return;
    if (!canUndo) { toast('Nothing to undo yet.'); return; }
    undoing = true;
    try {
      const r = await api.undoSwipe();
      canUndo = !!r.canUndo;
      if (r.profile) {
        deck = [r.profile].concat(deck.filter(c => c.id !== r.profile.id));
        drawDeck();
        const card = $('#deck .card.top');
        if (card) { card.classList.add('restored'); }
        toast((r.profile.displayName || 'Profile') + ' is back.' + (r.matchRemoved ? ' The match was undone too.' : ''));
      } else {
        toast('Swipe undone.');
        await renderDiscover();
      }
    } catch (e) {
      if (e.status === 404 || e.status === 409) canUndo = false;
      toast(e.message || 'Nothing to undo yet.');
      if (view === 'discover') drawDeck();
    }
    undoing = false;
  }

  // ---------- report modal (shared by Discover and chat) ----------
  const REPORT_REASONS = ['Fake profile / spam', 'Harassment / abusive', 'Inappropriate photos', 'Underage', 'Other'];
  function openReportModal({ userId, name, context = 'profile', matchId = null, onDone }) {
    $$('.overlay.reportoverlay').forEach(o => o.remove());
    const o = document.createElement('div');
    o.className = 'overlay reportoverlay'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-labelledby', 'reporttitle');
    o.innerHTML = '<form class="sheet" id="reportform">' +
      '<h2 id="reporttitle">Report ' + esc(name || 'this person') + '</h2>' +
      '<p class="hint">Tell the moderator what’s wrong. Reports are private: ' + esc(name || 'they') + ' won’t be told who reported them.</p>' +
      '<fieldset class="reasons"><legend>Reason</legend>' + REPORT_REASONS.map((r, i) => '<label class="reason"><input type="radio" name="reason" value="' + esc(r) + '"' + (i === 0 ? '' : '') + '> <span>' + esc(r) + '</span></label>').join('') + '</fieldset>' +
      '<label for="reportdetails">Anything else? (optional)</label><textarea id="reportdetails" maxlength="500" rows="3" placeholder="Add a note for the moderator"></textarea>' +
      '<div class="sheetbtns"><button class="btn ghost" type="button" id="reportcancel">Cancel</button><button class="btn primary" type="submit" id="reportsend">Send report</button></div>' +
      '<p class="error" id="reporterr" hidden></p></form>';
    document.body.appendChild(o);
    const close = () => { o.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    o.addEventListener('click', e => { if (e.target === o) close(); });
    $('#reportcancel', o).onclick = close;
    $('#reportform', o).onsubmit = async e => {
      e.preventDefault();
      const picked = $('input[name=reason]:checked', o);
      const errBox = $('#reporterr', o);
      if (!picked) { errBox.textContent = 'Please choose a reason.'; errBox.hidden = false; return; }
      const btn = $('#reportsend', o); btn.disabled = true;
      try {
        const body = { reported_user_id: userId, context, reason: picked.value, details: $('#reportdetails', o).value.trim() };
        if (matchId) body.match_id = matchId;
        await api.report(body);
        close();
        toast('Report sent to the moderator');
        if (onDone) onDone();
      } catch (err) { btn.disabled = false; errBox.textContent = err.message; errBox.hidden = false; }
    };
    const first = $('input[name=reason]', o); if (first) first.focus();
  }

  // Safe substring highlighting using DOM text nodes + <mark> (never innerHTML with user text).
  function highlightText(el, rawText, query) {
    const text = String(rawText || '');
    const q = String(query || '').trim();
    el.textContent = '';
    if (!q) { el.textContent = text; return []; }
    const lower = text.toLowerCase(), qLower = q.toLowerCase();
    const marks = [];
    let pos = 0, idx;
    while ((idx = lower.indexOf(qLower, pos)) !== -1) {
      if (idx > pos) el.appendChild(document.createTextNode(text.slice(pos, idx)));
      const mark = document.createElement('mark');
      mark.className = 'search-hit';
      mark.textContent = text.slice(idx, idx + q.length);
      el.appendChild(mark);
      marks.push(mark);
      pos = idx + q.length;
    }
    if (pos < text.length) el.appendChild(document.createTextNode(text.slice(pos)));
    return marks;
  }

  // ---------- matches ----------
  async function renderMatches() {
    shell(topBar() + '<h2 class="section-title">Matches</h2>' +
      '<div class="msearch" id="msearchbar" role="search" hidden>' +
      '<span class="msearch-icon" aria-hidden="true">🔍</span>' +
      '<label class="sr-only" for="msearchinput">Search matches and chats</label>' +
      '<input id="msearchinput" type="search" placeholder="Search matches &amp; chats…" autocomplete="off" spellcheck="false">' +
      '<button type="button" class="msearch-clear" id="msearchclear" aria-label="Clear search" hidden>×</button>' +
      '</div><div id="matchlist"><p class="hint">Loading…</p></div>', { nav: true });
    let data;
    try { data = await api.matches(); } catch (e) { toast(e.message); return; }
    const list = $('#matchlist');
    const searchBar = $('#msearchbar'), searchInput = $('#msearchinput'), searchClear = $('#msearchclear');
    let mod = null;
    try { mod = await api.modUnread(); } catch {}
    const modHtml = mod && mod.hasThread ? '<button class="thread modthread" id="modthread"><div class="modavatar" aria-hidden="true">🛡️</div><div class="t-body"><div class="t-name">Moderator / ' + esc(B.name) + ' Team' + (mod.unread ? ' <span class="pill">' + mod.unread + ' new</span>' : '') + '</div>' +
      '<div class="t-last">Messages from the ' + esc(B.name) + ' moderation team</div></div></button>' : '';
    const allMatches = data.matches || [];
    if (!allMatches.length) {
      if (modHtml) { list.innerHTML = modHtml; $('#modthread').onclick = () => go('modchat'); return; }
      list.innerHTML = '<div class="empty"><h2>No matches yet</h2><p>When you and someone both say hello, they’ll show up here.</p><button class="btn primary" id="godisc">Start looking</button></div>';
      $('#godisc').onclick = () => go('discover');
      return;
    }
    searchBar.hidden = false;

    const rowHtml = m => '<div class="mswipe" data-mid="' + m.id + '"><div class="mswipe-actions" aria-hidden="true">' +
      '<button type="button" class="mswipe-btn unmatch" data-unmatch="' + m.id + '" tabindex="-1">Unmatch</button>' +
      '<button type="button" class="mswipe-btn report" data-report="' + m.id + '" tabindex="-1">Report</button></div>' +
      '<div class="thread mswipe-row" role="button" tabindex="0" data-id="' + m.id + '"><img src="' + esc(photo(m.user)) + '" alt="" draggable="false"><div class="t-body"><div class="t-name"></div>' +
      '<div class="t-last"></div></div>' +
      '<button type="button" class="mswipe-more" data-more="' + m.id + '" aria-label="More options for ' + esc(m.user.displayName) + '" aria-expanded="false" title="Unmatch or report">⋯</button></div></div>';

    const drawList = (items, query, searching) => {
      const q = String(query || '').trim();
      if (!q) {
        const fresh = items.filter(m => !m.lastMessage);
        list.innerHTML = modHtml + (fresh.length ? '<div class="matchrow">' + fresh.map(m => '<button data-id="' + m.id + '"><img src="' + esc(photo(m.user)) + '" alt=""><div>' + esc(m.user.displayName) + '</div></button>').join('') + '</div>' : '') +
          items.map(rowHtml).join('') +
          (items.length ? '<p class="hint mswipe-hint">Swipe a match to the right to unmatch or report.</p>' : '');
        items.forEach(m => {
          const w = list.querySelector('.mswipe[data-mid="' + m.id + '"]');
          if (!w) return;
          $('.t-name', w).textContent = m.user.displayName;
          $('.t-last', w).textContent = m.lastMessage ? (m.lastMessage.mine ? 'You: ' : '') + m.lastMessage.body : 'Say hello 👋';
        });
        $$('.matchrow [data-id]', list).forEach(b => b.onclick = () => go('chat', Number(b.dataset.id)));
        if ($('#modthread')) $('#modthread').onclick = () => go('modchat');
        wireMatchSwipes(list, items, '');
        return;
      }
      if (!items.length) {
        if (searching) {
          list.innerHTML = '<p class="hint msearch-status">Searching matches &amp; messages…</p>';
          return;
        }
        list.innerHTML = '<div class="empty msearch-empty"><p></p></div>';
        const p = $('.msearch-empty p', list);
        p.appendChild(document.createTextNode('No matches or messages for “'));
        const st = document.createElement('strong');
        st.textContent = q;
        p.appendChild(st);
        p.appendChild(document.createTextNode('”.'));
        return;
      }
      list.innerHTML = items.map(rowHtml).join('');
      items.forEach(m => {
        const w = list.querySelector('.mswipe[data-mid="' + m.id + '"]');
        if (!w) return;
        highlightText($('.t-name', w), m.user.displayName, q);
        const lastEl = $('.t-last', w);
        lastEl.textContent = '';
        if (m.matchedMessage) {
          lastEl.classList.add('t-snippet');
          lastEl.appendChild(document.createTextNode('💬 ' + (m.matchedMessage.mine ? 'You: ' : '')));
          const sp = document.createElement('span');
          highlightText(sp, m.matchedMessage.snippet || m.matchedMessage.body, q);
          lastEl.appendChild(sp);
          if (m.matchedMessage.count > 1) {
            const c = document.createElement('span');
            c.className = 't-hitcount';
            c.textContent = ' (' + m.matchedMessage.count + ')';
            lastEl.appendChild(c);
          }
        } else if (m.matchedFields && m.matchedFields.includes('location') && !m.matchedFields.includes('name') && m.user.city) {
          lastEl.appendChild(document.createTextNode('📍 '));
          const sp = document.createElement('span');
          highlightText(sp, m.user.city, q);
          lastEl.appendChild(sp);
        } else if (m.lastMessage) {
          if (m.lastMessage.mine) lastEl.appendChild(document.createTextNode('You: '));
          const sp = document.createElement('span');
          highlightText(sp, m.lastMessage.body, q);
          lastEl.appendChild(sp);
        } else {
          lastEl.textContent = 'Say hello 👋';
        }
      });
      wireMatchSwipes(list, items, q);
    };

    const clientFilter = q => {
      const qLower = q.toLowerCase();
      const hits = [];
      for (const m of allMatches) {
        const u = m.user || {};
        const matchedFields = [];
        if (String(u.displayName || '').toLowerCase().includes(qLower)) matchedFields.push('name');
        if (String(u.city || '').toLowerCase().includes(qLower)) matchedFields.push('location');
        if (String(u.bio || '').toLowerCase().includes(qLower)) matchedFields.push('bio');
        if ((u.interests || []).some(t => String(t).toLowerCase().includes(qLower))) matchedFields.push('interests');
        const lm = m.lastMessage;
        const msgHit = lm && String(lm.body || '').toLowerCase().includes(qLower);
        if (!matchedFields.length && !msgHit) continue;
        hits.push(Object.assign({}, m, {
          matchedFields,
          matchedMessage: msgHit ? { id: lm.id, body: lm.body, snippet: lm.body, mine: lm.mine, createdAt: lm.createdAt, count: 1 } : null,
        }));
      }
      return hits;
    };

    drawList(allMatches, '', false);

    let searchTimer = null, searchSeq = 0;
    const runSearch = () => {
      const q = searchInput.value.trim();
      searchClear.hidden = !searchInput.value.length;
      clearTimeout(searchTimer);
      const seq = ++searchSeq;
      if (!q) { drawList(allMatches, '', false); return; }
      const instant = clientFilter(q);
      drawList(instant, q, !instant.length);
      searchTimer = setTimeout(async () => {
        try {
          const res = await api.searchMatches(q);
          if (seq !== searchSeq || view !== 'matches') return;
          drawList(res.matches || [], q, false);
        } catch {
          if (seq !== searchSeq || view !== 'matches') return;
          drawList(instant, q, false);
        }
      }, 150);
    };
    searchInput.addEventListener('input', runSearch);
    searchInput.addEventListener('keydown', e => {
      if (e.key === 'Escape' && searchInput.value) {
        e.preventDefault();
        searchInput.value = '';
        runSearch();
      }
    });
    searchClear.onclick = () => {
      searchInput.value = '';
      runSearch();
      searchInput.focus();
    };
  }

  // ---------- swipe right on a match row: Unmatch / Report ----------
  const MSWIPE_W = 176;
  function closeMatchSwipes(except) {
    $$('.mswipe.open').forEach(w => { if (w !== except) setMatchSwipe(w, false); });
  }
  function setMatchSwipe(w, open) {
    w.classList.toggle('open', open);
    const row = $('.mswipe-row', w); row.style.transform = open ? 'translateX(' + MSWIPE_W + 'px)' : '';
    const acts = $('.mswipe-actions', w); acts.setAttribute('aria-hidden', open ? 'false' : 'true');
    $$('.mswipe-btn', w).forEach(b => { b.tabIndex = open ? 0 : -1; });
    const more = $('.mswipe-more', w); if (more) more.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  function wireMatchSwipes(list, matches, searchQuery = '') {
    const byId = new Map(matches.map(m => [Number(m.id), m]));
    const openMatchChat = id => {
      const m = byId.get(id);
      if (searchQuery && m && m.matchedMessage) {
        go('chat', id, { search: searchQuery, messageId: m.matchedMessage.id });
      } else {
        go('chat', id);
      }
    };
    $$('.mswipe', list).forEach(w => {
      const row = $('.mswipe-row', w);
      const id = Number(w.dataset.mid);
      let st = null, suppressClick = false;
      row.addEventListener('pointerdown', e => {
        if (e.button !== undefined && e.button !== 0) return;
        if (e.target.closest('.mswipe-more')) return;
        closeMatchSwipes(w);
        st = { id: e.pointerId, x0: e.clientX, y0: e.clientY, base: w.classList.contains('open') ? MSWIPE_W : 0, dx: 0, lock: null };
        try { row.setPointerCapture(e.pointerId); } catch {}
      });
      row.addEventListener('pointermove', e => {
        if (!st || e.pointerId !== st.id) return;
        const dx = e.clientX - st.x0, dy = e.clientY - st.y0;
        if (!st.lock && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
          st.lock = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'h' : 'v';
          if (st.lock === 'h') row.classList.add('dragging');
        }
        if (st.lock !== 'h') return;
        st.dx = dx;
        const x = Math.max(0, Math.min(MSWIPE_W + 24, st.base + dx));
        row.style.transform = 'translateX(' + x + 'px)';
      });
      const end = e => {
        if (!st || (e.pointerId !== undefined && e.pointerId !== st.id)) return;
        const wasH = st.lock === 'h';
        row.classList.remove('dragging');
        if (wasH) {
          const x = Math.max(0, st.base + st.dx);
          setMatchSwipe(w, x > MSWIPE_W * 0.45);
          suppressClick = true; setTimeout(() => { suppressClick = false; }, 350);
        }
        st = null;
      };
      row.addEventListener('pointerup', end);
      row.addEventListener('pointercancel', end);
      row.addEventListener('click', e => {
        if (suppressClick) { e.preventDefault(); e.stopPropagation(); return; }
        if (e.target.closest('.mswipe-more')) return;
        if (w.classList.contains('open')) { setMatchSwipe(w, false); return; }
        if ($('.mswipe.open', list)) { closeMatchSwipes(); return; }
        openMatchChat(id);
      });
      row.addEventListener('keydown', e => {
        if (e.target !== row) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openMatchChat(id); }
        if (e.key === 'ArrowRight') { e.preventDefault(); closeMatchSwipes(w); setMatchSwipe(w, true); }
        if (e.key === 'Escape') setMatchSwipe(w, false);
      });
      $('.mswipe-more', w).onclick = e => {
        e.stopPropagation();
        const open = !w.classList.contains('open');
        closeMatchSwipes(w); setMatchSwipe(w, open);
      };
      $('.mswipe-btn.unmatch', w).onclick = e => { e.stopPropagation(); confirmUnmatch(id, byId.get(id)); };
      $('.mswipe-btn.report', w).onclick = e => {
        e.stopPropagation();
        const m = byId.get(id); if (!m) return;
        setMatchSwipe(w, false);
        openReportModal({ userId: m.user.id, name: m.user.displayName, context: 'chat', matchId: id });
      };
    });
    if (!wireMatchSwipes.docWired) {
      wireMatchSwipes.docWired = true;
      document.addEventListener('pointerdown', e => { if (!e.target.closest || !e.target.closest('.mswipe')) closeMatchSwipes(); }, true);
    }
  }

  function confirmUnmatch(id, m) {
    $$('.overlay.unmatchoverlay').forEach(o => o.remove());
    const name = m && m.user ? m.user.displayName : 'this person';
    const o = document.createElement('div');
    o.className = 'overlay unmatchoverlay'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-labelledby', 'unmatchtitle');
    o.innerHTML = '<div class="sheet"><h2 id="unmatchtitle">Are you sure?</h2>' +
      '<p class="hint">Unmatch with ' + esc(name) + '? They’ll disappear from your matches, and you won’t be able to message each other. You can undo this for a few minutes.</p>' +
      '<div class="sheetbtns"><button class="btn ghost" type="button" id="unmatchcancel">Cancel</button><button class="btn danger" type="button" id="unmatchyes">Yes, unmatch</button></div>' +
      '<p class="error" id="unmatcherr" hidden></p></div>';
    document.body.appendChild(o);
    const close = () => { o.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    o.addEventListener('click', e => { if (e.target === o) close(); });
    $('#unmatchcancel', o).onclick = close;
    $('#unmatchyes', o).onclick = async () => {
      const btn = $('#unmatchyes', o); btn.disabled = true;
      try {
        await api.unmatch(id);
        close(); closeMatchSwipes();
        if (view === 'matches') await renderMatches();
        showUndoToast('Unmatched with ' + name, id, name);
      } catch (err) { btn.disabled = false; const eb = $('#unmatcherr', o); eb.textContent = err.message; eb.hidden = false; }
    };
    $('#unmatchcancel', o).focus();
  }

  let undoToastT;
  function hideUndoToast() { const t = document.getElementById('undotoast'); if (t) t.classList.remove('show'); clearTimeout(undoToastT); }
  function showUndoToast(msg, matchId, name) {
    let t = document.getElementById('undotoast');
    if (!t) {
      t = document.createElement('div'); t.id = 'undotoast'; t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite');
      document.body.appendChild(t);
    }
    t.innerHTML = '<span class="undo-msg"></span><button type="button" class="undo-btn" id="undotoastbtn">Undo</button>';
    $('.undo-msg', t).textContent = msg;
    t.classList.add('show');
    clearTimeout(undoToastT);
    undoToastT = setTimeout(() => t.classList.remove('show'), 10000);
    $('#undotoastbtn', t).onclick = async () => {
      const b = $('#undotoastbtn', t); b.disabled = true;
      try {
        await api.restoreMatch(matchId);
        hideUndoToast();
        if (view === 'matches') await renderMatches();
        toast((name || 'Your match') + ' is back in your matches.');
      } catch (e) { b.disabled = false; toast(e.message); }
    };
  }

  // ---------- chat ----------
  async function renderChat(id, opts = {}) {
    shell(topBar() + '<div class="chat-head has-search"><div class="chat-head-top"><button class="iconbtn" id="backmatches" aria-label="Back to matches">‹</button><img id="chatavatar" src="icons/icon.svg" alt=""><div class="nm" id="chatname"></div><span class="pill demopill" id="demochatpill" title="This is a demo profile that replies automatically" hidden>Demo chat</span>' +
      '<div class="chatmenu-wrap"><button class="iconbtn menubtn" id="chatmenu" type="button" aria-label="Chat options" aria-haspopup="menu" aria-expanded="false">⋮</button>' +
      '<div class="chatmenu" id="chatmenuopts" role="menu" hidden><button type="button" role="menuitem" id="chatreport">⚑ Report</button><button type="button" role="menuitem" class="danger" id="chatblock">⊘ Block</button></div></div></div>' +
      '<div class="chat-search" id="chatsearchbar" role="search">' +
      '<span class="csearch-icon" aria-hidden="true">🔍</span>' +
      '<label class="sr-only" for="chatsearchinput">Search in this chat</label>' +
      '<input id="chatsearchinput" type="search" placeholder="Search in chat…" autocomplete="off" spellcheck="false">' +
      '<span class="csearch-count" id="chatsearchcount" aria-live="polite" hidden></span>' +
      '<button type="button" class="csearch-nav" id="chatsearchprev" aria-label="Previous match" title="Previous match (Shift+Enter)" hidden>↑</button>' +
      '<button type="button" class="csearch-nav" id="chatsearchnext" aria-label="Next match" title="Next match (Enter)" hidden>↓</button>' +
      '<button type="button" class="csearch-clear" id="chatsearchclear" aria-label="Clear chat search" hidden>×</button>' +
      '</div></div><div class="msgs" id="msgs"></div>' +
      '<div class="typing" id="typing" hidden aria-live="polite"><span></span><span></span><span></span><em id="typingname">typing…</em></div>' +
      '<div class="chatphoto-preview" id="chatphotopreview" hidden><img id="chatphotothumb" alt="Photo to send"><span class="cpp-text">Photo ready<small>Disappears after 24 hours to save space</small></span><button type="button" class="iconbtn" id="chatphotoclear" aria-label="Remove photo">✕</button></div>' +
      '<form class="composer" id="composer"><button type="button" class="iconbtn photobtn" id="chatphoto" aria-label="Send a photo" title="Send a photo">📷</button><input type="file" id="chatphotofile" accept="image/*" hidden>' +
      '<label class="sr-only" for="msginput">Message</label><input id="msginput" type="text" maxlength="2000" placeholder="Write something human…" autocomplete="off"><button class="btn primary" type="submit">Send</button></form>');
    $('.main').classList.add('chat-main');
    $('.main').style.paddingBottom = '90px';
    $('#backmatches').onclick = () => go('matches');
    let chatUser = null;
    const menuBtn = $('#chatmenu'), menu = $('#chatmenuopts');
    const closeMenu = () => { menu.hidden = true; menuBtn.setAttribute('aria-expanded', 'false'); };
    menuBtn.onclick = e => { e.stopPropagation(); const open = menu.hidden; menu.hidden = !open; menuBtn.setAttribute('aria-expanded', String(open)); if (open) $('#chatreport').focus(); };
    const onDocClick = e => { if (!menu.isConnected) { document.removeEventListener('click', onDocClick); return; } if (!e.target.closest('.chatmenu-wrap')) closeMenu(); };
    document.addEventListener('click', onDocClick);
    $('#chatreport').onclick = () => {
      closeMenu();
      if (!chatUser) return;
      openReportModal({ userId: chatUser.id, name: chatUser.displayName, context: 'chat', matchId: Number(id) });
    };
    $('#chatblock').onclick = async () => {
      closeMenu();
      if (!chatUser) return;
      if (!confirm('Block ' + chatUser.displayName + '? This removes your match and chat, and you won’t see each other on Discover again.')) return;
      try { await api.block(chatUser.id); toast('Blocked ' + chatUser.displayName + '.'); go('matches'); } catch (e) { toast(e.message); }
    };
    let lastId = 0;
    const seen = new Set();
    const safePhotoSrc = src => typeof src === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(src) ? src : '';
    const goneHtml = '<div class="photogone">Photo disappeared after 24 hours</div>';
    const photoHtml = m => {
      if (m.image_data) {
        const src = safePhotoSrc(m.image_data);
        if (src) return '<button type="button" class="chatphoto" data-copyphoto data-expires="' + esc(m.image_expires_at || '') + '" aria-label="Copy photo" title="Tap to copy"><img src="' + src + '" alt="Chat photo" loading="lazy"></button>' +
          '<div class="photonote">Disappears after 24 hours to save space · Tap to copy</div>';
      }
      if (m.image_expired || m.hasPhoto) return goneHtml;
      return '';
    };
    // In-chat search state & safe DOM highlighting
    const cSearchInput = $('#chatsearchinput'), cSearchCount = $('#chatsearchcount'),
      cSearchPrev = $('#chatsearchprev'), cSearchNext = $('#chatsearchnext'), cSearchClear = $('#chatsearchclear');
    let chatHits = [], chatHitIdx = -1;
    const focusChatHit = (idx, scroll) => {
      chatHits.forEach(h => { h.classList.remove('active'); const p = h.closest('.msg'); if (p) p.classList.remove('msg-match-active'); });
      if (!chatHits.length) { chatHitIdx = -1; return; }
      chatHitIdx = ((idx % chatHits.length) + chatHits.length) % chatHits.length;
      const cur = chatHits[chatHitIdx];
      cur.classList.add('active');
      const bubble = cur.closest('.msg');
      if (bubble) bubble.classList.add('msg-match-active');
      cSearchCount.textContent = (chatHitIdx + 1) + ' / ' + chatHits.length;
      if (scroll) cur.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
    const applyChatSearch = ({ scroll = true, preferMessageId = null } = {}) => {
      const box = $('#msgs'); if (!box || !cSearchInput) return;
      const q = cSearchInput.value.trim();
      cSearchClear.hidden = !cSearchInput.value.length;
      chatHits = [];
      $$('.msg', box).forEach(mEl => mEl.classList.remove('msg-match', 'msg-match-active'));
      $$('.msgtext', box).forEach(tEl => {
        const raw = tEl.dataset.raw !== undefined ? tEl.dataset.raw : tEl.textContent;
        tEl.dataset.raw = raw;
        const marks = highlightText(tEl, raw, q);
        if (marks.length) {
          const mEl = tEl.closest('.msg');
          if (mEl) mEl.classList.add('msg-match');
          chatHits.push(...marks);
        }
      });
      if (!q) {
        chatHitIdx = -1;
        cSearchCount.hidden = true; cSearchCount.textContent = '';
        cSearchPrev.hidden = true; cSearchNext.hidden = true;
        return;
      }
      cSearchCount.hidden = false;
      if (!chatHits.length) {
        chatHitIdx = -1;
        cSearchCount.textContent = '0 matches';
        cSearchPrev.hidden = true; cSearchNext.hidden = true;
        return;
      }
      cSearchPrev.hidden = false; cSearchNext.hidden = false;
      let targetIdx = 0;
      if (preferMessageId) {
        const found = chatHits.findIndex(h => { const b = h.closest('.msg'); return b && Number(b.dataset.mid) === Number(preferMessageId); });
        if (found >= 0) targetIdx = found;
      } else if (!scroll && chatHitIdx >= 0) {
        targetIdx = Math.min(chatHitIdx, chatHits.length - 1);
      }
      focusChatHit(targetIdx, scroll);
    };
    cSearchInput.addEventListener('input', () => applyChatSearch({ scroll: true }));
    cSearchInput.addEventListener('keydown', e => {
      if (e.key === 'Enter' && chatHits.length) {
        e.preventDefault();
        focusChatHit(e.shiftKey ? chatHitIdx - 1 : chatHitIdx + 1, true);
      } else if (e.key === 'Escape' && cSearchInput.value) {
        e.preventDefault();
        cSearchInput.value = '';
        applyChatSearch({ scroll: false });
      }
    });
    cSearchPrev.onclick = () => { if (chatHits.length) focusChatHit(chatHitIdx - 1, true); };
    cSearchNext.onclick = () => { if (chatHits.length) focusChatHit(chatHitIdx + 1, true); };
    cSearchClear.onclick = () => { cSearchInput.value = ''; applyChatSearch({ scroll: false }); cSearchInput.focus(); };

    const append = (msgs, { forceScroll = false } = {}) => {
      const box = $('#msgs'); if (!box) return;
      let added = false;
      for (const m of msgs) {
        if (seen.has(m.id)) continue;
        seen.add(m.id); lastId = Math.max(lastId, m.id); added = true;
        const el = document.createElement('div');
        el.className = 'msg ' + (m.mine ? 'mine' : 'them') + (m.image_data || m.image_expired || m.hasPhoto ? ' hasphoto' : '');
        el.dataset.mid = m.id;
        el.innerHTML = photoHtml(m) + (m.body ? '<div class="msgtext"></div>' : '') + '<time>' + esc(timeLabel(m.createdAt)) + '</time>';
        if (m.body) {
          const tEl = $('.msgtext', el);
          tEl.dataset.raw = m.body;
          tEl.textContent = m.body;
        }
        box.appendChild(el);
      }
      if (added) {
        if (cSearchInput && cSearchInput.value.trim()) applyChatSearch({ scroll: false });
        if (forceScroll || !(cSearchInput && cSearchInput.value.trim())) window.scrollTo(0, document.body.scrollHeight);
      }
    };
    // Swap photos that have passed their 24 hours for the muted "disappeared" placeholder.
    const markGone = el => {
      const btn = el && el.querySelector('.chatphoto'); if (!btn) return;
      const note = el.querySelector('.photonote'); if (note) note.remove();
      const gone = document.createElement('div'); gone.className = 'photogone'; gone.textContent = 'Photo disappeared after 24 hours';
      btn.replaceWith(gone);
    };
    const applyPhotoStates = states => {
      const box = $('#msgs'); if (!box) return;
      const t = Date.now();
      for (const s of states || []) if (s.expired) markGone(box.querySelector('.msg[data-mid="' + Number(s.id) + '"]'));
      $$('.chatphoto[data-expires]', box).forEach(b => { const exp = Date.parse(b.dataset.expires); if (exp && exp <= t) markGone(b.closest('.msg')); });
    };
    // Tap a chat photo to copy it (as PNG, for the widest clipboard support).
    const pngBlobFrom = src => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
        c.getContext('2d').drawImage(img, 0, 0);
        c.toBlob(b => b ? resolve(b) : reject(new Error('Could not convert photo.')), 'image/png');
      };
      img.onerror = () => reject(new Error('Could not read photo.'));
      img.src = src;
    });
    async function copyChatPhoto(btn) {
      const img = btn.querySelector('img'); const src = img && img.src;
      if (!src) return;
      try {
        if (!navigator.clipboard || !navigator.clipboard.write || typeof ClipboardItem === 'undefined') throw new Error('unsupported');
        const blobP = pngBlobFrom(src);
        try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blobP })]); }
        catch { await navigator.clipboard.write([new ClipboardItem({ 'image/png': await blobP })]); }
        toast('Copied photo!');
      } catch {
        // Fallback: download the photo (or open it in a new tab) so it can still be saved or shared.
        try {
          const a = document.createElement('a');
          if ('download' in a) { a.href = src; a.download = 'fumble-photo.jpg'; document.body.appendChild(a); a.click(); a.remove(); toast('Copying isn’t supported here, so the photo was downloaded instead.'); }
          else { window.open(src, '_blank', 'noopener'); toast('Copying isn’t supported here. Long-press the photo to save it.'); }
        } catch { toast('Couldn’t copy the photo on this browser.'); }
      }
    }
    $('#msgs').addEventListener('click', e => { const btn = e.target.closest('[data-copyphoto]'); if (btn) copyChatPhoto(btn); });
    let typingUntil = 0, demoChat = false;
    const setTyping = () => {
      const t = $('#typing'); if (!t) return;
      const show = Date.now() < typingUntil;
      if (t.hidden === !show) return;
      t.hidden = !show;
      if (show) { $('#typingname').textContent = (chatUser ? chatUser.displayName : 'They') + ' is typing…'; window.scrollTo(0, document.body.scrollHeight); }
    };
    const load = async first => {
      try {
        const r = await api.messages(id, first ? 0 : lastId);
        if (first) { chatUser = r.match.user; $('#chatname').textContent = r.match.user.displayName; $('#chatavatar').src = photo(r.match.user); }
        demoChat = !!r.match.demoChat;
        const pill = $('#demochatpill'); if (pill) pill.hidden = !demoChat;
        if ((r.messages || []).some(m => !m.mine)) typingUntil = 0;
        append(r.messages);
        setTyping();
        applyPhotoStates(r.photoStates);
        if (!$('#msgs').children.length && first) $('#msgs').innerHTML = '<p class="hint" style="text-align:center">You’re matched! Someone has to go first…</p>';
      } catch (e) { if (e.status === 404) { toast('Match not found.'); go('matches'); } }
    };
    // Bind the composer before loading messages, so pressing Send on a slow connection
    // can never fall through to a native form submit (which would reload the page).
    // Photo attach: pick -> compress client-side (<=800 px, <=120 KB, EXIF stripped) -> preview -> Send.
    let pendingPhoto = null;
    const showPreview = () => {
      const pv = $('#chatphotopreview'); if (!pv) return;
      pv.hidden = !pendingPhoto;
      if (pendingPhoto) $('#chatphotothumb').src = pendingPhoto;
      const main = $('.main'); if (main) main.classList.toggle('has-photo-preview', !!pendingPhoto);
    };
    const blobToDataUrl = blob => new Promise((resolve, reject) => { const fr = new FileReader(); fr.onload = () => resolve(fr.result); fr.onerror = () => reject(new Error('Could not read that photo.')); fr.readAsDataURL(blob); });
    $('#chatphoto').onclick = () => $('#chatphotofile').click();
    $('#chatphotofile').onchange = async e => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      if (file.type && !/^image\//.test(file.type)) { toast('Please choose a photo (JPEG, PNG or WebP).'); return; }
      const btn = $('#chatphoto'); btn.disabled = true;
      try {
        const small = await window.FumbleImage.compressPhoto(file);
        pendingPhoto = await blobToDataUrl(small);
        showPreview();
        $('#msginput').focus();
      } catch (err) { toast(err.message || 'That photo could not be read.'); }
      finally { btn.disabled = false; }
    };
    $('#chatphotoclear').onclick = () => { pendingPhoto = null; showPreview(); };
    let sending = false;
    $('#composer').onsubmit = async e => {
      e.preventDefault();
      if (sending) return;
      const input = $('#msginput'); const body = input.value.trim();
      const image = pendingPhoto;
      if (!body && !image) return;
      sending = true;
      input.value = '';
      try {
        const r = await api.sendMessage(id, body, image || undefined);
        const hint = $('#msgs .hint'); if (hint) hint.remove();
        append([r.message], { forceScroll: true });
        if (r.demoTyping) { typingUntil = Date.now() + 9000; setTyping(); }
        if (image && pendingPhoto === image) { pendingPhoto = null; showPreview(); }
      } catch (err) { toast(err.message); input.value = body; }
      finally { sending = false; }
    };
    await load(true);
    if (opts && opts.search) {
      cSearchInput.value = String(opts.search);
      applyChatSearch({ scroll: true, preferMessageId: opts.messageId || null });
    }
    pollTimer = setInterval(() => { if (view === 'chat') load(false); }, 2500);
  }

  // ---------- view profile (preview your own card as others see it on Discover) ----------
  async function openProfilePreview() {
    // Refresh so the preview shows the saved profile, exactly as others see it.
    try { const r = await api.me(); if (r && r.user) me = r.user; } catch {}
    $$('.overlay.previewoverlay').forEach(o => o.remove());
    const c = Object.assign({}, me, { photos: me.photos || [], distanceKm: null });
    const o = document.createElement('div');
    o.className = 'overlay previewoverlay'; o.id = 'profilepreview';
    o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-labelledby', 'previewtitle');
    o.innerHTML = '<div class="previewsheet">' +
      '<div class="previewhead"><h2 id="previewtitle">Your profile</h2><button type="button" class="previewclose" id="previewclose" aria-label="Close preview">×</button></div>' +
      '<p class="hint previewhint">This is how other people see you on Discover.</p>' +
      '<div class="deck previewdeck">' + cardHtml(c, false, true) + '</div>' +
      (c.photos.length ? '' : '<p class="hint" style="text-align:center">Add a photo so people can see you.</p>') +
      '</div>';
    document.body.appendChild(o);
    const close = () => { o.remove(); document.removeEventListener('keydown', onKey); const b = $('#viewprofile'); if (b) b.focus(); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    o.addEventListener('click', e => { if (e.target === o) close(); });
    $('#previewclose', o).onclick = close;
    const card = $('.card', o);
    setupPhotoReel(card, { auto: true });
$('#previewclose', o).focus();
  }

  // ---------- zoom & crop (new uploads and re-framing existing photos) ----------
  const CROP_RATIO = 3 / 4; // vertical portrait 3:4, the same format as the profile setup photo tiles and profile cards
  // Opens the crop editor for a File/Blob. Resolves with the cropped JPEG File, or null if cancelled.
  function openCropModal(file, { title = 'Zoom & crop', saveLabel = 'Save photo' } = {}) {
    return new Promise(async resolve => {
      let loaded;
      try { loaded = await window.FumbleImage.loadForCrop(file); }
      catch (e) { toast(e.message); return resolve(null); }
      $$('.overlay.cropoverlay').forEach(x => x.remove());
      const o = document.createElement('div');
      o.className = 'overlay cropoverlay'; o.id = 'cropmodal';
      o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-labelledby', 'croptitle');
      o.innerHTML = '<div class="cropsheet">' +
        '<div class="previewhead"><h2 id="croptitle">' + esc(title) + '</h2><button type="button" class="previewclose" id="cropclose" aria-label="Cancel crop">×</button></div>' +
        '<p class="hint">Drag to move, and use the slider to zoom.</p>' +
        '<div class="cropframe" id="cropframe"><canvas id="cropcanvas" aria-label="Crop preview"></canvas><div class="cropgrid" aria-hidden="true"></div></div>' +
        '<div class="cropzoom"><span aria-hidden="true">−</span><input type="range" id="cropzoom" min="1" max="3" step="0.01" value="1" aria-label="Zoom"><span aria-hidden="true">+</span><output id="cropzoomval" for="cropzoom">1×</output></div>' +
        '<div class="sheetbtns"><button class="btn ghost" type="button" id="cropcancel">Cancel</button><button class="btn primary" type="button" id="cropsave">' + esc(saveLabel) + '</button></div>' +
        '</div>';
      document.body.appendChild(o);
      const frame = $('#cropframe', o), canvas = $('#cropcanvas', o), slider = $('#cropzoom', o);
      const iw = loaded.width, ih = loaded.height;
      let fw = 0, fh = 0, zoom = 1, px = 0, py = 0; // px/py: pan offset of image centre from frame centre (CSS px)
      const base = () => Math.max(fw / iw, fh / ih);
      const clamp = () => {
        const s = base() * zoom;
        const mx = Math.max(0, (iw * s - fw) / 2), my = Math.max(0, (ih * s - fh) / 2);
        px = Math.min(mx, Math.max(-mx, px)); py = Math.min(my, Math.max(-my, py));
      };
      const draw = () => {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        if (canvas.width !== Math.round(fw * dpr) || canvas.height !== Math.round(fh * dpr)) { canvas.width = Math.round(fw * dpr); canvas.height = Math.round(fh * dpr); }
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, fw, fh);
        const s = base() * zoom;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(loaded.src, (fw - iw * s) / 2 + px, (fh - ih * s) / 2 + py, iw * s, ih * s);
      };
      const layout = () => {
        const w = frame.clientWidth; if (!w) return;
        fw = w; fh = Math.round(w / CROP_RATIO);
        frame.style.height = fh + 'px';
        clamp(); draw();
      };
      // Source rectangle currently inside the frame.
      const rect = () => {
        const s = base() * zoom;
        const left = (fw - iw * s) / 2 + px, top = (fh - ih * s) / 2 + py;
        const sw = fw / s, sh = fh / s;
        return { sx: Math.max(0, -left / s), sy: Math.max(0, -top / s), sw: Math.min(iw, sw), sh: Math.min(ih, sh) };
      };
      // Drag to pan (mouse, touch and pen via pointer events).
      const pointers = new Map();
      let last = null, pinchD = 0;
      frame.addEventListener('pointerdown', e => {
        frame.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size === 1) last = { x: e.clientX, y: e.clientY };
        if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinchD = Math.hypot(a.x - b.x, a.y - b.y); }
        frame.classList.add('dragging');
      });
      frame.addEventListener('pointermove', e => {
        if (!pointers.has(e.pointerId)) return;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size >= 2) {
          const [a, b] = [...pointers.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (pinchD > 0) setZoom(zoom * d / pinchD);
          pinchD = d;
          return;
        }
        if (!last) return;
        px += e.clientX - last.x; py += e.clientY - last.y;
        last = { x: e.clientX, y: e.clientY };
        clamp(); draw();
      });
      const up = e => {
        pointers.delete(e.pointerId);
        if (pointers.size === 1) { const [p] = [...pointers.values()]; last = { x: p.x, y: p.y }; }
        if (!pointers.size) { last = null; frame.classList.remove('dragging'); }
        pinchD = 0;
      };
      frame.addEventListener('pointerup', up);
      frame.addEventListener('pointercancel', up);
      function setZoom(z) {
        const next = Math.min(3, Math.max(1, z));
        // Keep the centre of the frame fixed while zooming.
        const k = next / zoom; px *= k; py *= k;
        zoom = next;
        slider.value = String(zoom);
        $('#cropzoomval', o).textContent = (Math.round(zoom * 10) / 10) + '×';
        clamp(); draw();
      }
      slider.oninput = () => setZoom(Number(slider.value));
      frame.addEventListener('wheel', e => { e.preventDefault(); setZoom(zoom * (e.deltaY < 0 ? 1.06 : 0.94)); }, { passive: false });
      const finish = val => { o.remove(); document.removeEventListener('keydown', onKey); window.removeEventListener('resize', layout); loaded.release(); resolve(val); };
      const onKey = e => { if (e.key === 'Escape') finish(null); };
      document.addEventListener('keydown', onKey);
      $('#cropclose', o).onclick = () => finish(null);
      $('#cropcancel', o).onclick = () => finish(null);
      $('#cropsave', o).onclick = async () => {
        const btn = $('#cropsave', o); btn.disabled = true; btn.textContent = 'Saving…';
        try { finish(await window.FumbleImage.cropToFile(loaded, rect(), file.name)); }
        catch (e) { btn.disabled = false; btn.textContent = saveLabel; toast(e.message || 'That photo could not be cropped.'); }
      };
      window.addEventListener('resize', layout);
      layout();
      $('#cropsave', o).focus();
    });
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

  // ---------- interests picker (profile setup / edit) ----------
  const INTEREST_LIMIT = (O.interestLimits && O.interestLimits.count) || 12;
  let interestDraft = [];
  const ikey = t => String(t || '').trim().replace(/\s+/g, ' ').toLowerCase();
  function drawInterestPicker() {
    const box = $('#interestpicker'); if (!box) return;
    const curated = O.interests || [];
    const chosen = new Set(interestDraft.map(ikey));
    const custom = interestDraft.filter(t => !curated.some(c => ikey(c) === ikey(t)));
    box.innerHTML = '<div class="chips interestchoices">' +
      curated.map(t => '<button type="button" class="chip" data-pick="' + esc(t) + '" aria-pressed="' + chosen.has(ikey(t)) + '">' + esc(t) + '</button>').join('') +
      custom.map(t => '<button type="button" class="chip custom" data-pick="' + esc(t) + '" aria-pressed="true" aria-label="Remove ' + esc(t) + '">' + esc(t) + ' <span aria-hidden="true">×</span></button>').join('') +
      '</div><div class="hint interestcount">' + interestDraft.length + ' of ' + INTEREST_LIMIT + ' chosen</div>';
    $$('[data-pick]', box).forEach(b => b.onclick = () => {
      const t = b.dataset.pick;
      if (interestDraft.some(x => ikey(x) === ikey(t))) interestDraft = interestDraft.filter(x => ikey(x) !== ikey(t));
      else if (!addInterest(t)) return;
      interestError('');
      drawInterestPicker();
    });
  }
  function interestError(msg) { const e = $('#interesterror'); if (e) { e.textContent = msg || ''; e.hidden = !msg; } }
  function addInterest(raw) {
    const S = window.FUMBLE_SHARED;
    const v = S.validateInterests([String(raw || '')]);
    if (v.error) { interestError(v.error); return false; }
    if (!v.value.length) { interestError('Type an interest first.'); return false; }
    const t = v.value[0];
    if (interestDraft.some(x => ikey(x) === ikey(t))) { interestError('You already added ' + t + '.'); return false; }
    if (interestDraft.length >= INTEREST_LIMIT) { interestError('You can add up to ' + INTEREST_LIMIT + ' interests.'); return false; }
    interestDraft.push(t);
    return true;
  }
  function bindInterestPicker() {
    interestDraft = (Array.isArray(me.interests) ? me.interests : []).slice();
    drawInterestPicker();
    const input = $('#interestinput'), btn = $('#interestaddbtn');
    if (!input || !btn) return;
    const submit = () => {
      if (!input.value.trim()) { interestError('Type an interest first.'); return; }
      if (addInterest(input.value)) { input.value = ''; interestError(''); drawInterestPicker(); }
      input.focus();
    };
    btn.onclick = submit;
    input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } };
  }

  // Prompt editor: prompt 1 is fixed and required; prompts 2 & 3 each have a question picker.
  function promptEditorHtml(saved) {
    const entries = promptEntries(saved);
    const doneAns = (entries.find(([k]) => k === MANDATORY_PROMPT) || [])[1] || '';
    const others = entries.filter(([k]) => k !== MANDATORY_PROMPT);
    const choices = O.prompts.filter(p => p.id !== MANDATORY_PROMPT);
    const defaults = O.defaultPromptChoices || ['sunday', 'real'];
    const slots = [0, 1].map(i => others[i] ? { q: others[i][0], a: others[i][1] } : { q: '', a: '' });
    // Fill unused pickers with defaults (or the first unused question), never repeating a question.
    const used = new Set(slots.map(x => x.q).filter(Boolean));
    slots.forEach((sl, i) => {
      if (sl.q) return;
      const pick = [defaults[i], ...choices.map(c => c.id)].find(id => id && !used.has(id) && choices.some(c => c.id === id));
      sl.q = pick || choices[0].id; used.add(sl.q);
    });
    const select = (n, sl) => '<select class="promptq" id="pq' + n + '" data-promptslot="' + n + '" aria-label="Question for prompt ' + n + '">' +
      choices.map(c => '<option value="' + esc(c.id) + '"' + (c.id === sl.q ? ' selected' : '') + '>' + esc(c.label) + '</option>').join('') + '</select>';
    return '<h3 class="prompthead">Prompts</h3>' +
      '<label for="pp_' + MANDATORY_PROMPT + '">1. ' + esc(promptLabel(MANDATORY_PROMPT)) + ' <span class="req">(required)</span></label>' +
      '<textarea id="pp_' + MANDATORY_PROMPT + '" rows="2" maxlength="300" data-prompt="' + MANDATORY_PROMPT + '" required aria-required="true" placeholder="Be honest. This is the whole point of Fumble.">' + esc(doneAns) + '</textarea>' +
      [2, 3].map((n, i) => '<label for="pq' + n + '">Prompt ' + n + ' <span class="hint-inline">(optional, pick a question)</span></label>' + select(n, slots[i]) +
        '<textarea id="pp_slot' + n + '" rows="2" maxlength="300" data-promptslotanswer="' + n + '" aria-label="Answer for prompt ' + n + '" placeholder="Your answer">' + esc(slots[i].a) + '</textarea>').join('');
  }
  function bindPromptEditor() {
    const sels = $$('select[data-promptslot]');
    sels.forEach(sel => {
      sel.dataset.prev = sel.value;
      sel.onchange = () => {
        const other = sels.find(x => x !== sel);
        if (other && other.value === sel.value) { other.value = sel.dataset.prev; other.dataset.prev = other.value; }
        sel.dataset.prev = sel.value;
      };
    });
  }
  function collectPrompts() {
    const prompts = {};
    const done = $('#pp_' + MANDATORY_PROMPT);
    prompts[MANDATORY_PROMPT] = done ? done.value : '';
    $$('select[data-promptslot]').forEach(sel => {
      const ta = $('[data-promptslotanswer="' + sel.dataset.promptslot + '"]');
      if (ta && ta.value.trim() && prompts[sel.value] === undefined) prompts[sel.value] = ta.value;
    });
    return prompts;
  }


  // ---------- Location search checker + map picker ----------
  // Lets people double-check which "Greenwich" (London or New York?) their location means.
  const locState = { text: null, lat: null, lng: null, label: '' };
  const fmtCoord = (lat, lng) => Number(lat).toFixed(2) + ', ' + Number(lng).toFixed(2);
  const hasCoords = (lat, lng) => typeof lat === 'number' && typeof lng === 'number' && isFinite(lat) && isFinite(lng);

  function locationFieldHtml(m) {
    locState.text = m.city || '';
    locState.lat = hasCoords(m.lat, m.lng) ? m.lat : null;
    locState.lng = hasCoords(m.lat, m.lng) ? m.lng : null;
    locState.label = m.city || '';
    return '<label for="pcity">Location</label>' +
      '<div class="locwrap"><input id="pcity" type="text" maxlength="60" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="locresults" value="' + esc(m.city || '') + '" placeholder="e.g. South London, Croydon, New York">' +
      '<ul class="locresults" id="locresults" role="listbox" aria-label="Matching places" hidden></ul></div>' +
      '<div class="locactions"><button type="button" class="btn small" id="loccheck">Check location</button>' +
      '<button type="button" class="btn small" id="locmap">Choose on map</button>' +
      '<button type="button" class="btn small ghost" id="locme">Use my location</button></div>' +
      '<div class="locstatus" id="locstatus" aria-live="polite"></div>' +
      '<div class="hint">Used to show how far away people are and to sort Discover nearest first. Check your location so places with the same name (like Greenwich, London and Greenwich, New York) aren’t mixed up. Only an approximate area is used, never shown to others as coordinates.</div>';
  }

  function bindLocationField() {
    const input = $('#pcity'), list = $('#locresults'), status = $('#locstatus');
    if (!input) return;
    let results = [], timer = null, seq = 0, active = -1;

    const renderStatus = (msg) => {
      const v = input.value.trim();
      if (msg) { status.innerHTML = '<span class="locnote">' + esc(msg) + '</span>'; return; }
      if (!v) { status.innerHTML = ''; return; }
      if (locState.text === v && hasCoords(locState.lat, locState.lng)) {
        status.innerHTML = '<span class="locpill" id="locpill">✓ ' + esc(locState.label || v) + ' (' + esc(fmtCoord(locState.lat, locState.lng)) + ')</span>';
        return;
      }
      const ll = window.FUMBLE_SHARED && S_locate(v);
      status.innerHTML = ll
        ? '<span class="locnote">Approximate match: ' + esc(fmtCoord(ll[0], ll[1])) + '. Tap <b>Check location</b> to confirm the right place.</span>'
        : '<span class="locnote">Not recognised yet. Tap <b>Check location</b> or <b>Choose on map</b> so distances work.</span>';
    };
    const closeList = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); active = -1; };
    const showResults = (rs, q) => {
      results = rs || [];
      if (!results.length) {
        list.innerHTML = '<li class="locempty">No places found for “' + esc(q) + '”. Try adding a city or country, or use <b>Choose on map</b>.</li>';
      } else {
        list.innerHTML = results.map((r, i) => '<li role="option" id="locopt' + i + '" data-i="' + i + '" aria-selected="false"><span class="locname">' + esc(r.label) + '</span><span class="loccoords">' + esc(fmtCoord(r.lat, r.lng)) + '</span></li>').join('');
      }
      list.hidden = false; input.setAttribute('aria-expanded', 'true');
    };
    const search = async (q, { open = true } = {}) => {
      const my = ++seq;
      try {
        const r = await api.geocode(q);
        if (my !== seq) return;
        if (open) showResults(r.results || [], q);
      } catch (e) {
        if (my !== seq) return;
        if (open) { list.innerHTML = '<li class="locempty">' + esc(e.message || 'Could not check that location.') + '</li>'; list.hidden = false; }
      }
    };
    const pick = (r) => {
      input.value = r.shortName.slice(0, 60);
      locState.text = input.value.trim(); locState.lat = r.lat; locState.lng = r.lng; locState.label = r.shortName;
      closeList(); renderStatus();
    };
    const checkNow = () => {
      const q = input.value.trim();
      if (q.length < 2) { renderStatus('Type your location first, then tap Check location.'); input.focus(); return; }
      search(q);
    };

    input.addEventListener('input', () => {
      renderStatus();
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 2) { closeList(); seq++; return; }
      timer = setTimeout(() => search(q), 350);
    });
    input.addEventListener('keydown', e => {
      if (list.hidden) { if (e.key === 'Enter') { e.preventDefault(); checkNow(); } return; }
      const items = $$('li[data-i]', list);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        active = e.key === 'ArrowDown' ? Math.min(items.length - 1, active + 1) : Math.max(0, active - 1);
        items.forEach((li, i) => li.setAttribute('aria-selected', i === active ? 'true' : 'false'));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (active >= 0 && results[active]) pick(results[active]); else closeList();
      } else if (e.key === 'Escape') closeList();
    });
    // Close when tapping elsewhere (not on blur: tapping "Check location" blurs the input first).
      document.addEventListener('pointerdown', e => { if (!list.hidden && e.target !== input && !list.contains(e.target) && e.target !== $('#loccheck')) closeList(); });
    list.addEventListener('mousedown', e => e.preventDefault());
    list.addEventListener('click', e => { const li = e.target.closest('li[data-i]'); if (li && results[Number(li.dataset.i)]) pick(results[Number(li.dataset.i)]); });
    $('#loccheck').onclick = checkNow;
    $('#locmap').onclick = () => openLocationMap(input, (lat, lng, place) => {
      locState.lat = lat; locState.lng = lng;
      if (place && (!input.value.trim() || place.replaceText)) { input.value = place.shortName.slice(0, 60); }
      locState.text = input.value.trim();
      locState.label = place && place.shortName ? place.shortName : locState.text;
      closeList(); renderStatus();
    }, () => ({ lat: locState.text === input.value.trim() ? locState.lat : null, lng: locState.text === input.value.trim() ? locState.lng : null }));
    const meBtn = $('#locme');
    if (!navigator.geolocation) meBtn.hidden = true;
    meBtn.onclick = () => {
      renderStatus('Finding your location…');
      navigator.geolocation.getCurrentPosition(async pos => {
        // Rounded to ~1 km on the device; the server rounds to ~100 m.
        const lat = Math.round(pos.coords.latitude * 100) / 100, lng = Math.round(pos.coords.longitude * 100) / 100;
        let place = null;
        try { place = (await api.reverseGeocode(lat, lng)).place; } catch {}
        if (place && place.shortName) input.value = place.shortName.slice(0, 60);
        locState.lat = lat; locState.lng = lng; locState.text = input.value.trim(); locState.label = (place && place.shortName) || locState.text;
        closeList(); renderStatus();
        toast('Location found. Check the pin with “Choose on map” if you like.');
      }, () => renderStatus('Couldn’t get your location. Type it and tap Check location instead.'), { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
    };
    renderStatus();
  }
  function S_locate(v) { try { return window.FUMBLE_SHARED.locate(v); } catch { return null; } }

  // Payload extras for saving: send the confirmed coordinates when the text still matches the confirmation.
  function locationPayload(cityText) {
    const v = String(cityText || '').trim();
    if (locState.text === v && hasCoords(locState.lat, locState.lng)) return { lat: locState.lat, lng: locState.lng };
    return {};
  }

  // Lightweight slippy map (OpenStreetMap tiles, no libraries). Pan by dragging, zoom with +/−,
  // tap / click to move the pin.
  function openLocationMap(input, onConfirm, currentCoords) {
    return new Promise(async resolve => {
      const TILE = 256;
      let z = 11, pin = null, center = { lat: 30, lng: 0 };
      const cur = currentCoords ? currentCoords() : {};
      if (hasCoords(cur.lat, cur.lng)) { pin = { lat: cur.lat, lng: cur.lng }; center = { lat: cur.lat, lng: cur.lng }; z = 12; }
      else {
        const typed = input.value.trim();
        let ll = typed ? S_locate(typed) : null;
        if (typed.length >= 2) { try { const r = await api.geocode(typed); if (r.results && r.results[0]) ll = [r.results[0].lat, r.results[0].lng]; } catch {} }
        if (ll) { pin = { lat: ll[0], lng: ll[1] }; center = { lat: ll[0], lng: ll[1] }; z = 12; }
        else z = 2;
      }
      const o = document.createElement('div');
      o.className = 'overlay locmapoverlay'; o.id = 'locmapmodal';
      o.innerHTML = '<div class="sheet locmapmodal" role="dialog" aria-modal="true" aria-labelledby="locmaptitle">' +
        '<h3 id="locmaptitle">Choose on map</h3><p class="hint">Drag to move the map, use + and − to zoom, and tap or click to place your pin. Only an approximate area is saved.</p>' +
        '<div class="locmap" id="locmapview" tabindex="0" aria-label="Map. Tap to place your pin."><div class="locmaptiles" id="locmaptiles"></div>' +
        '<div class="locmappin" id="locmappin" hidden aria-hidden="true"><svg viewBox="0 0 24 32" width="30" height="40"><path d="M12 31S2 18.5 2 11a10 10 0 0 1 20 0c0 7.5-10 20-10 20z" fill="#e0417a" stroke="#fff" stroke-width="2"/><circle cx="12" cy="11" r="4" fill="#fff"/></svg></div>' +
        '<div class="locmapzoom"><button type="button" id="loczoomin" aria-label="Zoom in">+</button><button type="button" id="loczoomout" aria-label="Zoom out">−</button></div>' +
        '<div class="locmapattr">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors</div></div>' +
        '<div class="locmapinfo" id="locmapinfo" aria-live="polite"></div>' +
        '<div class="locmapbtns"><button type="button" class="btn ghost" id="locmapcancel">Cancel</button><button type="button" class="btn primary" id="locmapconfirm">Confirm pin</button></div></div>';
      document.body.appendChild(o);
      const view = o.querySelector('#locmapview'), tiles = o.querySelector('#locmaptiles'), pinEl = o.querySelector('#locmappin'), info = o.querySelector('#locmapinfo');
      const clampLat = lat => Math.max(-85, Math.min(85, lat));
      const proj = (lat, lng, zz) => { const n = TILE * Math.pow(2, zz); const s = Math.sin(clampLat(lat) * Math.PI / 180); return { x: (lng + 180) / 360 * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n }; };
      const unproj = (x, y, zz) => { const n = TILE * Math.pow(2, zz); const lng = x / n * 360 - 180; const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI; return { lat, lng: ((lng + 540) % 360) - 180 }; };
      let place = null, revSeq = 0;
      const showInfo = () => {
        if (!pin) { info.innerHTML = '<span class="locnote">Tap the map to drop a pin.</span>'; return; }
        info.innerHTML = '<span class="locpill">📍 ' + esc(place ? place.shortName : 'Pin dropped') + ' (' + esc(fmtCoord(pin.lat, pin.lng)) + ')</span>' +
          (place && place.shortName ? ' <button type="button" class="linkbtn" id="locusename">Use this name</button>' : '');
        const b = info.querySelector('#locusename');
        if (b) b.onclick = () => { place.replaceText = true; input.value = place.shortName.slice(0, 60); b.replaceWith(Object.assign(document.createElement('span'), { className: 'locnote', textContent: 'Name updated' })); };
      };
      const lookupPlace = async () => {
        if (!pin) return;
        const my = ++revSeq;
        try { const r = await api.reverseGeocode(pin.lat, pin.lng); if (my === revSeq) { place = r.place || null; showInfo(); } } catch {}
      };
      function draw() {
        const w = view.clientWidth, h = view.clientHeight;
        const c = proj(center.lat, center.lng, z);
        const left = c.x - w / 2, top = c.y - h / 2;
        const n = Math.pow(2, z);
        const x0 = Math.floor(left / TILE), x1 = Math.floor((left + w) / TILE), y0 = Math.floor(top / TILE), y1 = Math.floor((top + h) / TILE);
        const want = new Set();
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
          if (y < 0 || y >= n) continue;
          const tx = ((x % n) + n) % n;
          const key = z + '/' + tx + '/' + y;
          want.add(key);
          let img = tiles.querySelector('img[data-k="' + key + '"]');
          if (!img) { img = document.createElement('img'); img.dataset.k = key; img.alt = ''; img.draggable = false; img.decoding = 'async'; img.src = 'https://tile.openstreetmap.org/' + key + '.png'; tiles.appendChild(img); }
          img.style.transform = 'translate(' + Math.round(x * TILE - left) + 'px,' + Math.round(y * TILE - top) + 'px)';
        }
        [...tiles.children].forEach(img => { if (!want.has(img.dataset.k)) img.remove(); });
        if (pin) {
          const p = proj(pin.lat, pin.lng, z);
          let dx = p.x - left; if (dx < -w) dx += n * TILE; if (dx > 2 * w) dx -= n * TILE;
          pinEl.hidden = false; pinEl.style.transform = 'translate(' + Math.round(dx) + 'px,' + Math.round(p.y - top) + 'px)';
        } else pinEl.hidden = true;
      }
      const setPinAt = (clientX, clientY) => {
        const r = view.getBoundingClientRect();
        const c = proj(center.lat, center.lng, z);
        const p = unproj(c.x - r.width / 2 + (clientX - r.left), c.y - r.height / 2 + (clientY - r.top), z);
        pin = { lat: Math.round(clampLat(p.lat) * 1e3) / 1e3, lng: Math.round(p.lng * 1e3) / 1e3 };
        place = null; draw(); showInfo(); lookupPlace();
      };
      // Drag to pan; a short press without movement is a tap that drops the pin.
      let drag = null;
      view.addEventListener('pointerdown', e => { drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false }; try { view.setPointerCapture(e.pointerId); } catch {} });
      view.addEventListener('pointermove', e => {
        if (!drag || e.pointerId !== drag.id) return;
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 6) drag.moved = true;
        if (!drag.moved) return;
        drag.x = e.clientX; drag.y = e.clientY;
        const c = proj(center.lat, center.lng, z);
        center = unproj(c.x - dx, c.y - dy, z); center.lat = clampLat(center.lat);
        draw();
      });
      const endDrag = e => { if (!drag || e.pointerId !== drag.id) return; const wasTap = !drag.moved; drag = null; if (wasTap && e.type === 'pointerup') setPinAt(e.clientX, e.clientY); };
      view.addEventListener('pointerup', endDrag);
      view.addEventListener('pointercancel', endDrag);
      const zoomBy = d => { z = Math.max(2, Math.min(18, z + d)); draw(); };
      o.querySelector('#loczoomin').onclick = () => zoomBy(1);
      o.querySelector('#loczoomout').onclick = () => zoomBy(-1);
      view.addEventListener('wheel', e => { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1 : -1); }, { passive: false });
      const close = () => { o.remove(); document.removeEventListener('keydown', onKey); resolve(); };
      const onKey = e => { if (e.key === 'Escape') close(); };
      document.addEventListener('keydown', onKey);
      o.querySelector('#locmapcancel').onclick = close;
      o.addEventListener('click', e => { if (e.target === o) close(); });
      o.querySelector('#locmapconfirm').onclick = () => {
        if (!pin) { info.innerHTML = '<span class="locnote">Tap the map to drop a pin first.</span>'; return; }
        onConfirm(pin.lat, pin.lng, place);
        close();
      };
      requestAnimationFrame(() => { draw(); showInfo(); if (pin) lookupPlace(); });
      if (window.ResizeObserver) new ResizeObserver(() => draw()).observe(view);
    });
  }

  async function renderProfile(msg) {
    const onboarding = state.onboarding;
    const p = me.prefs || O.defaultPrefs;
    const ynStatus = O.yesNoStatus || [{ id: '', label: 'Prefer not to say' }, { id: 'no', label: 'No' }, { id: 'yes', label: 'Yes' }];
    const polStatus = O.politicalViews || [{ id: '', label: 'Prefer not to say' }, { id: 'left', label: 'Left' }, { id: 'centre', label: 'Centre' }, { id: 'right', label: 'Right' }, { id: 'anarchist', label: 'Anarchist' }];
    const normOwn = v => (v === 'prefer_not' ? '' : (v || ''));
    shell(topBar(onboarding ? '' : '<button class="iconbtn" id="logout">Log out</button>') +
      '<h2 class="section-title">' + (onboarding ? 'Make yourself at home' : 'Your profile') + '</h2>' +
      (onboarding ? '<p class="hint">Tell people a bit about you, then pick who you’re looking for.</p>' : '') +
      '<div class="profilerow"><button type="button" class="btn small viewprofile" id="viewprofile"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg> View profile</button><span class="hint">See your card as others see it.</span></div>' +
      '<input type="file" id="photofile" accept="image/*" hidden>' +
      '<form id="profileform" novalidate>' +
      '<section class="profile-part" id="profile-about-you" aria-labelledby="part-about-you-h">' +
      '<div class="part-header"><span class="part-step">Part 1</span><h3 class="part-heading" id="part-about-you-h">About you</h3></div>' +
      '<h4 class="sub-heading">Photos</h4><p class="hint">Up to 5. The first one is your main photo. Drag photos to reorder, or use Crop to re-frame. Add a comment under any photo and it shows on that photo.</p><div class="photos" id="photos"></div>' +
      '<label for="pname">Display name</label><input id="pname" type="text" maxlength="40" value="' + esc(me.displayName) + '">' +
      '<label for="pdob">Date of birth <span class="labelnote">(only your age will be shown)</span></label><input id="pdob" type="date" value="' + esc(me.birthdate || '') + '">' +
      '<label for="pgender">I am</label>' + selectHtml('pgender', 'Gender', O.genders, me.gender || '', 'Choose your gender') +
      '<label for="porientation">Sexual orientation</label>' + selectHtml('porientation', 'Sexual orientation', O.sexualOrientations || [], me.sexualOrientation || '', 'Choose your sexual orientation (optional)') +
      locationFieldHtml(me) +
      '<div class="lifestyle-grid">' +
      '<div class="field-item"><label for="phaschildren">Do you have children?</label>' + selectOptionsHtml('phaschildren', 'Do you have children?', O.childrenStatus || ynStatus, normOwn(me.hasChildren)) + '</div>' +
      '<div class="field-item"><label for="psmokes">Do you smoke?</label>' + selectOptionsHtml('psmokes', 'Do you smoke?', ynStatus, normOwn(me.smokes)) + '</div>' +
      '<div class="field-item"><label for="pdrinks">Do you drink?</label>' + selectOptionsHtml('pdrinks', 'Do you drink?', ynStatus, normOwn(me.drinks)) + '</div>' +
      '<div class="field-item"><label for="pdrugs">Do you use drugs?</label>' + selectOptionsHtml('pdrugs', 'Do you use drugs?', ynStatus, normOwn(me.drugs)) + '</div>' +
      '<div class="field-item"><label for="preligious">Are you religious?</label>' + selectOptionsHtml('preligious', 'Are you religious?', ynStatus, normOwn(me.religious)) + '</div>' +
      '<div class="field-item"><label for="ppolitics">Political views</label>' + selectOptionsHtml('ppolitics', 'Political views', polStatus, normOwn(me.politicalViews)) + '</div>' +
      '</div>' +
      '<div class="safety-field" id="offence-field">' +
      '<label>Have you ever been convicted of a violent or sexual offence?</label>' +
      chipsHtml('offence', O.offenceStatus || [{ id: 'no', label: 'No' }, { id: 'yes', label: 'Yes' }], me.violentSexualOffence ? [me.violentSexualOffence] : [], false) +
      '<div class="hint">If you select Yes, a notice is shown on your profile card and to moderators.</div>' +
      '</div>' +
      '<label>Relationship types I’m open to</label>' + chipsHtml('reltypes', O.relationshipTypes, me.relationshipTypes || [], true) + '<div class="hint">Pick any that fit, including ethical non-monogamy. Shown on your card.</div>' +
      '<label id="interestslabel">Interests</label>' +
      '<div class="hint" id="interestshint">Pick from the list or add your own (up to ' + INTEREST_LIMIT + '). They show as bubbles at the bottom of your profile, and people can tap them to find others who share them.</div>' +
      '<div class="interestpicker" id="interestpicker"></div>' +
      '<div class="interestadd"><input type="text" id="interestinput" maxlength="32" placeholder="Add your own interest" aria-label="Add your own interest" autocomplete="off"><button type="button" class="btn small" id="interestaddbtn">Add</button></div>' +
      '<div class="error" id="interesterror" role="alert" hidden></div>' +
      '<label for="pbio">Bio</label><textarea id="pbio" maxlength="600" placeholder="A few honest sentences. No need to be clever.">' + esc(me.bio || '') + '</textarea>' +
      promptEditorHtml(me.prompts) +
      '</section>' +
      '<section class="profile-part" id="profile-looking-for" aria-labelledby="part-looking-for-h">' +
      '<div class="part-header"><span class="part-step">Part 2</span><h3 class="part-heading" id="part-looking-for-h">Looking for</h3></div>' +
      '<label>Gender types</label>' + chipsHtml('interested', O.genderPrefs, genderPrefSelection(p.interestedIn), true) + '<div class="hint">Pick any that fit, or choose Everyone to see everyone.</div>' +
      '<label>Sexual orientations</label>' + chipsHtml('preforient', O.sexualOrientations || [], me.prefOrientations || [], true) + '<div class="hint">Leave all unselected to see everyone.</div>' +
      '<label>Relationship types</label>' + chipsHtml('prefrel', O.relationshipTypes, me.prefRelationshipTypes || [], true) + '<div class="hint">Leave all unselected to see everyone.</div>' +
      lookingForLifestyleHtml('lf-', me) +
      '<label for="pagemin">Age range: <span id="pagelabel">' + p.ageMin + ' – ' + p.ageMax + '</span></label>' +
      '<div class="range-row"><span>18</span><input id="pagemin" type="range" min="18" max="99" value="' + p.ageMin + '" aria-label="Minimum age"><input id="pagemax" type="range" min="18" max="99" value="' + p.ageMax + '" aria-label="Maximum age"><span>99</span></div>' +
      '<label>What I hope to find</label>' + chipsHtml('looking', O.lookingFor, p.lookingFor || [], true) + '<div class="hint">Leave empty to see everyone.</div>' +
      '<label>Distance</label>' + chipsHtml('distance', O.distances.map(d => ({ id: d.km, label: d.label })), [p.maxDistanceKm || 0], false) +
      '</section>' +
      (msg ? '<div class="error" role="alert">' + esc(msg) + '</div>' : '') +
      '<div style="margin-top:20px"><button class="btn primary block" type="submit">' + (onboarding ? 'Save and start looking' : 'Save profile') + '</button></div>' +
      '</form>' +
      (onboarding ? '' : '<div style="margin-top:12px"><button class="btn ghost block" id="goprefs">Preferences only</button></div>') +
      settingsHtml(), { nav: !onboarding });
    bindChips(root);
    bindPoliticsPref(root, 'lf-politics');
    $$('[data-chips="interested"] .chip').forEach(ch => ch.addEventListener('click', () => {
      const all = $$('[data-chips="interested"] .chip');
      if (ch.dataset.val === 'everyone' && ch.getAttribute('aria-pressed') === 'true') all.forEach(c => { if (c !== ch) c.setAttribute('aria-pressed', 'false'); });
      else if (ch.dataset.val !== 'everyone' && ch.getAttribute('aria-pressed') === 'true') all.forEach(c => { if (c.dataset.val === 'everyone') c.setAttribute('aria-pressed', 'false'); });
    }));
    const updAge = () => { let a = +$('#pagemin').value, b = +$('#pagemax').value; $('#pagelabel').textContent = Math.min(a, b) + ' – ' + Math.max(a, b); };
    $('#pagemin').oninput = updAge; $('#pagemax').oninput = updAge;
    bindInterestPicker();
    bindPromptEditor();
    bindLocationField();
    drawPhotos();
    if ($('#logout')) $('#logout').onclick = async () => { await api.logout(); me = null; state.onboarding = false; renderWelcome(); };
    if ($('#goprefs')) $('#goprefs').onclick = () => go('prefs');
    if ($('#viewprofile')) $('#viewprofile').onclick = () => openProfilePreview();
    bindSettings();
    $('#photofile').onchange = async e => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      if ((me.photos || []).length >= 5) { toast('You can have up to 5 photos.'); return; }
      if (file.type && !/^image\//.test(file.type)) { toast('Please choose a photo (JPEG, PNG or WebP).'); return; }
      const cropped = await openCropModal(file, { title: 'Zoom & crop', saveLabel: 'Save photo' });
      if (!cropped) return;
      showPendingPreviews([cropped]);
      try { const r = await api.uploadPhotos([cropped]); me.photos = r.photos; toast('Photo added.'); }
      catch (err) { toast(err.message); }
      drawPhotos();
    };
    $('#profileform').onsubmit = async e => {
      e.preventDefault();
      const prompts = collectPrompts();
      if (!prompts[MANDATORY_PROMPT].trim()) { renderProfile('Please answer prompt 1, “' + promptLabel(MANDATORY_PROMPT) + '”. It’s required.'); const t = $('#pp_' + MANDATORY_PROMPT); if (t) t.focus(); return; }
      const a = +$('#pagemin').value, b = +$('#pagemax').value;
      const lf = readLookingForLifestyle('lf-', root);
      try {
        const r = await api.updateProfile({
          displayName: $('#pname').value,
          birthdate: $('#pdob').value || undefined,
          gender: $('#pgender').value || '',
          sexualOrientation: $('#porientation').value || '',
          city: $('#pcity').value,
          ...locationPayload($('#pcity').value),
          bio: $('#pbio').value,
          prompts,
          hasChildren: $('#phaschildren').value || '',
          smokes: $('#psmokes').value || '',
          drinks: $('#pdrinks').value || '',
          drugs: $('#pdrugs').value || '',
          religious: $('#preligious').value || '',
          politicalViews: $('#ppolitics').value || '',
          violentSexualOffence: chipValues('offence')[0] || '',
          relationshipTypes: chipValues('reltypes'),
          interests: interestDraft.slice(),
        });
        const pr = await api.updatePreferences({
          interestedIn: chipValues('interested').length ? chipValues('interested') : ['everyone'],
          ageMin: Math.min(a, b),
          ageMax: Math.max(a, b),
          lookingFor: chipValues('looking'),
          maxDistanceKm: Number(chipValues('distance')[0] || 0),
          prefRelationshipTypes: chipValues('prefrel'),
          prefOrientations: chipValues('preforient'),
          ...lf,
        });
        me = Object.assign(r.user, {
          prefs: pr.prefs,
          prefChildren: pr.prefChildren,
          prefSmokes: pr.prefSmokes,
          prefDrinks: pr.prefDrinks,
          prefDrugs: pr.prefDrugs,
          prefReligious: pr.prefReligious,
          prefPolitics: pr.prefPolitics,
          prefRelationshipTypes: pr.prefRelationshipTypes,
          prefOrientations: pr.prefOrientations,
        });
        toast('Profile saved.');
        if (onboarding) { state.onboarding = false; go('discover'); } else renderProfile();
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
    box.innerHTML = ps.map((p, i) => '<div class="phcell"><div class="ph' + (ps.length > 1 ? ' reorderable' : '') + '" data-id="' + esc(p.id) + '"' + (ps.length > 1 ? ' tabindex="0" aria-roledescription="Draggable photo. Drag to reorder, or use the arrow keys."' : '') + '><img src="' + esc(p.url) + '" alt="Your photo ' + (i + 1) + '">' + (i === 0 ? '<span class="first">Main</span>' : '') +
      '<button class="del" data-del="' + esc(p.id) + '" aria-label="Delete photo ' + (i + 1) + '">✕</button>' +
      '<button type="button" class="cropbtn" data-crop="' + esc(p.id) + '" aria-label="Crop photo ' + (i + 1) + '">Crop</button>' +
      '</div>' +
      '<div class="phcap"><input type="text" class="phcapinput" maxlength="140" data-cap="' + esc(p.id) + '" value="' + esc(p.caption || '') + '" placeholder="Add comment" aria-label="Comment for photo ' + (i + 1) + '" enterkeyhint="done" autocomplete="off"><button type="button" class="phcapsave" data-capsave="' + esc(p.id) + '" aria-label="Save comment for photo ' + (i + 1) + '" hidden>Save</button></div></div>').join('') +
      (ps.length < 5 ? '<button class="ph add" id="addphoto" aria-label="Add photos">+</button>' : '');
    // Photo comments: save on Enter / Save / leaving the field, only when changed.
    const saveCaption = async inp => {
      const p = (me.photos || []).find(x => String(x.id) === String(inp.dataset.cap));
      if (!p) return;
      const v = inp.value;
      const clean = SH.cleanPhotoCaption(v);
      if (clean.error) { toast(clean.error); inp.focus(); return; }
      if ((p.caption || '') === clean.value) { inp.value = clean.value; return; }
      inp.disabled = true;
      try {
        const r = await api.setPhotoCaption(p.id, clean.value);
        me.photos = r.photos; toast(clean.value ? 'Comment saved.' : 'Comment removed.');
      } catch (e) { toast(e.message); }
      inp.disabled = false;
      drawPhotos();
    };
    $$('[data-cap]', box).forEach(inp => {
      const btn = inp.parentNode.querySelector('[data-capsave]');
      inp.addEventListener('input', () => { const p = (me.photos || []).find(x => String(x.id) === String(inp.dataset.cap)); btn.hidden = ((p && p.caption) || '') === inp.value.trim(); });
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } });
      inp.addEventListener('change', () => saveCaption(inp));
      btn.addEventListener('pointerdown', e => e.preventDefault());
      btn.onclick = () => saveCaption(inp);
    });
    if ($('#addphoto')) $('#addphoto').onclick = () => $('#photofile').click();
    $$('[data-crop]', box).forEach(b => b.onclick = async () => {
      const p = (me.photos || []).find(x => String(x.id) === String(b.dataset.crop));
      if (!p) return;
      b.disabled = true;
      let blob;
      try {
        const res = await fetch(p.url, { credentials: 'include' });
        if (!res.ok) throw new Error('Could not load that photo.');
        blob = await res.blob();
      } catch (e) { toast(e.message || 'Could not load that photo.'); b.disabled = false; return; }
      b.disabled = false;
      const cropped = await openCropModal(blob, { title: 'Re-frame photo', saveLabel: 'Apply crop' });
      if (!cropped) return;
      try { me.photos = (await api.replacePhoto(p.id, cropped)).photos; toast('Photo updated.'); }
      catch (e) { toast(e.message); }
      drawPhotos();
    });
    $$('[data-del]', box).forEach(b => b.onclick = async () => { try { me.photos = (await api.deletePhoto(b.dataset.del)).photos; toast('Photo deleted.'); } catch (e) { toast(e.message); } drawPhotos(); });
    bindPhotoDrag(box);
  }
  // ---------- drag to rearrange profile photos (Pointer Events: touch, pen and mouse) ----------
  // Press and drag a photo tile onto another slot. On touch, a short hold (~180 ms) starts the drag so
  // a quick swipe still scrolls the page; mouse drags start after a few pixels of movement.
  // Crop, delete and the comment input are left alone. Arrow keys move a focused tile for keyboard users.
  const DRAG_HOLD_MS = 180, DRAG_SLOP = 8;
  async function savePhotoOrder(ids, before) {
    me.photos = ids.map(id => before.find(p => String(p.id) === String(id)));
    drawPhotos();
    try { me.photos = (await api.reorderPhotos(ids)).photos; toast('Photo order saved.'); }
    catch (e) { me.photos = before; toast(e.message || 'Could not save the new photo order.'); }
    drawPhotos();
  }
  function bindPhotoDrag(box) {
    const cells = () => $$('.phcell', box).filter(c => c.querySelector('.ph[data-id]'));
    const order = () => cells().map(c => c.querySelector('.ph[data-id]').dataset.id);
    $$('.ph.reorderable', box).forEach(ph => {
      ph.addEventListener('keydown', e => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        const ids = order(), before = (me.photos || []).slice();
        const i = ids.indexOf(ph.dataset.id), j = i + ((e.key === 'ArrowLeft' || e.key === 'ArrowUp') ? -1 : 1);
        if (j < 0 || j >= ids.length) return;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        const id = ph.dataset.id;
        savePhotoOrder(ids, before).then(() => { const n = box.querySelector('.ph[data-id="' + CSS.escape(id) + '"]'); if (n) n.focus(); });
      });
      ph.addEventListener('pointerdown', e => {
        if (e.button != null && e.button !== 0) return;
        if (e.target.closest('button, input, textarea, select, a')) return;
        const cell = ph.closest('.phcell');
        const sx = e.clientX, sy = e.clientY, touch = e.pointerType !== 'mouse';
        let active = false, holdT = null, target = null, ghost = null, raf = null, lx = sx, ly = sy;
        const clearTargets = () => cells().forEach(c => c.classList.remove('droptarget'));
        const start = () => {
          active = true;
          try { ph.setPointerCapture(e.pointerId); } catch {}
          cell.classList.add('dragging');
          document.body.classList.add('photodragging');
          ghost = cell.cloneNode(true);
          ghost.classList.add('dragghost'); ghost.classList.remove('dragging');
          ghost.style.width = cell.offsetWidth + 'px'; ghost.style.height = ph.offsetHeight + 'px';
          document.body.appendChild(ghost);
          moveGhost();
          if (navigator.vibrate && touch) { try { navigator.vibrate(10); } catch {} }
        };
        const moveGhost = () => { if (ghost) ghost.style.transform = 'translate(' + (lx - cell.offsetWidth / 2) + 'px,' + (ly - ph.offsetHeight / 2) + 'px) scale(1.06)'; };
        const edgeScroll = () => {
          raf = null;
          if (!active) return;
          const m = 70, h = window.innerHeight;
          if (ly < m) window.scrollBy(0, -12); else if (ly > h - m) window.scrollBy(0, 12);
          raf = requestAnimationFrame(edgeScroll);
        };
        const pick = () => {
          clearTargets(); target = null;
          const el = document.elementFromPoint(lx, ly);
          const c = el && el.closest && el.closest('#photos .phcell');
          if (c && c !== cell && c.querySelector('.ph[data-id]')) { target = c; c.classList.add('droptarget'); }
        };
        const cleanup = () => {
          clearTimeout(holdT); if (raf) cancelAnimationFrame(raf);
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          window.removeEventListener('pointercancel', cancel);
          window.removeEventListener('touchmove', blockScroll);
          if (ghost) ghost.remove();
          cell.classList.remove('dragging');
          document.body.classList.remove('photodragging');
          clearTargets();
        };
        const blockScroll = ev => { if (active && ev.cancelable) ev.preventDefault(); };
        const move = ev => {
          if (ev.pointerId !== e.pointerId) return;
          lx = ev.clientX; ly = ev.clientY;
          const dist = Math.hypot(lx - sx, ly - sy);
          if (!active) {
            if (touch) { if (dist > DRAG_SLOP) cleanup(); return; } // treat as a scroll / tap
            if (dist > 5) start(); else return;
          }
          if (ev.cancelable) ev.preventDefault();
          moveGhost(); pick();
          if (!raf) raf = requestAnimationFrame(edgeScroll);
        };
        const up = ev => {
          if (ev.pointerId !== e.pointerId) return;
          const wasActive = active, to = target;
          cleanup();
          if (!wasActive || !to) return;
          const before = (me.photos || []).slice();
          const ids = order();
          const fromId = ph.dataset.id, toId = to.querySelector('.ph[data-id]').dataset.id;
          const i = ids.indexOf(fromId), j = ids.indexOf(toId);
          if (i < 0 || j < 0 || i === j) return;
          ids.splice(i, 1); ids.splice(j, 0, fromId);
          savePhotoOrder(ids, before);
        };
        const cancel = () => cleanup();
        window.addEventListener('pointermove', move, { passive: false });
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', cancel);
        window.addEventListener('touchmove', blockScroll, { passive: false });
        if (touch) holdT = setTimeout(() => { if (Math.hypot(lx - sx, ly - sy) <= DRAG_SLOP) start(); }, DRAG_HOLD_MS);
      });
      // Long-press on touch shouldn't open the image context menu / callout.
      ph.addEventListener('contextmenu', e => { if (document.body.classList.contains('photodragging')) e.preventDefault(); });
    });
  }

  function settingsHtml() {
    return '<details class="settings"><summary>Settings</summary>' +
      '<p>Mode: ' + (api.mode === 'local' ? 'local preview (this browser only)' : 'live server') + '</p>' +
      (api.mode === 'local' ? '<p><button class="btn small ghost" id="resetlocal">Reset local preview data</button></p><p>Have a live server? Open this page with <code>?api=https://your-server</code> to connect to it.</p>' : '') +
      '</details>';
  }
  function bindSettings() {
    if ($('#resetlocal')) $('#resetlocal').onclick = async () => { if (confirm('Reset the local preview? This clears accounts, swipes and chats saved in this browser.')) { await api.resetLocal(); me = null; renderWelcome(); } };
  }

  // ---------- preferences ----------
  async function renderPrefs(msg) {
    const p = me.prefs || O.defaultPrefs;
    shell(topBar() + '<h2 class="section-title">Preferences</h2>' +
      '<form id="prefsform" novalidate>' +
      '<fieldset class="lookingfor"><legend>Looking for:</legend>' +
      '<label>Gender types</label>' + chipsHtml('interested', O.genderPrefs, genderPrefSelection(p.interestedIn), true) + '<div class="hint">Pick any that fit, or choose Everyone (or leave all unselected) to see everyone.</div>' +
      '<label>Sexual orientations</label>' + chipsHtml('preforient', O.sexualOrientations || [], me.prefOrientations || [], true) + '<div class="hint">Leave all unselected to see everyone.</div>' +
      '<label>Relationship types</label>' + chipsHtml('prefrel', O.relationshipTypes, me.prefRelationshipTypes || [], true) + '<div class="hint">Leave all unselected to see everyone.</div>' +
      '</fieldset>' +
      '<fieldset class="lookingfor"><legend>Lifestyle &amp; views</legend>' + lookingForLifestyleHtml('pref-', me) + '</fieldset>' +
      '<label for="agemin">Age range: <span id="agelabel">' + p.ageMin + ' – ' + p.ageMax + '</span></label>' +
      '<div class="range-row"><span>18</span><input id="agemin" type="range" min="18" max="99" value="' + p.ageMin + '" aria-label="Minimum age"><input id="agemax" type="range" min="18" max="99" value="' + p.ageMax + '" aria-label="Maximum age"><span>99</span></div>' +
      '<label>What I hope to find</label>' + chipsHtml('looking', O.lookingFor, p.lookingFor || [], true) + '<div class="hint">Leave empty to see everyone.</div>' +
      '<label>Distance</label>' + chipsHtml('distance', O.distances.map(d => ({ id: d.km, label: d.label })), [p.maxDistanceKm || 0], false) +
      (msg ? '<div class="error" role="alert">' + esc(msg) + '</div>' : '') +
      '<div style="margin-top:22px"><button class="btn primary block" type="submit">' + (state.onboarding ? 'Save and start looking' : 'Save preferences') + '</button></div>' +
      '</form>', { nav: !state.onboarding });
    bindChips(root);
    bindPoliticsPref(root, 'pref-politics');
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
        const lf = readLookingForLifestyle('pref-', root);
        const r = await api.updatePreferences({ interestedIn: chipValues('interested').length ? chipValues('interested') : ['everyone'], ageMin: Math.min(a, b), ageMax: Math.max(a, b), lookingFor: chipValues('looking'), maxDistanceKm: Number(chipValues('distance')[0] || 0), prefRelationshipTypes: chipValues('prefrel'), prefOrientations: chipValues('preforient'), ...lf });
        me.prefs = r.prefs;
        if (r.prefChildren !== undefined) me.prefChildren = r.prefChildren;
        if (r.prefSmokes !== undefined) me.prefSmokes = r.prefSmokes;
        if (r.prefDrinks !== undefined) me.prefDrinks = r.prefDrinks;
        if (r.prefDrugs !== undefined) me.prefDrugs = r.prefDrugs;
        if (r.prefReligious !== undefined) me.prefReligious = r.prefReligious;
        if (r.prefPolitics !== undefined) me.prefPolitics = r.prefPolitics;
        if (r.prefRelationshipTypes !== undefined) me.prefRelationshipTypes = r.prefRelationshipTypes;
        if (r.prefOrientations !== undefined) me.prefOrientations = r.prefOrientations; toast('Preferences saved.');
        state.onboarding = false;
        go('discover');
      } catch (err) { renderPrefs(err.message); }
    };
  }

  // ---------- invites ----------
  function inviteLink(code) {
    const u = new URL(location.href);
    u.search = ''; u.hash = '';
    u.searchParams.set('invite', code);
    return u.toString();
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch {
      try { const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok; }
      catch { return false; }
    }
  }
  const fmtDate = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }); };

  // Simple share card: an editable message plus the Fumble link, copied together with one tap.
  // (The /api/invites routes are unchanged; sign-up is open for now, so no codes are needed.)
  const DEFAULT_INVITE_MESSAGE = 'Hey! I\u2019d love it if you joined me on Fumble! x\ud83d\ude09';
  function fumbleUrl() {
    try {
      if (location.origin && /^https?:/.test(location.origin)) {
        return new URL('./', location.href).toString().replace(/\/$/, '');
      }
    } catch {}
    return 'https://dedomenici.github.io/fumble';
  }
  async function renderInvites() {
    const url = fumbleUrl();
    if (typeof state.inviteMessage !== 'string') state.inviteMessage = DEFAULT_INVITE_MESSAGE;
    shell(topBar() + '<h2 class="section-title">Invites</h2>' +
      '<div class="panel sharecard" id="invitesbox">' +
      '<p class="share-lead">Know someone who\u2019d like ' + esc(B.name) + '? Send them a little invite.</p>' +
      '<label for="invitemsg">Your message</label>' +
      '<textarea id="invitemsg" maxlength="500" rows="3" aria-describedby="inviteurlhint">' + esc(state.inviteMessage) + '</textarea>' +
      '<div class="share-url" id="inviteurlhint"><span class="hint">Copied with your link:</span> <span class="share-link">' + esc(url) + '</span></div>' +
      '<button class="btn primary block" type="button" id="copyinvite">Copy invite</button>' +
      '<div class="share-status hint" id="copystatus" role="status" aria-live="polite"></div>' +
      '</div>', { nav: true });
    const ta = $('#invitemsg');
    ta.oninput = () => { state.inviteMessage = ta.value; };
    const btn = $('#copyinvite');
    let resetT;
    btn.onclick = async () => {
      const msg = ta.value.trim();
      const text = msg ? msg + '\n\n' + url : url;
      const ok = await copyText(text);
      clearTimeout(resetT);
      if (ok) {
        btn.textContent = 'Copied!';
        btn.classList.add('copied');
        $('#copystatus').textContent = 'Invite copied. Paste it wherever you like.';
        toast('Copied!');
        resetT = setTimeout(() => { btn.textContent = 'Copy invite'; btn.classList.remove('copied'); }, 2200);
      } else {
        // Last resort: show the full invite selected so it can be copied by hand.
        ta.value = text; ta.focus(); ta.select();
        try { ta.setSelectionRange(0, text.length); } catch {}
        $('#copystatus').textContent = 'Couldn\u2019t copy automatically. The invite is selected above, so copy it from there.';
      }
    };
  }

  // ---------- moderator thread (user side) ----------
  function chatShell(title, backView, sub) {
    shell(topBar() + '<div class="chat-head"><button class="iconbtn" id="backmatches" aria-label="Back">‹</button><div class="modavatar small" aria-hidden="true">🛡️</div><div class="nm" id="chatname">' + esc(title) + (sub ? '<div class="hint">' + esc(sub) + '</div>' : '') + '</div></div><div class="msgs" id="msgs"></div>' +
      '<form class="composer" id="composer"><label class="sr-only" for="msginput">Message</label><input id="msginput" type="text" maxlength="2000" placeholder="Write a reply…" autocomplete="off"><button class="btn primary" type="submit">Send</button></form>');
    $('.main').style.paddingBottom = '90px';
    $('#backmatches').onclick = () => { if (typeof backView === 'function') backView(); else go(backView); };
  }
  function modBubble(m, mineLabel) {
    const el = document.createElement('div');
    el.className = 'msg ' + (m.mine ? 'mine' : 'them') + (m.fromAdmin && !m.mine ? ' modmsg' : '');
    el.innerHTML = (m.fromAdmin && !m.mine ? '<small class="modlabel">Moderator / ' + esc(B.name) + ' Team</small>' : '') + esc(m.body) + '<time>' + esc(timeLabel(m.createdAt)) + '</time>';
    return el;
  }
  async function renderModChat() {
    chatShell('Moderator / ' + B.name + ' Team', 'matches');
    const draw = (msgs, reset) => {
      const box = $('#msgs'); if (!box) return;
      box.innerHTML = '';
      if (!msgs.length) box.innerHTML = '<p class="hint" style="text-align:center">No messages from the team.</p>';
      msgs.forEach(m => box.appendChild(modBubble(m, false)));
      window.scrollTo(0, document.body.scrollHeight);
    };
    const load = async () => { try { const r = await api.modMessages(); if (view === 'modchat') draw(r.messages); } catch (e) { if (e.status === 401) renderWelcome('Please log in.'); } };
    await load();
    pollTimer = setInterval(() => { if (view === 'modchat') load(); }, 4000);
    $('#composer').onsubmit = async e => {
      e.preventDefault();
      const input = $('#msginput'); const body = input.value.trim();
      if (!body) return;
      input.value = '';
      try { await api.sendModMessage(body); await load(); } catch (err) { toast(err.message); input.value = body; }
    };
  }

  // ---------- admin / mod ----------
  // ---------- admin: debug & demo mode ----------
  function debugPanelHtml(d) {
    const yn = v => v ? 'Yes' : 'No';
    const row = (k, v) => '<dt>' + esc(k) + '</dt><dd>' + v + '</dd>';
    const demo = d.demo || {};
    return '<dl class="kv debugkv">' +
      row('Backend', '<code>' + esc(d.apiUrl || (api.mode === 'local' ? 'This browser (local preview)' : location.origin)) + '</code>') +
      row('Mode', esc(api.mode === 'local' ? 'Local preview (saved in this browser)' : 'Live server')) +
      row('Storage', esc(d.storageLabel || d.storage || '—')) +
      row('Invite-only sign-up', yn(d.requireInvite)) +
      row('Site password gate', yn(d.siteGate)) +
      row('Users', esc(d.users ? d.users.real : '—') + ' real · ' + esc(d.users ? d.users.demo : '—') + ' demo') +
      row('Version', esc(d.version || '—') + (d.commit ? ' · <code>' + esc(d.commit) + '</code>' : '')) +
      '</dl>' +
      '<p class="hint" style="margin-top:10px">Demo profiles: ' + (demo.present ? esc(demo.count) + ' seeded demo accounts are in the database.' : 'none right now.') + '</p>' +
      (demo.login ? '<div class="demo-note">Demo login: <code>' + esc(demo.login.email) + '</code> / <code>' + esc(demo.login.password) + '</code>. Maya and Jonah have already liked the demo user, and Priya and Sam are already matches with chats. <button class="linkbtn" id="demologin" type="button">Log in as the demo user</button></div>' : '') +
      chatBotHtml(d.demoChatbot) +
      '<div class="debugbtns">' +
      (demo.present ? '' : '<button class="btn small" id="demoseed" type="button">Add demo profiles</button>') +
      (demo.present ? '<button class="btn small" id="demorefresh" type="button">Refresh demo profiles &amp; photos</button>' : '') +
      (demo.present ? '<button class="btn small danger" id="democlear" type="button">Clear demo profiles</button>' : '') +
      '<button class="btn small" id="demoresetswipes" type="button">Reset demo swipes (show all profiles again)</button>' +
      (demo.present ? '<button class="btn small" id="demomatchall" type="button">Match me with all demo profiles</button>' : '') +
      '<button class="btn small" id="debugrefresh" type="button">Refresh</button></div>';
  }
  function chatBotHtml(cb) {
    if (!cb) return '';
    const engine = cb.engine === 'external'
      ? 'Using an external AI model' + (cb.model ? ' (<code>' + esc(cb.model) + '</code>' + (cb.host ? ' via ' + esc(cb.host) : '') + ')' : '') + ', falling back to the built-in persona engine if it fails.'
      : 'Using the built-in persona engine (no API key set).';
    return '<div class="chatbotrow"><div><b>Demo-match chatbot mode</b> <span class="pill' + (cb.enabled ? ' used' : ' revoked') + '">' + (cb.enabled ? 'On' : 'Off') + '</span>' +
      '<p class="hint">Demo profiles (@fumble.app) reply in character to messages and photos in their chats. Chats between real people are never auto-replied. ' + engine + '</p></div>' +
      '<button class="btn small' + (cb.enabled ? '' : ' primary') + '" id="chatbottoggle" type="button" data-on="' + (cb.enabled ? '1' : '0') + '">Turn ' + (cb.enabled ? 'off' : 'on') + '</button></div>';
  }
  async function loadDebugPanel() {
    const box = $('#debugbody'); if (!box) return;
    let d;
    try { d = await api.adminDebug(); } catch (e) { box.innerHTML = '<p class="hint">' + esc(e.message) + '</p>'; return; }
    if (!$('#debugbody')) return;
    box.innerHTML = debugPanelHtml(d);
    const refresh = $('#debugrefresh'); if (refresh) refresh.onclick = () => loadDebugPanel();
    const seedBtn = $('#demoseed');
    if (seedBtn) seedBtn.onclick = async () => { seedBtn.disabled = true; try { await api.adminDemoSeed(); toast('Demo profiles added.'); } catch (e) { toast(e.message); } renderMod(); };
    const clearBtn = $('#democlear');
    if (clearBtn) clearBtn.onclick = async () => {
      if (!confirm('Remove all seeded demo profiles (@fumble.app)? Real accounts are not affected.')) return;
      clearBtn.disabled = true;
      try { const r = await api.adminDemoClear(); toast('Removed ' + r.removed + ' demo account' + (r.removed === 1 ? '' : 's') + '.'); } catch (e) { toast(e.message); }
      renderMod();
    };
    const cbBtn = $('#chatbottoggle');
    if (cbBtn) cbBtn.onclick = async () => {
      cbBtn.disabled = true;
      const on = cbBtn.dataset.on !== '1';
      try { await api.adminSettings({ demoChatbot: on }); toast('Demo-match chatbot mode ' + (on ? 'on' : 'off') + '.'); } catch (e) { toast(e.message); }
      loadDebugPanel();
    };
    const refBtn = $('#demorefresh');
    if (refBtn) refBtn.onclick = async () => {
      refBtn.disabled = true;
      try { const r = await api.adminDemoRefresh(); toast('Demo profiles refreshed: ' + (r.added || 0) + ' added, ' + (r.refreshed || 0) + ' photo sets updated.'); } catch (e) { toast(e.message); }
      renderMod();
    };
    const resetBtn = $('#demoresetswipes');
    if (resetBtn) resetBtn.onclick = async () => {
      resetBtn.disabled = true;
      try {
        const r = await api.adminDemoResetSwipes();
        toast('Demo swipes reset: ' + (r.swipesCleared || 0) + ' swipe' + (r.swipesCleared === 1 ? '' : 's') + ' and ' + (r.matchesCleared || 0) + ' demo match' + (r.matchesCleared === 1 ? '' : 'es') + ' cleared. All demo profiles are back in Discover.');
      } catch (e) { toast(e.message); }
      resetBtn.disabled = false;
    };
    const matchAllBtn = $('#demomatchall');
    if (matchAllBtn) matchAllBtn.onclick = async () => {
      matchAllBtn.disabled = true;
      try {
        const r = await api.adminDemoMatchAll();
        toast('Matched with ' + (r.matched || 0) + ' demo profile' + (r.matched === 1 ? '' : 's') + '. Find them in Matches.');
      } catch (e) { toast(e.message); }
      matchAllBtn.disabled = false;
    };
    const dl = $('#demologin');
    if (dl && d.demo && d.demo.login) dl.onclick = async () => {
      try { await api.logout(); } catch {}
      me = null;
      doAuth('login', { email: d.demo.login.email, password: d.demo.login.password });
    };
  }

  async function renderMod() {
    state.modUser = null;
    shell(topBar() + '<h2 class="section-title">Moderation</h2>' +
      '<div class="panel" id="debugpanel"><b>Debug &amp; Demo Mode</b><div id="debugbody"><p class="hint">Loading…</p></div></div>' +
      '<div class="panel"><b>Invite codes</b><p class="hint">Make a fresh invite code to share with someone.</p><button class="btn" id="adminnewinvite">Generate invite code</button><div id="admininvitecode"></div></div>' +
      '<div class="panel" id="reportspanel"><b>Reports <span class="pill badge-count" id="reportcount" hidden></span></b><div id="reportsbody"><p class="hint">Loading…</p></div></div>' +
      '<label for="modsearch">Search users</label><input id="modsearch" type="search" placeholder="Name, email or location" value="' + esc(state.modQuery || '') + '">' +
      '<div id="modlist"><p class="hint">Loading…</p></div>', { nav: true });
    $('#adminnewinvite').onclick = async () => {
      try {
        const r = await api.adminCreateInvite();
        const link = inviteLink(r.invite.code);
        $('#admininvitecode').innerHTML = '<div class="invite unused" style="margin-top:10px"><code class="inv-code">' + esc(r.invite.code) + '</code><div class="inv-link hint">' + esc(link) + '</div><button class="btn small" id="admincopyinvite">Copy link</button></div>';
        $('#admincopyinvite').onclick = async () => toast(await copyText(link) ? 'Invite link copied.' : 'Could not copy.');
      } catch (e) { toast(e.message); }
    };
    const drawList = async () => {
      let data;
      try { data = await api.adminUsers(state.modQuery || ''); } catch (e) { if (e.status === 403) { toast('Admins only.'); return go('discover'); } toast(e.message); return; }
      const list = $('#modlist'); if (!list) return;
      list.innerHTML = '<p class="hint">' + data.users.length + ' of ' + data.total + ' users</p>' + data.users.map(u =>
        '<button class="thread moduser" data-uid="' + u.id + '"><img src="' + esc(photo(u)) + '" alt=""><div class="t-body"><div class="t-name">' + esc(u.name || '(no name)') + (u.isAdmin ? ' <span class="pill">Admin</span>' : '') + (u.isDemo ? ' <span class="pill">Demo</span>' : '') + (u.violentSexualOffence === 'yes' ? ' <span class="pill danger">Offence disclosed</span>' : '') + (u.modUnread ? ' <span class="pill">' + u.modUnread + ' reply</span>' : '') + '</div>' +
        '<div class="t-last">' + esc(u.email) + '</div><div class="t-last hint">Invited by: ' + esc(u.invitedByName || '—') + ' · ' + u.matchCount + ' matches · ' + u.messageCount + ' messages</div></div></button>').join('');
      $$('[data-uid]', list).forEach(b => b.onclick = () => { state.modUser = Number(b.dataset.uid); renderModUser(state.modUser); });
    };
    await loadDebugPanel();
    await loadReports();
    let t;
    $('#modsearch').oninput = e => { state.modQuery = e.target.value; clearTimeout(t); t = setTimeout(drawList, 200); };
    await drawList();
  }

  function reportCardHtml(r) {
    const when = fmtDate(r.createdAt) + ' ' + timeLabel(r.createdAt);
    const person = p => esc(p.name || '(no name)') + (p.email ? ' <span class="hint">' + esc(p.email) + '</span>' : '');
    const actions = [];
    if (!r.reported.deleted) actions.push('<button class="btn small" data-inspect="' + r.reported.id + '">Inspect profile</button>');
    if (!r.reported.deleted) actions.push('<button class="btn small" data-msguser="' + r.reported.id + '">Message user</button>');
    if (!r.reported.deleted && r.reported.id !== me.id) actions.push('<button class="btn small danger" data-delreported="' + r.reported.id + '" data-name="' + esc(r.reported.name || r.reported.email || 'this user') + '">Delete user</button>');
    if (r.status === 'open') actions.push('<button class="btn small primary" data-resolve="' + r.id + '">Mark resolved</button>');
    return '<div class="reportcard ' + esc(r.status) + '" data-reportid="' + r.id + '">' +
      '<div class="reporthead"><span class="pill ' + (r.status === 'open' ? 'open' : 'used') + '">' + esc(r.status) + '</span> <span class="pill">' + (r.context === 'chat' ? 'From chat' : 'Profile') + '</span> <b>' + esc(r.reason) + '</b></div>' +
      '<div class="t-last">Reported: <b>' + person(r.reported) + '</b></div>' +
      '<div class="t-last hint">By ' + person(r.reporter) + ' · ' + esc(when) + '</div>' +
      (r.details ? '<p class="reportdetails">“' + esc(r.details) + '”</p>' : '') +
      (r.status === 'resolved' && r.resolvedAt ? '<div class="hint">Resolved ' + esc(fmtDate(r.resolvedAt)) + '</div>' : '') +
      '<div class="reportbtns">' + actions.join('') + '</div></div>';
  }
  async function loadReports() {
    const box = $('#reportsbody'); if (!box) return;
    let data;
    try { data = await api.adminReports(); } catch (e) { box.innerHTML = '<p class="hint">' + esc(e.message) + '</p>'; return; }
    if (!$('#reportsbody')) return;
    const badge = $('#reportcount');
    if (badge) { badge.hidden = !data.open; badge.textContent = data.open + ' open'; }
    const showResolved = !!state.showResolvedReports;
    const list = data.reports.filter(r => showResolved || r.status === 'open');
    const resolvedCount = data.reports.length - data.open;
    box.innerHTML = (list.length ? list.map(reportCardHtml).join('') : '<p class="hint">' + (data.reports.length ? 'No open reports. Nice.' : 'No reports yet.') + '</p>') +
      (resolvedCount ? '<button class="linkbtn" id="togglresolved" type="button">' + (showResolved ? 'Hide' : 'Show') + ' ' + resolvedCount + ' resolved report' + (resolvedCount === 1 ? '' : 's') + '</button>' : '');
    const openUser = (uid, focusMsg) => { state.modUser = Number(uid); state.modFocusMsg = !!focusMsg; renderModUser(state.modUser); };
    $$('[data-inspect]', box).forEach(b => b.onclick = () => openUser(b.dataset.inspect, false));
    $$('[data-msguser]', box).forEach(b => b.onclick = () => openUser(b.dataset.msguser, true));
    $$('[data-resolve]', box).forEach(b => b.onclick = async () => {
      b.disabled = true;
      try { await api.adminResolveReport(b.dataset.resolve); toast('Report marked resolved.'); } catch (e) { toast(e.message); }
      loadReports();
    });
    $$('[data-delreported]', box).forEach(b => b.onclick = async () => {
      if (!confirm('Delete ' + b.dataset.name + '? This removes their profile, photos, matches and messages. This cannot be undone.')) return;
      try { await api.adminDeleteUser(b.dataset.delreported); toast('User deleted.'); } catch (e) { toast(e.message); }
      renderMod();
    });
    if ($('#togglresolved')) $('#togglresolved').onclick = () => { state.showResolvedReports = !state.showResolvedReports; loadReports(); };
  }

  async function renderModUser(id) {
    shell(topBar('<button class="iconbtn" id="backmod">‹ All users</button>') + '<div id="moddetail"><p class="hint">Loading…</p></div>', { nav: true });
    $('#backmod').onclick = () => { state.modUser = null; renderMod(); };
    let d;
    try { d = await api.adminUser(id); } catch (e) { toast(e.message); state.modUser = null; return renderMod(); }
    const u = d.user;
    const box = $('#moddetail'); if (!box) return;
    const prefs = u.preferences || {};
    const prompts = promptEntries(u.prompts).map(([k, v]) => '<div class="prompt"><div class="q">' + esc(promptLabel(k)) + '</div><div class="a">' + esc(v) + '</div></div>').join('');
    box.innerHTML = '<h2 class="section-title">' + esc(u.name || '(no name)') + (u.isAdmin ? ' <span class="pill">Admin</span>' : '') + (u.violentSexualOffence === 'yes' ? ' <span class="pill danger">Offence disclosed</span>' : '') + '</h2>' +
      (u.violentSexualOffence === 'yes' ? '<div class="mod-safety-alert" role="alert"><strong>Safety disclosure:</strong> This user answered <strong>Yes</strong> to having been convicted of a violent or sexual offence.</div>' : '') +
      '<div class="photostrip">' + (u.photos.length ? u.photos.map(p => '<img src="' + esc(p.url) + '" alt="Photo of ' + esc(u.name) + '">').join('') : '<p class="hint">No photos.</p>') + '</div>' +
      '<dl class="kv"><dt>Email</dt><dd>' + esc(u.email) + '</dd><dt>Age</dt><dd>' + esc(u.age == null ? '—' : u.age) + '</dd><dt>Location</dt><dd>' + esc(u.location || '—') + '</dd>' +
      '<dt>Gender</dt><dd>' + esc(u.gender ? genderLabel(u.gender) : '—') + '</dd><dt>Invited by</dt><dd>' + esc(u.invitedByName || '—') + '</dd><dt>Joined</dt><dd>' + esc(fmtDate(u.createdAt)) + '</dd>' +
      '<dt>Matches</dt><dd>' + u.matchCount + '</dd><dt>Messages sent</dt><dd>' + u.messageCount + '</dd><dt>Invited</dt><dd>' + u.invitedCount + ' people</dd>' +
      '<dt>Invites</dt><dd>' + (u.invitesUnlimited ? 'Unlimited (admin)' : esc(u.invitesRemaining) + ' of ' + esc(u.inviteQuota) + ' left') + '</dd><dt>Suspended</dt><dd>' + (u.suspended ? 'Yes' : 'No') + '</dd></dl>' +
      (u.bio ? '<h3>Bio</h3><p class="bio">' + esc(u.bio) + '</p>' : '') + prompts +
      '<h3>Preferences</h3><p class="hint">Interested in: ' + esc((prefs.interestedIn || []).join(', ') || '—') + ' · Ages ' + esc(prefs.ageMin) + '–' + esc(prefs.ageMax) + ' · Looking for: ' + esc((prefs.lookingFor || []).map(lookingLabel).join(', ') || '—') + '</p>' +
      '<div class="panel" style="margin-top:16px"><b>Moderator messages</b><div class="msgs modpreview" id="modpreview"></div>' +
      '<form id="modsend" class="composer inline"><label class="sr-only" for="modinput">Message to user</label><input id="modinput" type="text" maxlength="2000" placeholder="Message ' + esc(u.name) + ' as the ' + esc(B.name) + ' team…" autocomplete="off"><button class="btn primary" type="submit">Send</button></form></div>' +
      '<div class="panel" style="margin-top:16px"><b>Invites</b>' +
      (u.invitesUnlimited ? '' : '<div class="row"><label for="addinv">Give extra invites</label><input id="addinv" type="number" min="1" max="1000" value="5" style="width:90px"><button class="btn small" id="grantinv">Add</button></div>') +
      '<button class="btn small" id="makecode">Create invite code for ' + esc(u.name) + '</button><div id="madecode"></div>' +
      (d.invites.length ? '<ul class="invitelist">' + d.invites.map(i => '<li class="invite ' + esc(i.status) + '"><code class="inv-code">' + esc(i.code) + '</code> <span class="pill ' + esc(i.status) + '">' + esc(i.status) + (i.usedBy ? ': ' + esc(i.usedBy.displayName) : '') + '</span></li>').join('') + '</ul>' : '<p class="hint">No invite codes created.</p>') + '</div>' +
      (u.id === me.id ? '' : '<div style="margin-top:20px"><button class="btn danger block" id="deluser">Delete this user</button></div>');

    const drawMod = msgs => {
      const p = $('#modpreview'); if (!p) return;
      p.innerHTML = msgs.length ? '' : '<p class="hint">No moderator messages yet.</p>';
      msgs.forEach(m => p.appendChild(modBubble(m, true)));
    };
    const loadMod = async () => { try { const r = await api.adminMessages(id); if (view === 'mod' && state.modUser === id) drawMod(r.messages); } catch {} };
    await loadMod();
    pollTimer = setInterval(() => { if (view === 'mod' && state.modUser === id) loadMod(); }, 4000);
    if (state.modFocusMsg) { state.modFocusMsg = false; const mi = $('#modinput'); if (mi) { mi.scrollIntoView({ block: 'center' }); mi.focus(); } }
    $('#modsend').onsubmit = async e => {
      e.preventDefault();
      const input = $('#modinput'); const body = input.value.trim();
      if (!body) return;
      input.value = '';
      try { await api.adminSendMessage(id, body); await loadMod(); } catch (err) { toast(err.message); input.value = body; }
    };
    if ($('#grantinv')) $('#grantinv').onclick = async () => {
      const add = Number($('#addinv').value);
      try { const r = await api.adminGrantInvites(id, { add }); toast('Added ' + add + ' invites. ' + r.user.invitesRemaining + ' left now.'); renderModUser(id); } catch (e) { toast(e.message); }
    };
    $('#makecode').onclick = async () => {
      try {
        const r = await api.adminGrantInvites(id, { createCode: true });
        const link = inviteLink(r.invite.code);
        $('#madecode').innerHTML = '<div class="hint" style="margin-top:8px">' + esc(link) + ' <button class="btn small" id="copymade">Copy link</button></div>';
        $('#copymade').onclick = async () => toast(await copyText(link) ? 'Invite link copied.' : 'Could not copy.');
      } catch (e) { toast(e.message); }
    };
    if ($('#deluser')) $('#deluser').onclick = async () => {
      if (!confirm('Delete ' + (u.name || u.email) + '? This removes their profile, photos, matches and messages. This cannot be undone.')) return;
      try { await api.adminDeleteUser(id); toast('User deleted.'); state.modUser = null; renderMod(); } catch (e) { toast(e.message); }
    };
  }

  boot();
})();
