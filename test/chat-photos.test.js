// Chat photos: send photo-only or text + photo messages, validation, 24-hour expiry, match-list preview.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { openDb, purgeExpiredChatPhotos, migrate } = require('../src/db');
const { createApp } = require('../src/app');
const { seed } = require('../src/seed');

let server, base, db;
before(async () => {
  db = await openDb({ file: ':memory:' });
  await seed(db);
  server = createApp(db, { log: false, rateLimits: { signup: 1000 }, chatPhotoPurgeMs: 0 }).listen(0);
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
    if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + p, { method, headers, body: payload });
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); }
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
}
const PW = 'Purple-Kettle-42';
let n = 0;
const JPG = fs.readFileSync(path.join(__dirname, '..', 'public', 'demo', 'ben.jpg'));
const JPG_URL = 'data:image/jpeg;base64,' + JPG.toString('base64');
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(13), Buffer.from('0000000049444154', 'hex'), Buffer.alloc(4), Buffer.from('0000000049454e44ae426082', 'hex')]);
async function mkUser(tag) {
  const c = client();
  const email = tag + '-' + Date.now() + '-' + (n++) + '@example.com';
  const r = await c('POST', '/api/auth/signup', { email, password: PW, displayName: tag });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.user.id;
  await db.run("UPDATE users SET birthdate = '1993-01-01', gender = 'nonbinary', prefs = ? WHERE id = ?", [JSON.stringify({ interestedIn: ['everyone'], ageMin: 18, ageMax: 99 }), id]);
  await db.run('INSERT INTO photos (id,user_id,position,mime,bytes,data,created_at) VALUES (?,?,?,?,?,?,?)', ['cp-' + id, id, 0, 'image/png', PNG.length, PNG, new Date().toISOString()]);
  return { c, id };
}
async function mkMatch(tagA, tagB) {
  const a = await mkUser(tagA), b = await mkUser(tagB);
  assert.equal((await a.c('POST', '/api/swipe', { userId: b.id, direction: 'like' })).status, 200);
  const r = await b.c('POST', '/api/swipe', { userId: a.id, direction: 'like' });
  assert.equal(r.status, 200);
  assert.ok(r.data.matched, 'expected a match');
  return { a, b, matchId: r.data.match.id };
}
const HOUR = 3600e3;

test('messages table has the chat photo columns (idempotent migration)', async () => {
  await migrate(db);
  await migrate(db);
  const cols = (await db.all('PRAGMA table_info(messages)')).map(c => c.name);
  for (const c of ['image_data', 'image_expires_at', 'image_expired']) assert.ok(cols.includes(c), c);
});

test('sending a photo-only message stores it with a 24h expiry; recipient sees it', async () => {
  const { a, b, matchId } = await mkMatch('pa', 'pb');
  const t0 = Date.now();
  const sent = await a.c('POST', '/api/matches/' + matchId + '/messages', { image: JPG_URL });
  assert.equal(sent.status, 201, JSON.stringify(sent.data).slice(0, 200));
  const m = sent.data.message;
  assert.equal(m.body, '');
  assert.equal(m.mine, true);
  assert.match(m.image_data, /^data:image\/jpeg;base64,/);
  assert.equal(m.image_expired, 0);
  const dt = Date.parse(m.image_expires_at) - t0;
  assert.ok(dt > 23.9 * HOUR && dt < 24.1 * HOUR, 'expiry ~24h ahead, got ' + dt / HOUR + 'h');

  const got = await b.c('GET', '/api/matches/' + matchId + '/messages');
  const theirs = got.data.messages.find(x => x.id === m.id);
  assert.equal(theirs.mine, false);
  assert.equal(theirs.image_data, m.image_data);
  assert.equal(theirs.image_expires_at, m.image_expires_at);
  assert.ok(got.data.photoStates.some(s => s.id === m.id && s.expired === false));
});

test('sending text + photo keeps both', async () => {
  const { a, matchId } = await mkMatch('ta', 'tb');
  const sent = await a.c('POST', '/api/matches/' + matchId + '/messages', { body: 'Look at this!', image: JPG_URL });
  assert.equal(sent.status, 201);
  assert.equal(sent.data.message.body, 'Look at this!');
  assert.ok(sent.data.message.image_data);
  const row = await db.get('SELECT * FROM messages WHERE id = ?', [sent.data.message.id]);
  assert.equal(row.body, 'Look at this!');
  assert.ok(row.image_data);
});

