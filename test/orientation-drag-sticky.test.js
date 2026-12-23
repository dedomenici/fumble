// Spectragender (renamed from the former gender id), sexual orientations on profiles and in
// "Looking for:", profile drop-downs, drag-to-rearrange photos, sticky chat header, one-pass photo auto-scroll.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDb, renameSpectrasexualGender } = require('../src/db');
const { createApp } = require('../src/app');
const { seed, refreshDemoOrientations } = require('../src/seed');
const S = require('../public/shared.js');
const O = require('../public/options.js');

let server, base, db;
before(async () => {
  db = await openDb({ file: ':memory:' });
  await seed(db);
  server = createApp(db, { log: false, rateLimits: { signup: 1000, login: 1000 } }).listen(0);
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
async function mkUser(tag, profile = {}, prefs = null) {
  const c = client();
  const email = tag.toLowerCase() + '-' + Date.now() + '-' + (n++) + '@example.com';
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
const names = r => r.data.candidates.map(c => c.displayName);
const anywhere = { ageMin: 18, ageMax: 99, maxDistanceKm: 0, interestedIn: ['everyone'] };

test('Spectragender is the gender option; Spectrasexual is a sexual orientation', () => {
  assert.ok(O.genders.some(g => g.id === 'spectragender' && g.label === 'Spectragender'));
  assert.ok(O.genderPrefs.some(g => g.id === 'spectragender'));
  assert.ok(!O.genders.some(g => g.id === 'spectrasexual') && !O.genderPrefs.some(g => g.id === 'spectrasexual'));
  const labels = O.sexualOrientations.map(o => o.label);
  for (const l of ['Straight', 'Gay', 'Lesbian', 'Bisexual', 'Pansexual', 'Queer', 'Spectrasexual', 'Asexual', 'Demisexual', 'Questioning', 'Prefer not to say']) assert.ok(labels.includes(l), l);
  assert.ok(O.sexualOrientations.some(o => o.id === 'spectrasexual'));
});

test('older clients sending spectrasexual as a gender (or gender preference) are normalised to spectragender', async () => {
  const c = await mkUser('LegacySpectra', { gender: 'spectrasexual' });
  assert.equal((await c('GET', '/api/me')).data.user.gender, 'spectragender');
  const p = await c('PUT', '/api/me/preferences', { interestedIn: ['spectrasexual', 'woman'] });
  assert.equal(p.status, 200);
  assert.deepEqual(p.data.prefs.interestedIn, ['spectragender', 'woman']);
});

test('startup migration converts saved spectrasexual genders and gender preferences, idempotently, on a file database', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fumble-mig-'));
  const file = path.join(dir, 'db.sqlite');
  let d = await openDb({ file });
  const now = new Date().toISOString();
  await d.run('INSERT INTO users (email,password_hash,display_name,gender,prefs,created_at) VALUES (?,?,?,?,?,?)', ['mig1@example.com', 'x', 'Mig1', 'spectrasexual', JSON.stringify({ interestedIn: ['spectrasexual', 'man'] }), now]);
  await d.run('INSERT INTO users (email,password_hash,display_name,gender,prefs,sexual_orientation,created_at) VALUES (?,?,?,?,?,?,?)', ['mig2@example.com', 'x', 'Mig2', 'woman', JSON.stringify({ interestedIn: ['everyone'] }), 'spectrasexual', now]);
  await d.flush(); await d.close();
  d = await openDb({ file });
  const u1 = await d.get('SELECT gender, prefs FROM users WHERE email = ?', ['mig1@example.com']);
  assert.equal(u1.gender, 'spectragender');
  assert.deepEqual(JSON.parse(u1.prefs).interestedIn, ['spectragender', 'man']);
  const u2 = await d.get('SELECT gender, sexual_orientation FROM users WHERE email = ?', ['mig2@example.com']);
  assert.equal(u2.sexual_orientation, 'spectrasexual', 'orientation spectrasexual is kept');
  assert.equal(await renameSpectrasexualGender(d), 0, 'second run changes nothing');
  const cols = (await d.all('PRAGMA table_info(users)')).map(c => c.name);
  assert.ok(cols.includes('sexual_orientation') && cols.includes('pref_orientations'));
  await d.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('sexual orientation and preferred orientations save, validate, and come back on /api/me', async () => {
  const c = await mkUser('OrientSave', { sexualOrientation: 'spectrasexual' });
  let me = (await c('GET', '/api/me')).data.user;
  assert.equal(me.sexualOrientation, 'spectrasexual');
  assert.deepEqual(me.prefOrientations, []);
  assert.equal((await c('PUT', '/api/me/profile', { sexualOrientation: 'made_up' })).status, 400);
  assert.equal((await c('PUT', '/api/me/preferences', { prefOrientations: ['queer', 'nope'] })).status, 400);
  const p = await c('PUT', '/api/me/preferences', { prefOrientations: ['queer', 'bisexual', 'queer'] });
  assert.equal(p.status, 200);
  assert.deepEqual(p.data.prefOrientations, ['queer', 'bisexual']);
  assert.deepEqual((await c('GET', '/api/me/preferences')).data.prefOrientations, ['queer', 'bisexual']);
  assert.equal((await c('PUT', '/api/me/profile', { sexualOrientation: '' })).status, 200);
  me = (await c('GET', '/api/me')).data.user;
  assert.equal(me.sexualOrientation, '');
});

test('Discover filters by preferred sexual orientations (empty = everyone)', async () => {
  const tag = 'OF' + Date.now().toString(36);
  await mkUser(tag + 'Bi', { gender: 'woman', sexualOrientation: 'bisexual' }, anywhere);
  await mkUser(tag + 'St', { gender: 'woman', sexualOrientation: 'straight' }, anywhere);
  await mkUser(tag + 'Sp', { gender: 'spectragender', sexualOrientation: 'spectrasexual' }, anywhere);
  await mkUser(tag + 'None', { gender: 'woman' }, anywhere);
  const v = await mkUser(tag + 'V', { gender: 'man' }, anywhere);
  let got = names(await v('GET', '/api/discover')).filter(x => x.startsWith(tag));
  assert.equal(got.length, 4, 'no orientation filter shows all');
  await v('PUT', '/api/me/preferences', { prefOrientations: ['bisexual', 'spectrasexual'] });
  got = names(await v('GET', '/api/discover')).filter(x => x.startsWith(tag));
  assert.deepEqual(got.sort(), [tag + 'Bi', tag + 'Sp'].sort());
  const card = (await v('GET', '/api/discover')).data.candidates.find(c => c.displayName === tag + 'Sp');
  assert.equal(card.sexualOrientation, 'spectrasexual');
  assert.equal(card.gender, 'spectragender');
  await v('PUT', '/api/me/preferences', { prefOrientations: [] });
  got = names(await v('GET', '/api/discover')).filter(x => x.startsWith(tag));
  assert.equal(got.length, 4);
});

test('demo profiles have varied orientations incl. spectrasexual; backfill only fills empty demo orientations', async () => {
  const rows = await db.all("SELECT demo_key, gender, sexual_orientation FROM users WHERE is_demo = 1");
  assert.ok(rows.length >= 24);
  assert.ok(rows.every(r => r.sexual_orientation), 'every demo profile has an orientation');
  assert.ok(new Set(rows.map(r => r.sexual_orientation)).size >= 6, 'varied');
  const ash = rows.find(r => r.demo_key === 'ash');
  assert.equal(ash.gender, 'spectragender');
  assert.ok(rows.some(r => r.sexual_orientation === 'spectrasexual'));
  const real = await mkUser('RealNoOrient');
  await db.run("UPDATE users SET sexual_orientation = '' WHERE demo_key = 'maya'");
  await refreshDemoOrientations(db);
  assert.ok((await db.get("SELECT sexual_orientation FROM users WHERE demo_key = 'maya'")).sexual_orientation);
  assert.equal((await db.get('SELECT sexual_orientation FROM users WHERE id = ?', [real.id])).sexual_orientation, '', 'real accounts untouched');
  await db.run("UPDATE users SET sexual_orientation = 'queer' WHERE demo_key = 'maya'");
  await refreshDemoOrientations(db);
  assert.equal((await db.get("SELECT sexual_orientation FROM users WHERE demo_key = 'maya'")).sexual_orientation, 'queer', 'never overwrites a set orientation');
});

test('photo reorder endpoint saves a new order and rejects bad lists', async () => {
  const c = await mkUser('ReorderMe');
  for (const f of ['maya.jpg', 'sam.jpg']) {
    const fd = new FormData(); fd.append('photos', new Blob([fs.readFileSync(path.join(__dirname, '..', 'public', 'demo', f))], { type: 'image/jpeg' }), f);
    assert.equal((await c('POST', '/api/me/photos', fd)).status, 201);
  }
  const ids = (await c('GET', '/api/me')).data.user.photos.map(p => p.id);
  assert.equal(ids.length, 3);
  const want = [ids[2], ids[0], ids[1]];
  const r = await c('PUT', '/api/me/photos/order', { ids: want });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.photos.map(p => p.id), want);
  assert.deepEqual((await c('GET', '/api/me')).data.user.photos.map(p => p.id), want);
  assert.equal((await c('PUT', '/api/me/photos/order', { ids: [ids[0], ids[1]] })).status, 400);
});

test('UI: gender + orientation drop-downs, orientation chips in Looking for, drag-to-reorder without arrows, sticky chat header, one-pass auto-scroll', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'app.css'), 'utf8');
  assert.match(js, /selectHtml\('pgender'/);
  assert.match(js, /selectHtml\('porientation'/);
  assert.doesNotMatch(js, /chipsHtml\('gender'/);
  assert.match(js, /chipsHtml\('preforient', O\.sexualOrientations/);
  assert.match(js, /chipsHtml\('interested', O\.genderPrefs/);
  assert.doesNotMatch(js, /data-move/);
  assert.match(js, /bindPhotoDrag/);
  assert.match(js, /setPointerCapture/);
  assert.match(js, /Drag photos to reorder/);
  assert.match(css, /\.chat-head \{ position: sticky; top: 0;/);
  assert.match(js, /reel\.dataset\.autoscroll = 'done'/);
  assert.doesNotMatch(js, /goTo\(i \+ 1 < n \? i \+ 1 : 0\);\s*schedule\(\);/);
});
