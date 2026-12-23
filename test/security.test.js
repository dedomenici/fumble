// Security tests (run with the optional SITE_PASSWORD gate switched on, to keep its hardening covered): headers, cookies, rate limiting, CSRF, upload validation, IDOR, data minimisation, sessions.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { seed } = require('../src/seed');

const servers = [];
async function start(opts = {}) {
  const db = await openDb({ file: ':memory:' });
  await seed(db);
  const server = createApp(db, Object.assign({ sitePassword: 'intentionality', log: false }, opts)).listen(0);
  await new Promise(r => server.once('listening', r));
  servers.push(server);
  return { db, base: 'http://127.0.0.1:' + server.address().port };
}
let main;
before(async () => { main = await start({ rateLimits: { gate: 1e6, login: 1e6, signup: 1e6, photos: 1e6, messages: 1e6, writes: 1e6 } }); });
after(() => servers.forEach(s => s.close()));

function client(base) {
  const jar = {};
  const c = async (method, path, body, opts = {}) => {
    const headers = Object.assign({}, c.ip ? { 'x-forwarded-for': c.ip } : {}, opts.headers || {});
    const cookie = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
    if (cookie && !opts.noCookies) headers.cookie = cookie;
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined && body !== null) { headers['content-type'] = 'application/json'; payload = typeof body === 'string' ? body : JSON.stringify(body); }
    const res = await fetch(base + path, { method, headers, body: payload, redirect: 'manual' });
    const setCookies = res.headers.getSetCookie();
    for (const sc of setCookies) { const [kv] = sc.split(';'); const i = kv.indexOf('='); const v = kv.slice(i + 1); if (v) jar[kv.slice(0, i)] = v; else delete jar[kv.slice(0, i)]; }
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json().catch(() => ({})) : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, type, headers: res.headers, setCookies, jar: Object.assign({}, jar) };
  };
  c.jar = jar;
  return c;
}
const PW = 'Purple-Kettle-42';
async function unlocked(base, ip) {
  const c = client(base);
  if (ip) c.ip = ip;
  const r = await c('POST', '/api/gate', { password: 'intentionality' });
  assert.equal(r.status, 200);
  return c;
}
let n = 0;
async function signup(c, name = 'Sec Person') {
  const email = `sec${Date.now()}_${n++}@example.com`;
  const r = await c('POST', '/api/auth/signup', { email, password: PW, displayName: name });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { email, id: r.data.user.id, token: r.data.token };
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhAhU0Yb8/5tJwBiRk6DL6juaAAAAHgAAAABJRU5ErkJggg==', 'base64');
function form(buf, type, name) { const fd = new FormData(); fd.append('photos', new Blob([buf], { type }), name); return fd; }

test('security headers are set on pages and API responses', async () => {
  for (const p of ['/', '/js/app.js', '/api/health']) {
    const r = await fetch(main.base + p);
    const h = r.headers;
    const csp = h.get('content-security-policy') || '';
    assert.match(csp, /default-src 'self'/, p);
    assert.match(csp, /script-src 'self'/, p);
    assert.doesNotMatch(csp.split(';').find(d => d.trim().startsWith('script-src')), /unsafe-inline|unsafe-eval/, p);
    assert.match(csp, /frame-ancestors 'none'/, p);
    assert.match(csp, /object-src 'none'/, p);
    assert.equal(h.get('x-content-type-options'), 'nosniff', p);
    assert.equal(h.get('x-frame-options'), 'DENY', p);
    assert.equal(h.get('referrer-policy'), 'no-referrer', p);
    assert.match(h.get('permissions-policy') || '', /camera=\(\)/, p);
    assert.equal(h.get('x-powered-by'), null, p);
  }
  const api = await fetch(main.base + '/api/gate');
  assert.equal(api.headers.get('cache-control'), 'no-store');
});

test('HSTS and Secure cookies in production', async () => {
  const prod = await start({ isProd: true, rateLimits: { gate: 1e6, login: 1e6, signup: 1e6, photos: 1e6, messages: 1e6, writes: 1e6 } });
  const r = await fetch(prod.base + '/');
  assert.match(r.headers.get('strict-transport-security') || '', /max-age=\d+/);
  const c = client(prod.base);
  const g = await c('POST', '/api/gate', { password: 'intentionality' });
  assert.match(g.setCookies.find(s => s.startsWith('fumble_gate=')), /; Secure/);
  const s = await c('POST', '/api/auth/signup', { email: 'prod@example.com', password: PW, displayName: 'Prod' });
  const sc = s.setCookies.find(x => x.startsWith('fumble_session='));
  assert.match(sc, /; Secure/);
  assert.match(sc, /; HttpOnly/i);
  assert.match(sc, /; SameSite=Lax/i);
});

test('session cookies are HttpOnly + SameSite=Lax, tokens are random and stored hashed', async () => {
  const c = await unlocked(main.base);
  const g = await c('POST', '/api/gate', { password: 'intentionality' });
  assert.match(g.setCookies.find(s => s.startsWith('fumble_gate=')), /HttpOnly/i);
  const a = await signup(c);
  const b = await signup(c);
  assert.ok(a.token.length >= 43, 'token has at least 32 bytes of entropy');
  assert.notEqual(a.token, b.token);
  const rows = await main.db.all('SELECT token_hash FROM sessions');
  assert.ok(rows.length >= 2);
  for (const r of rows) {
    assert.match(r.token_hash, /^[0-9a-f]{64}$/);
    assert.notEqual(r.token_hash, a.token);
  }
  assert.equal(rows.some(r => r.token_hash === a.token), false);
});

test('passwords are hashed with scrypt, random salt and strong parameters', async () => {
  const c = await unlocked(main.base);
  const a = await signup(c);
  const d = client(main.base); Object.assign(d.jar, c.jar);
  await d('POST', '/api/auth/signup', { email: 'salt2@example.com', password: PW, displayName: 'Salt' });
  const r1 = await main.db.get('SELECT password_hash FROM users WHERE email = ?', [a.email]);
  const r2 = await main.db.get('SELECT password_hash FROM users WHERE email = ?', ['salt2@example.com']);
  const [alg, N, rr, p, salt] = r1.password_hash.split('$');
  assert.equal(alg, 'scrypt');
  assert.ok(+N >= 32768 && +rr >= 8 && +p >= 1);
  assert.equal(salt.length, 32);
  assert.notEqual(salt, r2.password_hash.split('$')[4]);
});

test('weak passwords are rejected and emails are normalised', async () => {
  const c = await unlocked(main.base);
  for (const pw of ['password', 'password123', '12345678', 'qwerty123', 'aaaaaaaa']) {
    const r = await c('POST', '/api/auth/signup', { email: `weak${n++}@example.com`, password: pw, displayName: 'Weak' });
    assert.equal(r.status, 400, pw);
  }
  assert.equal((await c('POST', '/api/auth/signup', { email: 'shorty@example.com', password: 'abc1234', displayName: 'S' })).status, 400);
  const r = await c('POST', '/api/auth/signup', { email: '  Mixed.Case@Example.COM ', password: PW, displayName: 'Case' });
  assert.equal(r.status, 201);
  assert.equal(r.data.user.email, 'mixed.case@example.com');
  assert.equal((await c('POST', '/api/auth/login', { email: 'MIXED.CASE@example.com', password: PW })).status, 200);
  const dup = await c('POST', '/api/auth/signup', { email: 'mixed.case@example.com', password: PW, displayName: 'Dup' });
  assert.equal(dup.status, 409);
});

test('login errors do not reveal whether an email is registered', async () => {
  const c = await unlocked(main.base);
  const a = await signup(c);
  const wrong = await c('POST', '/api/auth/login', { email: a.email, password: 'not-the-password' });
  const unknown = await c('POST', '/api/auth/login', { email: 'nobody-here@example.com', password: 'not-the-password' });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.deepEqual(wrong.data, unknown.data);
});

test('logout invalidates the session token on the server', async () => {
  const c = await unlocked(main.base);
  const a = await signup(c);
  const stolen = a.token;
  const other = client(main.base); Object.assign(other.jar, { fumble_gate: c.jar.fumble_gate });
  assert.equal((await other('GET', '/api/me', null, { headers: { authorization: 'Bearer ' + stolen } })).status, 200);
  assert.equal((await c('POST', '/api/auth/logout')).status, 200);
  assert.equal((await other('GET', '/api/me', null, { headers: { authorization: 'Bearer ' + stolen } })).status, 401);
  assert.equal((await c('GET', '/api/me')).status, 401);
});

test('expired sessions are rejected', async () => {
  const c = await unlocked(main.base);
  const a = await signup(c);
  const crypto = require('crypto');
  const h = crypto.createHash('sha256').update(a.token).digest('hex');
  await main.db.run('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', [new Date(Date.now() - 1000).toISOString(), h]);
  assert.equal((await c('GET', '/api/me')).status, 401);
});

test('rate limiting returns 429 on gate, login, signup, photo upload and messages', async () => {
  const s = await start({ rateLimits: { gate: 3, login: 3, signup: 2, photos: 2, messages: 3, writes: 1000 } });
  // gate: per IP, and trust proxy means X-Forwarded-For identifies the client
  const g = client(s.base);
  const codes = [];
  for (let i = 0; i < 4; i++) codes.push((await g('POST', '/api/gate', { password: 'wrong' }, { headers: { 'x-forwarded-for': '203.0.113.1' } })).status);
  assert.deepEqual(codes, [401, 401, 401, 429]);
  const blocked = await g('POST', '/api/gate', { password: 'intentionality' }, { headers: { 'x-forwarded-for': '203.0.113.1' } });
  assert.equal(blocked.status, 429);
  assert.ok(blocked.headers.get('retry-after'));
  assert.equal((await g('POST', '/api/gate', { password: 'intentionality' }, { headers: { 'x-forwarded-for': '203.0.113.2' } })).status, 200);

  const c = await unlocked(s.base, '203.0.113.3');
  const lc = [];
  for (let i = 0; i < 4; i++) lc.push((await c('POST', '/api/auth/login', { email: 'x@example.com', password: 'nope-nope' })).status);
  assert.deepEqual(lc, [401, 401, 401, 429]);

  const sc = await unlocked(s.base, '203.0.113.4');
  const a = await signup(sc);
  const sc2 = await unlocked(s.base, '203.0.113.4');
  await signup(sc2);
  const third = await sc('POST', '/api/auth/signup', { email: 'third@example.com', password: PW, displayName: 'T' });
  assert.equal(third.status, 429);

  const pc = [];
  for (let i = 0; i < 3; i++) pc.push((await sc('POST', '/api/me/photos', form(PNG, 'image/png', 'a.png'))).status);
  assert.deepEqual(pc, [201, 201, 429]);

  // messages: make two users match
  const ub = await unlocked(s.base, '203.0.113.5');
  const b = await signup(ub, 'Bee');
  assert.equal((await sc('POST', '/api/swipe', { userId: b.id, direction: 'like' })).status, 200);
  const m = await ub('POST', '/api/swipe', { userId: a.id, direction: 'like' });
  assert.equal(m.data.matched, true);
  const mc = [];
  for (let i = 0; i < 4; i++) mc.push((await sc('POST', `/api/matches/${m.data.match.id}/messages`, { body: 'hi ' + i })).status);
  assert.deepEqual(mc, [201, 201, 201, 429]);
});

test('uploads that are not real JPEG/PNG/WebP images are rejected by magic bytes', async () => {
  const c = await unlocked(main.base);
  await signup(c);
  const fakes = [
    ['svg as png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'), 'image/png', 'x.png'],
    ['html as jpeg', Buffer.from('<!doctype html><html><script>alert(1)</script></html>'), 'image/jpeg', 'x.jpg'],
    ['gif', Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;.......', 'latin1'), 'image/gif', 'x.gif'],
    ['xml svg', Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'image/svg+xml', 'x.svg'],
    ['truncated png', Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), 'image/png', 'x.png'],
    ['pdf', Buffer.from('%PDF-1.4 ..................'), 'application/pdf', 'x.pdf'],
  ];
  for (const [label, buf, type, name] of fakes) {
    const r = await c('POST', '/api/me/photos', form(buf, type, name));
    assert.equal(r.status, 415, label + ' -> ' + r.status);
  }
  // a real PNG labelled as something else is still accepted and served with the sniffed type
  const ok = await c('POST', '/api/me/photos', form(PNG, 'text/html', 'evil.html'));
  assert.equal(ok.status, 201);
  const img = await fetch(main.base + ok.data.photos[0].url, { headers: { cookie: 'fumble_gate=' + c.jar.fumble_gate } });
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal(img.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(img.headers.get('cache-control'), 'private, max-age=86400');
  // oversize file
  const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(3 * 1024 * 1024 + 10)]);
  assert.equal((await c('POST', '/api/me/photos', form(big, 'image/jpeg', 'big.jpg'))).status, 400);
  // oversize JSON body
  const huge = await c('PUT', '/api/me/profile', { bio: 'x'.repeat(150 * 1024) });
  assert.equal(huge.status, 413);
});

