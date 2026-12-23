// Local preview backend: the whole app running in the browser, used on static hosting
// (GitHub Pages) when no live server is reachable. Data lives in localStorage; uploaded
// photos live in IndexedDB. Same method names and results as the live API client.
(function () {
  const S = window.FUMBLE_SHARED, O = window.FUMBLE_OPTIONS, D = window.FUMBLE_DEMO;
  const KEY = 'fumble.local.v1';
  const now = () => new Date().toISOString();
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
  const err = (status, message) => Object.assign(new Error(message), { status });
  const clone = x => JSON.parse(JSON.stringify(x));

  // ---- IndexedDB for uploaded photo blobs ----
  let idbP;
  function idb() {
    if (!idbP) idbP = new Promise((res, rej) => {
      const r = indexedDB.open('fumble-photos', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('photos');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    return idbP;
  }
  async function idbOp(mode, fn) {
    const db = await idb();
    return new Promise((res, rej) => {
      const tx = db.transaction('photos', mode); const st = tx.objectStore('photos');
      const req = fn(st); tx.oncomplete = () => res(req && req.result); tx.onerror = () => rej(tx.error);
    });
  }
  const urlCache = new Map();

  // ---- password hashing (PBKDF2 via WebCrypto; the server uses scrypt) ----
  const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  async function hashPw(pw, saltHex) {
    saltHex = saltHex || hex(crypto.getRandomValues(new Uint8Array(16)));
    if (!crypto.subtle) return 'plain$' + pw; // non-secure context fallback (preview only)
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(saltHex), iterations: 120000, hash: 'SHA-256' }, key, 256);
    return 'pbkdf2$' + saltHex + '$' + hex(bits);
  }
  async function checkPw(pw, stored) {
    if (stored.startsWith('plain$')) return stored === 'plain$' + pw;
    const [, salt] = stored.split('$');
    return (await hashPw(pw, salt)) === stored;
  }

  // ---- state ----
  let db = null;
  function load() { try { db = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { db = null; } }
  function save() { localStorage.setItem(KEY, JSON.stringify(db)); }
  // Older preview data (before invites) gets the new collections.
  function upgrade() {
    if (!db) return;
    db.invites = db.invites || []; db.modMessages = db.modMessages || [];
    db.nextInvite = db.nextInvite || 1; db.nextMod = db.nextMod || 1;
    db.reports = db.reports || []; db.blocks = db.blocks || [];
    db.nextReport = db.nextReport || 1; db.nextBlock = db.nextBlock || 1;
    // Preview data saved before the roster grew: add the new demo profiles (photos are static files, so always current).
    if (db.users.some(isDemoAccount) && [D.viewer, ...D.profiles].some(pr => !db.users.some(u => isDemoAccount(u) && u.demo_key === pr.key))) syncDemoRoster();
    // Demo profiles saved before children / relationship types existed get their seed details (only while unset).
    const demoTraits = Object.fromEntries([D.viewer, ...D.profiles].map(p => [p.key, p]));
    for (const u of db.users) {
      if (u.has_children == null) u.has_children = '';
      if (u.smokes == null) u.smokes = '';
      if (u.drinks == null) u.drinks = '';
      if (u.drugs == null) u.drugs = '';
      if (u.religious == null) u.religious = '';
      if (u.political_views == null) u.political_views = '';
      if (u.violent_sexual_offence == null) u.violent_sexual_offence = '';
      if (u.pref_smokes == null) u.pref_smokes = 'any';
      if (u.pref_drinks == null) u.pref_drinks = 'any';
      if (u.pref_drugs == null) u.pref_drugs = 'any';
      if (u.pref_religious == null) u.pref_religious = 'any';
      if (!Array.isArray(u.pref_politics)) u.pref_politics = S.parsePrefPolitics(u.pref_politics);
      if (u.pref_children == null) u.pref_children = 'any';
      if (u.relationship_types == null) u.relationship_types = [];
      if (u.pref_relationship_types == null) u.pref_relationship_types = [];
      const t = u.is_demo && u.demo_key && demoTraits[u.demo_key];
      if (t && u.has_children === '' && !(u.relationship_types || []).length) { u.has_children = t.hasChildren || ''; u.relationship_types = (t.relationshipTypes || []).slice(); }
      if (t && isDemoAccount(u)) {
        if (!u.smokes && t.smokes) u.smokes = t.smokes;
        if (!u.drinks && t.drinks) u.drinks = t.drinks;
        if (!u.drugs && t.drugs) u.drugs = t.drugs;
        if (!u.religious && t.religious) u.religious = t.religious;
        if (!u.political_views && t.politicalViews) u.political_views = t.politicalViews;
        if (!u.violent_sexual_offence) u.violent_sexual_offence = t.violentSexualOffence || 'no';
      }
      // Demo profiles saved before interests existed get their seed interests (only while empty). Real accounts are never touched.
      if (u.interests == null) u.interests = [];
      if (t && isDemoAccount(u) && !(u.interests || []).length && (t.interests || []).length) u.interests = t.interests.slice();
      // The former gender id "spectrasexual" is now "spectragender" (same migration as the server).
      if (u.gender === 'spectrasexual') u.gender = 'spectragender';
      if (u.prefs && Array.isArray(u.prefs.interestedIn) && u.prefs.interestedIn.includes('spectrasexual')) u.prefs.interestedIn = [...new Set(u.prefs.interestedIn.map(x => (x === 'spectrasexual' ? 'spectragender' : x)))];
      // Sexual orientation: demo profiles saved before it existed get their seed orientation (only while empty).
      if (u.sexual_orientation == null) u.sexual_orientation = '';
      if (u.pref_orientations == null) u.pref_orientations = [];
      if (t && isDemoAccount(u) && !u.sexual_orientation && t.sexualOrientation) u.sexual_orientation = t.sexualOrientation;
    }
    for (const u of db.users) { if (u.invite_quota == null) u.invite_quota = 5; if (u.is_admin == null) u.is_admin = 0; if (u.invited_by_user_id == null) u.invited_by_user_id = null; }
  }

  // Preview copies of the demo roster tools (server: src/seed.js syncDemoRoster).
  const chatbotOn = () => db.demoChatbot !== false;
  function syncDemoRoster() {
    const demos = db.users.filter(isDemoAccount);
    if (!demos.length) return { added: 0, refreshed: 0 };
    const byKey = Object.fromEntries(demos.filter(d => d.demo_key).map(d => [d.demo_key, d]));
    let added = 0, refreshed = 0;
    const pw = demos[0].password_hash;
    for (const pr of [D.viewer, ...D.profiles]) {
      const u = byKey[pr.key];
      if (!u) {
        const nu = mkUser(pr, db.nextUser++, pr === D.viewer ? D.viewer.email : pr.key + '@demo.fumble.app', pw, true);
        db.users.push(nu); byKey[pr.key] = nu; added++;
      } else {
        u.photos = demoPhotos(pr.key, pr.photos || 1); refreshed++;
      }
    }
    const robin = byKey[D.viewer.key];
    if (robin) for (const pr of D.profiles) if (pr.likesViewer && byKey[pr.key] && !db.swipes.some(x => x.from === byKey[pr.key].id && x.to === robin.id)) like(byKey[pr.key].id, robin.id);
    save();
    return { added, refreshed };
  }

  const demoCaptionFor = (u, i) => (u && u.demo_key && D.photoCaptions && D.photoCaptions[u.demo_key] && D.photoCaptions[u.demo_key][i]) || '';
  function demoPhotos(key, n) {
    const caps = (D.photoCaptions && D.photoCaptions[key]) || [];
    const arr = [{ id: uid(), url: 'demo/' + key + '.jpg', caption: caps[0] || '' }];
    if (n > 1) arr.push({ id: uid(), url: 'demo/' + key + '-2.jpg', caption: caps[1] || '' });
    return arr;
  }
  function mkUser(p, id, email, pwHash, isDemo) {
    const ll = (typeof p.lat === 'number' && typeof p.lng === 'number') ? [p.lat, p.lng] : S.locate(p.city);
    return {
      id, email, password_hash: pwHash, is_demo: isDemo ? 1 : 0, demo_key: p.key || null,
      display_name: p.name || '', birthdate: p.birthdate || null, gender: p.gender || null, city: p.city || '',
      lat: ll ? ll[0] : null, lng: ll ? ll[1] : null, bio: p.bio || '',       prompts: p.prompts || {}, prefs: p.prefs || {}, invite_quota: 5, is_admin: 0, invited_by_user_id: null,
      has_children: p.hasChildren || '', smokes: p.smokes || '', drinks: p.drinks || '', drugs: p.drugs || '', religious: p.religious || '', political_views: p.politicalViews || '', violent_sexual_offence: p.violentSexualOffence || (isDemo ? 'no' : ''), relationship_types: (p.relationshipTypes || []).slice(), pref_children: 'any', pref_smokes: 'any', pref_drinks: 'any', pref_drugs: 'any', pref_religious: 'any', pref_politics: [], pref_relationship_types: [], interests: (p.interests || []).slice(), sexual_orientation: p.sexualOrientation || '', pref_orientations: [],
      photos: p.key ? demoPhotos(p.key, p.photos || 1) : [], created_at: now(),
    };
  }
  function like(from, to) {
    db.swipes = db.swipes.filter(s => !(s.from === from && s.to === to));
    db.swipes.push({ from, to, direction: 'like', at: now() });
  }
  function makeMatch(a, b) {
    const [x, y] = a < b ? [a, b] : [b, a];
    like(a, b); like(b, a);
    let m = db.matches.find(m => m.a === x && m.b === y);
    if (!m) { m = { id: db.nextMatch++, a: x, b: y, at: now() }; db.matches.push(m); }
    else if (m.unmatched_at) { m.unmatched_at = null; m.unmatched_by = null; }
    return m;
  }
  function addMsg(matchId, sender, body) { db.messages.push({ id: db.nextMsg++, match_id: matchId, sender_id: sender, body, at: now() }); }

  async function seed() {
    const pw = await hashPw(D.password);
    db = { users: [], swipes: [], matches: [], messages: [], invites: [], modMessages: [], nextUser: 1, nextMatch: 1, nextMsg: 1, nextInvite: 1, nextMod: 1, session: null };
    const robin = mkUser(D.viewer, db.nextUser++, D.viewer.email, pw, true);
    robin.is_admin = 1; // the demo login can try the Mod tab in the preview
    db.users.push(robin);
    const ids = {};
    for (const p of D.profiles) { const u = mkUser(p, db.nextUser++, p.key + '@demo.fumble.app', pw, true); db.users.push(u); ids[p.key] = u.id; }
    for (const p of D.profiles) {
      if (p.likesViewer) like(ids[p.key], robin.id);
      if (p.matched) {
        const m = makeMatch(robin.id, ids[p.key]);
        for (const [who, body] of p.chat || []) addMsg(m.id, who === 'me' ? robin.id : ids[p.key], body);
      }
    }
    save();
  }
  function welcomeNewUser(userId) {
    const byKey = Object.fromEntries(db.users.filter(u => u.demo_key).map(u => [u.demo_key, u.id]));
    for (const p of D.profiles.filter(p => p.likesViewer)) if (byKey[p.key]) like(byKey[p.key], userId);
    if (byKey.priya) {
      const m = makeMatch(userId, byKey.priya);
      addMsg(m.id, byKey.priya, "Hi, I'm Priya! Welcome to the app. Say hello whenever you like.");
    }
  }

  // Seeded demo accounts only (is_demo on the reserved demo domains); mirrors src/seed.js.
  const isDemoAccount = u => !!u.is_demo && /@(demo\.)?fumble\.app$/i.test(String(u.email || ''));
  async function addDemoProfiles() {
    if (db.users.some(isDemoAccount)) return false;
    const pw = await hashPw(D.password);
    const robin = mkUser(D.viewer, db.nextUser++, D.viewer.email, pw, true);
    db.users.push(robin);
    const ids = {};
    for (const p of D.profiles) { const u = mkUser(p, db.nextUser++, p.key + '@demo.fumble.app', pw, true); db.users.push(u); ids[p.key] = u.id; }
    for (const p of D.profiles) {
      if (p.likesViewer) like(ids[p.key], robin.id);
      if (p.matched) {
        const m = makeMatch(robin.id, ids[p.key]);
        for (const [who, body] of p.chat || []) addMsg(m.id, who === 'me' ? robin.id : ids[p.key], body);
      }
    }
    save();
    return true;
  }
  function removeDemoProfiles() {
    const ids = new Set(db.users.filter(isDemoAccount).map(u => u.id));
    if (!ids.size) return 0;
    const matchIds = new Set(db.matches.filter(m => ids.has(m.a) || ids.has(m.b)).map(m => m.id));
    db.messages = db.messages.filter(m => !matchIds.has(m.match_id));
    db.matches = db.matches.filter(m => !matchIds.has(m.id));
    db.swipes = db.swipes.filter(s => !ids.has(s.from) && !ids.has(s.to));
    db.blocks = db.blocks.filter(b => !ids.has(b.blocker_id) && !ids.has(b.blocked_id));
    db.modMessages = db.modMessages.filter(m => !ids.has(m.user_id));
    db.invites = db.invites.filter(i => !(ids.has(i.created_by_user_id) && !i.used_at));
    db.users.forEach(u => { if (ids.has(u.invited_by_user_id)) u.invited_by_user_id = null; });
    db.users = db.users.filter(u => !ids.has(u.id));
    if (ids.has(db.session)) db.session = null;
    save();
    return ids.size;
  }

  const me = () => { const u = db.session && db.users.find(u => u.id === db.session); if (!u) throw err(401, 'Please log in.'); return u; };
  const userById = id => db.users.find(u => u.id === Number(id));

  async function photoUrl(p) {
    if (!p.blobKey) return p.url;
    if (urlCache.has(p.blobKey)) return urlCache.get(p.blobKey);
    const blob = await idbOp('readonly', st => st.get(p.blobKey));
    const url = blob ? URL.createObjectURL(blob) : '';
    urlCache.set(p.blobKey, url);
    return url;
  }
  async function photosOf(u) {
    const out = [];
    for (let i = 0; i < u.photos.length; i++) out.push({ id: u.photos[i].id, url: await photoUrl(u.photos[i]), position: i, caption: u.photos[i].caption != null ? u.photos[i].caption : demoCaptionFor(u, i) });
    return out;
  }
  async function publicProfile(u) {
    return { id: u.id, displayName: u.display_name, age: S.ageFrom(u.birthdate), gender: u.gender, city: u.city, bio: u.bio,
      prompts: clone(u.prompts || {}), lookingFor: S.parsePrefs(u.prefs).lookingFor,
      hasChildren: S.hasChildrenOf(u), smokes: S.smokesOf(u), drinks: S.drinksOf(u), drugs: S.drugsOf(u), religious: S.religiousOf(u), politicalViews: S.politicalViewsOf(u), violentSexualOffence: S.violentSexualOffenceOf(u), relationshipTypes: S.parseRelTypes(u.relationship_types), sexualOrientation: S.orientationOf(u), interests: S.parseInterests(u.interests), photos: await photosOf(u) };
  }
  async function meProfile(u) {
    return Object.assign(await publicProfile(u), { email: u.email, birthdate: u.birthdate, prefs: S.parsePrefs(u.prefs), profileComplete: S.profileComplete(u, u.photos.length), isAdmin: !!u.is_admin,
      prefChildren: S.prefChildrenOf(u), prefSmokes: S.prefSmokesOf(u), prefDrinks: S.prefDrinksOf(u), prefDrugs: S.prefDrugsOf(u), prefReligious: S.prefReligiousOf(u), prefPolitics: S.parsePrefPolitics(u.pref_politics), prefRelationshipTypes: S.parseRelTypes(u.pref_relationship_types), prefOrientations: S.parseOrientations(u.pref_orientations),
      lat: u.lat == null ? null : u.lat, lng: u.lng == null ? null : u.lng });
  }
  const prefsRow = u => Object.assign({}, u, { prefs: JSON.stringify(u.prefs || {}) });

  async function resizeImage(file) {
    // Shrink uploads so IndexedDB stays small, and re-encode (drops EXIF/GPS).
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, 800 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      return await new Promise(r => c.toBlob(r, 'image/jpeg', 0.72));
    } catch { return file; }
  }

  const REPORT_REASONS = ['Fake profile / spam', 'Harassment / abusive', 'Inappropriate photos', 'Underage', 'Other'];
  const blockedBetween = (a, b) => (db.blocks || []).some(x => (x.blocker_id === a && x.blocked_id === b) || (x.blocker_id === b && x.blocked_id === a));
  const blockedIds = a => { const s = new Set(); for (const x of db.blocks || []) { if (x.blocker_id === a) s.add(x.blocked_id); if (x.blocked_id === a) s.add(x.blocker_id); } return s; };
  function undoCheck(uid) {
    const mine = db.swipes.map((s, i) => ({ s, i })).filter(x => x.s.from === uid);
    if (!mine.length) return { ok: false, status: 404, code: 'nothing_to_undo', error: 'Nothing to undo yet.' };
    mine.sort((a, b) => String(b.s.at).localeCompare(String(a.s.at)) || b.i - a.i);
    const sw = mine[0].s;
    if (Date.now() - Date.parse(sw.at) > 24 * 3600e3) return { ok: false, status: 404, code: 'nothing_to_undo', error: 'Your last swipe is more than 24 hours old, so it can’t be undone.' };
    const m = db.matches.find(m => (m.a === uid && m.b === sw.to) || (m.b === uid && m.a === sw.to));
    if (m && db.messages.some(x => x.match_id === m.id)) return { ok: false, status: 409, code: 'conversation_started', error: 'You can’t undo this one: you’ve already started chatting with this person.' };
    return { ok: true, swipe: sw, match: m || null };
  }

  const api = {
    mode: 'local',
    base: '',
    async init() { load(); if (!db) await seed(); upgrade(); save(); },
    async resetLocal() {
      try { await idbOp('readwrite', st => st.clear()); } catch {}
      localStorage.removeItem(KEY); db = null; await seed();
    },

    async signup({ email, password, displayName, inviteCode }) {
      const v = S.validateSignup({ email, password, displayName });
      if (v.error) throw err(400, v.error);
      if (db.users.some(u => u.email === v.value.email)) throw err(409, 'There is already an account with that email. Try logging in.');
      const u = mkUser({ name: v.value.displayName }, db.nextUser++, v.value.email, await hashPw(v.value.password), false);
      // Preview is not invite-only, but a valid invite code is still recorded.
      const norm = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (norm(inviteCode)) {
        const inv = db.invites.find(i => norm(i.code) === norm(inviteCode));
        if (!inv || inv.used_at || inv.revoked_at) throw err(403, 'That invite code is not valid. It may have been used or revoked.');
        inv.used_at = now(); inv.used_by_user_id = u.id; u.invited_by_user_id = inv.created_by_user_id;
      }
      db.users.push(u); welcomeNewUser(u.id); db.session = u.id; save();
      return { user: await meProfile(u) };
    },
    async login({ email, password }) {
      const u = db.users.find(u => u.email === String(email || '').trim().toLowerCase());
      if (!u || !(await checkPw(String(password || ''), u.password_hash))) throw err(401, 'Email or password is not right.');
      db.session = u.id; save();
      return { user: await meProfile(u) };
    },
    async logout() { db.session = null; save(); return { ok: true }; },
    async me() { try { return { user: await meProfile(me()) }; } catch { return { user: null }; } },

    // Static preview: location search uses the built-in place list (no internet lookups).
    async geocode(q) {
      me();
      const query = String(q || '').trim().slice(0, 100);
      if (query.length < 2) throw err(400, 'Type at least 2 letters of a place name.');
      return { query, results: window.FUMBLE_PLACES.searchLocal(query, 8), source: 'builtin' };
    },
    async reverseGeocode(lat, lng) {
      me();
      lat = Number(lat); lng = Number(lng);
      if (!isFinite(lat) || !isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) throw err(400, 'Invalid coordinates.');
      const near = window.FUMBLE_PLACES.nearestLocal(lat, lng);
      return { place: near && near.distanceKm <= 40 ? near : null, source: 'builtin' };
    },

    async updateProfile(body) {
      const u = me();
      const v = S.validateProfile(body, u);
      if (v.error) throw err(400, v.error);
      const x = S.validateProfileExtras(body);
      if (x.error) throw err(400, x.error);
      const val = Object.assign({}, v.value, x.value);
      if (body.interests !== undefined) {
        const it = S.validateInterests(body.interests);
        if (it.error) throw err(400, it.error);
        val.interests = it.value;
      }
      if (val.prompts !== undefined) val.prompts = JSON.parse(val.prompts);
      if (val.relationship_types !== undefined) val.relationship_types = JSON.parse(val.relationship_types);
      const so = S.validateOrientation(body);
      if (so.error) throw err(400, so.error);
      Object.assign(val, so.value);
      Object.assign(u, val); save();
      return { user: await meProfile(u) };
    },
    async getPreferences() { const u = me(); return { prefs: S.parsePrefs(u.prefs), prefChildren: S.prefChildrenOf(u), prefSmokes: S.prefSmokesOf(u), prefDrinks: S.prefDrinksOf(u), prefDrugs: S.prefDrugsOf(u), prefReligious: S.prefReligiousOf(u), prefPolitics: S.parsePrefPolitics(u.pref_politics), prefRelationshipTypes: S.parseRelTypes(u.pref_relationship_types), prefOrientations: S.parseOrientations(u.pref_orientations) }; },
    async updatePreferences(body) {
      const u = me();
      const v = S.validatePrefs(body);
      if (v.error) throw err(400, v.error);
      const x = S.validatePrefExtras(body);
      if (x.error) throw err(400, x.error);
      u.prefs = Object.assign(S.parsePrefs(u.prefs), v.value);
      if (x.value.pref_children !== undefined) u.pref_children = x.value.pref_children;
      if (x.value.pref_smokes !== undefined) u.pref_smokes = x.value.pref_smokes;
      if (x.value.pref_drinks !== undefined) u.pref_drinks = x.value.pref_drinks;
      if (x.value.pref_drugs !== undefined) u.pref_drugs = x.value.pref_drugs;
      if (x.value.pref_religious !== undefined) u.pref_religious = x.value.pref_religious;
      if (x.value.pref_politics !== undefined) u.pref_politics = JSON.parse(x.value.pref_politics);
      if (x.value.pref_relationship_types !== undefined) u.pref_relationship_types = JSON.parse(x.value.pref_relationship_types);
      const po = S.validatePrefOrientations(body);
      if (po.error) throw err(400, po.error);
      if (po.value.pref_orientations !== undefined) u.pref_orientations = JSON.parse(po.value.pref_orientations);
      save();
      return { prefs: u.prefs, prefChildren: S.prefChildrenOf(u), prefSmokes: S.prefSmokesOf(u), prefDrinks: S.prefDrinksOf(u), prefDrugs: S.prefDrugsOf(u), prefReligious: S.prefReligiousOf(u), prefPolitics: S.parsePrefPolitics(u.pref_politics), prefRelationshipTypes: S.parseRelTypes(u.pref_relationship_types), prefOrientations: S.parseOrientations(u.pref_orientations) };
    },

    async uploadPhotos(files, caption) {
      const u = me();
      const cap = S.cleanPhotoCaption(caption);
      if (cap.error) throw err(400, cap.error);
      if (!files.length) throw err(400, 'No photo received.');
      if (u.photos.length + files.length > 5) throw err(400, 'You can have up to 5 photos.');
      for (const f of files) {
        if (f.type && !/^image\//.test(f.type)) throw err(415, 'Please upload an image.');
        const blob = f.type === 'image/jpeg' && f.size <= 200 * 1024 ? f : await resizeImage(f);
        const key = uid();
        await idbOp('readwrite', st => st.put(blob, key));
        u.photos.push({ id: key, blobKey: key, caption: cap.value });
      }
      save();
      return { photos: await photosOf(u) };
    },
    async deletePhoto(id) {
      const u = me();
      const p = u.photos.find(p => p.id === id);
      if (!p) throw err(404, 'Photo not found.');
      if (p.blobKey) { try { await idbOp('readwrite', st => st.delete(p.blobKey)); } catch {} }
      u.photos = u.photos.filter(p => p.id !== id); save();
      return { photos: await photosOf(u) };
    },
    async reorderPhotos(ids) {
      const u = me();
      const mine = u.photos.map(p => p.id);
      if (ids.length !== mine.length || !ids.every(id => mine.includes(id))) throw err(400, 'Photo order must list each of your photos once.');
      u.photos = ids.map(id => u.photos.find(p => p.id === id)); save();
      return { photos: await photosOf(u) };
    },
    // Add / edit / clear the comment on one of your own photos.
    async setPhotoCaption(id, caption) {
      const u = me();
      const p = u.photos.find(p => String(p.id) === String(id));
      if (!p) throw err(404, 'Photo not found.');
      const cap = S.cleanPhotoCaption(caption);
      if (cap.error) throw err(400, cap.error);
      p.caption = cap.value; save();
      return { photos: await photosOf(u) };
    },
    // Replace / re-crop one of your own photos in place: same id, same slot.
    async replacePhoto(id, file) {
      const u = me();
      const p = u.photos.find(p => p.id === id);
      if (!p) throw err(404, 'Photo not found.');
      if (!file) throw err(400, 'No photo received.');
      if (file.type && !/^image\/(jpeg|png|webp)$/.test(file.type)) throw err(400, 'Please upload a JPEG, PNG or WebP image.');
      const blob = file.type === 'image/jpeg' && file.size <= 200 * 1024 ? file : await resizeImage(file);
      const key = uid();
      await idbOp('readwrite', st => st.put(blob, key));
      if (p.blobKey && p.blobKey !== key) {
        try { await idbOp('readwrite', st => st.delete(p.blobKey)); } catch {}
        if (urlCache.has(p.blobKey)) { try { URL.revokeObjectURL(urlCache.get(p.blobKey)); } catch {} urlCache.delete(p.blobKey); }
      }
      p.blobKey = key; delete p.url;
      save();
      return { photos: await photosOf(u) };
    },

    async discover() {
      const u = me();
      const swiped = new Set(db.swipes.filter(s => s.from === u.id).map(s => s.to));
      const blocked = blockedIds(u.id);
      const likedMe = new Set(db.swipes.filter(s => s.to === u.id && s.direction === 'like').map(s => s.from));
      const out = [];
      for (const c of db.users) {
        if (c.id === u.id || swiped.has(c.id) || blocked.has(c.id) || !c.photos.length) continue;
        if (!S.compatible(prefsRow(u), prefsRow(c)) || !S.matchesExtras(u, c)) continue;
        const p = await publicProfile(c);
        const d = S.distanceKm(u, c);
        p.distanceKm = d == null ? null : Math.round(d);
        out.push({ p, liked: likedMe.has(c.id), d, city: c.city });
      }
      // People who already like you first, then nearest first within each group (same as GET /api/discover).
      const sorted = S.orderDiscover(out, u.city).map(x => x.p);
      return { candidates: sorted, profileComplete: S.profileComplete(u, u.photos.length), canUndo: undoCheck(u.id).ok };
    },
    // Everyone else who shares an interest, nearest first (known distance, then same city, then the rest).
    // Excludes you and anyone blocked in either direction. Mirrors GET /api/interests/profiles.
    async interestProfiles(tag) {
      const u = me();
      const t = S.cleanInterest(tag).replace(/^#+\s*/, '').trim();
      if (!t) throw err(400, 'Choose an interest.');
      const blocked = blockedIds(u.id);
      const cityKey = c => String(c || '').toLowerCase().split(',')[0].trim();
      const myCity = cityKey(u.city);
      const out = [];
      for (const c of db.users) {
        if (c.id === u.id || blocked.has(c.id) || c.suspended || !c.photos.length) continue;
        if (!S.hasInterest(c.interests, t)) continue;
        const p = await publicProfile(c);
        const d = S.distanceKm(u, c);
        p.distanceKm = d == null ? null : Math.round(d);
        p.distanceMiles = d == null ? null : Math.round(d * 0.621371);
        p.sameCity = !!(myCity && cityKey(c.city) === myCity);
        const m = db.matches.find(m => (m.a === u.id && m.b === c.id) || (m.b === u.id && m.a === c.id));
        p.matchId = m ? m.id : null; p.matched = !!m;
        const sw = db.swipes.find(s => s.from === u.id && s.to === c.id);
        p.swiped = sw ? sw.direction : null;
        p._rank = d != null ? 0 : p.sameCity ? 1 : 2;
        p._d = d == null ? Infinity : d;
        out.push(p);
      }
      out.sort((a, b) => a._rank - b._rank || a._d - b._d || String(a.displayName).localeCompare(String(b.displayName)));
      out.forEach(p => { delete p._rank; delete p._d; });
      const shared = out.length ? (out[0].interests.find(x => S.interestKey(x) === S.interestKey(t)) || t) : t;
      return { tag: shared, count: out.length, profiles: out };
    },
    async swipe(userId, direction) {
      const u = me();
      const toId = Number(userId);
      if (!['like', 'pass'].includes(direction) || !toId) throw err(400, 'Send userId and direction.');
      const target = userById(toId);
      if (!target) throw err(404, 'That person is no longer here.');
      if (blockedBetween(u.id, toId)) throw err(403, 'You can’t interact with this person.');
      db.swipes = db.swipes.filter(s => !(s.from === u.id && s.to === toId));
      db.swipes.push({ from: u.id, to: toId, direction, at: now() });
      let matched = false, match = null;
      // Demo mode for the moderator: liking a seeded demo profile makes it like you back (instant match).
      if (direction === 'like' && u.is_admin && isDemoAccount(target)) like(toId, u.id);
      if (direction === 'like' && db.swipes.some(s => s.from === toId && s.to === u.id && s.direction === 'like')) {
        const m = makeMatch(u.id, toId); matched = true; match = { id: m.id, user: await publicProfile(target) };
      }
      save();
      return { ok: true, matched, match };
    },
    async undoSwipe() {
      const u = me();
      const chk = undoCheck(u.id);
      if (!chk.ok) throw Object.assign(err(chk.status, chk.error), { code: chk.code });
      const sw = chk.swipe;
      db.swipes.splice(db.swipes.indexOf(sw), 1);
      if (chk.match) {
        db.messages = db.messages.filter(x => x.match_id !== chk.match.id);
        db.pending = (db.pending || []).filter(x => x.match_id !== chk.match.id);
        db.matches = db.matches.filter(m => m.id !== chk.match.id);
      }
      const target = userById(sw.to);
      let profile = null;
      if (target && !blockedBetween(u.id, target.id)) {
        profile = await publicProfile(target);
        const d = S.distanceKm(u, target);
        profile.distanceKm = d == null ? null : Math.round(d);
      }
      save();
      return { ok: true, profile, direction: sw.direction, matchRemoved: !!chk.match, canUndo: undoCheck(u.id).ok };
    },
    async report({ reported_user_id, context = 'profile', reason, details = '', match_id } = {}) {
      const u = me();
      const reportedId = Number(reported_user_id);
      if (!reportedId) throw err(400, 'Choose who you are reporting.');
      if (reportedId === u.id) throw err(400, 'You cannot report yourself.');
      if (!userById(reportedId)) throw err(404, 'That person is no longer here.');
      if (!['profile', 'chat'].includes(context)) throw err(400, 'context must be profile or chat.');
      const norm = v => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
      const why = REPORT_REASONS.find(x => norm(x) === norm(reason));
      if (!why) throw err(400, 'Choose a reason for the report.');
      details = String(details || '').trim();
      if (details.length > 500) throw err(400, 'Please keep the note under 500 characters.');
      let matchId = null;
      if (match_id !== undefined && match_id !== null && match_id !== '') {
        const m = this.myMatch(u, match_id);
        if (!m) throw err(404, 'Match not found.');
        if ((m.a === u.id ? m.b : m.a) !== reportedId) throw err(400, 'That chat is not with the person you are reporting.');
        matchId = m.id;
      }
      const r = { id: db.nextReport++, reporter_id: u.id, reported_user_id: reportedId, context, match_id: matchId, reason: why, details, status: 'open', created_at: now(), resolved_at: null, resolved_by: null };
      db.reports.push(r); save();
      return { ok: true, report: { id: r.id, context, reason: why, status: 'open' }, message: 'Report sent to the moderator' };
    },
    async block(blockedUserId) {
      const u = me();
      const blockedId = Number(blockedUserId);
      if (!blockedId) throw err(400, 'Choose who you are blocking.');
      if (blockedId === u.id) throw err(400, 'You cannot block yourself.');
      if (!userById(blockedId)) throw err(404, 'That person is no longer here.');
      if (!db.blocks.some(b => b.blocker_id === u.id && b.blocked_id === blockedId)) db.blocks.push({ id: db.nextBlock++, blocker_id: u.id, blocked_id: blockedId, created_at: now() });
      const gone = new Set(db.matches.filter(m => (m.a === u.id && m.b === blockedId) || (m.b === u.id && m.a === blockedId)).map(m => m.id));
      db.messages = db.messages.filter(x => !gone.has(x.match_id));
      db.pending = (db.pending || []).filter(x => !gone.has(x.match_id));
      db.matches = db.matches.filter(m => !gone.has(m.id));
      save();
      return { ok: true };
    },
    async adminReports() {
      this._admin();
      const who = id => { const x = userById(id); return x ? { id: x.id, name: x.display_name, displayName: x.display_name, email: x.email, deleted: false } : { id, name: '(deleted user)', displayName: '(deleted user)', email: null, deleted: true }; };
      const reports = db.reports.slice().sort((a, b) => ((a.status === 'open') === (b.status === 'open') ? (b.created_at.localeCompare(a.created_at) || b.id - a.id) : a.status === 'open' ? -1 : 1))
        .map(r => ({ id: r.id, context: r.context, matchId: r.match_id || null, reason: r.reason, details: r.details || '', status: r.status, createdAt: r.created_at, resolvedAt: r.resolved_at || null, resolvedBy: r.resolved_by || null, reporter: who(r.reporter_id), reported: who(r.reported_user_id) }));
      return { reports, open: reports.filter(r => r.status === 'open').length, total: reports.length };
    },
    async adminResolveReport(id) {
      const a = this._admin();
      const r = db.reports.find(x => x.id === Number(id));
      if (!r) throw err(404, 'Report not found.');
      if (r.status !== 'resolved') { r.status = 'resolved'; r.resolved_at = now(); r.resolved_by = a.id; save(); }
      return { ok: true, report: (await this.adminReports()).reports.find(x => x.id === r.id) };
    },
    async resetPasses() {
      const u = me();
      const before = db.swipes.length;
      db.swipes = db.swipes.filter(s => !(s.from === u.id && s.direction === 'pass'));
      save();
      return { restored: before - db.swipes.length };
    },

    async matches() {
      const u = me();
      const out = [];
      for (const m of db.matches.filter(m => (m.a === u.id || m.b === u.id) && !m.unmatched_at)) {
        const other = userById(m.a === u.id ? m.b : m.a);
        if (!other || blockedBetween(u.id, other.id)) continue;
        this._purgeChatPhotos();
        const msgs = db.messages.filter(x => x.match_id === m.id);
        const last = msgs[msgs.length - 1];
        out.push({ id: m.id, user: await publicProfile(other), createdAt: m.at,
          lastMessage: last ? Object.assign({ id: last.id, body: this._previewBody(last), mine: last.sender_id === u.id, createdAt: last.at }, this._photoFields(last)) : null });
      }
      out.sort((a, b) => String(b.lastMessage ? b.lastMessage.createdAt : b.createdAt).localeCompare(String(a.lastMessage ? a.lastMessage.createdAt : a.createdAt)));
      return { matches: out };
    },
    async searchMatches(q) {
      const u = me();
      const query = String(q || '').trim().slice(0, 100);
      if (!query) return { query: '', matches: [] };
      const qLower = query.toLowerCase();
      const makeSnippet = body => {
        const text = String(body || '');
        if (text.length <= 90) return text;
        const idx = text.toLowerCase().indexOf(qLower);
        if (idx < 0) return text.slice(0, 90) + '…';
        const start = Math.max(0, idx - 28);
        const end = Math.min(text.length, idx + query.length + 45);
        return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
      };
      this._purgeChatPhotos();
      const out = [];
      for (const m of db.matches.filter(m => (m.a === u.id || m.b === u.id) && !m.unmatched_at)) {
        const other = userById(m.a === u.id ? m.b : m.a);
        if (!other || blockedBetween(u.id, other.id)) continue;
        const prof = await publicProfile(other);
        const matchedFields = [];
        if (String(prof.displayName || '').toLowerCase().includes(qLower)) matchedFields.push('name');
        if (String(prof.city || '').toLowerCase().includes(qLower)) matchedFields.push('location');
        if (String(prof.bio || '').toLowerCase().includes(qLower)) matchedFields.push('bio');
        if ((prof.interests || []).some(tag => String(tag).toLowerCase().includes(qLower))) matchedFields.push('interests');
        const msgs = db.messages.filter(x => x.match_id === m.id);
        const matchedMsgs = msgs.filter(x => String(x.body || '').toLowerCase().includes(qLower)).reverse();
        if (!matchedFields.length && !matchedMsgs.length) continue;
        const last = msgs[msgs.length - 1];
        const hit = matchedMsgs[0] || null;
        out.push({
          id: m.id,
          user: prof,
          createdAt: m.at,
          lastMessage: last ? Object.assign({ id: last.id, body: this._previewBody(last), mine: last.sender_id === u.id, createdAt: last.at }, this._photoFields(last)) : null,
          matchedFields,
          matchedMessage: hit ? {
            id: hit.id,
            body: hit.body,
            snippet: makeSnippet(hit.body),
            mine: hit.sender_id === u.id,
            createdAt: hit.at,
            count: matchedMsgs.length,
          } : null,
        });
      }
      out.sort((a, b) => {
        const aName = a.matchedFields.includes('name') ? 1 : 0;
        const bName = b.matchedFields.includes('name') ? 1 : 0;
        if (aName !== bName) return bName - aName;
        const aTs = String((a.matchedMessage && a.matchedMessage.createdAt) || (a.lastMessage && a.lastMessage.createdAt) || a.createdAt);
        const bTs = String((b.matchedMessage && b.matchedMessage.createdAt) || (b.lastMessage && b.lastMessage.createdAt) || b.createdAt);
        return bTs.localeCompare(aTs);
      });
      return { query, matches: out };
    },
    // ---- chat photos (preview): stored as data URLs, cleared 24 hours after sending ----
    _purgeChatPhotos() {
      const t = new Date().toISOString();
      let changed = false;
      for (const x of db.messages) {
        if (x.image_data && x.image_expires_at && x.image_expires_at <= t) { x.image_data = null; x.image_expired = 1; changed = true; }
      }
      if (changed) save();
    },
    _photoFields(x) { return { image_data: x.image_data || null, image_expires_at: x.image_expires_at || null, image_expired: x.image_expired ? 1 : 0, hasPhoto: !!(x.image_data || x.image_expired || x.image_expires_at) }; },
    _previewBody(x) {
      if (x.body) return x.body;
      if (x.image_expired && !x.image_data) return '📷 Photo (disappeared)';
      if (x.image_data || x.image_expires_at) return '📷 Photo';
      return x.body || '';
    },
    _parseChatImage(image) {
      if (typeof image !== 'string') throw err(400, 'Please send a JPEG, PNG or WebP photo.');
      const m = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(image.trim());
      if (!m) throw err(400, 'Please send a JPEG, PNG or WebP photo.');
      let bin;
      try { bin = atob(m[2].replace(/\s+/g, '')); } catch { throw err(400, 'Please send a JPEG, PNG or WebP photo.'); }
      if (!bin.length) throw err(400, 'Please send a JPEG, PNG or WebP photo.');
      if (bin.length > 300 * 1024) throw err(400, 'That photo is too large. Try a smaller one.');
      const b = i => bin.charCodeAt(i);
      const jpeg = bin.length > 3 && b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff;
      const png = bin.length > 8 && b(0) === 0x89 && bin.slice(1, 4) === 'PNG';
      const webp = bin.length > 12 && bin.slice(0, 4) === 'RIFF' && bin.slice(8, 12) === 'WEBP';
      if (!jpeg && !png && !webp) throw err(400, 'Please send a JPEG, PNG or WebP photo.');
      return 'data:' + (jpeg ? 'image/jpeg' : png ? 'image/png' : 'image/webp') + ';base64,' + m[2].replace(/\s+/g, '');
    },
    myMatch(u, id) { const m = db.matches.find(m => m.id === Number(id)); return m && (m.a === u.id || m.b === u.id) && !m.unmatched_at && !blockedBetween(m.a, m.b) ? m : null; },
    // Preview copies of POST /api/matches/:id/unmatch and /restore (reversible unmatch, chat kept).
    async unmatch(matchId) {
      const u = me();
      const m = db.matches.find(m => m.id === Number(matchId));
      if (!m || !(m.a === u.id || m.b === u.id)) throw err(404, 'Match not found.');
      if (!m.unmatched_at) { m.unmatched_at = now(); m.unmatched_by = u.id; }
      save();
      return { ok: true, matchId: m.id, unmatched: true };
    },
    async restoreMatch(matchId) {
      const u = me();
      const m = db.matches.find(m => m.id === Number(matchId));
      if (!m || !(m.a === u.id || m.b === u.id)) throw err(404, 'Match not found.');
      if (m.unmatched_at) {
        if (Number(m.unmatched_by) !== u.id) throw err(403, 'Only the person who unmatched can undo it.');
        if (Date.now() - Date.parse(m.unmatched_at) > 5 * 60e3) throw err(410, 'The time to undo this unmatch has passed.');
        if (blockedBetween(m.a, m.b)) throw err(404, 'Match not found.');
        m.unmatched_at = null; m.unmatched_by = null;
        save();
      }
      return { ok: true, matchId: m.id, restored: true };
    },
    async messages(matchId, after = 0) {
      const u = me();
      const m = this.myMatch(u, matchId);
      if (!m) throw err(404, 'Match not found.');
      this._purgeChatPhotos();
      const other = userById(m.a === u.id ? m.b : m.a);
      const inChat = db.messages.filter(x => x.match_id === m.id);
      return { match: { id: m.id, user: await publicProfile(other), demoChat: isDemoAccount(other) && chatbotOn() },
        messages: inChat.filter(x => x.id > after).map(x => Object.assign({ id: x.id, body: x.body || '', mine: x.sender_id === u.id, createdAt: x.at }, this._photoFields(x))),
        photoStates: inChat.filter(x => x.image_expires_at || x.image_expired).map(x => ({ id: x.id, expired: !!x.image_expired && !x.image_data, expiresAt: x.image_expires_at || null })) };
    },
    async sendMessage(matchId, body, image) {
      const u = me();
      const m = this.myMatch(u, matchId);
      if (!m) throw err(404, 'Match not found.');
      body = String(body || '').trim().slice(0, 2000);
      const wantsImage = image !== undefined && image !== null && image !== '';
      if (!body && !wantsImage) throw err(400, 'Write a message or add a photo first.');
      const imageData = wantsImage ? this._parseChatImage(image) : null;
      const expiresAt = wantsImage ? new Date(Date.now() + 24 * 60 * 60e3).toISOString() : null;
      const msg = { id: db.nextMsg++, match_id: m.id, sender_id: u.id, body, at: now(), image_data: imageData, image_expires_at: expiresAt, image_expired: 0 };
      db.messages.push(msg);
      // Demo-match chatbot: seeded demo profiles reply in character a moment later (toggle in Mod tools).
      const otherId = m.a === u.id ? m.b : m.a;
      const other = userById(otherId);
      let demoTyping = false;
      if (other && isDemoAccount(other) && chatbotOn() && window.FumbleDemoChat) {
        const history = db.messages.filter(x => x.match_id === m.id).map(x => ({ mine: x.sender_id !== otherId, body: x.body || '', hasPhoto: !!x.image_data || !!x.image_expires_at }));
        const persona = { key: other.demo_key, name: other.display_name, bio: other.bio, prompts: other.prompts, relationshipTypes: other.relationship_types, hasChildren: other.has_children };
        const reply = window.FumbleDemoChat.builtinReply(persona, history, { theirName: u.display_name });
        db.pending = db.pending || [];
        db.pending = db.pending.filter(x => x.match_id !== m.id); // a newer message replaces a reply still being typed
        db.pending.push({ match_id: m.id, sender_id: otherId, body: reply.text, due: Date.now() + 1800 });
        demoTyping = true;
      }
      save();
      return { message: Object.assign({ id: msg.id, body, mine: true, createdAt: msg.at }, this._photoFields(msg)), demoTyping };
    },

    // ---- invites (preview) ----
    _inviteView(i) {
      const usedBy = i.used_by_user_id ? userById(i.used_by_user_id) : null;
      return { id: i.id, code: i.code, status: i.revoked_at ? 'revoked' : i.used_at ? 'used' : 'unused', createdAt: i.created_at, usedAt: i.used_at || null, revokedAt: i.revoked_at || null,
        usedBy: usedBy ? { id: usedBy.id, displayName: usedBy.display_name } : null };
    },
    _inviteStats(u) {
      const rows = db.invites.filter(i => i.created_by_user_id === u.id).sort((a, b) => b.id - a.id);
      const active = rows.filter(i => !i.revoked_at).length;
      const quota = u.is_admin ? null : (u.invite_quota == null ? 5 : u.invite_quota);
      return { rows, quota, remaining: quota == null ? null : Math.max(0, quota - active) };
    },
    _newCode() {
      const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const b = crypto.getRandomValues(new Uint8Array(10));
      const s = [...b].map(x => A[x % A.length]).join('');
      return s.slice(0, 5) + '-' + s.slice(5);
    },
    async invites() {
      const u = me();
      const st = this._inviteStats(u);
      const out = st.rows.map(i => this._inviteView(i));
      const inviter = u.invited_by_user_id ? userById(u.invited_by_user_id) : null;
      return { unlimited: !!u.is_admin, quota: st.quota, remaining: st.remaining, invites: out,
        joined: out.filter(i => i.status === 'used' && i.usedBy).map(i => Object.assign({ inviteId: i.id, joinedAt: i.usedAt }, i.usedBy)),
        invitedBy: inviter ? inviter.display_name : null };
    },
    async createInvite() {
      const u = me();
      const st = this._inviteStats(u);
      if (!u.is_admin && st.remaining <= 0) throw err(403, 'You have used all your invites. Ask the Fumble team if you need more.');
      const i = { id: db.nextInvite++, code: this._newCode(), created_by_user_id: u.id, used_by_user_id: null, created_at: now(), used_at: null, revoked_at: null };
      db.invites.push(i); save();
      const st2 = this._inviteStats(u);
      return { invite: this._inviteView(i), unlimited: !!u.is_admin, quota: st2.quota, remaining: st2.remaining };
    },
    async revokeInvite(id) {
      const u = me();
      const i = db.invites.find(i => i.id === Number(id) && i.created_by_user_id === u.id);
      if (!i) throw err(404, 'Invite not found.');
      if (i.used_at) throw err(400, 'That invite has already been used, so it cannot be revoked.');
      i.revoked_at = i.revoked_at || now(); save();
      const st = this._inviteStats(u);
      return { ok: true, unlimited: !!u.is_admin, quota: st.quota, remaining: st.remaining };
    },

    // ---- moderator messages (preview) ----
    _modView(m, forAdmin) { return { id: m.id, body: m.body, createdAt: m.at, readAt: m.read_at || null, fromAdmin: m.role === 'admin', mine: forAdmin ? m.role === 'admin' : m.role === 'user' }; },
    async modMessages() {
      const u = me();
      const rows = db.modMessages.filter(m => m.user_id === u.id);
      const unread = rows.filter(m => m.role === 'admin' && !m.read_at).length;
      rows.forEach(m => { if (m.role === 'admin' && !m.read_at) m.read_at = now(); });
      save();
      return { messages: rows.map(m => this._modView(m, false)), unread };
    },
    async modUnread() {
      const u = me();
      const rows = db.modMessages.filter(m => m.user_id === u.id);
      return { unread: rows.filter(m => m.role === 'admin' && !m.read_at).length, hasThread: rows.length > 0 };
    },
    async sendModMessage(body) {
      const u = me();
      body = String(body || '').trim().slice(0, 2000);
      if (!body) throw err(400, 'Write a message first.');
      if (!db.modMessages.some(m => m.user_id === u.id && m.role === 'admin')) throw err(403, 'The Fumble team has not messaged you.');
      const m = { id: db.nextMod++, user_id: u.id, sender_id: u.id, role: 'user', body, at: now(), read_at: null };
      db.modMessages.push(m); save();
      return { message: this._modView(m, false) };
    },

    // ---- admin (preview) ----
    _admin() { const u = me(); if (!u.is_admin) throw err(403, 'Admins only.'); return u; },
    async _adminUserView(u) {
      const st = this._inviteStats(u);
      const inviter = u.invited_by_user_id ? userById(u.invited_by_user_id) : null;
      return Object.assign(await publicProfile(u), {
        email: u.email, name: u.display_name, birthdate: u.birthdate, location: u.city, preferences: S.parsePrefs(u.prefs),
        isAdmin: !!u.is_admin, isDemo: !!u.is_demo, invitedByUserId: u.invited_by_user_id || null, invitedByName: inviter ? inviter.display_name : null,
        inviteQuota: u.is_admin ? null : st.quota, invitesUnlimited: !!u.is_admin, invitesRemaining: st.remaining,
        invitedCount: db.users.filter(x => x.invited_by_user_id === u.id).length,
        createdAt: u.created_at, matchCount: db.matches.filter(m => m.a === u.id || m.b === u.id).length,
        messageCount: db.messages.filter(m => m.sender_id === u.id).length,
        modUnread: db.modMessages.filter(m => m.user_id === u.id && m.role === 'user' && !m.read_at).length, suspended: false,
      });
    },
    async adminUsers(q) {
      this._admin();
      q = String(q || '').trim().toLowerCase();
      const users = [];
      for (const u of [...db.users].sort((a, b) => b.id - a.id)) {
        if (q && ![u.email, u.display_name, u.city].some(v => String(v || '').toLowerCase().includes(q))) continue;
        users.push(await this._adminUserView(u));
      }
      return { users, total: db.users.length };
    },
    async adminUser(id) {
      this._admin();
      const u = userById(id);
      if (!u) throw err(404, 'User not found.');
      return { user: await this._adminUserView(u), invites: db.invites.filter(i => i.created_by_user_id === u.id).map(i => this._inviteView(i)),
        invited: db.users.filter(x => x.invited_by_user_id === u.id).map(x => ({ id: x.id, displayName: x.display_name, joinedAt: x.created_at })),
        modMessages: db.modMessages.filter(m => m.user_id === u.id).map(m => this._modView(m, true)), matches: [] };
    },
    async adminGrantInvites(id, body) {
      this._admin();
      const u = userById(id);
      if (!u) throw err(404, 'User not found.');
      body = body || {};
      if (body.quota !== undefined) u.invite_quota = Math.max(0, Number(body.quota) || 0);
      if (body.add) u.invite_quota = (u.invite_quota == null ? 5 : u.invite_quota) + Number(body.add);
      let created = null;
      if (body.createCode || (!body.add && body.quota === undefined)) {
        const i = { id: db.nextInvite++, code: this._newCode(), created_by_user_id: u.id, used_by_user_id: null, created_at: now(), used_at: null, revoked_at: null };
        db.invites.push(i); created = this._inviteView(i);
      }
      save();
      return { user: await this._adminUserView(u), invite: created };
    },
    async adminCreateInvite() {
      const a = this._admin();
      const i = { id: db.nextInvite++, code: this._newCode(), created_by_user_id: a.id, used_by_user_id: null, created_at: now(), used_at: null, revoked_at: null };
      db.invites.push(i); save();
      return { invite: this._inviteView(i) };
    },
    async adminDeleteUser(id) {
      const a = this._admin();
      id = Number(id);
      if (!userById(id)) throw err(404, 'User not found.');
      if (id === a.id) throw err(400, 'You cannot delete your own account here.');
      const matchIds = new Set(db.matches.filter(m => m.a === id || m.b === id).map(m => m.id));
      db.messages = db.messages.filter(m => !matchIds.has(m.match_id));
      db.matches = db.matches.filter(m => !matchIds.has(m.id));
      db.swipes = db.swipes.filter(s => s.from !== id && s.to !== id);
      db.blocks = db.blocks.filter(b => b.blocker_id !== id && b.blocked_id !== id);
      db.modMessages = db.modMessages.filter(m => m.user_id !== id);
      db.invites = db.invites.filter(i => !(i.created_by_user_id === id && !i.used_at));
      db.users.forEach(u => { if (u.invited_by_user_id === id) u.invited_by_user_id = null; });
      db.users = db.users.filter(u => u.id !== id);
      save();
      return { ok: true, deleted: id };
    },
    async adminMessages(id) {
      this._admin();
      const u = userById(id);
      if (!u) throw err(404, 'User not found.');
      const rows = db.modMessages.filter(m => m.user_id === u.id);
      rows.forEach(m => { if (m.role === 'user' && !m.read_at) m.read_at = now(); });
      save();
      return { user: { id: u.id, displayName: u.display_name, email: u.email }, messages: rows.map(m => this._modView(m, true)) };
    },
    async adminSendMessage(id, body) {
      const a = this._admin();
      const u = userById(id);
      if (!u) throw err(404, 'User not found.');
      body = String(body || '').trim().slice(0, 2000);
      if (!body) throw err(400, 'Write a message first.');
      const m = { id: db.nextMod++, user_id: u.id, sender_id: a.id, role: 'admin', body, at: now(), read_at: null };
      db.modMessages.push(m); save();
      return { message: this._modView(m, true) };
    },
    async adminDebug() {
      this._admin();
      const demo = db.users.filter(isDemoAccount);
      return { apiUrl: null, storage: 'browser-localstorage', storageLabel: 'This browser (localStorage)', requireInvite: false, siteGate: false,
        users: { total: db.users.length, real: db.users.length - demo.length, demo: demo.length },
        demo: { present: demo.length > 0, count: demo.length, login: demo.some(u => u.email === D.viewer.email) ? { email: D.viewer.email, password: D.password } : null },
        demoChatbot: { enabled: chatbotOn(), engine: 'builtin', externalConfigured: false },
        version: 'preview', commit: null };
    },
    async adminDemoSeed() { const a = this._admin(); const seeded = await addDemoProfiles();
      if (!db.users.some(u => u.id === a.id)) db.session = null;
      return Object.assign({ ok: true, seeded }, await (db.session ? this.adminDebug() : Promise.resolve({}))); },
    async adminDemoClear() { const a = this._admin(); const removed = removeDemoProfiles();
      const out = { ok: true, removed };
      if (db.users.some(u => u.id === a.id)) Object.assign(out, await this.adminDebug());
      return out; },
    async adminDemoRefresh() {
      this._admin();
      let r = syncDemoRoster();
      if (!db.users.some(isDemoAccount)) { await addDemoProfiles(); r = { added: db.users.filter(isDemoAccount).length, refreshed: 0 }; }
      return Object.assign({ ok: true, added: r.added, refreshed: r.refreshed }, await this.adminDebug());
    },
    // Preview copy of POST /api/mod/demo/match-all (admin only; seeded demo profiles only).
    async adminDemoMatchAll() {
      const a = this._admin();
      const demos = db.users.filter(x => isDemoAccount(x) && x.id !== a.id && !x.suspended);
      let matched = 0, restored = 0;
      for (const d of demos) {
        if (blockedBetween(a.id, d.id)) continue;
        const [x, y] = a.id < d.id ? [a.id, d.id] : [d.id, a.id];
        const m = db.matches.find(m => m.a === x && m.b === y);
        if (m && m.unmatched_at) restored++;
        makeMatch(a.id, d.id);
        matched++;
      }
      save();
      return { ok: true, matched, restored, demoProfiles: demos.length };
    },
    // Preview copy of POST /api/mod/demo/reset-swipes (admin only).
    async adminDemoResetSwipes() {
      const a = this._admin();
      const demoIds = new Set(db.users.filter(u => isDemoAccount(u) && u.id !== a.id).map(u => u.id));
      const before = db.swipes.length;
      db.swipes = db.swipes.filter(s => !(s.from === a.id && demoIds.has(s.to)));
      const gone = new Set(db.matches.filter(m => (m.a === a.id && demoIds.has(m.b)) || (m.b === a.id && demoIds.has(m.a))).map(m => m.id));
      const msgsBefore = db.messages.length;
      db.messages = db.messages.filter(x => !gone.has(x.match_id));
      db.pending = (db.pending || []).filter(x => !gone.has(x.match_id));
      db.matches = db.matches.filter(m => !gone.has(m.id));
      save();
      return { ok: true, swipesCleared: before - db.swipes.length, matchesCleared: gone.size, messagesCleared: msgsBefore - db.messages.length, demoProfiles: demoIds.size };
    },
    async adminSettings(b) {
      this._admin();
      const v = b && (b.demoChatbot !== undefined ? b.demoChatbot : b.demoChatbotEnabled);
      if (typeof v !== 'boolean') throw err(400, 'demoChatbot must be true or false.');
      db.demoChatbot = v; save();
      return { ok: true, demoChatbot: { enabled: chatbotOn(), engine: 'builtin', externalConfigured: false } };
    },
    deliverPending() {
      if (!db.pending || !db.pending.length) return;
      const due = db.pending.filter(p => p.due <= Date.now());
      db.pending = db.pending.filter(p => p.due > Date.now());
      for (const p of due) addMsg(p.match_id, p.sender_id, p.body);
      if (due.length) save();
    },
  };
  const origMessages = api.messages;
  api.messages = async function (id, after) { load(); this.deliverPending(); return origMessages.call(this, id, after); };

  window.FumbleLocal = api;
})();