test('plain text messages still work and carry no photo', async () => {
  const { a, matchId } = await mkMatch('xa', 'xb');
  const sent = await a.c('POST', '/api/matches/' + matchId + '/messages', { body: 'Hello there' });
  assert.equal(sent.status, 201);
  assert.equal(sent.data.message.body, 'Hello there');
  assert.equal(sent.data.message.image_data, null);
  assert.equal(sent.data.message.image_expires_at, null);
  assert.equal(sent.data.message.hasPhoto, false);
});

test('rejects invalid, non-image, mismatched-type and oversized photo payloads with 400', async () => {
  const { a, matchId } = await mkMatch('ia', 'ib');
  const post = body => a.c('POST', '/api/matches/' + matchId + '/messages', body);
  assert.equal((await post({})).status, 400);
  assert.equal((await post({ body: '  ', image: '' })).status, 400);
  assert.equal((await post({ image: 'not a data url' })).status, 400);
  assert.equal((await post({ image: 'data:text/html;base64,' + Buffer.from('<script>alert(1)<\/script>').toString('base64') })).status, 400);
  assert.equal((await post({ image: 'data:image/svg+xml;base64,' + Buffer.from('<svg onload=alert(1)></svg>').toString('base64') })).status, 400);
  // Claims to be a PNG but the bytes are plain text.
  assert.equal((await post({ image: 'data:image/png;base64,' + Buffer.from('hello world, definitely not an image').toString('base64') })).status, 400);
  // Truncated JPEG header only.
  assert.equal((await post({ image: 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]).toString('base64') })).status, 400);
  assert.equal((await post({ image: 42 })).status, 400);
  // Oversized: valid JPEG magic but > 300 KB decoded.
  const big = Buffer.concat([JPG, Buffer.alloc(320 * 1024)]);
  const over = await post({ image: 'data:image/jpeg;base64,' + big.toString('base64') });
  assert.equal(over.status, 400, JSON.stringify(over.data));
  assert.match(over.data.error, /too large/i);
  // Way oversized (> 600 KB JSON) is rejected by the body limit, still a 4xx.
  const huge = await post({ image: 'data:image/jpeg;base64,' + Buffer.concat([JPG, Buffer.alloc(700 * 1024)]).toString('base64') });
  assert.ok(huge.status >= 400 && huge.status < 500, 'huge payload status ' + huge.status);
  const count = (await db.get('SELECT COUNT(*) AS n FROM messages WHERE match_id = ?', [matchId])).n;
  assert.equal(count, 0, 'no invalid photo message stored');
});

// Builds a valid JPEG larger than 100 KB (but under the 300 KB cap) by adding APP2 segments, which carry no metadata.
function bigJpeg() {
  const parts = [JPG.subarray(0, 2)];
  let total = 0;
  while (total < 110 * 1024) { const seg = Buffer.alloc(4 + 60000); seg[0] = 0xff; seg[1] = 0xe2; seg.writeUInt16BE(60002, 2); parts.push(seg); total += seg.length; }
  parts.push(JPG.subarray(2));
  return Buffer.concat(parts);
}

test('photo messages accept a photo whose JSON body exceeds the 100 KB default limit', async () => {
  const { a, matchId } = await mkMatch('la', 'lb');
  const url = 'data:image/jpeg;base64,' + bigJpeg().toString('base64');
  assert.ok(url.length > 100 * 1024, 'payload is over 100 KB: ' + url.length);
  const r = await a.c('POST', '/api/matches/' + matchId + '/messages', { image: url });
  assert.equal(r.status, 201, JSON.stringify(r.data).slice(0, 200));
  assert.match(r.data.message.image_data, /^data:image\/jpeg;base64,/);
  // Other JSON routes keep the 100 KB limit.
  const other = await a.c('PUT', '/api/me/profile', { bio: 'y'.repeat(120 * 1024) });
  assert.ok(other.status === 413 || other.status === 400, 'profile route still limited: ' + other.status);
});

