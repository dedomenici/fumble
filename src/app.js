// Express app: site gate, accounts, profiles, photos, preferences, swiping, matches and chat.
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const config = require('./config');
const { hashPassword, verifyPassword, newToken, hashToken } = require('./auth');
const { cleanImage } = require('./images');
const { welcomeNewUser } = require('./seed');
const S = require('../public/shared.js');

const PUBLIC = path.join(__dirname, '..', 'public');
const now = () => new Date().toISOString();
const parseJson = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

function createApp(db, opts = {}) {
  const app = express();
  const gateToken = opts.gateToken || config.gateToken;
  const sitePassword = opts.sitePassword || config.sitePassword;
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(cookieParser());
  app.use(express.json({ limit: '200kb' }));
  app.use(express.urlencoded({ extended: false }));

  // ---------- CORS (GitHub Pages preview calling a hosted backend) ----------
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (config.corsOrigins.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Vary', 'Origin');
      res.set('Access-Control-Allow-Credentials', 'true');
      res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Site-Gate');
      res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  app.get('/healthz', (req, res) => res.json({ ok: true }));
  // Public: lets a frontend discover that a real backend is here.
  app.get('/api/health', (req, res) => res.json({ ok: true, app: config.brand.name, gated: true }));

  // ---------- Site-access gate ----------
  const gateFails = new Map();
  const gateOk = req => safeEq(req.cookies.fumble_gate || '', gateToken) || safeEq(req.headers['x-site-gate'] || '', gateToken) || safeEq(req.query.g || '', gateToken);
  const crossSite = req => !!req.headers.origin && !req.headers.origin.includes(req.headers.host);
  function setGateCookie(req, res) {
    const cross = crossSite(req) || (config.isProd && req.secure);
    res.cookie('fumble_gate', gateToken, { httpOnly: true, sameSite: cross ? 'none' : 'lax', secure: cross || req.secure, maxAge: 90 * 864e5 });
  }
  function checkGatePassword(req, res) {
    const ip = req.ip; const f = gateFails.get(ip) || { n: 0, t: Date.now() };
    if (Date.now() - f.t > 15 * 60e3) { f.n = 0; f.t = Date.now(); }
    if (f.n >= 20) return { status: 429, error: 'Too many attempts. Try again in a few minutes.' };
    if (safeEq(String(req.body.password || ''), sitePassword)) { gateFails.delete(ip); return null; }
    f.n++; gateFails.set(ip, f);
    return { status: 401, error: 'That password is not right. Try again.' };
  }
  app.get('/api/gate', (req, res) => res.json({ unlocked: gateOk(req) }));
  app.post('/api/gate', (req, res) => {
    const err = checkGatePassword(req, res);
    if (err) return res.status(err.status).json({ error: err.error });
    setGateCookie(req, res);
    res.json({ unlocked: true, gateToken });
  });
  app.post('/api/gate/lock', (req, res) => { res.clearCookie('fumble_gate'); res.json({ unlocked: false }); });

  // Static frontend. Pages and assets are public shells; all data sits behind /api + the gate.
  app.use(express.static(PUBLIC, { index: 'index.html', maxAge: 0 }));

  app.use('/api', (req, res, next) => gateOk(req) ? next() : res.status(401).json({ error: 'site_locked' }));

  // ---------- Sessions ----------
  const cookieOpts = req => { const cross = crossSite(req); return { httpOnly: true, sameSite: cross ? 'none' : 'lax', secure: cross || req.secure, maxAge: config.sessionDays * 864e5 }; };
  async function startSession(req, res, userId) {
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
  const requireUser = fn => async (req, res, next) => {
    try {
      const u = await currentUser(req);
      if (!u) return res.status(401).json({ error: 'Please log in.' });
      req.user = u;
      await fn(req, res, next);
    } catch (e) { next(e); }
  };
  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // ---------- Serialisers ----------
  async function photosOf(userId) {
    return (await db.all('SELECT id, position FROM photos WHERE user_id = ? ORDER BY position, created_at', [userId]))
      .map(p => ({ id: p.id, url: '/api/photos/' + p.id, position: p.position }));
  }
  async function publicProfile(u) {
    return {
      id: u.id, displayName: u.display_name, age: S.ageFrom(u.birthdate), gender: u.gender, city: u.city,
      bio: u.bio, prompts: parseJson(u.prompts, {}), lookingFor: S.parsePrefs(u.prefs).lookingFor,
      photos: await photosOf(u.id),
    };
  }
  async function meProfile(u) {
    const photos = await photosOf(u.id);
    return Object.assign(await publicProfile(u), {
      email: u.email, birthdate: u.birthdate, prefs: S.parsePrefs(u.prefs),
      profileComplete: S.profileComplete(u, photos.length),
    });
  }

  // ---------- Auth ----------
  const authFails = new Map();
  app.post('/api/auth/signup', wrap(async (req, res) => {
    const v = S.validateSignup(req.body || {});
    if (v.error) return res.status(400).json({ error: v.error });
    const { email, password, displayName } = v.value;
    if (await db.get('SELECT id FROM users WHERE email = ?', [email])) return res.status(409).json({ error: 'There is already an account with that email. Try logging in.' });
    const r = await db.run('INSERT INTO users (email,password_hash,display_name,prefs,created_at) VALUES (?,?,?,?,?)',
      [email, await hashPassword(password), displayName, JSON.stringify({}), now()]);
    await welcomeNewUser(db, r.id);
    const token = await startSession(req, res, r.id);
    res.status(201).json({ user: await meProfile(await db.get('SELECT * FROM users WHERE id = ?', [r.id])), token });
  }));

  app.post('/api/auth/login', wrap(async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const key = req.ip + '|' + email;
    const f = authFails.get(key) || { n: 0, t: Date.now() };
    if (Date.now() - f.t > 15 * 60e3) { f.n = 0; f.t = Date.now(); }
    if (f.n >= 10) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
    const u = await db.get('SELECT * FROM users WHERE email = ?', [email]);
    if (!u || !(await verifyPassword(String(req.body.password || ''), u.password_hash))) {
      f.n++; authFails.set(key, f);
      return res.status(401).json({ error: 'Email or password is not right.' });
    }
    authFails.delete(key);
    const token = await startSession(req, res, u.id);
    res.json({ user: await meProfile(u), token });
  }));

  app.post('/api/auth/logout', wrap(async (req, res) => {
    const t = readToken(req);
    if (t) await db.run('DELETE FROM sessions WHERE token_hash = ?', [hashToken(t)]);
    res.clearCookie('fumble_session');
    res.json({ ok: true });
  }));

  app.get('/api/me', requireUser(async (req, res) => res.json({ user: await meProfile(req.user) })));

  // ---------- Profile & preferences ----------
  app.put('/api/me/profile', requireUser(async (req, res) => {
    const v = S.validateProfile(req.body || {}, req.user);
    if (v.error) return res.status(400).json({ error: v.error });
    const cols = Object.keys(v.value);
    if (cols.length) {
      await db.run(`UPDATE users SET ${cols.map(c => c + ' = ?').join(', ')}, updated_at = ? WHERE id = ?`, [...cols.map(c => v.value[c]), now(), req.user.id]);
    }
    res.json({ user: await meProfile(await db.get('SELECT * FROM users WHERE id = ?', [req.user.id])) });
  }));

  app.get('/api/me/preferences', requireUser(async (req, res) => res.json({ prefs: S.parsePrefs(req.user.prefs) })));
  app.put('/api/me/preferences', requireUser(async (req, res) => {
    const v = S.validatePrefs(req.body || {});
    if (v.error) return res.status(400).json({ error: v.error });
    const prefs = Object.assign(S.parsePrefs(req.user.prefs), v.value);
    await db.run('UPDATE users SET prefs = ?, updated_at = ? WHERE id = ?', [JSON.stringify(prefs), now(), req.user.id]);
    res.json({ prefs });
  }));

  // ---------- Photos ----------
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxPhotoBytes, files: config.maxPhotos } });
  app.post('/api/me/photos', requireUser(async (req, res) => {
    upload.array('photos', config.maxPhotos)(req, res, async err => {
      try {
        if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Photos must be under 3 MB each.' : 'Upload failed.' });
        const files = req.files || [];
        if (!files.length) return res.status(400).json({ error: 'No photo received.' });
        const count = (await db.get('SELECT COUNT(*) AS n FROM photos WHERE user_id = ?', [req.user.id])).n;
        if (count + files.length > config.maxPhotos) return res.status(400).json({ error: `You can have up to ${config.maxPhotos} photos.` });
        let pos = count;
        for (const f of files) {
          const img = cleanImage(f.buffer);
          await db.run('INSERT INTO photos (id,user_id,position,mime,bytes,data,created_at) VALUES (?,?,?,?,?,?,?)',
            [crypto.randomUUID(), req.user.id, pos++, img.mime, img.data.length, img.data, now()]);
        }
        res.status(201).json({ photos: await photosOf(req.user.id) });
      } catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); next(e); }
    });
  }));

  app.put('/api/me/photos/order', requireUser(async (req, res) => {
    const ids = Array.isArray(req.body.ids) ? req.body.ids.map(String) : [];
    const mine = (await db.all('SELECT id FROM photos WHERE user_id = ?', [req.user.id])).map(p => p.id);
    if (ids.length !== mine.length || !ids.every(id => mine.includes(id))) return res.status(400).json({ error: 'Photo order must list each of your photos once.' });
    await db.batch(ids.map((id, i) => ['UPDATE photos SET position = ? WHERE id = ? AND user_id = ?', [i, id, req.user.id]]));
    res.json({ photos: await photosOf(req.user.id) });
  }));

  app.delete('/api/me/photos/:id', requireUser(async (req, res) => {
    const r = await db.run('DELETE FROM photos WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (!r.changes) return res.status(404).json({ error: 'Photo not found.' });
    const rest = await db.all('SELECT id FROM photos WHERE user_id = ? ORDER BY position, created_at', [req.user.id]);
    await db.batch(rest.map((p, i) => ['UPDATE photos SET position = ? WHERE id = ?', [i, p.id]]));
    res.json({ photos: await photosOf(req.user.id) });
  }));

  // Photos: behind the site gate (cookie, X-Site-Gate header, or ?g= token for cross-site <img> tags).
  app.get('/api/photos/:id', wrap(async (req, res) => {
    const row = await db.get('SELECT mime, data FROM photos WHERE id = ?', [req.params.id]);
    if (!row) return res.status(404).json({ error: 'Photo not found.' });
    const data = Buffer.from(row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : row.data);
    res.set('Content-Type', row.mime);
    res.set('Cache-Control', 'private, max-age=86400');
    res.set('X-Content-Type-Options', 'nosniff');
    res.send(data);
  }));

  // ---------- Discover & swiping ----------
  app.get('/api/discover', requireUser(async (req, res) => {
    const me = req.user;
    const rows = await db.all('SELECT * FROM users WHERE id != ? AND id NOT IN (SELECT to_id FROM swipes WHERE from_id = ?)', [me.id, me.id]);
    const likedMe = new Set((await db.all("SELECT from_id FROM swipes WHERE to_id = ? AND direction = 'like'", [me.id])).map(r => r.from_id));
    const out = [];
    for (const c of rows) {
      if (!S.compatible(me, c)) continue;
      const p = await publicProfile(c);
      if (!p.photos.length) continue;
      const d = S.distanceKm(me, c);
      p.distanceKm = d == null ? null : Math.round(d);
      p._liked = likedMe.has(c.id) ? 0 : 1;
      out.push(p);
    }
    // People who already like you come first, so a match is easy to find while testing.
    out.sort((a, b) => a._liked - b._liked);
    out.forEach(p => delete p._liked);
    res.json({ candidates: out, profileComplete: S.profileComplete(me, (await photosOf(me.id)).length) });
  }));

  app.post('/api/swipe', requireUser(async (req, res) => {
    const toId = Number(req.body.userId);
    const direction = req.body.direction === 'like' ? 'like' : req.body.direction === 'pass' ? 'pass' : null;
    if (!direction || !toId) return res.status(400).json({ error: 'Send userId and direction (like or pass).' });
    if (toId === req.user.id) return res.status(400).json({ error: 'You cannot swipe on yourself.' });
    const target = await db.get('SELECT * FROM users WHERE id = ?', [toId]);
    if (!target) return res.status(404).json({ error: 'That person is no longer here.' });
    await db.run('INSERT OR REPLACE INTO swipes (from_id,to_id,direction,created_at) VALUES (?,?,?,?)', [req.user.id, toId, direction, now()]);
    let matched = false, match = null;
    if (direction === 'like') {
      const back = await db.get("SELECT 1 AS x FROM swipes WHERE from_id = ? AND to_id = ? AND direction = 'like'", [toId, req.user.id]);
      if (back) {
        const [a, b] = req.user.id < toId ? [req.user.id, toId] : [toId, req.user.id];
        let m = await db.get('SELECT * FROM matches WHERE user_a = ? AND user_b = ?', [a, b]);
        if (!m) { const r = await db.run('INSERT INTO matches (user_a,user_b,created_at) VALUES (?,?,?)', [a, b, now()]); m = { id: r.id }; }
        matched = true;
        match = { id: m.id, user: await publicProfile(target) };
      }
    }
    res.json({ ok: true, matched, match });
  }));

  // Lets people revisit passes (handy while testing).
  app.post('/api/discover/reset-passes', requireUser(async (req, res) => {
    const r = await db.run("DELETE FROM swipes WHERE from_id = ? AND direction = 'pass'", [req.user.id]);
    res.json({ restored: r.changes });
  }));

  // ---------- Matches & chat ----------
  async function myMatch(userId, matchId) {
    const m = await db.get('SELECT * FROM matches WHERE id = ?', [Number(matchId)]);
    return m && (m.user_a === userId || m.user_b === userId) ? m : null;
  }

  app.get('/api/matches', requireUser(async (req, res) => {
    const rows = await db.all('SELECT * FROM matches WHERE user_a = ? OR user_b = ? ORDER BY id DESC', [req.user.id, req.user.id]);
    const out = [];
    for (const m of rows) {
      const other = await db.get('SELECT * FROM users WHERE id = ?', [m.user_a === req.user.id ? m.user_b : m.user_a]);
      if (!other) continue;
      const last = await db.get('SELECT * FROM messages WHERE match_id = ? ORDER BY id DESC LIMIT 1', [m.id]);
      out.push({
        id: m.id, user: await publicProfile(other), createdAt: m.created_at,
        lastMessage: last ? { body: last.body, mine: last.sender_id === req.user.id, createdAt: last.created_at, id: last.id } : null,
      });
    }
    out.sort((a, b) => String(b.lastMessage ? b.lastMessage.createdAt : b.createdAt).localeCompare(String(a.lastMessage ? a.lastMessage.createdAt : a.createdAt)));
    res.json({ matches: out });
  }));

  app.get('/api/matches/:id/messages', requireUser(async (req, res) => {
    const m = await myMatch(req.user.id, req.params.id);
    if (!m) return res.status(404).json({ error: 'Match not found.' });
    const after = Number(req.query.after) || 0;
    const rows = await db.all('SELECT * FROM messages WHERE match_id = ? AND id > ? ORDER BY id', [m.id, after]);
    const other = await db.get('SELECT * FROM users WHERE id = ?', [m.user_a === req.user.id ? m.user_b : m.user_a]);
    res.json({
      match: { id: m.id, user: await publicProfile(other) },
      messages: rows.map(r => ({ id: r.id, body: r.body, mine: r.sender_id === req.user.id, createdAt: r.created_at })),
    });
  }));

  app.post('/api/matches/:id/messages', requireUser(async (req, res) => {
    const m = await myMatch(req.user.id, req.params.id);
    if (!m) return res.status(404).json({ error: 'Match not found.' });
    const body = String(req.body.body || '').trim().slice(0, 2000);
    if (!body) return res.status(400).json({ error: 'Write a message first.' });
    const r = await db.run('INSERT INTO messages (match_id,sender_id,body,created_at) VALUES (?,?,?,?)', [m.id, req.user.id, body, now()]);
    res.status(201).json({ message: { id: r.id, body, mine: true, createdAt: now() } });
  }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on our side.' });
  });
  return app;
}

module.exports = { createApp };
