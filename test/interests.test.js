// Interests: profile field (curated + custom), validation, demo seeding, and
// GET /api/interests/profiles?tag=... (nearest first, excludes self and blocked users).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { openDb, migrate } = require('../src/db');
const { createApp } = require('../src/app');
const { seed, refreshDemoInterests } = require('../src/seed');
const { VIEWER, PROFILES } = require('../src/seed-data');
const S = require('../public/shared.js');
const O = require('../public/options.js');

let server, base, db;
before(async () => {
  db = await openDb({ file: ':memory:' });
  await seed(db);
  server = createApp(db, { log: false, rateLimits: { signup: 1000, login: 1000, writes: 10000 } }).listen(0);
  await new Promise(r => server.once('listening', r));
  base = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

function client() {
  const jar = {};
  return async (method, p, body) => {
    const headers = {};
    const cookie = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
    if (cookie) headers.cookie = cookie;
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + p, { method, headers, body: payload });
    for (const sc of res.headers.getSetCookie()) { const [kv] = sc.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); }
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
}
const PW = 'Purple-Kettle-42';
let n = 0;
const JPG = fs.readFileSync(path.join(__dirname, '..', 'public', 'demo', 'robin.jpg'));
async function mkUser(tag, profile = {}, withPhoto = true) {
  const c = client();
  const r = await c('POST', '/api/auth/signup', { email: tag + '-' + Date.now() + '-' + (n++) + '@example.com', password: PW, displayName: tag });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  c.id = r.data.user.id;
  const p = await c('PUT', '/api/me/profile', Object.assign({ birthdate: '1993-03-03', gender: 'woman', city: 'London' }, profile));
  assert.equal(p.status, 200, JSON.stringify(p.data));
  if (withPhoto) {
    const fd = new FormData(); fd.append('photos', new Blob([JPG], { type: 'image/jpeg' }), 'p.jpg');
    assert.equal((await c('POST', '/api/me/photos', fd)).status, 201);
  }
  return c;
}

test('migration adds users.interests with default [] (idempotent)', async () => {
  const col = (await db.all('PRAGMA table_info(users)')).find(c => c.name === 'interests');
  assert.ok(col, 'interests column exists');
  assert.equal(col.dflt_value, "'[]'");
  await migrate(db);
  assert.equal((await db.all('PRAGMA table_info(users)')).filter(c => c.name === 'interests').length, 1);
});

test('validation: trims, collapses spaces, de-dupes case-insensitively, keeps curated casing, enforces limits', () => {
  assert.deepEqual(S.validateInterests(['  live   music ', 'LIVE MUSIC', 'Urban   sketching']).value, ['Live music', 'Urban sketching']);
  assert.deepEqual(S.validateInterests([]).value, []);
  assert.ok(S.validateInterests(['x']).error);
  assert.ok(S.validateInterests(['a'.repeat(33)]).error);
  assert.ok(S.validateInterests(Array.from({ length: 13 }, (_, i) => 'interest ' + i)).error);
  assert.equal(S.validateInterests(Array.from({ length: 12 }, (_, i) => 'interest ' + i)).value.length, 12);
  assert.ok(S.validateInterests('Books').error);
  assert.ok(S.validateInterests([42]).error);
  assert.deepEqual(S.parseInterests('["books","Books ","Pottery"]').valueOf(), ['Books', 'Pottery']);
  assert.ok(O.interests.includes('Spectrasexual') === false && O.interests.length >= 24);
});

test('saving curated + custom interests via PUT /api/me/profile and PUT /api/me; returned by /api/me, login, Discover and Mod views', async () => {
  const c = await mkUser('saver');
  assert.deepEqual((await c('GET', '/api/me')).data.user.interests, []);
  let r = await c('PUT', '/api/me/profile', { interests: ['Live music', ' live music ', 'Pottery  classes', 'Books'] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.user.interests, ['Live music', 'Pottery classes', 'Books']);
  r = await c('PUT', '/api/me', { interests: ['Karaoke', 'karaoke', 'Board games'] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.user.interests, ['Karaoke', 'Board games']);
  assert.deepEqual((await c('GET', '/api/me')).data.user.interests, ['Karaoke', 'Board games']);
  const bad = await c('PUT', '/api/me/profile', { interests: ['a'] });
  assert.equal(bad.status, 400);
  assert.deepEqual((await c('GET', '/api/me')).data.user.interests, ['Karaoke', 'Board games'], 'invalid save leaves interests unchanged');

  const viewer = await mkUser('viewer');
  await viewer('PUT', '/api/me/preferences', { interestedIn: ['everyone'], ageMin: 18, ageMax: 99, maxDistanceKm: 0 });
  const disc = await viewer('GET', '/api/discover');
  const saved = disc.data.candidates.find(x => x.id === c.id);
  assert.ok(saved && Array.isArray(saved.interests) && saved.interests.includes('Karaoke'), 'Discover cards carry interests');

  const demo = client();
  // Mod view: make an admin by promoting directly in the DB.
  const admin = await mkUser('mod');
  await db.run('UPDATE users SET is_admin = 1 WHERE id = ?', [admin.id]);
  const mv = await admin('GET', '/api/admin/users/' + c.id);
  assert.equal(mv.status, 200, JSON.stringify(mv.data));
  assert.deepEqual(mv.data.user.interests, ['Karaoke', 'Board games']);
  void demo;
});

test('all 34 demo profiles have varied, overlapping interests', async () => {
  const rows = await db.all('SELECT demo_key, interests FROM users WHERE is_demo = 1');
  assert.equal(rows.length, 34);
  assert.ok(rows.every(r => JSON.parse(r.interests).length >= 3), 'every demo profile has interests');
  assert.equal([VIEWER, ...PROFILES].filter(p => (p.interests || []).length).length, 34);
  const counts = {};
  for (const r of rows) for (const t of JSON.parse(r.interests)) counts[t.toLowerCase()] = (counts[t.toLowerCase()] || 0) + 1;
  assert.ok(Object.values(counts).filter(v => v >= 3).length >= 8, 'several interests shared by 3+ demo profiles');
  const preview = fs.readFileSync(path.join(__dirname, '..', 'public', 'demo-data.js'), 'utf8');
  assert.equal((preview.match(/interests: \[/g) || []).length, 34, 'static preview roster has interests too');
});

test('backfill gives empty demo profiles their seed interests and never touches real accounts', async () => {
  const real = await mkUser('real-empty');
  await db.run("UPDATE users SET interests = '[]' WHERE is_demo = 1 AND demo_key = 'maya'");
  await db.run("UPDATE users SET interests = '[\"Custom\"]' WHERE is_demo = 1 AND demo_key = 'sam'");
  await refreshDemoInterests(db);
  const maya = await db.get("SELECT interests FROM users WHERE demo_key = 'maya' AND is_demo = 1");
  assert.ok(JSON.parse(maya.interests).includes('Pub quizzes'));
  const sam = await db.get("SELECT interests FROM users WHERE demo_key = 'sam' AND is_demo = 1");
  assert.deepEqual(JSON.parse(sam.interests), ['Custom'], 'non-empty demo interests are kept');
  assert.deepEqual((await real('GET', '/api/me')).data.user.interests, []);
});

test('GET /api/interests/profiles: requires login, needs a tag', async () => {
  assert.equal((await client()('GET', '/api/interests/profiles?tag=Books')).status, 401);
  const c = await mkUser('notag');
  assert.equal((await c('GET', '/api/interests/profiles')).status, 400);
});

test('GET /api/interests/profiles: case-insensitive match, nearest first, excludes self, blocked (both ways) and suspended', async () => {
  const tag = 'Test interest ' + Date.now();
  const me = await mkUser('seeker', { city: 'Croydon', interests: [tag] });
  const near = await mkUser('near', { city: 'London', interests: [tag.toUpperCase()] });      // ~15 km from Croydon
  const mid = await mkUser('mid', { city: 'Brighton', interests: ['  ' + tag.toLowerCase() + ' '] }); // ~70 km
  const far = await mkUser('far', { city: 'Manchester', interests: [tag] });                     // ~260 km
  const noGeoSame = await mkUser('nogeo-same', { city: 'Croydon', interests: [tag] });
  const noGeoOther = await mkUser('nogeo-other', { city: 'Somewhereville', interests: [tag] });
  await db.run('UPDATE users SET lat = NULL, lng = NULL WHERE id IN (?, ?)', [noGeoSame.id, noGeoOther.id]);
  const other = await mkUser('other-interest', { city: 'London', interests: ['Something else entirely'] });
  const blockedByMe = await mkUser('blocked-by-me', { city: 'London', interests: [tag] });
  const blockedMe = await mkUser('blocked-me', { city: 'London', interests: [tag] });
  const suspended = await mkUser('suspended', { city: 'London', interests: [tag] });
  const noPhoto = await mkUser('no-photo', { city: 'London', interests: [tag] }, false);
  assert.equal((await me('POST', '/api/blocks', { blocked_user_id: blockedByMe.id })).status, 200);
  assert.equal((await blockedMe('POST', '/api/blocks', { blocked_user_id: me.id })).status, 200);
  await db.run('UPDATE users SET suspended = 1 WHERE id = ?', [suspended.id]);

  const r = await me('GET', '/api/interests/profiles?tag=' + encodeURIComponent('  ' + tag.toLowerCase() + '  '));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const ids = r.data.profiles.map(p => p.id);
  assert.ok(!ids.includes(me.id), 'excludes self');
  assert.ok(!ids.includes(blockedByMe.id), 'excludes users I blocked');
  assert.ok(!ids.includes(blockedMe.id), 'excludes users who blocked me');
  assert.ok(!ids.includes(suspended.id), 'excludes suspended');
  assert.ok(!ids.includes(noPhoto.id), 'excludes profiles without photos');
  assert.ok(!ids.includes(other.id), 'excludes people without the interest');
  assert.deepEqual(ids, [near.id, mid.id, far.id, noGeoSame.id, noGeoOther.id]);
  const ds = r.data.profiles.slice(0, 3).map(p => p.distanceKm);
  assert.ok(ds[0] < ds[1] && ds[1] < ds[2], 'known distances ascending: ' + ds);
  assert.ok(r.data.profiles[0].distanceMiles != null);
  assert.equal(r.data.profiles[3].distanceKm, null);
  assert.equal(r.data.profiles[3].sameCity, true);
  assert.equal(r.data.count, 5);
  assert.ok(r.data.profiles[0].photos.length >= 1);

  // Demo interest shared by several profiles, e.g. from the demo login.
  const demo = client();
  assert.equal((await demo('POST', '/api/auth/login', { email: 'demo@fumble.app', password: 'fumble123' })).status, 200);
  const d = await demo('GET', '/api/interests/profiles?tag=' + encodeURIComponent('books'));
  assert.equal(d.status, 200);
  assert.equal(d.data.tag, 'Books');
  assert.ok(d.data.profiles.length >= 3, 'demo interest shows several profiles');
  const dd = d.data.profiles.filter(p => p.distanceKm != null).map(p => p.distanceKm);
  assert.deepEqual(dd, [...dd].sort((a, b) => a - b));
  assert.ok(d.data.profiles.some(p => p.matched && p.matchId), 'matched demo profiles carry their match id');
});

test('UI: interest bubbles on cards, picker with custom input, no duplicate gender / looking-for bubbles, 3:4 portrait images', () => {
  const root = path.join(__dirname, '..');
  const js = fs.readFileSync(path.join(root, 'public/js/app.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'public/css/app.css'), 'utf8');
  assert.match(js, /interestsHtml\(c\)/);
  assert.match(js, /data-interest="/);
  assert.match(js, /id="interestpicker"/);
  assert.match(js, /id="interestinput"/);
  assert.match(js, /id="interestaddbtn"/);
  assert.match(js, /api\.interestProfiles\(/);
  assert.doesNotMatch(js, /previewbadges/);
  assert.doesNotMatch(js, /badges\.push\('Looking for: '/);
  assert.match(js, /const CROP_RATIO = 3 \/ 4/);
  assert.match(css, /\.ph \{ aspect-ratio: 3 \/ 4; \}/);
  assert.match(css, /\.cropframe \{ aspect-ratio: 3 \/ 4/);
  assert.match(css, /\.card \.photo \{ flex: 0 0 auto; width: 100%; aspect-ratio: 3 \/ 4; \}/);
  for (const f of ['public/js/api.js', 'public/js/local-api.js']) assert.match(fs.readFileSync(path.join(root, f), 'utf8'), /interestProfiles/, f);
});
