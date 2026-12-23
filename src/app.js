// Express app: site gate, accounts, profiles, photos, preferences, swiping, matches and chat.
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const config = require('./config');
const { hashPassword, verifyPassword, newToken, hashToken } = require('./auth');
const { cleanImage } = require('./images');
const { purgeExpiredChatPhotos, CHAT_PHOTO_TTL_MS } = require('./db');
const seedLib = require('./seed');
const chatbot = require('./demo-chatbot');
const { welcomeNewUser } = seedLib;
const seedData = require('./seed-data');
const pkg = require('../package.json');
const { createLimiter, limitBy } = require('./ratelimit');
const { securityHeaders, csrfGuard } = require('./security');
const S = require('../public/shared.js');
const INV = require('./invites');

const PUBLIC = path.join(__dirname, '..', 'public');
const now = () => new Date().toISOString();
const parseJson = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const sha = v => crypto.createHash('sha256').update(String(v)).digest();
const safeEq = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
// A throwaway hash so login takes the same time whether or not the email exists (no timing-based enumeration).
const dummyHashPromise = hashPassword(crypto.randomBytes(16).toString('hex'));
const { createGeocoder } = require('./geocode');
const PROFILE_COLS = new Set(['display_name', 'birthdate', 'gender', 'city', 'lat', 'lng', 'bio', 'prompts', 'has_children', 'smokes', 'drinks', 'drugs', 'religious', 'political_views', 'violent_sexual_offence', 'relationship_types', 'interests', 'sexual_orientation']);
const PREF_EXTRA_COLS = ['pref_children', 'pref_smokes', 'pref_drinks', 'pref_drugs', 'pref_religious', 'pref_politics', 'pref_relationship_types', 'pref_orientations'];

