// API tests: node --test test/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { seed } = require('../src/seed');

let server, base, db;
before(async () => {
  db = await openDb({ file: ':memory:' });
  await seed(db);
  server = createApp(db).listen(0);
  await new Promise(r => server.once('listening', r));
  base = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

// Tiny client that keeps cookies.
function client() {
  const jar = {};
  return async (method, path, body, opts = {}) => {
    const headers = {};
    const cookie = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
    if (cookie) headers.cookie = cookie;
    if (opts.bearer) headers.authorization = 'Bearer ' + opts.bearer;
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + path, { method, headers, body: payload });
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); }
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, type, jar };
  };
}
async function unlocked() { const c = client(); const r = await c('POST', '/api/gate', { password: 'intentionality' }); assert.equal(r.status, 200); return c; }
async function signup(c, email, name = 'Test Person') {
  const r = await c('POST', '/api/auth/signup', { email, password: 'Purple-Kettle-42', displayName: name });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhAhU0Yb8/5tJwBiRk6DL6juaAAAAHgAAAABJRU5ErkJggg==', 'base64');

test('site gate blocks the API until the password is entered', async () => {
  const c = client();
  assert.equal((await c('GET', '/api/health')).status, 200);
  assert.equal((await c('GET', '/api/me')).status, 401);
  assert.equal((await c('POST', '/api/auth/login', { email: 'demo@fumble.app', password: 'fumble123' })).status, 401);
  const bad = await c('POST', '/api/gate', { password: 'nope' });
  assert.equal(bad.status, 401);
  assert.equal((await c('GET', '/api/gate')).data.unlocked, false);
  const ok = await c('POST', '/api/gate', { password: 'intentionality' });
  assert.equal(ok.status, 200);
  assert.ok(ok.jar.fumble_gate);
  assert.equal((await c('GET', '/api/gate')).data.unlocked, true);
  // header form of the gate token (for cross-site GitHub Pages use)
  const h = await fetch(base + '/api/me', { headers: { 'x-site-gate': ok.data.gateToken } });
  assert.equal(h.status, 401); // gate passed, but not logged in
  assert.equal((await h.json()).error, 'Please log in.');
});

test('SITE_PASSWORD env overrides the default gate password', async () => {
  const d = await openDb({ file: ':memory:' });
  const s = createApp(d, { sitePassword: 'other-secret', gateToken: 'tok' }).listen(0);
  await new Promise(r => s.once('listening', r));
  const u = 'http://127.0.0.1:' + s.address().port + '/api/gate';
  assert.equal((await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'intentionality' }) })).status, 401);
  assert.equal((await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'other-secret' }) })).status, 200);
  s.close();
});

test('signup, login, logout, and scrypt password hashes', async () => {
  const c = await unlocked();
  const s = await signup(c, 'new@example.com', 'Nadia');
  assert.equal(s.user.displayName, 'Nadia');
  assert.ok(s.token);
  const row = await db.get('SELECT password_hash FROM users WHERE email = ?', ['new@example.com']);
  assert.ok(row.password_hash.startsWith('scrypt$'));
  assert.ok(!row.password_hash.includes('Purple-Kettle-42'));
  assert.equal((await c('GET', '/api/me')).data.user.email, 'new@example.com');
  // bearer token works too
  const fresh = await unlocked();
  assert.equal((await fresh('GET', '/api/me', null, { bearer: s.token })).data.user.email, 'new@example.com');
  assert.equal((await c('POST', '/api/auth/logout')).status, 200);
  assert.equal((await c('GET', '/api/me')).status, 401);
  assert.equal((await c('POST', '/api/auth/login', { email: 'new@example.com', password: 'wrong-password' })).status, 401);
  const li = await c('POST', '/api/auth/login', { email: 'NEW@example.com', password: 'Purple-Kettle-42' });
  assert.equal(li.status, 200);
  assert.equal((await c('GET', '/api/me')).status, 200);
  assert.equal((await c('POST', '/api/auth/signup', { email: 'new@example.com', password: 'Purple-Kettle-42', displayName: 'Dup' })).status, 409);
  assert.equal((await c('POST', '/api/auth/signup', { email: 'short@example.com', password: 'short', displayName: 'X' })).status, 400);
});