test('photos require the site gate', async () => {
  const c = await unlocked(main.base);
  await signup(c);
  const up = await c('POST', '/api/me/photos', form(PNG, 'image/png', 'a.png'));
  const url = up.data.photos[0].url;
  assert.equal((await fetch(main.base + url)).status, 401);
  assert.equal((await c('GET', url)).status, 200);
});

test('IDOR: users cannot read or write other people\'s matches, chats or photos', async () => {
  const a = await unlocked(main.base); const A = await signup(a, 'Alice');
  const b = await unlocked(main.base); const B = await signup(b, 'Bob');
  const e = await unlocked(main.base); const E = await signup(e, 'Eve');
  const pa = await a('POST', '/api/me/photos', form(PNG, 'image/png', 'a.png'));
  const photoA = pa.data.photos[0].id;
  await b('POST', '/api/me/photos', form(PNG, 'image/png', 'b.png'));
  assert.equal((await a('POST', '/api/swipe', { userId: B.id, direction: 'like' })).status, 200);
  const m = await b('POST', '/api/swipe', { userId: A.id, direction: 'like' });
  assert.equal(m.data.matched, true);
  const mid = m.data.match.id;
  assert.equal((await a('POST', `/api/matches/${mid}/messages`, { body: 'secret plans' })).status, 201);

  // Eve is not part of the match
  assert.equal((await e('GET', `/api/matches/${mid}/messages`)).status, 404);
  assert.equal((await e('POST', `/api/matches/${mid}/messages`, { body: 'intruder' })).status, 404);
  const eveMatches = await e('GET', '/api/matches');
  assert.equal(eveMatches.data.matches.some(x => x.id === mid), false);
  const msgs = await a('GET', `/api/matches/${mid}/messages`);
  assert.equal(msgs.data.messages.some(x => x.body === 'intruder'), false);
  // odd ids
  for (const bad of ['abc', '-1', '1 OR 1=1', '999999']) {
    assert.equal((await e('GET', `/api/matches/${encodeURIComponent(bad)}/messages`)).status, 404, bad);
  }

  // Eve cannot delete or reorder Alice's photo
  assert.equal((await e('DELETE', '/api/me/photos/' + photoA)).status, 404);
  assert.equal((await e('PUT', '/api/me/photos/order', { ids: [photoA] })).status, 400);
  assert.equal((await a('GET', '/api/me')).data.user.photos.some(p => p.id === photoA), true);

  // Eve cannot edit Alice by passing ids
  await e('PUT', '/api/me/profile', { displayName: 'Eve', id: A.id, userId: A.id, user_id: A.id, email: 'alice-hijack@example.com' });
  const alice = await a('GET', '/api/me');
  assert.equal(alice.data.user.displayName, 'Alice');
  assert.equal(alice.data.user.email, A.email);

  // logged out users cannot touch anything
  const anon = await unlocked(main.base);
  for (const [mth, p] of [['GET', '/api/me'], ['PUT', '/api/me/profile'], ['DELETE', '/api/me/photos/' + photoA], ['GET', '/api/matches'], ['GET', `/api/matches/${mid}/messages`], ['POST', '/api/swipe'], ['GET', '/api/discover']])
    assert.equal((await anon(mth, p, mth === 'GET' ? null : {})).status, 401, mth + ' ' + p);
});

