// Photo comments (captions): migration, upload caption, owner-only edit endpoint, validation, and
// captions returned in /api/me, /api/discover, /api/interests/profiles and admin (Mod) views.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { openDb, migrate } = require('../src/db');
const { createApp } = require('../src/app');
const { seed, refreshDemoCaptions } = require('../src/seed');
const S = require('../public/shared.js');

let server, base, db;
before(async () => {
  db = await openDb({ file: ':memory:' });
  await seed(db);
  await refreshDemoCaptions(db);
  server = createApp(db, { log: false, rateLimits: { signup: 1000, login: 1000, writes: 10000 } }).listen(0);
  await new Promise(r => server.once('listening', r));
  base = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

function client() {
  const jar = {};
  const c = async (method, p, body, headers = {}) => {
    const h = Object.assign({}, headers);
    const cookie = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
    if (cookie) h.cookie = cookie;
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) { h['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + p, { method, headers: h, body: payload });
    for (const sc of res.headers.getSetCookie()) { const [kv] = sc.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); }
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  return c;
}
const PW = 'Purple-Kettle-42';
let n = 0;
const JPG = fs.readFileSync(path.join(__dirname, '..', 'public', 'demo', 'robin.jpg'));
async function mkUser(tag, profile = {}) {
  const c = client();
  const r = await c('POST', '/api/auth/signup', { email: tag + '-' + Date.now() + '-' + (n++) + '@example.com', password: PW, displayName: tag });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  c.id = r.data.user.id;
  const p = await c('PUT', '/api/me/profile', Object.assign({ birthdate: '1993-03-03', gender: 'woman', city: 'London' }, profile));
  assert.equal(p.status, 200, JSON.stringify(p.data));
  return c;
}
async function upload(c, caption) {
  const fd = new FormData(); fd.append('photos', new Blob([JPG], { type: 'image/jpeg' }), 'p.jpg');
  if (caption !== undefined) fd.append('caption', caption);
  return c('POST', '/api/me/photos', fd);
}

test('migration adds photos.caption (TEXT NOT NULL DEFAULT empty), idempotent', async () => {
  const cols = (await db.all('PRAGMA table_info(photos)')).filter(c => c.name === 'caption');
  assert.equal(cols.length, 1);
  assert.equal(cols[0].dflt_value, "''");
  assert.equal(cols[0].notnull, 1);
  await migrate(db);
  assert.equal((await db.all('PRAGMA table_info(photos)')).filter(c => c.name === 'caption').length, 1);
});

test('cleanPhotoCaption trims, collapses newlines, limits length', () => {
  assert.deepEqual(S.cleanPhotoCaption('  hi\nthere\r\n '), { value: 'hi there' });
  assert.deepEqual(S.cleanPhotoCaption(undefined), { value: '' });
  assert.ok(S.cleanPhotoCaption('x'.repeat(141)).error);
  assert.ok(S.cleanPhotoCaption(42).error);
});

test('upload without caption gives empty caption; with caption stores cleaned caption', async () => {
  const a = await mkUser('CapA');
  let r = await upload(a);
  assert.equal(r.status, 201);
  assert.equal(r.data.photos[0].caption, '');
  r = await upload(a, '  Sunday\nmarket   flowers ');
  assert.equal(r.status, 201);
  assert.equal(r.data.photos[1].caption, 'Sunday market flowers');
  const me = await a('GET', '/api/me');
  assert.deepEqual(me.data.user.photos.map(p => p.caption), ['', 'Sunday market flowers']);
});

test('upload with too-long caption is rejected', async () => {
  const a = await mkUser('CapLong');
  const r = await upload(a, 'y'.repeat(141));
  assert.equal(r.status, 400);
  assert.match(r.data.error, /140/);
});

test('owner can set, change and clear a photo comment', async () => {
  const a = await mkUser('CapOwner');
  const up = await upload(a);
  const id = up.data.photos[0].id;
  let r = await a('PUT', '/api/me/photos/' + id + '/caption', { caption: 'My <b>comment</b>' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.photos[0].caption, 'My <b>comment</b>');
  r = await a('PUT', '/api/me/photos/' + id + '/caption', { caption: 'Changed' });
  assert.equal(r.data.photos[0].caption, 'Changed');
  r = await a('PUT', '/api/me/photos/' + id + '/caption', { caption: '' });
  assert.equal(r.data.photos[0].caption, '');
  r = await a('PUT', '/api/me/photos/' + id + '/caption', { caption: 'z'.repeat(141) });
  assert.equal(r.status, 400);
  r = await a('PUT', '/api/me/photos/' + id + '/caption', {});
  assert.equal(r.status, 400);
});

test('comment edit: 401 logged out, 404 for another user\'s photo or unknown id', async () => {
  const a = await mkUser('CapOwn2');
  const b = await mkUser('CapOther');
  const id = (await upload(a)).data.photos[0].id;
  const anon = client();
  assert.equal((await anon('PUT', '/api/me/photos/' + id + '/caption', { caption: 'hax' })).status, 401);
  assert.equal((await b('PUT', '/api/me/photos/' + id + '/caption', { caption: 'hax' })).status, 404);
  assert.equal((await a('PUT', '/api/me/photos/nope/caption', { caption: 'x' })).status, 404);
  const me = await a('GET', '/api/me');
  assert.equal(me.data.user.photos[0].caption, '');
});

test('comment edit is blocked for cross-site requests (CSRF origin check)', async () => {
  const a = await mkUser('CapCsrf');
  const id = (await upload(a)).data.photos[0].id;
  const r = await a('PUT', '/api/me/photos/' + id + '/caption', { caption: 'evil' }, { origin: 'https://evil.example' });
  assert.equal(r.status, 403);
});

test('re-cropping a photo keeps its comment', async () => {
  const a = await mkUser('CapCrop');
  const id = (await upload(a, 'Keep me')).data.photos[0].id;
  const fd = new FormData(); fd.append('photo', new Blob([JPG], { type: 'image/jpeg' }), 'p.jpg');
  const r = await a('PUT', '/api/me/photos/' + id, fd);
  assert.equal(r.status, 200);
  assert.equal(r.data.photos.find(p => p.id === id).caption, 'Keep me');
});

test('captions are returned in Discover and interest profile lists', async () => {
  const a = await mkUser('CapViewer', { interests: ['Books'] });
  await upload(a);
  const b = await mkUser('CapCand', { interests: ['Books'] });
  await upload(b, 'Candidate caption');
  const d = await a('GET', '/api/discover');
  const cand = d.data.candidates.find(c => c.id === b.id);
  assert.ok(cand, 'candidate visible');
  assert.equal(cand.photos[0].caption, 'Candidate caption');
  const ip = await a('GET', '/api/interests/profiles?tag=Books');
  const p = ip.data.profiles.find(x => x.id === b.id);
  assert.ok(p, 'in interest list');
  assert.equal(p.photos[0].caption, 'Candidate caption');
});

test('demo profiles have photo comments, and admin (Mod) view returns captions', async () => {
  const maya = await db.get("SELECT id FROM users WHERE demo_key = 'maya'");
  assert.ok(maya);
  const rows = await db.all('SELECT caption FROM photos WHERE user_id = ? ORDER BY position', [maya.id]);
  assert.ok(rows.length >= 1 && rows[0].caption.length > 0, 'maya has a caption');
  const login = client();
  const r = await login('POST', '/api/auth/login', { email: 'demo@fumble.app', password: 'fumble123' });
  if (r.status === 200 && r.data.user && r.data.user.isAdmin) {
    const v = await login('GET', '/api/admin/users/' + maya.id);
    assert.equal(v.status, 200);
    assert.equal(typeof v.data.user.photos[0].caption, 'string');
    assert.ok(v.data.user.photos[0].caption.length > 0);
  }
});