function createApp(db, opts = {}) {
  const app = express();
  // Site gate is opt-in: only active when a site password is configured (SITE_PASSWORD or opts.sitePassword).
  const sitePassword = opts.sitePassword !== undefined ? String(opts.sitePassword || '') : config.sitePassword;
  const gateEnabled = !!sitePassword;
  const gateToken = opts.gateToken || (opts.sitePassword !== undefined
    ? crypto.createHmac('sha256', config.gateSecret || 'fumble-gate').update('gate:' + sitePassword).digest('hex')
    : config.gateToken);
  const isProd = opts.isProd !== undefined ? opts.isProd : config.isProd;
  const requireInvite = opts.requireInvite !== undefined ? !!opts.requireInvite : config.requireInvite;
  const defaultQuota = opts.defaultInviteQuota !== undefined ? opts.defaultInviteQuota : config.defaultInviteQuota;
  const adminEmails = new Set((opts.adminEmails !== undefined ? opts.adminEmails : config.adminEmails).map(e => String(e).trim().toLowerCase()).filter(Boolean));
  // Chat photos: purge expired ones at startup and every 15 minutes. unref() so the timer never keeps a process alive.
  const purgeChatPhotos = () => purgeExpiredChatPhotos(db).catch(e => console.error('chat photo purge failed:', e && e.message));
  purgeChatPhotos();
  const purgeEveryMs = opts.chatPhotoPurgeMs !== undefined ? opts.chatPhotoPurgeMs : 15 * 60e3;
  if (purgeEveryMs > 0) { const t = setInterval(purgeChatPhotos, purgeEveryMs); if (t.unref) t.unref(); }

  const founderInviteCode = opts.founderInviteCode !== undefined ? opts.founderInviteCode : config.founderInviteCode;
  const isAdminEmail = email => adminEmails.has(String(email || '').toLowerCase());
  // Bootstrap (founder invite, ADMIN_EMAIL promotions) runs once before the first request is handled.
  let bootP = null;
  const boot = () => bootP || (bootP = (async () => {
    await INV.promoteAdmins(db, [...adminEmails]);
    await INV.ensureFounderInvite(db, { founderInviteCode, log: opts.log !== false && process.env.NODE_ENV !== 'test' });
  })());
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(securityHeaders({ isProd }));
  app.use((req, res, next) => { boot().then(() => next(), next); });
  app.use(cookieParser());
  // Chat messages may carry a compressed photo as a data URL (~160 KB of base64 for a 120 KB JPEG),
  // so that one route gets a larger JSON limit; everything else stays at 100 KB.
  const jsonSmall = express.json({ limit: '100kb' });
  const jsonChat = express.json({ limit: '600kb' });
  app.use((req, res, next) => (/^\/api\/matches\/\d+\/messages\/?$/.test(req.path) && req.method === 'POST' ? jsonChat : jsonSmall)(req, res, next));
  app.use(express.urlencoded({ extended: false, limit: '20kb' }));

  // ---------- Rate limits (per client IP; req.ip honours trust proxy) ----------
  const rl = Object.assign({}, config.rateLimits, opts.rateLimits || {});
  const lim = {
    gate: createLimiter({ windowMs: 15 * 60e3, max: rl.gate, message: 'Too many password attempts. Try again in a few minutes.' }),
    login: createLimiter({ windowMs: 15 * 60e3, max: rl.login, message: 'Too many login attempts. Try again in a few minutes.' }),
    signup: createLimiter({ windowMs: 60 * 60e3, max: rl.signup, message: 'Too many accounts created from this connection. Try again later.' }),
    photos: createLimiter({ windowMs: 15 * 60e3, max: rl.photos, message: 'Too many photo uploads. Try again in a few minutes.' }),
    chatPhotos: createLimiter({ windowMs: 15 * 60e3, max: rl.chatPhotos || rl.photos, message: 'You are sending photos very quickly. Try again in a few minutes.' }),
    messages: createLimiter({ windowMs: 60e3, max: rl.messages, message: 'You are sending messages very quickly. Slow down a moment.' }),
    invites: createLimiter({ windowMs: 60 * 60e3, max: rl.invites, message: 'You have created a lot of invite codes. Try again later.' }),
    modMessages: createLimiter({ windowMs: 60e3, max: rl.modMessages, message: 'You are sending messages very quickly. Slow down a moment.' }),
    admin: createLimiter({ windowMs: 60e3, max: rl.admin, message: 'Too many admin actions. Slow down a moment.' }),
    writes: createLimiter({ windowMs: 60e3, max: rl.writes, message: 'Too many requests. Slow down a moment.' }),
    matchSearch: createLimiter({ windowMs: 60e3, max: rl.matchSearch || 90, message: 'You are searching very quickly. Please wait a moment.' }),
  };
  const userOrIp = req => req.user ? 'u:' + req.user.id : 'ip:' + req.ip;

  // ---------- CORS (GitHub Pages preview calling a hosted backend) ----------
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (config.corsOrigins.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Vary', 'Origin');
      res.set('Access-Control-Allow-Credentials', 'true');
      res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Site-Gate');
      res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.set('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  // CSRF: state-changing requests from browsers must come from this site or an allowed origin.
  app.use('/api', csrfGuard({ allowedOrigins: config.corsOrigins, allowLocalhost: !isProd }));

  // Never let browsers or proxies cache API responses that carry personal data (photos set their own policy).
  app.use('/api', (req, res, next) => { if (!req.path.startsWith('/photos/')) res.set('Cache-Control', 'no-store'); next(); });

  app.get('/healthz', (req, res) => res.json({ ok: true }));
  // Public: lets a frontend discover that a real backend is here.
  app.get('/api/health', (req, res) => res.json({ ok: true, app: config.brand.name, gated: gateEnabled }));
  // Public: tells the sign-up form whether an invite code is needed.
  app.get('/api/config', (req, res) => res.json({ app: config.brand.name, gated: gateEnabled, requireInvite }));

  // ---------- Site-access gate ----------
  const gateOk = req => !gateEnabled || safeEq(req.cookies.fumble_gate || '', gateToken) || safeEq(req.headers['x-site-gate'] || '', gateToken) || safeEq(req.query.g || '', gateToken);
  const crossSite = req => !!req.headers.origin && !req.headers.origin.includes(req.headers.host);
  // Cookies: HttpOnly always; Secure in production (Render terminates TLS, trust proxy makes req.secure true)
  // or whenever the cookie must travel cross-site (SameSite=None requires Secure).
  function cookieSecurity(req) {
    const cross = crossSite(req);
    return { sameSite: cross ? 'none' : 'lax', secure: cross || isProd || !!req.secure };
  }
  function setGateCookie(req, res) {
    res.cookie('fumble_gate', gateToken, { httpOnly: true, ...cookieSecurity(req), maxAge: 90 * 864e5, path: '/' });
  }
  app.get('/api/gate', (req, res) => res.json({ unlocked: gateOk(req), gated: gateEnabled }));
  app.post('/api/gate', limitBy(lim.gate), (req, res) => {
    if (!gateEnabled) return res.json({ unlocked: true, gated: false });
    const pw = req.body && typeof req.body.password === 'string' ? req.body.password : '';
    if (!safeEq(pw, sitePassword)) return res.status(401).json({ error: 'That password is not right. Try again.' });
    setGateCookie(req, res);
    res.json({ unlocked: true, gateToken });
  });
  app.post('/api/gate/lock', (req, res) => { res.clearCookie('fumble_gate', { httpOnly: true, ...cookieSecurity(req), path: '/' }); res.json({ unlocked: false }); });

  // Static frontend. Pages and assets are public shells; all data sits behind /api + the gate.
  app.use(express.static(PUBLIC, { index: 'index.html', maxAge: 0 }));

  app.use('/api', (req, res, next) => gateOk(req) ? next() : res.status(401).json({ error: 'site_locked' }));

  // ---------- Sessions ----------
  const cookieOpts = req => ({ httpOnly: true, ...cookieSecurity(req), maxAge: config.sessionDays * 864e5, path: '/' });
  async function startSession(req, res, userId) {
    // Opportunistically clear expired sessions.
    await db.run('DELETE FROM sessions WHERE expires_at <= ?', [now()]);
    const token = newToken();
    const exp = new Date(Date.now() + config.sessionDays * 864e5).toISOString();
    await db.run('INSERT INTO sessions (token_hash,user_id,created_at,expires_at) VALUES (?,?,?,?)', [hashToken(token), userId, now(), exp]);
    res.cookie('fumble_session', token, cookieOpts(req));
    return token;
  }
  function readToken(req) {
    const h = req.headers.authorization || '';
    if (h.startsWith('Bearer ')) return h.slice(7).trim();
    return req.cookies.fumble_session || null;
  }
  async function currentUser(req) {
    const t = readToken(req);
    if (!t) return null;
    const row = await db.get('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?', [hashToken(t), now()]);
    return row || null;
  }
  async function authenticate(req, res, next) {
    try {
      const u = await currentUser(req);
      if (!u) return res.status(401).json({ error: 'Please log in.' });
      req.user = u;
      next();
    } catch (e) { next(e); }
  }
  // requireUser(handler): authenticate, then run the handler (errors go to the error handler).
  const requireUser = fn => [authenticate, async (req, res, next) => {
    try { await fn(req, res, next); } catch (e) { next(e); }
  }];
  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // ---------- Serialisers ----------
  // Version tag so a replaced (re-cropped) photo isn't served from the browser's day-long image cache.
  const photoVersion = t => String(Date.parse(t) || 0).slice(-9);
  async function photosOf(userId) {
    return (await db.all('SELECT id, position, created_at, caption FROM photos WHERE user_id = ? ORDER BY position, created_at', [userId]))
      .map(p => ({ id: p.id, url: '/api/photos/' + p.id + '?v=' + photoVersion(p.created_at), position: p.position, caption: p.caption || '' }));
  }
  async function publicProfile(u) {
    return {
      id: u.id, displayName: u.display_name, age: S.ageFrom(u.birthdate), gender: u.gender, city: u.city,
      bio: u.bio, prompts: parseJson(u.prompts, {}), lookingFor: S.parsePrefs(u.prefs).lookingFor,
      hasChildren: S.hasChildrenOf(u), smokes: S.smokesOf(u), drinks: S.drinksOf(u), drugs: S.drugsOf(u), religious: S.religiousOf(u), politicalViews: S.politicalViewsOf(u), violentSexualOffence: S.violentSexualOffenceOf(u),
      relationshipTypes: S.parseRelTypes(u.relationship_types),
      sexualOrientation: S.orientationOf(u),
      interests: S.parseInterests(u.interests),
      photos: await photosOf(u.id),
    };
  }
  async function meProfile(u) {
    const photos = await photosOf(u.id);
    return Object.assign(await publicProfile(u), {
      email: u.email, birthdate: u.birthdate, prefs: S.parsePrefs(u.prefs),
      profileComplete: S.profileComplete(u, photos.length),
      isAdmin: !!u.is_admin,
      prefChildren: S.prefChildrenOf(u), prefSmokes: S.prefSmokesOf(u), prefDrinks: S.prefDrinksOf(u), prefDrugs: S.prefDrugsOf(u), prefReligious: S.prefReligiousOf(u), prefPolitics: S.parsePrefPolitics(u.pref_politics),
      prefRelationshipTypes: S.parseRelTypes(u.pref_relationship_types),
      prefOrientations: S.parseOrientations(u.pref_orientations),
      // Own coordinates only (never on other people's profiles), so the map picker can show your pin.
      lat: u.lat == null ? null : u.lat, lng: u.lng == null ? null : u.lng,
    });
  }

  // ---------- Invites ----------
  const inviteView = (i, usedBy) => ({
    id: i.id, code: INV.normaliseCode(i.code).replace(/^(.{5})(.{5})$/, '$1-$2'),
    status: i.revoked_at ? 'revoked' : i.used_at ? 'used' : 'unused',
    createdAt: i.created_at, usedAt: i.used_at || null, revokedAt: i.revoked_at || null,
    usedBy: usedBy ? { id: usedBy.id, displayName: usedBy.display_name } : null,
  });
  async function inviteStats(u) {
    const rows = await db.all('SELECT * FROM invites WHERE created_by_user_id = ? ORDER BY id DESC', [u.id]);
    const active = rows.filter(i => !i.revoked_at).length; // unused + used both count against the quota
    const quota = u.is_admin ? null : (u.invite_quota == null ? defaultQuota : u.invite_quota);
    return { rows, active, quota, remaining: quota == null ? null : Math.max(0, quota - active) };
  }

  // Decide how a sign-up may proceed. Returns { error, status } or { invite, isAdmin, invitedBy }.
  async function checkSignupInvite(email, rawCode) {
    const code = INV.normaliseCode(rawCode);
    const inv = code ? await INV.findInvite(db, code) : null;
    if (isAdminEmail(email)) {
      // Configured admin emails never need an invite; still record a valid invite if one was given.
      if (inv && INV.inviteUsable(inv) && !inv.is_founder) return { invite: inv, isAdmin: true, invitedBy: inv.created_by_user_id || null };
      return { invite: null, isAdmin: true, invitedBy: null };
    }
    if (inv && inv.is_founder) {
      if (!INV.inviteUsable(inv)) return { status: 403, error: 'That founder invite code has already been used.' };
      return { invite: inv, isAdmin: true, invitedBy: null, founder: true };
    }
    if (!code) {
      if (requireInvite) return { status: 403, error: 'Fumble is invite-only. Please enter the invite code you were given.' };
      return { invite: null, isAdmin: false, invitedBy: null };
    }
    if (!inv || !INV.inviteUsable(inv)) return { status: 403, error: 'That invite code is not valid. It may have been used or revoked.' };
    return { invite: inv, isAdmin: false, invitedBy: inv.created_by_user_id || null };
  }

  // ---------- Auth ----------
  app.post('/api/auth/signup', limitBy(lim.signup), wrap(async (req, res) => {
    const v = S.validateSignup(req.body || {});
    if (v.error) return res.status(400).json({ error: v.error });
    const { email, password, displayName } = v.value;
    if (await db.get('SELECT id FROM users WHERE email = ?', [email])) return res.status(409).json({ error: 'There is already an account with that email. Try logging in.' });
    const rawCode = req.body && (req.body.inviteCode !== undefined ? req.body.inviteCode : req.body.invite);
    const decision = await checkSignupInvite(email, rawCode);
    if (decision.error) return res.status(decision.status).json({ error: decision.error });
    // Claim the invite first (atomic: only one sign-up can use a code), then create the account.
    let claimed = null;
    if (decision.invite) {
      const c = await db.run('UPDATE invites SET used_at = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL', [now(), decision.invite.id]);
      if (!c.changes) return res.status(403).json({ error: 'That invite code is not valid. It may have been used or revoked.' });
      claimed = decision.invite;
    }
    let r;
    try {
      r = await db.run('INSERT INTO users (email,password_hash,display_name,prefs,created_at,invited_by_user_id,invite_quota,is_admin) VALUES (?,?,?,?,?,?,?,?)',
        [email, await hashPassword(password), displayName, JSON.stringify({}), now(), decision.invitedBy, defaultQuota, decision.isAdmin ? 1 : 0]);
    } catch (e) {
      if (claimed) await db.run('UPDATE invites SET used_at = NULL WHERE id = ?', [claimed.id]);
      if (await db.get('SELECT id FROM users WHERE email = ?', [email])) return res.status(409).json({ error: 'There is already an account with that email. Try logging in.' });
      throw e;
    }
    if (claimed) await db.run('UPDATE invites SET used_by_user_id = ? WHERE id = ?', [r.id, claimed.id]);
    await welcomeNewUser(db, r.id);
    const token = await startSession(req, res, r.id);
    res.status(201).json({ user: await meProfile(await db.get('SELECT * FROM users WHERE id = ?', [r.id])), token });
  }));

  app.post('/api/auth/login', limitBy(lim.login), wrap(async (req, res) => {
    const body = req.body || {};
    const email = String(typeof body.email === 'string' ? body.email : '').normalize('NFKC').trim().toLowerCase().slice(0, 200);
    const password = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
    const u = await db.get('SELECT * FROM users WHERE email = ?', [email]);
    const ok = u ? await verifyPassword(password, u.password_hash) : (await verifyPassword(password, await dummyHashPromise), false);
    if (!ok) return res.status(401).json({ error: 'Email or password is not right.' });
    if (u.suspended) return res.status(403).json({ error: 'This account has been suspended.' });
    if (isAdminEmail(u.email) && !u.is_admin) { await db.run('UPDATE users SET is_admin = 1 WHERE id = ?', [u.id]); u.is_admin = 1; }
    // Rotate: if this browser already had a session, retire it.
    const prev = readToken(req);
    if (prev) await db.run('DELETE FROM sessions WHERE token_hash = ?', [hashToken(prev)]);
    const token = await startSession(req, res, u.id);
    res.json({ user: await meProfile(u), token });
  }));

  app.post('/api/auth/logout', wrap(async (req, res) => {
    const t = readToken(req);
    if (t) await db.run('DELETE FROM sessions WHERE token_hash = ?', [hashToken(t)]);
    res.clearCookie('fumble_session', { httpOnly: true, ...cookieSecurity(req), path: '/' });
    res.json({ ok: true });
  }));

  app.get('/api/me', requireUser(async (req, res) => res.json({ user: await meProfile(req.user) })));

  // ---------- Location search checker & map pin lookup ----------
  const geocoder = opts.geocoder || createGeocoder({ offline: opts.geocoderOffline, fetchImpl: opts.geocoderFetch });
  lim.geocode = createLimiter({ windowMs: 60e3, max: rl.geocode || 45, message: 'You are checking locations very quickly. Please wait a moment.' });
  app.get('/api/geocode', authenticate, limitBy(lim.geocode, userOrIp), wrap(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2) return res.status(400).json({ error: 'Type at least 2 letters of a place name.' });
    if (q.length > 100) return res.status(400).json({ error: 'That location is too long.' });
    const r = await geocoder.search(q);
    res.json({ query: q, results: r.results, source: r.source });
  }));
  app.get('/api/geocode/reverse', authenticate, limitBy(lim.geocode, userOrIp), wrap(async (req, res) => {
    const lat = Number(req.query.lat), lng = Number(req.query.lng);
    if (req.query.lat === undefined || req.query.lng === undefined || !isFinite(lat) || !isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return res.status(400).json({ error: 'Invalid coordinates.' });
    const r = await geocoder.reverse(lat, lng);
    res.json({ place: r.place, source: r.source });
  }));

  // ---------- Profile & preferences ----------
  // Validates profile fields (incl. children + relationship types). Returns { error } or { cols: {column: value} }.
  function profileUpdate(body, user) {
    const v = S.validateProfile(body, user);
    if (v.error) return v;
    const x = S.validateProfileExtras(body);
    if (x.error) return x;
    const so = S.validateOrientation(body);
    if (so.error) return so;
    const cols = Object.assign({}, so.value);
    const rawInterests = body.interests;
    if (rawInterests !== undefined) {
      const it = S.validateInterests(rawInterests);
      if (it.error) return it;
      cols.interests = JSON.stringify(it.value);
    }
    for (const [c, val] of Object.entries(Object.assign({}, v.value, x.value))) if (PROFILE_COLS.has(c)) cols[c] = val;
    return { cols };
  }
  // Validates dating preferences (incl. children + relationship-type filters). Returns { error } or { prefs, cols }.
  function prefsUpdate(body, user) {
    const v = S.validatePrefs(body);
    if (v.error) return v;
    const x = S.validatePrefExtras(body);
    if (x.error) return x;
    const po = S.validatePrefOrientations(body);
    if (po.error) return po;
    const cols = {};
    Object.assign(x.value, po.value);
    for (const c of PREF_EXTRA_COLS) if (x.value[c] !== undefined) cols[c] = x.value[c];
    return { prefs: Object.assign(S.parsePrefs(user.prefs), v.value), cols };
  }
  async function applyUserUpdate(userId, cols) {
    const names = Object.keys(cols);
    if (names.length) await db.run(`UPDATE users SET ${names.map(c => c + ' = ?').join(', ')}, updated_at = ? WHERE id = ?`, [...names.map(c => cols[c]), now(), userId]);
  }

  app.put('/api/me/profile', requireUser(async (req, res) => {
    const v = profileUpdate(req.body || {}, req.user);
    if (v.error) return res.status(400).json({ error: v.error });
    await applyUserUpdate(req.user.id, v.cols);
    res.json({ user: await meProfile(await db.get('SELECT * FROM users WHERE id = ?', [req.user.id])) });
  }));

  // Combined update: any profile fields and/or dating preferences in one request.
  app.put('/api/me', requireUser(async (req, res) => {
    const body = req.body || {};
    const p = profileUpdate(body, req.user);
    if (p.error) return res.status(400).json({ error: p.error });
    const f = prefsUpdate(body, req.user);
    if (f.error) return res.status(400).json({ error: f.error });
    const cols = Object.assign({}, p.cols, f.cols);
    if (body.prefs && typeof body.prefs === 'object') {
      const nested = prefsUpdate(body.prefs, req.user);
      if (nested.error) return res.status(400).json({ error: nested.error });
      Object.assign(cols, nested.cols);
      f.prefs = nested.prefs;
    }
    const prefsTouched = ['interestedIn', 'ageMin', 'ageMax', 'lookingFor', 'maxDistanceKm'].some(k => body[k] !== undefined || (body.prefs && body.prefs[k] !== undefined));
    if (prefsTouched) cols.prefs = JSON.stringify(f.prefs);
    await applyUserUpdate(req.user.id, cols);
    const user = await meProfile(await db.get('SELECT * FROM users WHERE id = ?', [req.user.id]));
    res.json({ user, prefs: user.prefs });
  }));

  app.get('/api/me/preferences', requireUser(async (req, res) => res.json({ prefs: S.parsePrefs(req.user.prefs), prefChildren: S.prefChildrenOf(req.user), prefSmokes: S.prefSmokesOf(req.user), prefDrinks: S.prefDrinksOf(req.user), prefDrugs: S.prefDrugsOf(req.user), prefReligious: S.prefReligiousOf(req.user), prefPolitics: S.parsePrefPolitics(req.user.pref_politics), prefRelationshipTypes: S.parseRelTypes(req.user.pref_relationship_types), prefOrientations: S.parseOrientations(req.user.pref_orientations) })));
  app.put('/api/me/preferences', requireUser(async (req, res) => {
    const v = prefsUpdate(req.body || {}, req.user);
    if (v.error) return res.status(400).json({ error: v.error });
    await applyUserUpdate(req.user.id, Object.assign({ prefs: JSON.stringify(v.prefs) }, v.cols));
    const u = await db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
    res.json({ prefs: v.prefs, prefChildren: S.prefChildrenOf(u), prefSmokes: S.prefSmokesOf(u), prefDrinks: S.prefDrinksOf(u), prefDrugs: S.prefDrugsOf(u), prefReligious: S.prefReligiousOf(u), prefPolitics: S.parsePrefPolitics(u.pref_politics), prefRelationshipTypes: S.parseRelTypes(u.pref_relationship_types), prefOrientations: S.parseOrientations(u.pref_orientations) });
  }));

  // ---------- Photos ----------
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxPhotoBytes, files: config.maxPhotos, fields: 5, parts: config.maxPhotos + 5 } });
  app.post('/api/me/photos', authenticate, limitBy(lim.photos, userOrIp), async (req, res, next) => {
    upload.array('photos', config.maxPhotos)(req, res, async err => {
      try {
        if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Photos must be under 3 MB each.' : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE' ? `You can upload up to ${config.maxPhotos} photos at a time.` : 'Upload failed.' });
        const files = req.files || [];
        if (!files.length) return res.status(400).json({ error: 'No photo received.' });
        const count = (await db.get('SELECT COUNT(*) AS n FROM photos WHERE user_id = ?', [req.user.id])).n;
        if (count + files.length > config.maxPhotos) return res.status(400).json({ error: `You can have up to ${config.maxPhotos} photos.` });
        // Optional photo comment sent alongside the upload (multipart field "caption").
        const cap = S.cleanPhotoCaption(req.body && req.body.caption);
        if (cap.error) return res.status(400).json({ error: cap.error });
        let pos = count;
        for (const f of files) {
          const img = cleanImage(f.buffer);
          await db.run('INSERT INTO photos (id,user_id,position,mime,bytes,data,created_at,caption) VALUES (?,?,?,?,?,?,?,?)',
            [crypto.randomUUID(), req.user.id, pos++, img.mime, img.data.length, img.data, now(), cap.value]);
        }
        res.status(201).json({ photos: await photosOf(req.user.id) });
      } catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); next(e); }
    });
  });

  app.put('/api/me/photos/order', requireUser(async (req, res) => {
    const ids = Array.isArray(req.body && req.body.ids) ? req.body.ids.map(String) : [];
    const mine = (await db.all('SELECT id FROM photos WHERE user_id = ?', [req.user.id])).map(p => p.id);
    if (ids.length !== mine.length || !ids.every(id => mine.includes(id))) return res.status(400).json({ error: 'Photo order must list each of your photos once.' });
    await db.batch(ids.map((id, i) => ['UPDATE photos SET position = ? WHERE id = ? AND user_id = ?', [i, id, req.user.id]]));
    res.json({ photos: await photosOf(req.user.id) });
  }));

  // Replace / re-crop one of your own photos in place: same id, same slot (position).
  // Registered after /order so "order" is never treated as a photo id.
  app.put('/api/me/photos/:id', authenticate, limitBy(lim.photos, userOrIp), async (req, res, next) => {
    upload.single('photo')(req, res, async err => {
      try {
        if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Photos must be under 3 MB each.' : 'Upload failed. Send one photo in the "photo" field.' });
        const owned = await db.get('SELECT id FROM photos WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
        if (!owned) return res.status(404).json({ error: 'Photo not found.' });
        if (!req.file || !req.file.buffer) return res.status(400).json({ error: 'No photo received.' });
        let img;
        try { img = cleanImage(req.file.buffer); }
        catch (e) { return res.status(400).json({ error: e.message || 'Please upload a JPEG, PNG or WebP image.' }); }
        const r = await db.run('UPDATE photos SET mime = ?, bytes = ?, data = ?, created_at = ? WHERE id = ? AND user_id = ?',
          [img.mime, img.data.length, img.data, now(), req.params.id, req.user.id]);
        if (!r.changes) return res.status(404).json({ error: 'Photo not found.' });
        res.json({ photos: await photosOf(req.user.id) });
      } catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); next(e); }
    });
  });

  // Add / edit / clear the comment on one of your own photos. Owner-only.
  app.put('/api/me/photos/:id/caption', limitBy(lim.writes, userOrIp), requireUser(async (req, res) => {
    const owned = await db.get('SELECT id FROM photos WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (!owned) return res.status(404).json({ error: 'Photo not found.' });
    if (!req.body || typeof req.body !== 'object' || !('caption' in req.body)) return res.status(400).json({ error: 'Send a comment.' });
    const cap = S.cleanPhotoCaption(req.body.caption);
    if (cap.error) return res.status(400).json({ error: cap.error });
    await db.run('UPDATE photos SET caption = ? WHERE id = ? AND user_id = ?', [cap.value, req.params.id, req.user.id]);
    res.json({ photos: await photosOf(req.user.id) });
  }));

  app.delete('/api/me/photos/:id', requireUser(async (req, res) => {
    const r = await db.run('DELETE FROM photos WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (!r.changes) return res.status(404).json({ error: 'Photo not found.' });
    const rest = await db.all('SELECT id FROM photos WHERE user_id = ? ORDER BY position, created_at', [req.user.id]);
    await db.batch(rest.map((p, i) => ['UPDATE photos SET position = ? WHERE id = ? AND user_id = ?', [i, p.id, req.user.id]]));
    res.json({ photos: await photosOf(req.user.id) });
  }));

  // Photos: behind the site gate (cookie, X-Site-Gate header, or ?g= token for cross-site <img> tags).
  app.get('/api/photos/:id', wrap(async (req, res) => {
    const row = await db.get('SELECT mime, data FROM photos WHERE id = ?', [req.params.id]);
    if (!row) return res.status(404).json({ error: 'Photo not found.' });
    const data = Buffer.from(row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : row.data);
    res.set('Content-Type', ['image/jpeg', 'image/png', 'image/webp'].includes(row.mime) ? row.mime : 'application/octet-stream');
    res.set('Cache-Control', 'private, max-age=86400');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Disposition', 'inline');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin'); // the GitHub Pages preview shows these in <img>
    res.send(data);
  }));

  // ---------- Discover & swiping ----------
  app.get('/api/discover', requireUser(async (req, res) => {
    const me = req.user;
    const rows = await db.all(
      'SELECT * FROM users WHERE id != ? AND id NOT IN (SELECT to_id FROM swipes WHERE from_id = ?)' +
      ' AND id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?) AND id NOT IN (SELECT blocker_id FROM blocks WHERE blocked_id = ?)',
      [me.id, me.id, me.id, me.id]);
    const likedMe = new Set((await db.all("SELECT from_id FROM swipes WHERE to_id = ? AND direction = 'like'", [me.id])).map(r => r.from_id));
    const out = [];
    for (const c of rows) {
      if (!S.compatible(me, c) || !S.matchesExtras(me, c)) continue;
      const p = await publicProfile(c);
      if (!p.photos.length) continue;
      const d = S.distanceKm(me, c);
      p.distanceKm = d == null ? null : Math.round(d);
      out.push({ p, liked: likedMe.has(c.id), d, city: c.city });
    }
    // People who already like you come first, so a match is easy to find while testing;
    // within each group, nearest first (known distance, then same location by name, then the rest).
    const sorted = S.orderDiscover(out, me.city).map(x => x.p);
    res.json({ candidates: sorted, profileComplete: S.profileComplete(me, (await photosOf(me.id)).length), canUndo: await canUndo(me.id) });
  }));


  // ---------- Interests ----------
  // Everyone else who shares an interest, nearest first:
  //  1. profiles with a known distance (Haversine, from coordinates), closest first,
  //  2. then profiles in the same city / location (by name) when distance is unknown,
  //  3. then everyone else.
  // Excludes you, suspended accounts, and anyone blocked in either direction.
  const cityKey = c => String(c || '').toLowerCase().split(',')[0].trim();
  app.get('/api/interests/profiles', authenticate, limitBy(lim.writes, userOrIp), wrap(async (req, res) => {
    const me = req.user;
    const tag = S.cleanInterest(typeof req.query.tag === 'string' ? req.query.tag : '').replace(/^#+\s*/, '').trim();
    if (!tag) return res.status(400).json({ error: 'Choose an interest.' });
    if (tag.length > 64) return res.status(400).json({ error: 'That interest is too long.' });
    const rows = await db.all(
      'SELECT * FROM users WHERE id != ? AND COALESCE(suspended, 0) = 0' +
      ' AND id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?) AND id NOT IN (SELECT blocker_id FROM blocks WHERE blocked_id = ?)',
      [me.id, me.id, me.id]);
    const myMatches = new Map();
    for (const m of await db.all('SELECT id, user_a, user_b FROM matches WHERE user_a = ? OR user_b = ?', [me.id, me.id])) myMatches.set(m.user_a === me.id ? m.user_b : m.user_a, m.id);
    const mySwipes = new Map((await db.all('SELECT to_id, direction FROM swipes WHERE from_id = ?', [me.id])).map(r => [r.to_id, r.direction]));
    const myCity = cityKey(me.city);
    const out = [];
    for (const c of rows) {
      if (!S.hasInterest(c.interests, tag)) continue;
      const p = await publicProfile(c);
      if (!p.photos.length) continue;
      const d = S.distanceKm(me, c);
      p.distanceKm = d == null ? null : Math.round(d);
      p.distanceMiles = d == null ? null : Math.round(d * 0.621371);
      p.sameCity = !!(myCity && cityKey(c.city) === myCity);
      p.matchId = myMatches.get(c.id) || null;
      p.matched = !!p.matchId;
      p.swiped = mySwipes.get(c.id) || null;
      p._rank = d != null ? 0 : p.sameCity ? 1 : 2;
      p._d = d == null ? Infinity : d;
      out.push(p);
    }
    out.sort((a, b) => a._rank - b._rank || a._d - b._d || String(a.displayName).localeCompare(String(b.displayName)));
    out.forEach(p => { delete p._rank; delete p._d; });
    const shared = out.length ? (out[0].interests.find(x => S.interestKey(x) === S.interestKey(tag)) || tag) : tag;
    res.json({ tag: shared, count: out.length, profiles: out });
  }));

  // ---------- Blocks ----------
  // True when either person has blocked the other.
  async function blockedBetween(a, b) {
    return !!(await db.get('SELECT 1 AS x FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1', [a, b, b, a]));
  }
  const pairOf = (x, y) => (x < y ? [x, y] : [y, x]);

  // ---------- Undo swipe ----------
  const UNDO_WINDOW_MS = 24 * 60 * 60e3;
  // The swipe table has no id column; SQLite/libSQL rowid serves as the insertion-order tiebreaker.
  async function lastSwipe(userId) {
    return db.get('SELECT rowid AS rid, to_id, direction, created_at FROM swipes WHERE from_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', [userId]);
  }
  async function matchBetween(a, b) {
    const [x, y] = pairOf(a, b);
    return db.get('SELECT * FROM matches WHERE user_a = ? AND user_b = ?', [x, y]);
  }
  async function matchHasMessages(matchId) {
    return !!(await db.get('SELECT 1 AS x FROM messages WHERE match_id = ? LIMIT 1', [matchId]));
  }
  async function undoCheck(userId) {
    const sw = await lastSwipe(userId);
    if (!sw) return { ok: false, status: 404, code: 'nothing_to_undo', error: 'Nothing to undo yet.' };
    if (Date.now() - Date.parse(sw.created_at) > UNDO_WINDOW_MS) return { ok: false, status: 404, code: 'nothing_to_undo', error: 'Your last swipe is more than 24 hours old, so it can’t be undone.' };
    const m = await matchBetween(userId, sw.to_id);
    if (m && await matchHasMessages(m.id)) return { ok: false, status: 409, code: 'conversation_started', error: 'You can’t undo this one: you’ve already started chatting with this person.', swipe: sw };
    return { ok: true, swipe: sw, match: m || null };
  }
  async function canUndo(userId) { return (await undoCheck(userId)).ok; }

  app.post('/api/swipes/undo', authenticate, limitBy(lim.writes, userOrIp), wrap(async (req, res) => {
    const chk = await undoCheck(req.user.id);
    if (!chk.ok) return res.status(chk.status).json({ error: chk.error, code: chk.code, canUndo: false });
    const sw = chk.swipe;
    const stmts = [['DELETE FROM swipes WHERE rowid = ? AND from_id = ?', [sw.rid, req.user.id]]];
    if (chk.match) stmts.push(['DELETE FROM matches WHERE id = ?', [chk.match.id]]);
    await db.batch(stmts);
    const target = await db.get('SELECT * FROM users WHERE id = ?', [sw.to_id]);
    let profile = null;
    if (target && !(await blockedBetween(req.user.id, target.id))) {
      profile = await publicProfile(target);
      const d = S.distanceKm(req.user, target);
      profile.distanceKm = d == null ? null : Math.round(d);
    }
    res.json({ ok: true, profile, direction: sw.direction, matchRemoved: !!chk.match, canUndo: await canUndo(req.user.id) });
  }));

  app.post('/api/swipe', authenticate, limitBy(lim.writes, userOrIp), async (req, res) => {
    const sb = req.body || {};
    const toId = Number(sb.userId);
    const direction = sb.direction === 'like' ? 'like' : req.body.direction === 'pass' ? 'pass' : null;
    if (!direction || !toId) return res.status(400).json({ error: 'Send userId and direction (like or pass).' });
    if (toId === req.user.id) return res.status(400).json({ error: 'You cannot swipe on yourself.' });
    const target = await db.get('SELECT * FROM users WHERE id = ?', [toId]);
    if (!target) return res.status(404).json({ error: 'That person is no longer here.' });
    if (await blockedBetween(req.user.id, toId)) return res.status(403).json({ error: 'You can’t interact with this person.' });
    await db.run('INSERT OR REPLACE INTO swipes (from_id,to_id,direction,created_at) VALUES (?,?,?,?)', [req.user.id, toId, direction, now()]);
    let matched = false, match = null;
    if (direction === 'like') {
      // Demo mode for the moderator: liking a seeded demo profile makes it like you back (instant match).
      // Only seeded demo accounts (@fumble.app / @demo.fumble.app) ever do this; real people never auto-match.
      if (req.user.is_admin && chatbot.isDemoAccount(target)) {
        await db.run("INSERT OR REPLACE INTO swipes (from_id,to_id,direction,created_at) VALUES (?,?,'like',?)", [toId, req.user.id, now()]);
      }
      const back = await db.get("SELECT 1 AS x FROM swipes WHERE from_id = ? AND to_id = ? AND direction = 'like'", [toId, req.user.id]);
      if (back) {
        const [a, b] = req.user.id < toId ? [req.user.id, toId] : [toId, req.user.id];
        let m = await db.get('SELECT * FROM matches WHERE user_a = ? AND user_b = ?', [a, b]);
        if (!m) { const r = await db.run('INSERT INTO matches (user_a,user_b,created_at) VALUES (?,?,?)', [a, b, now()]); m = { id: r.id }; }
        // Liking each other again brings back a match that was unmatched earlier (with its chat history).
        else if (m.unmatched_at) await db.run('UPDATE matches SET unmatched_at = NULL, unmatched_by = NULL WHERE id = ?', [m.id]);
        matched = true;
        match = { id: m.id, user: await publicProfile(target) };
      }
    }
    res.json({ ok: true, matched, match });
  });

  // Lets people revisit passes (handy while testing).
  app.post('/api/discover/reset-passes', requireUser(async (req, res) => {
    const r = await db.run("DELETE FROM swipes WHERE from_id = ? AND direction = 'pass'", [req.user.id]);
    res.json({ restored: r.changes });
  }));

  // ---------- Matches & chat ----------
  // Chat photo limits: decoded image size cap (client compresses to ~120 KB).
  const MAX_CHAT_PHOTO_BYTES = 300 * 1024;
  const badPhoto = msg => Object.assign(new Error(msg), { status: 400 });
  // Validates a data URL photo: strict base64, magic-byte type check and metadata stripping via cleanImage.
  function parseChatImage(image) {
    if (typeof image !== 'string') throw badPhoto('Please send a JPEG, PNG or WebP photo.');
    const m = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/\s]+={0,2})$/i.exec(image.trim());
    if (!m) throw badPhoto('Please send a JPEG, PNG or WebP photo.');
    const b64 = m[2].replace(/\s+/g, '');
    if (b64.length > Math.ceil(MAX_CHAT_PHOTO_BYTES / 3) * 4 + 4) throw badPhoto('That photo is too large. Try a smaller one.');
    const buf = Buffer.from(b64, 'base64');
    if (!buf.length) throw badPhoto('Please send a JPEG, PNG or WebP photo.');
    if (buf.length > MAX_CHAT_PHOTO_BYTES) throw badPhoto('That photo is too large. Try a smaller one.');
    let cleaned;
    try { cleaned = cleanImage(buf); }
    catch (e) { throw badPhoto(e.status ? e.message : 'Please send a JPEG, PNG or WebP photo.'); }
    return 'data:' + cleaned.mime + ';base64,' + cleaned.data.toString('base64');
  }
  const hadPhoto = r => !!(r.image_data || r.image_expired || r.image_expires_at);
  const photoFields = r => ({
    image_data: r.image_data || null,
    image_expires_at: r.image_expires_at || null,
    image_expired: r.image_expired ? 1 : 0,
    hasPhoto: hadPhoto(r),
  });
  const messageView = (r, userId) => Object.assign({ id: r.id, body: r.body || '', mine: r.sender_id === userId, createdAt: r.created_at }, photoFields(r));
  // Match-list preview: photo-only messages show "📷 Photo" (or that it disappeared).
  function previewBody(r) {
    if (r.body) return r.body;
    if (r.image_expired && !r.image_data) return '📷 Photo (disappeared)';
    if (hadPhoto(r)) return '📷 Photo';
    return r.body || '';
  }
  async function myMatch(userId, matchId) {
    const m = await db.get('SELECT * FROM matches WHERE id = ?', [Number(matchId)]);
    if (!m || !(m.user_a === userId || m.user_b === userId)) return null;
    if (m.unmatched_at) return null; // unmatched (hidden until restored)
    if (await blockedBetween(m.user_a, m.user_b)) return null;
    return m;
  }

  app.get('/api/matches', requireUser(async (req, res) => {
    const rows = await db.all('SELECT * FROM matches WHERE (user_a = ? OR user_b = ?) AND unmatched_at IS NULL ORDER BY id DESC', [req.user.id, req.user.id]);
    const out = [];
    for (const m of rows) {
      const other = await db.get('SELECT * FROM users WHERE id = ?', [m.user_a === req.user.id ? m.user_b : m.user_a]);
      if (!other || await blockedBetween(req.user.id, other.id)) continue;
      await purgeExpiredChatPhotos(db);
      const last = await db.get('SELECT * FROM messages WHERE match_id = ? ORDER BY id DESC LIMIT 1', [m.id]);
      out.push({
        id: m.id, user: await publicProfile(other), createdAt: m.created_at,
        lastMessage: last ? Object.assign({ body: previewBody(last), mine: last.sender_id === req.user.id, createdAt: last.created_at, id: last.id }, photoFields(last)) : null,
      });
    }
    out.sort((a, b) => String(b.lastMessage ? b.lastMessage.createdAt : b.createdAt).localeCompare(String(a.lastMessage ? a.lastMessage.createdAt : a.createdAt)));
    res.json({ matches: out });
  }));

  // Escape SQL LIKE wildcards so literal %, _, and \ match only themselves.
  function escapeLike(s) { return String(s).replace(/[\\%_]/g, ch => '\\' + ch); }
  function makeSearchSnippet(body, q) {
    const text = String(body || '');
    if (text.length <= 90) return text;
    const idx = text.toLowerCase().indexOf(String(q || '').toLowerCase());
    if (idx < 0) return text.slice(0, 90) + '…';
    const start = Math.max(0, idx - 28);
    const end = Math.min(text.length, idx + q.length + 45);
    return (start > 0 ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '');
  }

  app.get('/api/matches/search', authenticate, limitBy(lim.matchSearch, userOrIp), wrap(async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 100);
    if (!q) return res.json({ query: '', matches: [] });
    const qLower = q.toLowerCase();
    const likePat = '%' + escapeLike(qLower) + '%';
    const rows = await db.all('SELECT * FROM matches WHERE (user_a = ? OR user_b = ?) AND unmatched_at IS NULL ORDER BY id DESC', [req.user.id, req.user.id]);
    await purgeExpiredChatPhotos(db);
    const out = [];
    for (const m of rows) {
      const other = await db.get('SELECT * FROM users WHERE id = ?', [m.user_a === req.user.id ? m.user_b : m.user_a]);
      if (!other || await blockedBetween(req.user.id, other.id)) continue;
      const interests = S.parseInterests(other.interests);
      const matchedFields = [];
      if (String(other.display_name || '').toLowerCase().includes(qLower)) matchedFields.push('name');
      if (String(other.city || '').toLowerCase().includes(qLower)) matchedFields.push('location');
      if (String(other.bio || '').toLowerCase().includes(qLower)) matchedFields.push('bio');
      if (interests.some(tag => String(tag).toLowerCase().includes(qLower))) matchedFields.push('interests');
      const matchedMsgs = await db.all(
        "SELECT id, sender_id, body, created_at FROM messages WHERE match_id = ? AND LOWER(body) LIKE ? ESCAPE '\\' ORDER BY id DESC",
        [m.id, likePat]
      );
      if (!matchedFields.length && !matchedMsgs.length) continue;
      const last = await db.get('SELECT * FROM messages WHERE match_id = ? ORDER BY id DESC LIMIT 1', [m.id]);
      const hit = matchedMsgs[0] || null;
      out.push({
        id: m.id,
        user: await publicProfile(other),
        createdAt: m.created_at,
        lastMessage: last ? Object.assign({ body: previewBody(last), mine: last.sender_id === req.user.id, createdAt: last.created_at, id: last.id }, photoFields(last)) : null,
        matchedFields,
        matchedMessage: hit ? {
          id: hit.id,
          body: hit.body,
          snippet: makeSearchSnippet(hit.body, q),
          mine: hit.sender_id === req.user.id,
          createdAt: hit.created_at,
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
    res.json({ query: q, matches: out });
  }));

  app.get('/api/matches/:id/messages', requireUser(async (req, res) => {
    const m = await myMatch(req.user.id, req.params.id);
    if (!m) return res.status(404).json({ error: 'Match not found.' });
    const after = Number(req.query.after) || 0;
    // Opportunistic purge so an expired photo is never returned, even before the next timer tick.
    await purgeExpiredChatPhotos(db);
    const rows = await db.all('SELECT * FROM messages WHERE match_id = ? AND id > ? ORDER BY id', [m.id, after]);
    const other = await db.get('SELECT * FROM users WHERE id = ?', [m.user_a === req.user.id ? m.user_b : m.user_a]);
    // Photo state of every message in the chat (no image data), so clients polling with ?after=
    // can swap photos that have since disappeared for the "disappeared" placeholder.
    const states = await db.all('SELECT id, image_data IS NOT NULL AS has_data, image_expired, image_expires_at FROM messages WHERE match_id = ? AND (image_expires_at IS NOT NULL OR image_expired = 1)', [m.id]);
    res.json({
      match: { id: m.id, user: await publicProfile(other), demoChat: chatbot.isDemoAccount(other) && await chatbot.isEnabled(db) },
      messages: rows.map(r => messageView(r, req.user.id)),
      photoStates: states.map(s => ({ id: s.id, expired: !!s.image_expired && !s.has_data, expiresAt: s.image_expires_at || null })),
    });
  }));

  app.post('/api/matches/:id/messages', authenticate, limitBy(lim.messages, userOrIp), async (req, res, next) => {
    try {
      const m = await myMatch(req.user.id, req.params.id);
      if (!m) return res.status(404).json({ error: 'Match not found.' });
      const rawBody = req.body && req.body.body;
      if (rawBody !== undefined && rawBody !== null && typeof rawBody !== 'string') return res.status(400).json({ error: 'Message text must be text.' });
      const body = String(rawBody || '').trim().slice(0, 2000);
      const rawImage = req.body && req.body.image;
      const wantsImage = rawImage !== undefined && rawImage !== null && rawImage !== '';
      if (!body && !wantsImage) return res.status(400).json({ error: 'Write a message or add a photo first.' });
      let imageData = null, expiresAt = null;
      if (wantsImage) {
        // Photo messages also count against a per-user photo limit.
        const retry = lim.chatPhotos.check(userOrIp(req));
        if (retry) { res.set('Retry-After', String(retry)); return res.status(429).json({ error: lim.chatPhotos.message }); }
        try { imageData = parseChatImage(rawImage); }
        catch (e) { return res.status(400).json({ error: e.message }); }
        expiresAt = new Date(Date.now() + CHAT_PHOTO_TTL_MS).toISOString();
      }
      const createdAt = now();
      const r = await db.run('INSERT INTO messages (match_id,sender_id,body,created_at,image_data,image_expires_at,image_expired) VALUES (?,?,?,?,?,?,0)',
        [m.id, req.user.id, body, createdAt, imageData, expiresAt]);
      const row = await db.get('SELECT * FROM messages WHERE id = ?', [r.id]);
      const demoTyping = await maybeDemoReply(m, req.user, r.id);
      res.status(201).json({ message: Object.assign(messageView(row || { id: r.id, body, sender_id: req.user.id, created_at: createdAt, image_data: imageData, image_expires_at: expiresAt }, req.user.id), { mine: true }), demoTyping });
    } catch (e) { next(e); }
  });


  // ---------- Unmatch (reversible) ----------
  const UNMATCH_UNDO_WINDOW_MS = 5 * 60e3;
  // Participant-only lookup that also finds unmatched matches.
  async function participantMatch(userId, matchId) {
    const id = Number(matchId);
    if (!Number.isInteger(id) || id <= 0) return null;
    const m = await db.get('SELECT * FROM matches WHERE id = ?', [id]);
    return m && (m.user_a === userId || m.user_b === userId) ? m : null;
  }
  app.post('/api/matches/:id/unmatch', authenticate, limitBy(lim.writes, userOrIp), wrap(async (req, res) => {
    const m = await participantMatch(req.user.id, req.params.id);
    if (!m) return res.status(404).json({ error: 'Match not found.' });
    // Idempotent: unmatching an already-unmatched match keeps the original unmatch.
    if (!m.unmatched_at) await db.run('UPDATE matches SET unmatched_at = ?, unmatched_by = ? WHERE id = ? AND unmatched_at IS NULL', [now(), req.user.id, m.id]);
    res.json({ ok: true, matchId: m.id, unmatched: true });
  }));
  app.post('/api/matches/:id/restore', authenticate, limitBy(lim.writes, userOrIp), wrap(async (req, res) => {
    const m = await participantMatch(req.user.id, req.params.id);
    if (!m) return res.status(404).json({ error: 'Match not found.' });
    if (!m.unmatched_at) return res.json({ ok: true, matchId: m.id, restored: true });
    if (Number(m.unmatched_by) !== req.user.id) return res.status(403).json({ error: 'Only the person who unmatched can undo it.' });
    if (Date.now() - Date.parse(m.unmatched_at) > UNMATCH_UNDO_WINDOW_MS) return res.status(410).json({ error: 'The time to undo this unmatch has passed.' });
    if (await blockedBetween(m.user_a, m.user_b)) return res.status(404).json({ error: 'Match not found.' });
    await db.run('UPDATE matches SET unmatched_at = NULL, unmatched_by = NULL WHERE id = ?', [m.id]);
    res.json({ ok: true, matchId: m.id, restored: true });
  }));

  // ---------- Demo-match chatbot ----------
  const pendingReplies = new Set();
  app.locals.pendingDemoReplies = pendingReplies;
  // Schedules an in-character reply ONLY when the other participant is a seeded demo account and chatbot mode is on.
  async function maybeDemoReply(m, sender, triggerId) {
    const otherId = m.user_a === sender.id ? m.user_b : m.user_a;
    const other = await db.get('SELECT * FROM users WHERE id = ?', [otherId]);
    if (!chatbot.isDemoAccount(other)) return false;
    if (!sender || sender.id === other.id) return false;
    if (!(await chatbot.isEnabled(db))) return false;
    const run = async () => {
      try {
        if (!(await chatbot.isEnabled(db))) return;
        const still = await db.get('SELECT * FROM matches WHERE id = ?', [m.id]);
        if (!still || still.unmatched_at || await blockedBetween(m.user_a, m.user_b)) return;
        // Only reply if nobody (the demo or anyone) has written since the triggering message.
        const latest = await db.get('SELECT id, sender_id FROM messages WHERE match_id = ? ORDER BY id DESC LIMIT 1', [m.id]);
        if (!latest || latest.id !== triggerId) return;
        const rows = await db.all('SELECT sender_id, body, image_data, image_expires_at FROM messages WHERE match_id = ? ORDER BY id DESC LIMIT 12', [m.id]);
        const history = rows.reverse().map(x => ({ mine: x.sender_id !== other.id, body: x.body || '', hasPhoto: !!x.image_data || !!x.image_expires_at }));
        const reply = await chatbot.generateReply(chatbot.personaOf(other), history, { otherName: sender.display_name || '' });
        if (!reply || !reply.text) return;
        if (!(await chatbot.isEnabled(db))) return;
        await db.run('INSERT INTO messages (match_id,sender_id,body,created_at,image_expired) VALUES (?,?,?,?,0)', [m.id, other.id, reply.text, now()]);
      } catch (e) { console.error('demo chatbot reply failed:', e && e.message); }
    };
    const delay = chatbot.replyDelayMs();
    if (delay <= 0) { await run(); return false; }
    const p = new Promise(resolve => { const t = setTimeout(() => run().finally(resolve), delay); if (t.unref) t.unref(); });
    pendingReplies.add(p); p.finally(() => pendingReplies.delete(p));
    return true;
  }

  // ---------- User invites (chain invites) ----------
  const idParam = v => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

  app.get('/api/invites', requireUser(async (req, res) => {
    const st = await inviteStats(req.user);
    const out = [];
    for (const i of st.rows) {
      const usedBy = i.used_by_user_id ? await db.get('SELECT id, display_name FROM users WHERE id = ?', [i.used_by_user_id]) : null;
      out.push(inviteView(i, usedBy));
    }
    const inviter = req.user.invited_by_user_id ? await db.get('SELECT display_name FROM users WHERE id = ?', [req.user.invited_by_user_id]) : null;
    res.json({
      unlimited: !!req.user.is_admin, quota: st.quota, remaining: st.remaining,
      invites: out, joined: out.filter(i => i.status === 'used' && i.usedBy).map(i => Object.assign({ inviteId: i.id, joinedAt: i.usedAt }, i.usedBy)),
      invitedBy: inviter ? inviter.display_name : null,
    });
  }));

  app.post('/api/invites', authenticate, limitBy(lim.invites, userOrIp), async (req, res, next) => {
    try {
      const u = await db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
      const st = await inviteStats(u);
      if (!u.is_admin && st.remaining <= 0) return res.status(403).json({ error: 'You have used all your invites. Ask the Fumble team if you need more.' });
      const code = await INV.uniqueCode(db);
      const r = await db.run('INSERT INTO invites (code, created_by_user_id, created_at) VALUES (?,?,?)', [INV.normaliseCode(code), u.id, now()]);
      // Re-check the quota after inserting so two parallel requests cannot both take the last slot.
      if (!u.is_admin) {
        const after = await inviteStats(u);
        if (after.active > after.quota) {
          await db.run('DELETE FROM invites WHERE id = ?', [r.id]);
          return res.status(403).json({ error: 'You have used all your invites. Ask the Fumble team if you need more.' });
        }
      }
      const row = await db.get('SELECT * FROM invites WHERE id = ?', [r.id]);
      const st2 = await inviteStats(u);
      res.status(201).json({ invite: inviteView(row, null), unlimited: !!u.is_admin, quota: st2.quota, remaining: st2.remaining });
    } catch (e) { next(e); }
  });

  app.delete('/api/invites/:id', requireUser(async (req, res) => {
    const id = idParam(req.params.id);
    const inv = id ? await db.get('SELECT * FROM invites WHERE id = ? AND created_by_user_id = ?', [id, req.user.id]) : null;
    if (!inv) return res.status(404).json({ error: 'Invite not found.' });
    if (inv.used_at) return res.status(400).json({ error: 'That invite has already been used, so it cannot be revoked.' });
    if (!inv.revoked_at) await db.run('UPDATE invites SET revoked_at = ? WHERE id = ?', [now(), inv.id]);
    const st = await inviteStats(req.user);
    res.json({ ok: true, unlimited: !!req.user.is_admin, quota: st.quota, remaining: st.remaining });
  }));

  // ---------- Moderator messages (user side) ----------
  const modView = (m, forAdmin) => ({
    id: m.id, body: m.body, createdAt: m.created_at, readAt: m.read_at || null,
    fromAdmin: m.sender_role === 'admin',
    mine: forAdmin ? m.sender_role === 'admin' : m.sender_role === 'user',
  });
  app.get('/api/mod-messages', requireUser(async (req, res) => {
    const rows = await db.all('SELECT * FROM mod_messages WHERE user_id = ? ORDER BY id', [req.user.id]);
    await db.run("UPDATE mod_messages SET read_at = ? WHERE user_id = ? AND sender_role = 'admin' AND read_at IS NULL", [now(), req.user.id]);
    res.json({ messages: rows.map(m => modView(m, false)), unread: rows.filter(m => m.sender_role === 'admin' && !m.read_at).length });
  }));
  app.get('/api/mod-messages/unread', requireUser(async (req, res) => {
    const r = await db.get("SELECT COUNT(*) AS n FROM mod_messages WHERE user_id = ? AND sender_role = 'admin' AND read_at IS NULL", [req.user.id]);
    const any = await db.get('SELECT COUNT(*) AS n FROM mod_messages WHERE user_id = ?', [req.user.id]);
    res.json({ unread: r.n, hasThread: any.n > 0 });
  }));
  app.post('/api/mod-messages', authenticate, limitBy(lim.modMessages, userOrIp), async (req, res, next) => {
    try {
      const body = String((req.body && req.body.body) || '').trim().slice(0, 2000);
      if (!body) return res.status(400).json({ error: 'Write a message first.' });
      // Users can only reply once the team has started a thread with them.
      const started = await db.get("SELECT 1 AS x FROM mod_messages WHERE user_id = ? AND sender_role = 'admin' LIMIT 1", [req.user.id]);
      if (!started) return res.status(403).json({ error: 'The Fumble team has not messaged you.' });
      const r = await db.run("INSERT INTO mod_messages (user_id,sender_id,sender_role,body,created_at) VALUES (?,?,'user',?,?)", [req.user.id, req.user.id, body, now()]);
      res.status(201).json({ message: modView(await db.get('SELECT * FROM mod_messages WHERE id = ?', [r.id]), false) });
    } catch (e) { next(e); }
  });

  // ---------- Reports & blocks ----------
  const REPORT_REASONS = ['Fake profile / spam', 'Harassment / abusive', 'Inappropriate photos', 'Underage', 'Other'];
  const normReason = v => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');

  app.post('/api/reports', authenticate, limitBy(lim.writes, userOrIp), wrap(async (req, res) => {
    const b = req.body || {};
    const reportedId = idParam(b.reported_user_id !== undefined ? b.reported_user_id : b.reportedUserId);
    if (!reportedId) return res.status(400).json({ error: 'Choose who you are reporting.' });
    if (reportedId === req.user.id) return res.status(400).json({ error: 'You cannot report yourself.' });
    const target = await db.get('SELECT id FROM users WHERE id = ?', [reportedId]);
    if (!target) return res.status(404).json({ error: 'That person is no longer here.' });
    const context = b.context === undefined || b.context === '' ? 'profile' : String(b.context);
    if (!['profile', 'chat'].includes(context)) return res.status(400).json({ error: 'context must be profile or chat.' });
    const reason = REPORT_REASONS.find(x => normReason(x) === normReason(b.reason));
    if (!reason) return res.status(400).json({ error: 'Choose a reason for the report.', reasons: REPORT_REASONS });
    const details = String(b.details == null ? '' : b.details).trim();
    if (details.length > 500) return res.status(400).json({ error: 'Please keep the note under 500 characters.' });
    let matchId = null;
    const rawMatch = b.match_id !== undefined ? b.match_id : b.matchId;
    if (rawMatch !== undefined && rawMatch !== null && rawMatch !== '') {
      const m = await myMatch(req.user.id, rawMatch);
      if (!m) return res.status(404).json({ error: 'Match not found.' });
      const otherId = m.user_a === req.user.id ? m.user_b : m.user_a;
      if (otherId !== reportedId) return res.status(400).json({ error: 'That chat is not with the person you are reporting.' });
      matchId = m.id;
    }
    const r = await db.run(
      'INSERT INTO reports (reporter_id,reported_user_id,context,match_id,reason,details,status,created_at) VALUES (?,?,?,?,?,?,?,?)',
      [req.user.id, reportedId, context, matchId, reason, details, 'open', now()]);
    res.status(201).json({ ok: true, report: { id: r.id, context, reason, status: 'open' }, message: 'Report sent to the moderator' });
  }));

  app.post('/api/blocks', authenticate, limitBy(lim.writes, userOrIp), wrap(async (req, res) => {
    const b = req.body || {};
    const blockedId = idParam(b.blocked_user_id !== undefined ? b.blocked_user_id : b.blockedUserId);
    if (!blockedId) return res.status(400).json({ error: 'Choose who you are blocking.' });
    if (blockedId === req.user.id) return res.status(400).json({ error: 'You cannot block yourself.' });
    const target = await db.get('SELECT id FROM users WHERE id = ?', [blockedId]);
    if (!target) return res.status(404).json({ error: 'That person is no longer here.' });
    const [x, y] = pairOf(req.user.id, blockedId);
    await db.batch([
      ['INSERT OR IGNORE INTO blocks (blocker_id,blocked_id,created_at) VALUES (?,?,?)', [req.user.id, blockedId, now()]],
      ['DELETE FROM messages WHERE match_id IN (SELECT id FROM matches WHERE user_a = ? AND user_b = ?)', [x, y]],
      ['DELETE FROM matches WHERE user_a = ? AND user_b = ?', [x, y]],
    ]);
    res.json({ ok: true });
  }));

  // ---------- Admin / moderator ----------
  async function requireAdmin(req, res, next) {
    try {
      const u = await currentUser(req);
      if (!u) return res.status(401).json({ error: 'Please log in.' });
      if (!u.is_admin) return res.status(403).json({ error: 'Admins only.' });
      if (u.suspended) return res.status(403).json({ error: 'This account has been suspended.' });
      req.user = u;
      next();
    } catch (e) { next(e); }
  }
  const adminOnly = fn => [requireAdmin, async (req, res, next) => { try { await fn(req, res, next); } catch (e) { next(e); } }];
  // Every /api/admin/* path requires an admin, even unknown ones.
  app.use('/api/admin', requireAdmin);

  async function adminUserView(u) {
    const photos = await photosOf(u.id);
    const inviter = u.invited_by_user_id ? await db.get('SELECT id, display_name, email FROM users WHERE id = ?', [u.invited_by_user_id]) : null;
    const matchCount = (await db.get('SELECT COUNT(*) AS n FROM matches WHERE user_a = ? OR user_b = ?', [u.id, u.id])).n;
    const messageCount = (await db.get('SELECT COUNT(*) AS n FROM messages WHERE sender_id = ?', [u.id])).n;
    const invitedCount = (await db.get('SELECT COUNT(*) AS n FROM users WHERE invited_by_user_id = ?', [u.id])).n;
    const modUnread = (await db.get("SELECT COUNT(*) AS n FROM mod_messages WHERE user_id = ? AND sender_role = 'user' AND read_at IS NULL", [u.id])).n;
    const st = await inviteStats(u);
    return {
      id: u.id, email: u.email, name: u.display_name, displayName: u.display_name, age: S.ageFrom(u.birthdate), birthdate: u.birthdate,
      gender: u.gender, location: u.city, city: u.city, bio: u.bio, prompts: parseJson(u.prompts, {}), preferences: S.parsePrefs(u.prefs),
      hasChildren: S.hasChildrenOf(u), smokes: S.smokesOf(u), drinks: S.drinksOf(u), drugs: S.drugsOf(u), religious: S.religiousOf(u), politicalViews: S.politicalViewsOf(u), violentSexualOffence: S.violentSexualOffenceOf(u),
      relationshipTypes: S.parseRelTypes(u.relationship_types),
      prefChildren: S.prefChildrenOf(u), prefSmokes: S.prefSmokesOf(u), prefDrinks: S.prefDrinksOf(u), prefDrugs: S.prefDrugsOf(u), prefReligious: S.prefReligiousOf(u), prefPolitics: S.parsePrefPolitics(u.pref_politics),
      prefRelationshipTypes: S.parseRelTypes(u.pref_relationship_types),
      sexualOrientation: S.orientationOf(u), prefOrientations: S.parseOrientations(u.pref_orientations),
      interests: S.parseInterests(u.interests),
      photos, isAdmin: !!u.is_admin, isDemo: !!u.is_demo,
      invitedByUserId: u.invited_by_user_id || null, invitedByName: inviter ? inviter.display_name : null,
      inviteQuota: u.is_admin ? null : (u.invite_quota == null ? defaultQuota : u.invite_quota), invitesUnlimited: !!u.is_admin,
      invitesRemaining: st.remaining, invitesCreated: st.rows.length, invitedCount,
      createdAt: u.created_at, updatedAt: u.updated_at || null,
      matchCount, messageCount, modUnread, suspended: !!u.suspended,
    };
  }

  app.get('/api/admin/users', adminOnly(async (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase().slice(0, 100);
    const rows = await db.all('SELECT * FROM users ORDER BY id DESC');
    const users = [];
    for (const u of rows) {
      if (q && ![u.email, u.display_name, u.city].some(v => String(v || '').toLowerCase().includes(q))) continue;
      users.push(await adminUserView(u));
    }
    res.json({ users, total: rows.length });
  }));

  app.get('/api/admin/users/:id', adminOnly(async (req, res) => {
    const id = idParam(req.params.id);
    const u = id ? await db.get('SELECT * FROM users WHERE id = ?', [id]) : null;
    if (!u) return res.status(404).json({ error: 'User not found.' });
    const invites = [];
    for (const i of await db.all('SELECT * FROM invites WHERE created_by_user_id = ? ORDER BY id DESC', [u.id])) {
      const usedBy = i.used_by_user_id ? await db.get('SELECT id, display_name FROM users WHERE id = ?', [i.used_by_user_id]) : null;
      invites.push(inviteView(i, usedBy));
    }
    const invited = (await db.all('SELECT id, display_name, created_at FROM users WHERE invited_by_user_id = ? ORDER BY id', [u.id]))
      .map(x => ({ id: x.id, displayName: x.display_name, joinedAt: x.created_at }));
    const modMessages = (await db.all('SELECT * FROM mod_messages WHERE user_id = ? ORDER BY id', [u.id])).map(m => modView(m, true));
    const matches = [];
    for (const m of await db.all('SELECT * FROM matches WHERE user_a = ? OR user_b = ? ORDER BY id DESC', [u.id, u.id])) {
      const other = await db.get('SELECT id, display_name FROM users WHERE id = ?', [m.user_a === u.id ? m.user_b : m.user_a]);
      if (other) matches.push({ id: m.id, userId: other.id, displayName: other.display_name, createdAt: m.created_at });
    }
    res.json({ user: await adminUserView(u), invites, invited, modMessages, matches });
  }));

  // Grant extra invites: { add: N } increases the quota; { createCode: true } (or no body) also mints a code for that user.
  app.post('/api/admin/users/:id/invites', limitBy(lim.admin, userOrIp), adminOnly(async (req, res) => {
    const id = idParam(req.params.id);
    let u = id ? await db.get('SELECT * FROM users WHERE id = ?', [id]) : null;
    if (!u) return res.status(404).json({ error: 'User not found.' });
    const b = req.body || {};
    let add = b.add === undefined ? 0 : Number(b.add);
    if (!Number.isInteger(add) || add < 0 || add > 1000) return res.status(400).json({ error: 'add must be a whole number between 0 and 1000.' });
    if (b.quota !== undefined) {
      const q = Number(b.quota);
      if (!Number.isInteger(q) || q < 0 || q > 10000) return res.status(400).json({ error: 'quota must be a whole number between 0 and 10000.' });
      await db.run('UPDATE users SET invite_quota = ? WHERE id = ?', [q, u.id]);
    }
    if (add) await db.run('UPDATE users SET invite_quota = COALESCE(invite_quota, ?) + ? WHERE id = ?', [defaultQuota, add, u.id]);
    let created = null;
    if (b.createCode || (!add && b.quota === undefined)) {
      const code = await INV.uniqueCode(db);
      const r = await db.run('INSERT INTO invites (code, created_by_user_id, created_at) VALUES (?,?,?)', [INV.normaliseCode(code), u.id, now()]);
      created = inviteView(await db.get('SELECT * FROM invites WHERE id = ?', [r.id]), null);
    }
    u = await db.get('SELECT * FROM users WHERE id = ?', [u.id]);
    res.status(created ? 201 : 200).json({ user: await adminUserView(u), invite: created });
  }));

  // Admin creates a standalone invite code (owned by the admin).
  app.post('/api/admin/invites', limitBy(lim.admin, userOrIp), adminOnly(async (req, res) => {
    const code = await INV.uniqueCode(db);
    const r = await db.run('INSERT INTO invites (code, created_by_user_id, created_at) VALUES (?,?,?)', [INV.normaliseCode(code), req.user.id, now()]);
    res.status(201).json({ invite: inviteView(await db.get('SELECT * FROM invites WHERE id = ?', [r.id]), null) });
  }));

  app.delete('/api/admin/users/:id', limitBy(lim.admin, userOrIp), adminOnly(async (req, res) => {
    const id = idParam(req.params.id);
    const u = id ? await db.get('SELECT id FROM users WHERE id = ?', [id]) : null;
    if (!u) return res.status(404).json({ error: 'User not found.' });
    if (u.id === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account here.' });
    await db.batch([
      ['DELETE FROM messages WHERE match_id IN (SELECT id FROM matches WHERE user_a = ? OR user_b = ?)', [id, id]],
      ['DELETE FROM matches WHERE user_a = ? OR user_b = ?', [id, id]],
      ['DELETE FROM swipes WHERE from_id = ? OR to_id = ?', [id, id]],
      ['DELETE FROM photos WHERE user_id = ?', [id]],
      ['DELETE FROM sessions WHERE user_id = ?', [id]],
      ['DELETE FROM blocks WHERE blocker_id = ? OR blocked_id = ?', [id, id]],
      ['DELETE FROM mod_messages WHERE user_id = ?', [id]],
      ['UPDATE mod_messages SET sender_id = NULL WHERE sender_id = ?', [id]],
      ['DELETE FROM invites WHERE created_by_user_id = ? AND used_at IS NULL', [id]],
      ['UPDATE invites SET created_by_user_id = NULL WHERE created_by_user_id = ?', [id]],
      ['UPDATE invites SET used_by_user_id = NULL WHERE used_by_user_id = ?', [id]],
      ['UPDATE users SET invited_by_user_id = NULL WHERE invited_by_user_id = ?', [id]],
      ['DELETE FROM users WHERE id = ?', [id]],
    ]);
    res.json({ ok: true, deleted: id });
  }));

  app.get('/api/admin/messages/:userId', adminOnly(async (req, res) => {
    const id = idParam(req.params.userId);
    const u = id ? await db.get('SELECT id, display_name, email FROM users WHERE id = ?', [id]) : null;
    if (!u) return res.status(404).json({ error: 'User not found.' });
    const rows = await db.all('SELECT * FROM mod_messages WHERE user_id = ? ORDER BY id', [u.id]);
    await db.run("UPDATE mod_messages SET read_at = ? WHERE user_id = ? AND sender_role = 'user' AND read_at IS NULL", [now(), u.id]);
    res.json({ user: { id: u.id, displayName: u.display_name, email: u.email }, messages: rows.map(m => modView(m, true)) });
  }));

  app.post('/api/admin/messages/:userId', limitBy(lim.admin, userOrIp), adminOnly(async (req, res) => {
    const id = idParam(req.params.userId);
    const u = id ? await db.get('SELECT id FROM users WHERE id = ?', [id]) : null;
    if (!u) return res.status(404).json({ error: 'User not found.' });
    const body = String((req.body && req.body.body) || '').trim().slice(0, 2000);
    if (!body) return res.status(400).json({ error: 'Write a message first.' });
    const r = await db.run("INSERT INTO mod_messages (user_id,sender_id,sender_role,body,created_at) VALUES (?,?,'admin',?,?)", [u.id, req.user.id, body, now()]);
    res.status(201).json({ message: modView(await db.get('SELECT * FROM mod_messages WHERE id = ?', [r.id]), true) });
  }));

  // ---------- Admin: debug info + demo mode (Mod tab -> Debug & Demo Mode) ----------
  async function debugInfo(req) {
    const total = (await db.get('SELECT COUNT(*) AS n FROM users')).n;
    const ds = await seedLib.demoStatus(db);
    const commit = String(process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || '').slice(0, 12) || null;
    return {
      apiUrl: req.protocol + '://' + req.get('host'),
      storage: db.kind,
      storageLabel: db.kind === 'libsql-remote' ? 'Turso (libSQL remote, persistent)' : 'Local SQLite (' + db.kind + ')',
      requireInvite,
      siteGate: gateEnabled,
      nodeEnv: process.env.NODE_ENV || 'development',
      autoSeed: config.autoSeed,
      users: { total, real: total - ds.demoUsers, demo: ds.demoUsers },
      demo: {
        present: ds.demoUsers > 0,
        count: ds.demoUsers,
        // Demo credentials are only ever returned here, to admins.
        login: ds.demoLoginAvailable ? { email: seedData.DEMO_EMAIL, password: seedData.DEMO_PASSWORD } : null,
      },
      demoChatbot: Object.assign({ enabled: await chatbot.isEnabled(db) }, chatbot.engineInfo()),
      version: pkg.version,
      commit,
    };
  }
  // Reports queue for moderators: open first, newest first.
  async function reportView(r) {
    const rep = await db.get('SELECT id, display_name, email FROM users WHERE id = ?', [r.reporter_id]);
    const tgt = await db.get('SELECT id, display_name, email FROM users WHERE id = ?', [r.reported_user_id]);
    const who = (u, id) => u ? { id: u.id, name: u.display_name, displayName: u.display_name, email: u.email, deleted: false } : { id, name: '(deleted user)', displayName: '(deleted user)', email: null, deleted: true };
    return {
      id: r.id, context: r.context, matchId: r.match_id || null, reason: r.reason, details: r.details || '', status: r.status,
      createdAt: r.created_at, resolvedAt: r.resolved_at || null, resolvedBy: r.resolved_by || null,
      reporter: who(rep, r.reporter_id), reported: who(tgt, r.reported_user_id),
    };
  }
  app.get('/api/admin/reports', adminOnly(async (req, res) => {
    const rows = await db.all("SELECT * FROM reports ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, created_at DESC, id DESC");
    const reports = [];
    for (const r of rows) reports.push(await reportView(r));
    res.json({ reports, open: reports.filter(r => r.status === 'open').length, total: reports.length });
  }));
  app.post('/api/admin/reports/:id/resolve', limitBy(lim.admin, userOrIp), adminOnly(async (req, res) => {
    const id = idParam(req.params.id);
    const r = id ? await db.get('SELECT * FROM reports WHERE id = ?', [id]) : null;
    if (!r) return res.status(404).json({ error: 'Report not found.' });
    if (r.status !== 'resolved') await db.run("UPDATE reports SET status = 'resolved', resolved_at = ?, resolved_by = ? WHERE id = ?", [now(), req.user.id, id]);
    res.json({ ok: true, report: await reportView(await db.get('SELECT * FROM reports WHERE id = ?', [id])) });
  }));

  // Demo-match chatbot toggle + refresh demo roster/photos (admin only).
  app.get('/api/admin/settings', adminOnly(async (req, res) => {
    res.json({ demoChatbot: Object.assign({ enabled: await chatbot.isEnabled(db) }, chatbot.engineInfo()) });
  }));
  app.put('/api/admin/settings', limitBy(lim.admin, userOrIp), adminOnly(async (req, res) => {
    const b = req.body || {};
    const v = b.demoChatbot !== undefined ? b.demoChatbot : b.demoChatbotEnabled;
    if (typeof v !== 'boolean') return res.status(400).json({ error: 'demoChatbot must be true or false.' });
    await chatbot.setEnabled(db, v);
    res.json({ ok: true, demoChatbot: Object.assign({ enabled: await chatbot.isEnabled(db) }, chatbot.engineInfo()) });
  }));
  app.post('/api/admin/demo/refresh', limitBy(lim.admin, userOrIp), adminOnly(async (req, res) => {
    let r = await seedLib.syncDemoRoster(db);
    if (!r.present) { await seedLib.seed(db); r = { present: true, added: (await seedLib.demoStatus(db)).demoUsers, refreshed: 0, seeded: true }; }
    res.json(Object.assign({ ok: true, added: r.added, refreshed: r.refreshed, seeded: !!r.seeded }, await debugInfo(req)));
  }));

  // Mod / demo tools: bring every demo profile back into the current admin's Discover.
  // Clears ONLY this admin's own swipes on seeded demo accounts, plus this admin's matches (and their messages)
  // with seeded demo accounts. Demo profiles' likes of the admin are kept, so they still show "liked you" first.
  // Real people's swipes, matches and messages are never touched.
  app.post('/api/mod/demo/reset-swipes', limitBy(lim.admin, userOrIp), adminOnly(async (req, res) => {
    const me = req.user.id;
    const demoIds = (await db.all('SELECT id FROM users WHERE ' + seedLib.DEMO_WHERE + ' AND id != ?', [me])).map(r => Number(r.id));
    let swipes = 0, matches = 0, messages = 0;
    if (demoIds.length) {
      const list = demoIds.join(',');
      const mids = (await db.all('SELECT id FROM matches WHERE (user_a = ? AND user_b IN (' + list + ')) OR (user_b = ? AND user_a IN (' + list + '))', [me, me])).map(r => Number(r.id));
      const stmts = [];
      if (mids.length) {
        const ml = mids.join(',');
        messages = (await db.get('SELECT COUNT(*) AS n FROM messages WHERE match_id IN (' + ml + ')')).n;
        stmts.push(['DELETE FROM messages WHERE match_id IN (' + ml + ')', []], ['DELETE FROM matches WHERE id IN (' + ml + ')', []]);
      }
      swipes = (await db.get('SELECT COUNT(*) AS n FROM swipes WHERE from_id = ? AND to_id IN (' + list + ')', [me])).n;
      stmts.push(['DELETE FROM swipes WHERE from_id = ? AND to_id IN (' + list + ')', [me]]);
      await db.batch(stmts);
      matches = mids.length;
    }
    res.json({ ok: true, swipesCleared: swipes, matchesCleared: matches, messagesCleared: messages, demoProfiles: demoIds.length });
  }));

  // Mod / demo tools: match the current admin with every active seeded demo profile.
  // Creates mutual likes and matches between THIS admin and seeded demo accounts only (is_demo = 1 and
  // @fumble.app / @demo.fumble.app), restoring demo matches the admin had unmatched. Real people's swipes,
  // matches and messages are never touched.
  app.post('/api/mod/demo/match-all', limitBy(lim.admin, userOrIp), adminOnly(async (req, res) => {
    const me = Number(req.user.id);
    const demos = await db.all('SELECT id FROM users WHERE ' + seedLib.DEMO_WHERE + ' AND id != ? AND COALESCE(suspended, 0) = 0', [me]);
    const stmts = [];
    let matched = 0, restored = 0;
    const t = now();
    for (const d of demos) {
      const id = Number(d.id);
      if (await blockedBetween(me, id)) continue;
      const [a, b] = pairOf(me, id);
      stmts.push(["INSERT OR REPLACE INTO swipes (from_id,to_id,direction,created_at) VALUES (?,?,'like',?)", [me, id, t]]);
      stmts.push(["INSERT OR REPLACE INTO swipes (from_id,to_id,direction,created_at) VALUES (?,?,'like',?)", [id, me, t]]);
      const m = await db.get('SELECT id, unmatched_at FROM matches WHERE user_a = ? AND user_b = ?', [a, b]);
      if (!m) stmts.push(['INSERT INTO matches (user_a,user_b,created_at) VALUES (?,?,?)', [a, b, t]]);
      else if (m.unmatched_at) { stmts.push(['UPDATE matches SET unmatched_at = NULL, unmatched_by = NULL WHERE id = ?', [m.id]]); restored++; }
      matched++;
    }
    if (stmts.length) await db.batch(stmts);
    res.json({ ok: true, matched, restored, demoProfiles: demos.length });
  }));

  app.get('/api/admin/debug', adminOnly(async (req, res) => res.json(await debugInfo(req))));
  app.post('/api/admin/demo/seed', limitBy(lim.admin, userOrIp), adminOnly(async (req, res) => {
    const r = await seedLib.seed(db);
    res.json(Object.assign({ ok: true, seeded: !!r.seeded }, await debugInfo(req)));
  }));
  app.post('/api/admin/demo/clear', limitBy(lim.admin, userOrIp), adminOnly(async (req, res) => {
    const r = await seedLib.clearDemo(db);
    res.json(Object.assign({ ok: true, removed: r.removed }, await debugInfo(req)));
  }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use((err, req, res, next) => {
    // Body-parser / client errors: answer with their 4xx status, never a stack trace.
    const status = Number(err.status || err.statusCode) || 500;
    if (status >= 400 && status < 500) {
      const msg = err.type === 'entity.too.large' ? 'That request is too large.' : err.type === 'entity.parse.failed' ? 'That request could not be read.' : 'Bad request.';
      return res.status(status).json({ error: msg });
    }
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on our side.' });
  });
  return app;
}

module.exports = { createApp };