test('other users\' private fields (email, hashes, prefs, birthdate) are never exposed', async () => {
  const a = await unlocked(main.base); const A = await signup(a, 'Ann');
  await a('PUT', '/api/me/profile', { birthdate: '1990-01-01', gender: 'woman', city: 'London' });
  await a('POST', '/api/me/photos', form(PNG, 'image/png', 'a.png'));
  const b = await unlocked(main.base); await signup(b, 'Ben');
  await b('PUT', '/api/me/preferences', { interestedIn: ['everyone'], ageMin: 18, ageMax: 99, maxDistanceKm: 0 });
  const forbidden = ['email', 'password_hash', 'passwordHash', 'prefs', 'birthdate', 'token', 'token_hash', 'lat', 'lng', 'is_demo', 'demo_key'];
  const scan = (obj, where) => {
    if (!obj || typeof obj !== 'object') return;
    for (const [k, v] of Object.entries(obj)) {
      if (where !== 'me') assert.equal(forbidden.includes(k), false, `${where} leaks ${k}`);
      scan(v, where);
    }
  };
  const disc = await b('GET', '/api/discover');
  assert.ok(disc.data.candidates.length > 0);
  scan(disc.data.candidates, 'discover');
  assert.equal(JSON.stringify(disc.data).includes('@'), false, 'discover contains an email-looking string');

  const me = (await b('GET', '/api/me')).data.user;
  for (const k of ['password_hash', 'token_hash']) assert.equal(k in me, false);

  // match payloads
  const bb = (await b('GET', '/api/me')).data.user.id;
  await a('POST', '/api/swipe', { userId: bb, direction: 'like' });
  const m = await b('POST', '/api/swipe', { userId: A.id, direction: 'like' });
  if (m.data.matched) {
    scan(m.data.match, 'swipe-match');
    scan((await b('GET', '/api/matches')).data, 'matches');
    scan((await b('GET', `/api/matches/${m.data.match.id}/messages`)).data, 'messages');
  }
});