test('profile editing and validation', async () => {
  const c = await unlocked();
  await signup(c, 'profile@example.com');
  const r = await c('PUT', '/api/me/profile', { displayName: 'Samira', birthdate: '1994-05-20', gender: 'woman', city: 'London', bio: 'Hello there', prompts: { done: 'Ghosting', sunday: 'Long walks' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.displayName, 'Samira');
  assert.equal(r.data.user.age, 32);
  assert.equal(r.data.user.city, 'London');
  assert.deepEqual(r.data.user.prompts, { done: 'Ghosting', sunday: 'Long walks' });
  assert.equal(r.data.user.profileComplete, false); // no photo yet
  assert.equal((await c('PUT', '/api/me/profile', { birthdate: '2015-01-01' })).status, 400);
  assert.equal((await c('PUT', '/api/me/profile', { gender: 'robot' })).status, 400);
  assert.equal((await c('PUT', '/api/me/profile', { displayName: '' })).status, 400);
});

test('photo upload (multipart), reorder, delete, and serving behind the gate', async () => {
  const c = await unlocked();
  await signup(c, 'photos@example.com');
  const fd = new FormData();
  fd.append('photos', new Blob([PNG], { type: 'image/png' }), 'a.png');
  fd.append('photos', new Blob([PNG], { type: 'image/png' }), 'b.png');
  const up = await c('POST', '/api/me/photos', fd);
  assert.equal(up.status, 201, JSON.stringify(up.data));
  assert.equal(up.data.photos.length, 2);
  const [p1, p2] = up.data.photos.map(p => p.id);
  const img = await c('GET', '/api/photos/' + p1);
  assert.equal(img.status, 200);
  assert.equal(img.type, 'image/png');
  const locked = client();
  assert.equal((await locked('GET', '/api/photos/' + p1)).status, 401);
  const re = await c('PUT', '/api/me/photos/order', { ids: [p2, p1] });
  assert.deepEqual(re.data.photos.map(p => p.id), [p2, p1]);
  assert.equal((await c('PUT', '/api/me/photos/order', { ids: [p1] })).status, 400);
  const del = await c('DELETE', '/api/me/photos/' + p2);
  assert.deepEqual(del.data.photos.map(p => p.id), [p1]);
  const bad = new FormData();
  bad.append('photos', new Blob([Buffer.from('not an image')], { type: 'image/png' }), 'x.png');
  assert.equal((await c('POST', '/api/me/photos', bad)).status, 415);
  // photo cap: 5 per user
  const fd3 = new FormData();
  for (let i = 0; i < 4; i++) fd3.append('photos', new Blob([PNG], { type: 'image/png' }), 'p' + i + '.png');
  const up3 = await c('POST', '/api/me/photos', fd3);
  assert.equal(up3.status, 201);
  assert.equal(up3.data.photos.length, 5);
  const fd4 = new FormData();
  fd4.append('photos', new Blob([PNG], { type: 'image/png' }), 'sixth.png');
  const up4 = await c('POST', '/api/me/photos', fd4);
  assert.equal(up4.status, 400);
  assert.match(up4.data.error, /up to 5 photos/);
  // another user cannot delete my photo
  const other = await unlocked();
  await signup(other, 'other@example.com');
  assert.equal((await other('DELETE', '/api/me/photos/' + p1)).status, 404);
});

test('preferences save and filter the discover deck', async () => {
  const c = await unlocked();
  const li = await c('POST', '/api/auth/login', { email: 'demo@fumble.app', password: 'fumble123' });
  assert.equal(li.status, 200);
  const prefs = (await c('GET', '/api/me/preferences')).data.prefs;
  assert.equal(prefs.ageMin, 25);
  const all = (await c('GET', '/api/discover')).data.candidates;
  assert.ok(all.length >= 5);
  assert.equal(all[0].displayName, 'Maya'); // already likes the demo user, listed first
  assert.ok(!all.some(p => ['Priya', 'Sam', 'Robin'].includes(p.displayName)));
  assert.ok(!all.some(p => p.displayName === 'Ben')); // Ben is only interested in women
  await c('PUT', '/api/me/preferences', { maxDistanceKm: 10 });
  assert.ok(!(await c('GET', '/api/discover')).data.candidates.some(p => p.displayName === 'Jonah')); // 15 km away, outside 10 km
  const upd = await c('PUT', '/api/me/preferences', { interestedIn: ['men'], ageMin: 30, ageMax: 40, maxDistanceKm: 25 });
  assert.equal(upd.status, 200);
  const men = (await c('GET', '/api/discover')).data.candidates;
  assert.ok(men.length >= 1);
  assert.ok(men.every(p => p.gender === 'man' && p.age >= 30 && p.age <= 40 && (p.distanceKm == null || p.distanceKm <= 25)));
  assert.ok(men.some(p => p.displayName === 'Jonah')); // Jonah is in Croydon, ~15 km away
  assert.equal((await c('PUT', '/api/me/preferences', { ageMin: 40, ageMax: 30 })).status, 400);
  await c('PUT', '/api/me/preferences', { interestedIn: ['everyone'], ageMin: 25, ageMax: 42, maxDistanceKm: 50 });
});

test('swiping, mutual match, and chat', async () => {
  const a = await unlocked();
  await signup(a, 'alice@example.com', 'Alice');
  await a('PUT', '/api/me/profile', { birthdate: '1993-03-03', gender: 'woman', city: 'London' });
  const fd = new FormData(); fd.append('photos', new Blob([PNG], { type: 'image/png' }), 'a.png');
  await a('POST', '/api/me/photos', fd);

  // New sign-ups are pre-matched with Priya and pre-liked by Maya and Jonah.
  const ms = (await a('GET', '/api/matches')).data.matches;
  assert.ok(ms.some(m => m.user.displayName === 'Priya'));
  const deck = (await a('GET', '/api/discover')).data;
  assert.equal(deck.profileComplete, true);
  const maya = deck.candidates.find(p => p.displayName === 'Maya');
  const jonah = deck.candidates.find(p => p.displayName === 'Jonah');
  assert.ok(maya && jonah);

  const pass = await a('POST', '/api/swipe', { userId: jonah.id, direction: 'pass' });
  assert.equal(pass.data.matched, false);
  assert.ok(!(await a('GET', '/api/discover')).data.candidates.some(p => p.id === jonah.id));
  const like = await a('POST', '/api/swipe', { userId: maya.id, direction: 'like' });
  assert.equal(like.data.matched, true);
  assert.equal(like.data.match.user.displayName, 'Maya');

  // A second real user: one-way like is not a match, mutual like is.
  const b = await unlocked();
  await signup(b, 'bob@example.com', 'Bob');
  await b('PUT', '/api/me/profile', { birthdate: '1992-03-03', gender: 'man', city: 'London' });
  const fd2 = new FormData(); fd2.append('photos', new Blob([PNG], { type: 'image/png' }), 'b.png');
  await b('POST', '/api/me/photos', fd2);
  const aliceId = (await a('GET', '/api/me')).data.user.id;
  const bobId = (await b('GET', '/api/me')).data.user.id;
  assert.ok((await b('GET', '/api/discover')).data.candidates.some(p => p.id === aliceId));
  assert.equal((await b('POST', '/api/swipe', { userId: aliceId, direction: 'like' })).data.matched, false);
  assert.ok((await a('GET', '/api/discover')).data.candidates.some(p => p.id === bobId));
  const mutual = await a('POST', '/api/swipe', { userId: bobId, direction: 'like' });
  assert.equal(mutual.data.matched, true);
  const matchId = mutual.data.match.id;
  assert.ok((await b('GET', '/api/matches')).data.matches.some(m => m.id === matchId));

  // Chat
  const sent = await a('POST', '/api/matches/' + matchId + '/messages', { body: 'Hi Bob!' });
  assert.equal(sent.status, 201);
  const got = await b('GET', '/api/matches/' + matchId + '/messages');
  assert.equal(got.data.messages.length, 1);
  assert.equal(got.data.messages[0].body, 'Hi Bob!');
  assert.equal(got.data.messages[0].mine, false);
  await b('POST', '/api/matches/' + matchId + '/messages', { body: 'Hello Alice' });
  const newer = await a('GET', '/api/matches/' + matchId + '/messages?after=' + sent.data.message.id);
  assert.deepEqual(newer.data.messages.map(m => [m.body, m.mine]), [['Hello Alice', false]]);
  assert.equal((await a('POST', '/api/matches/' + matchId + '/messages', { body: '   ' })).status, 400);
  const list = (await a('GET', '/api/matches')).data.matches.find(m => m.id === matchId);
  assert.equal(list.lastMessage.body, 'Hello Alice');

  // Outsiders cannot read the thread
  const c = await unlocked();
  await signup(c, 'eve@example.com', 'Eve');
  assert.equal((await c('GET', '/api/matches/' + matchId + '/messages')).status, 404);
  assert.equal((await c('POST', '/api/matches/' + matchId + '/messages', { body: 'hi' })).status, 404);
});

test('demo user has seeded matches with chat history', async () => {
  const c = await unlocked();
  await c('POST', '/api/auth/login', { email: 'demo@fumble.app', password: 'fumble123' });
  const ms = (await c('GET', '/api/matches')).data.matches;
  const priya = ms.find(m => m.user.displayName === 'Priya');
  assert.ok(priya && ms.some(m => m.user.displayName === 'Sam'));
  const msgs = (await c('GET', '/api/matches/' + priya.id + '/messages')).data.messages;
  assert.equal(msgs.length, 3);
});
