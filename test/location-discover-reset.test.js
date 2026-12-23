// "Location" rename, Discover nearest-first ordering (liked-you first), typed-location coordinate fallback,
// worldwide demo profiles, distance options, and Mod "Reset demo swipes".
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { seed, syncDemoRoster } = require('../src/seed');
const S = require('../public/shared.js');
const O = require('../public/options.js');

const ADMIN = 'loc-admin-' + Date.now() + '@example.com';
let server, base, db;
before(async () => {
  db = await openDb({ file: ':memory:' });
  await seed(db);
  server = createApp(db, { log: false, adminEmails: [ADMIN], rateLimits: { signup: 1000, login: 1000 } }).listen(0);
  await new Promise(r => server.once('listening', r));
  base = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

function client() {
  const jar = {};
  const f = async (method, p, body, extraHeaders = {}) => {
    const headers = Object.assign({}, extraHeaders);
    const cookie = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
    if (cookie) headers.cookie = cookie;
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + p, { method, headers, body: payload });
    for (const sc of res.headers.getSetCookie()) { const [kv] = sc.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); }
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  return f;
}
const PW = 'Purple-Kettle-42';
let n = 0;
const JPG = fs.readFileSync(path.join(__dirname, '..', 'public', 'demo', 'robin.jpg'));
async function mkUser(tag, profile = {}, prefs = null, email = null) {
  const c = client();
  email = email || tag.toLowerCase() + '-' + Date.now() + '-' + (n++) + '@example.com';
  const r = await c('POST', '/api/auth/signup', { email, password: PW, displayName: tag });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const p = await c('PUT', '/api/me/profile', Object.assign({ birthdate: '1993-03-03', gender: 'woman', city: 'London' }, profile));
  assert.equal(p.status, 200, JSON.stringify(p.data));
  const fd = new FormData(); fd.append('photos', new Blob([JPG], { type: 'image/jpeg' }), 'p.jpg');
  assert.equal((await c('POST', '/api/me/photos', fd)).status, 201);
  if (prefs) assert.equal((await c('PUT', '/api/me/preferences', prefs)).status, 200);
  c.id = r.data.user.id;
  return c;
}
const anywhere = { ageMin: 18, ageMax: 99, maxDistanceKm: 0, interestedIn: ['everyone'] };

test('typed locations resolve to coordinates (UK, London areas, worldwide, nicknames)', async () => {
  const cases = { 'London': [51.5074, -0.1278], 'South London': [51.45, -0.1], 'Croydon, Surrey': [51.3762, -0.0982], 'NYC': [40.7128, -74.0060],
    'New York': [40.7128, -74.0060], 'Tokyo': [35.6762, 139.6503], 'Buenos Aires': [-34.6037, -58.3816], 'Edinburgh': [55.9533, -3.1883], 'Lisbon': [38.7223, -9.1393] };
  for (const [typed, ll] of Object.entries(cases)) {
    const c = await mkUser('loc', { city: typed });
    const row = await db.get('SELECT city, lat, lng FROM users WHERE id = ?', [c.id]);
    assert.equal(row.city, typed, 'location text kept as typed');
    assert.deepEqual([row.lat, row.lng], ll, typed);
  }
  const unknown = await mkUser('loc', { city: 'Somewhereville' });
  const row = await db.get('SELECT lat, lng FROM users WHERE id = ?', [unknown.id]);
  assert.equal(row.lat, null);
  // Moving to a new typed location updates the coordinates.
  assert.equal((await unknown('PUT', '/api/me/profile', { city: 'tokyo, japan' })).status, 200);
  const moved = await db.get('SELECT lat, lng FROM users WHERE id = ?', [unknown.id]);
  assert.deepEqual([moved.lat, moved.lng], [35.6762, 139.6503]);
});

test('distance options include 250 km and Anywhere / Worldwide; 250 km is accepted', async () => {
  assert.deepEqual(O.distances.map(d => d.km), [5, 10, 25, 50, 100, 250, 0]);
  assert.equal(O.distances.find(d => d.km === 0).label, 'Anywhere / Worldwide');
  const c = await mkUser('dist', {}, { maxDistanceKm: 250 });
  assert.equal((await c('GET', '/api/me/preferences')).data.prefs.maxDistanceKm, 250);
});

test('10 global demo profiles exist with accurate coordinates and realistic JPEG photos', async () => {
  const want = { fiona: ['Edinburgh', 55.9533, -3.1883], ciaran: ['Dublin', 53.3498, -6.2603], camille: ['Paris', 48.8566, 2.3522],
    jonas: ['Berlin', 52.5200, 13.4050], ines: ['Lisbon', 38.7223, -9.1393], dante: ['New York', 40.7128, -74.0060],
    noor: ['Toronto', 43.6532, -79.3832], haruto: ['Tokyo', 35.6762, 139.6503], matilda: ['Sydney', -33.8688, 151.2093], lucia: ['Buenos Aires', -34.6037, -58.3816] };
  for (const [key, [city, lat, lng]] of Object.entries(want)) {
    const u = await db.get('SELECT id, city, lat, lng, is_demo, email FROM users WHERE demo_key = ?', [key]);
    assert.ok(u, key + ' exists');
    assert.equal(u.is_demo, 1);
    assert.match(u.email, /@demo\.fumble\.app$/);
    assert.equal(u.city, city);
    assert.ok(Math.abs(u.lat - lat) < 1e-6 && Math.abs(u.lng - lng) < 1e-6, key + ' coords');
    const ph = await db.all('SELECT mime, data, caption FROM photos WHERE user_id = ?', [u.id]);
    assert.ok(ph.length >= 1 && ph[0].mime === 'image/jpeg', key + ' photo');
    assert.ok(ph[0].caption, key + ' photo comment');
  }
  const genders = (await db.all("SELECT gender, sexual_orientation FROM users WHERE demo_key IN ('noor','lucia')"));
  assert.ok(genders.some(g => g.gender === 'spectragender') && genders.some(g => g.gender === 'nonbinary'));
  assert.ok(genders.some(g => g.sexual_orientation === 'spectrasexual'));
});

test('roster refresh adds missing global demo profiles without touching real accounts', async () => {
  const real = await mkUser('realkeeper', { bio: 'keep me' });
  await db.run("DELETE FROM users WHERE demo_key IN ('haruto', 'lucia')");
  const r = await syncDemoRoster(db);
  assert.equal(r.added, 2);
  assert.ok(await db.get("SELECT id FROM users WHERE demo_key = 'haruto' AND is_demo = 1"));
  assert.equal((await db.get('SELECT bio FROM users WHERE id = ?', [real.id])).bio, 'keep me');
});

test('Discover: people who liked you first, then nearest first (UK + global), Worldwide vs local distance', async () => {
  const me = await mkUser('viewer', { city: 'Croydon' }, anywhere);
  const london = await mkUser('near-london', { city: 'London' });          // ~15 km
  const brighton = await mkUser('mid-brighton', { city: 'Brighton' });      // ~70 km
  const manchester = await mkUser('far-manchester', { city: 'Manchester' });
  const nyc = await mkUser('far-nyc', { city: 'NYC' });
  const tokyo = await mkUser('far-tokyo', { city: 'Tokyo' });
  const sameText = await mkUser('nogeo-same', { city: 'Croydon' });
  const otherText = await mkUser('nogeo-other', { city: 'Somewhereville' });
  await db.run('UPDATE users SET lat = NULL, lng = NULL WHERE id IN (?, ?)', [sameText.id, otherText.id]);
  const liker = await mkUser('liker-tokyo', { city: 'Tokyo' });
  assert.equal((await liker('POST', '/api/swipe', { userId: me.id, direction: 'like' })).status, 200);
  const likerNear = await mkUser('liker-london', { city: 'London' });
  assert.equal((await likerNear('POST', '/api/swipe', { userId: me.id, direction: 'like' })).status, 200);

  const r = await me('GET', '/api/discover');
  assert.equal(r.status, 200);
  const ids = r.data.candidates.map(c => c.id);
  const mine = [london.id, brighton.id, manchester.id, nyc.id, tokyo.id, sameText.id, otherText.id, liker.id, likerNear.id];
  const pos = id => ids.indexOf(id);
  for (const id of mine) assert.ok(pos(id) >= 0, 'candidate present ' + id);
  // Liked-you first: both likers come before every non-liker, and nearest first between them.
  const firstNonLiker = Math.min(...mine.filter(id => id !== liker.id && id !== likerNear.id).map(pos),
    ...ids.filter(id => !mine.includes(id)).map((_, i) => Infinity));
  assert.ok(pos(likerNear.id) < pos(liker.id), 'likers nearest first');
  const nonLikerPositions = ids.map((id, i) => [id, i]).filter(([id]) => id !== liker.id && id !== likerNear.id);
  // No liker appears after a non-liker anywhere in the deck.
  const likedSet = new Set((await db.all("SELECT from_id FROM swipes WHERE to_id = ? AND direction = 'like'", [me.id])).map(x => x.from_id));
  let seenNonLiked = false;
  for (const id of ids) { if (!likedSet.has(id)) seenNonLiked = true; else assert.ok(!seenNonLiked, 'liked-you profiles all come first'); }
  void firstNonLiker; void nonLikerPositions;
  // Non-likers nearest first by distance.
  const order = [london.id, brighton.id, manchester.id, nyc.id, tokyo.id].map(pos);
  for (let i = 1; i < order.length; i++) assert.ok(order[i - 1] < order[i], 'nearest first: ' + order);
  // Unknown distance: same location text before other unknown locations, both after known distances.
  assert.ok(pos(tokyo.id) < pos(sameText.id), 'known distances before unknown');
  assert.ok(pos(sameText.id) < pos(otherText.id), 'same location text before other unknown');
  // Global demo profiles are in the worldwide deck and ordered by distance.
  const demoTokyo = (await db.get("SELECT id FROM users WHERE demo_key = 'haruto'")).id;
  const demoEdinburgh = (await db.get("SELECT id FROM users WHERE demo_key = 'fiona'")).id;
  assert.ok(pos(demoTokyo) >= 0 && pos(demoEdinburgh) >= 0, 'global demos visible worldwide');
  assert.ok(pos(demoEdinburgh) < pos(demoTokyo), 'Edinburgh demo nearer than Tokyo demo');
  const dEd = r.data.candidates.find(c => c.id === demoEdinburgh).distanceKm;
  assert.ok(dEd > 500 && dEd < 700, 'Edinburgh distance from Croydon ~640 km, got ' + dEd);

  // Local distance filter hides far-away profiles.
  assert.equal((await me('PUT', '/api/me/preferences', { maxDistanceKm: 25 })).status, 200);
  const local = (await me('GET', '/api/discover')).data.candidates.map(c => c.id);
  assert.ok(local.includes(london.id));
  for (const id of [manchester.id, nyc.id, tokyo.id, demoTokyo, demoEdinburgh]) assert.ok(!local.includes(id), 'far profile hidden at 25 km');
  // 250 km includes Manchester? Manchester is ~260 km from Croydon: excluded. Edinburgh demo excluded too.
  assert.equal((await me('PUT', '/api/me/preferences', { maxDistanceKm: 250 })).status, 200);
  const mid = (await me('GET', '/api/discover')).data.candidates.map(c => c.id);
  assert.ok(mid.includes(london.id) && !mid.includes(nyc.id));
  // Back to worldwide.
  assert.equal((await me('PUT', '/api/me/preferences', { maxDistanceKm: 0 })).status, 200);
  const world = (await me('GET', '/api/discover')).data.candidates.map(c => c.id);
  assert.ok(world.includes(tokyo.id) && world.includes(demoTokyo));
});

test('POST /api/mod/demo/reset-swipes: admin only, restores demo profiles, never touches real users', async () => {
  assert.equal((await client()('POST', '/api/mod/demo/reset-swipes', {})).status, 401);
  const normal = await mkUser('notadmin', {}, anywhere);
  assert.equal((await normal('POST', '/api/mod/demo/reset-swipes', {})).status, 403);

  const admin = await mkUser('theadmin', { city: 'London' }, anywhere, ADMIN);
  assert.equal((await admin('GET', '/api/me')).data.user.isAdmin, true);
  // Cross-site request blocked.
  assert.equal((await admin('POST', '/api/mod/demo/reset-swipes', {}, { origin: 'https://evil.example' })).status, 403);

  const realA = await mkUser('realA', {}, anywhere);
  const realB = await mkUser('realB', {}, anywhere);
  const demoIds = (await db.all("SELECT id FROM users WHERE is_demo = 1 AND demo_key != 'robin'")).map(r => r.id);
  const before = (await admin('GET', '/api/discover')).data.candidates.map(c => c.id);
  const demoBefore = demoIds.filter(id => before.includes(id));
  assert.ok(demoBefore.length >= 10, 'admin sees demo profiles, got ' + demoBefore.length);

  // Admin swipes on demo profiles: pass some, like others (some become matches because demos liked / are matched already).
  let i = 0;
  for (const id of demoBefore) { await admin('POST', '/api/swipe', { userId: id, direction: i++ % 2 ? 'like' : 'pass' }); }
  // Admin swipes on real people, and real people interact with each other and with demos.
  await admin('POST', '/api/swipe', { userId: realA.id, direction: 'pass' });
  await realA('POST', '/api/swipe', { userId: realB.id, direction: 'like' });
  await realB('POST', '/api/swipe', { userId: realA.id, direction: 'like' });
  await realA('POST', '/api/swipe', { userId: demoIds[0], direction: 'pass' });
  const m = await db.get('SELECT id FROM matches WHERE (user_a = ? AND user_b = ?) OR (user_a = ? AND user_b = ?)', [realA.id, realB.id, realB.id, realA.id]);
  assert.ok(m, 'real match exists');
  await realA('POST', '/api/matches/' + m.id + '/messages', { body: 'hello real person' }).catch(() => {});
  const demoMatches = await db.all('SELECT id FROM matches WHERE (user_a = ? OR user_b = ?) AND (user_a IN (' + demoIds.join(',') + ') OR user_b IN (' + demoIds.join(',') + '))', [admin.id, admin.id]);
  if (demoMatches.length) {
    await db.run('INSERT INTO messages (match_id, sender_id, body, created_at) VALUES (?, ?, ?, ?)', [demoMatches[0].id, admin.id, 'hi demo', new Date().toISOString()]);
  }
  const swipedAway = (await admin('GET', '/api/discover')).data.candidates.map(c => c.id);
  assert.equal(demoIds.filter(id => swipedAway.includes(id)).length, 0, 'all demo profiles swiped away');

  const snap = async () => JSON.stringify({
    swipes: await db.all('SELECT * FROM swipes WHERE NOT (from_id = ?) ORDER BY from_id, to_id', [admin.id]),
    adminRealSwipes: await db.all('SELECT * FROM swipes WHERE from_id = ? AND to_id NOT IN (' + demoIds.join(',') + ') ORDER BY to_id', [admin.id]),
    matches: await db.all('SELECT * FROM matches WHERE user_a IN (?, ?) OR user_b IN (?, ?) ORDER BY id', [realA.id, realB.id, realA.id, realB.id]),
    messages: await db.all('SELECT * FROM messages ORDER BY id'),
  });
  const beforeSnap = JSON.parse(await snap());

  const r = await admin('POST', '/api/mod/demo/reset-swipes', {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.swipesCleared >= demoBefore.length, 'cleared admin demo swipes');
  const afterIds = (await admin('GET', '/api/discover')).data.candidates.map(c => c.id);
  for (const id of demoBefore) assert.ok(afterIds.includes(id), 'demo profile ' + id + ' is back in Discover');
  const afterSnap = JSON.parse(await snap());
  assert.deepEqual(afterSnap.swipes, beforeSnap.swipes, 'nobody else\'s swipes changed');
  assert.deepEqual(afterSnap.adminRealSwipes, beforeSnap.adminRealSwipes, 'admin swipes on real people kept');
  assert.deepEqual(afterSnap.matches, beforeSnap.matches, 'real matches kept');
  const demoMatchIds = new Set(demoMatches.map(x => x.id));
  assert.deepEqual(afterSnap.messages.filter(x => !demoMatchIds.has(x.match_id)), beforeSnap.messages.filter(x => !demoMatchIds.has(x.match_id)), 'messages outside admin-demo matches kept');
  assert.equal((await db.all('SELECT id FROM matches WHERE id IN (' + (demoMatches.length ? demoMatches.map(x => x.id).join(',') : '0') + ')')).length, 0, 'admin demo matches cleared');
  assert.ok(!afterIds.includes(realA.id), 'admin pass on real person kept');
  // Real user's demo pass untouched.
  assert.ok(await db.get('SELECT 1 AS x FROM swipes WHERE from_id = ? AND to_id = ?', [realA.id, demoIds[0]]));
});