test('cross-site state-changing requests are blocked (CSRF)', async () => {
  const c = await unlocked(main.base);
  await signup(c);
  const evil = await c('PUT', '/api/me/profile', { displayName: 'Hacked' }, { headers: { origin: 'https://evil.example' } });
  assert.equal(evil.status, 403);
  assert.equal((await c('GET', '/api/me')).data.user.displayName, 'Sec Person');
  const form = await c('POST', '/api/auth/logout', undefined, { headers: { origin: 'https://evil.example' } });
  assert.equal(form.status, 403);
  const okSame = await c('PUT', '/api/me/profile', { displayName: 'Fine' }, { headers: { origin: main.base } });
  assert.equal(okSame.status, 200);
  const okPages = await c('PUT', '/api/me/profile', { displayName: 'Fine2' }, { headers: { origin: 'https://dedomenici.github.io' } });
  assert.equal(okPages.status, 200);
  // in production, a page on localhost is not a trusted origin either
  const prod = await start({ isProd: true, rateLimits: { signup: 1e6 } });
  const pc = client(prod.base);
  assert.equal((await pc('POST', '/api/gate', { password: 'intentionality' }, { headers: { origin: 'http://localhost:5173' } })).status, 403);
  // reads from elsewhere are not blocked by CSRF (CORS still controls who can read responses)
  assert.equal((await c('GET', '/api/me', null, { headers: { origin: 'https://evil.example' } })).status, 200);
});

test('SQL injection payloads are treated as plain strings', async () => {
  const c = await unlocked(main.base);
  const r = await c('POST', '/api/auth/login', { email: "' OR '1'='1", password: "' OR '1'='1" });
  assert.equal(r.status, 401);
  await signup(c);
  const inj = await c('PUT', '/api/me/profile', { displayName: "Robert'); DROP TABLE users;--" });
  assert.equal(inj.status, 200);
  assert.equal(inj.data.user.displayName, "Robert'); DROP TABLE users;--");
  assert.ok((await main.db.get('SELECT COUNT(*) AS n FROM users')).n > 0);
  assert.equal((await c('GET', '/api/photos/' + encodeURIComponent("' OR 1=1 --"))).status, 404);
});