test('purgeExpiredChatPhotos clears image_data and sets image_expired after 24h, keeping text', async () => {
  const { a, b, matchId } = await mkMatch('ea', 'eb');
  const photoOnly = (await a.c('POST', '/api/matches/' + matchId + '/messages', { image: JPG_URL })).data.message;
  const withText = (await a.c('POST', '/api/matches/' + matchId + '/messages', { body: 'caption stays', image: JPG_URL })).data.message;
  const fresh = (await a.c('POST', '/api/matches/' + matchId + '/messages', { image: JPG_URL })).data.message;
  const past = new Date(Date.now() - 1000).toISOString();
  await db.run('UPDATE messages SET image_expires_at = ? WHERE id IN (?, ?)', [past, photoOnly.id, withText.id]);

  // Read-time expiry: reading the chat purges first, so the expired photo is never returned.
  const got = await b.c('GET', '/api/matches/' + matchId + '/messages');
  const byId = Object.fromEntries(got.data.messages.map(x => [x.id, x]));
  assert.equal(byId[photoOnly.id].image_data, null);
  assert.equal(byId[photoOnly.id].image_expired, 1);
  assert.equal(byId[withText.id].image_data, null);
  assert.equal(byId[withText.id].image_expired, 1);
  assert.equal(byId[withText.id].body, 'caption stays');
  assert.ok(byId[fresh.id].image_data, 'unexpired photo still returned');
  assert.equal(byId[fresh.id].image_expired, 0);
  assert.ok(got.data.photoStates.some(s => s.id === photoOnly.id && s.expired === true));

  const rows = await db.all('SELECT id, image_data, image_expired FROM messages WHERE id IN (?, ?)', [photoOnly.id, withText.id]);
  for (const r of rows) { assert.equal(r.image_data, null); assert.equal(r.image_expired, 1); }

  // Direct helper call with a future clock expires the remaining fresh photo.
  const changed = await purgeExpiredChatPhotos(db, new Date(Date.now() + 25 * HOUR));
  assert.ok(changed >= 1);
  const f = await db.get('SELECT image_data, image_expired FROM messages WHERE id = ?', [fresh.id]);
  assert.equal(f.image_data, null);
  assert.equal(f.image_expired, 1);
});

test('match list preview shows 📷 Photo for photo-only messages, and reflects expiry', async () => {
  const { a, b, matchId } = await mkMatch('ma', 'mb');
  const m = (await a.c('POST', '/api/matches/' + matchId + '/messages', { image: JPG_URL })).data.message;
  let list = await b.c('GET', '/api/matches');
  let entry = list.data.matches.find(x => x.id === matchId);
  assert.equal(entry.lastMessage.body, '📷 Photo');
  assert.equal(entry.lastMessage.mine, false);

  await a.c('POST', '/api/matches/' + matchId + '/messages', { body: 'with words', image: JPG_URL });
  list = await b.c('GET', '/api/matches');
  entry = list.data.matches.find(x => x.id === matchId);
  assert.equal(entry.lastMessage.body, 'with words');

  const last = (await a.c('POST', '/api/matches/' + matchId + '/messages', { image: JPG_URL })).data.message;
  await db.run('UPDATE messages SET image_expires_at = ? WHERE id = ?', [new Date(Date.now() - 1000).toISOString(), last.id]);
  list = await a.c('GET', '/api/matches');
  entry = list.data.matches.find(x => x.id === matchId);
  assert.equal(entry.lastMessage.id, last.id);
  assert.equal(entry.lastMessage.image_data, null);
  assert.equal(entry.lastMessage.image_expired, 1);
  assert.match(entry.lastMessage.body, /📷 Photo/);
  assert.ok(m.id < last.id);
});

test('non-matches cannot send or read chat photos', async () => {
  const { matchId } = await mkMatch('na', 'nb');
  const stranger = await mkUser('ns');
  assert.equal((await stranger.c('POST', '/api/matches/' + matchId + '/messages', { image: JPG_URL })).status, 404);
  assert.equal((await stranger.c('GET', '/api/matches/' + matchId + '/messages')).status, 404);
});

test('chat photo sends are rate limited per user', async () => {
  const db2 = await openDb({ file: ':memory:' });
  await seed(db2);
  const srv = createApp(db2, { log: false, rateLimits: { signup: 1000, chatPhotos: 2 }, chatPhotoPurgeMs: 0 }).listen(0);
  await new Promise(r => srv.once('listening', r));
  const b2 = 'http://127.0.0.1:' + srv.address().port;
  try {
    const savedBase = base; base = b2;
    const savedDb = db; db = db2;
    try {
      const { a, matchId } = await mkMatch('ra', 'rb');
      const codes = [];
      for (let i = 0; i < 3; i++) codes.push((await a.c('POST', '/api/matches/' + matchId + '/messages', { image: JPG_URL })).status);
      assert.deepEqual(codes, [201, 201, 429]);
      // Text messages are not affected by the photo limit.
      assert.equal((await a.c('POST', '/api/matches/' + matchId + '/messages', { body: 'still fine' })).status, 201);
    } finally { base = savedBase; db = savedDb; }
  } finally { srv.close(); await db2.close(); }
});
