// View profile preview + zoom & crop: PUT /api/me/photos/:id replaces (re-crops) your own photo in place.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { seed } = require('../src/seed');

let server, base, db;
before(async () => {
  db = await openDb({ file: ':memory:' });
  await seed(db);
  server = createApp(db, { log: false, rateLimits: { signup: 1000 } }).listen(0);
  await new Promise(r => server.once('listening', r));
  base = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

function client() {
  const jar = {};
  const c = async (method, p, body) => {
    const headers = {};
    const cookie = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
    if (cookie) headers.cookie = cookie;
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + p, { method, headers, body: payload });
    for (const sc of res.headers.getSetCookie()) { const [kv] = sc.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); }
    return { status: res.status, data: await res.json().catch(() => ({})), res };
  };
  c.raw = async p => {
    const cookie = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
    const res = await fetch(base + p, { headers: cookie ? { cookie } : {} });
    return { status: res.status, type: res.headers.get('content-type'), buf: Buffer.from(await res.arrayBuffer()) };
  };
  return c;
}
const PW = 'Purple-Kettle-42';
let n = 0;
async function mkUser(tag) {
  const c = client();
  const r = await c('POST', '/api/auth/signup', { email: tag + '-' + Date.now() + '-' + (n++) + '@example.com', password: PW, displayName: tag });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return c;
}
const JPG = fs.readFileSync(path.join(__dirname, '..', 'public', 'demo', 'robin.jpg'));
const JPG2 = fs.readFileSync(path.join(__dirname, '..', 'public', 'demo', 'leila.jpg'));
const form = (buf, field = 'photo', type = 'image/jpeg', name = 'p.jpg') => { const fd = new FormData(); fd.append(field, new Blob([buf], { type }), name); return fd; };
async function upload(c, buf) {
  const r = await c('POST', '/api/me/photos', form(buf, 'photos'));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.photos;
}

test('owner can replace / re-crop their own photo: same id, same slot, new bytes, new cache version', async () => {
  const c = await mkUser('crop');
  await upload(c, JPG);
  const photos = await upload(c, JPG);
  assert.equal(photos.length, 2);
  const target = photos[1];
  const beforeBytes = (await c.raw(target.url)).buf;
  await new Promise(r => setTimeout(r, 5));
  const put = await c('PUT', '/api/me/photos/' + target.id, form(JPG2));
  assert.equal(put.status, 200, JSON.stringify(put.data));
  const after = put.data.photos;
  assert.deepEqual(after.map(p => p.id), photos.map(p => p.id), 'ids and order preserved');
  assert.equal(after[1].position, 1);
  assert.notEqual(after[1].url, target.url, 'URL version changes so browsers do not show the cached old crop');
  const got = await c.raw(after[1].url);
  assert.equal(got.status, 200);
  assert.equal(got.type, 'image/jpeg');
  assert.notDeepEqual(got.buf, beforeBytes);
  assert.deepEqual(got.buf, JPG2, 'stored bytes are the replacement');
  // The other photo is untouched.
  assert.deepEqual((await c.raw(after[0].url)).buf, JPG);
  // Reordering still works with the replaced photo.
  const re = await c('PUT', '/api/me/photos/order', { ids: [after[1].id, after[0].id] });
  assert.equal(re.status, 200);
  assert.deepEqual(re.data.photos.map(p => p.id), [after[1].id, after[0].id]);
});

test('non-owner cannot replace someone else\'s photo (404), and the photo is unchanged', async () => {
  const a = await mkUser('owner'), b = await mkUser('intruder');
  const [p] = await upload(a, JPG);
  const r = await b('PUT', '/api/me/photos/' + p.id, form(JPG2));
  assert.ok(r.status === 404 || r.status === 403, 'got ' + r.status);
  assert.deepEqual((await a.raw(p.url)).buf, JPG);
  const missing = await a('PUT', '/api/me/photos/does-not-exist', form(JPG2));
  assert.equal(missing.status, 404);
});

test('replacing requires login', async () => {
  const a = await mkUser('auth');
  const [p] = await upload(a, JPG);
  const anon = client();
  assert.equal((await anon('PUT', '/api/me/photos/' + p.id, form(JPG2))).status, 401);
});

test('invalid image data is rejected with 400 (magic-byte check), missing file too', async () => {
  const c = await mkUser('bad');
  const [p] = await upload(c, JPG);
  const html = Buffer.from('<html><script>alert(1)</script></html>............');
  const bad = await c('PUT', '/api/me/photos/' + p.id, form(html, 'photo', 'image/jpeg', 'evil.jpg'));
  assert.equal(bad.status, 400, JSON.stringify(bad.data));
  const truncated = await c('PUT', '/api/me/photos/' + p.id, form(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0])));
  assert.equal(truncated.status, 400);
  const none = await c('PUT', '/api/me/photos/' + p.id, new FormData());
  assert.equal(none.status, 400);
  assert.deepEqual((await c.raw(p.url)).buf, JPG, 'photo unchanged after rejected replacements');
});

test('PUT /api/me/photos/order is still the reorder route (not captured by :id)', async () => {
  const c = await mkUser('order');
  await upload(c, JPG);
  const ps = await upload(c, JPG2);
  const r = await c('PUT', '/api/me/photos/order', { ids: [ps[1].id, ps[0].id] });
  assert.equal(r.status, 200);
});

test('cross-site PUT is blocked by the CSRF origin check', async () => {
  const c = await mkUser('csrf');
  const [p] = await upload(c, JPG);
  const res = await fetch(base + '/api/me/photos/' + p.id, { method: 'PUT', headers: { origin: 'https://evil.example' }, body: form(JPG2) });
  assert.equal(res.status, 403);
});

test('UI: View profile button, preview modal, crop modal and static preview support', () => {
  const root = path.join(__dirname, '..');
  const js = fs.readFileSync(path.join(root, 'public/js/app.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'public/css/app.css'), 'utf8');
  const img = fs.readFileSync(path.join(root, 'public/js/image.js'), 'utf8');
  assert.match(js, /id="viewprofile"/);
  assert.ok(js.includes('> View profile</button>'));
  assert.match(js, /o\.id = 'profilepreview'/);
  assert.match(js, /id="previewclose"/);
  assert.match(js, /cardHtml\(c, false, true\)/);
  assert.match(js, /behind \|\| preview \? '' : '<button class="reportflag"/);
  assert.ok(js.includes("o.id = 'cropmodal'"));
  assert.match(js, /data-crop="/);
  assert.match(js, /api\.replacePhoto\(/);
  assert.match(js, /id="cropzoom" min="1" max="3"/);
  assert.match(css, /\.cropframe \{[^}]*touch-action: none/);
  assert.match(css, /\.cropframe \{ aspect-ratio: 4 \/ 3/);
  assert.match(img, /cropToFile/);
  for (const f of ['public/js/api.js', 'public/js/local-api.js']) assert.match(fs.readFileSync(path.join(root, f), 'utf8'), /replacePhoto/, f);
});
