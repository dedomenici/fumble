// Swipe-right match actions: reversible unmatch (with Undo/restore) and Mod demo "Match me with all demo profiles".
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { seed } = require('../src/seed');

const ADMIN = 'unmatch-admin-' + Date.now() + '@example.com';
let server, base, db;
before(async () => {
  db = await openDb({ file: ':memory:' });
  await seed(db);
  server = createApp(db, { log: false, adminEmails: [ADMIN], rateLimits: { signup: 1000, login: 1000, writes: 1000, messages: 1000, admin: 1000 } }).listen(0);
  await new Promise(r => server.once('listening', r));
  base = 'http://127.0.0.1:' + server.address().port;
});
after(() => server.close());

function client() {
  const jar = {};
  return async (method, p, body, extraHeaders = {}) => {
    const headers = Object.assign({}, extraHeaders);
    const cookie = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
    if (cookie) headers.cookie = cookie;
    let payload;
    if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + p, { method, headers, body: payload });
    for (const sc of res.headers.getSetCookie()) { const [kv] = sc.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); }
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
}
const PW = 'Purple-Kettle-42';
let n = 0;
const JPG = fs.readFileSync(path.join(__dirname, '..', 'public', 'demo', 'robin.jpg'));
async function mkUser(tag, email = null) {
  const c = client();
  email = email || tag.toLowerCase() + '-' + Date.now() + '-' + (n++) + '@example.com';
  const r = await c('POST', '/api/auth/signup', { email, password: PW, displayName: tag });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal((await c('PUT', '/api/me/profile', { birthdate: '1993-03-03', gender: 'woman', city: 'London' })).status, 200);
  const fd = new FormData(); fd.append('photos', new Blob([JPG], { type: 'image/jpeg' }), 'p.jpg');
  const headers = {};
  const res = await fetch(base + '/api/me/photos', { method: 'POST', body: fd, headers: Object.assign(headers, {}) });
  void res;
  c.id = r.data.user.id;
  return c;
}
async function matchUp(a, b) {
  assert.equal((await a('POST', '/api/swipe', { userId: b.id, direction: 'like' })).status, 200);
  const r = await b('POST', '/api/swipe', { userId: a.id, direction: 'like' });
  assert.equal(r.data.matched, true, JSON.stringify(r.data));
  return r.data.match.id;
}
const matchIds = async c => (await c('GET', '/api/matches')).data.matches.map(m => m.id);

test('migration adds unmatched_at / unmatched_by to matches', async () => {
  const cols = (await db.all('PRAGMA table_info(matches)')).map(c => c.name);
  assert.ok(cols.includes('unmatched_at') && cols.includes('unmatched_by'), cols.join(','));
});

test('unmatch hides the match and blocks messaging; restore brings the match and its chat back', async () => {
  const a = await mkUser('Ann'), b = await mkUser('Ben'), c = await mkUser('Cat');
  const mid = await matchUp(a, b);
  assert.equal((await a('POST', '/api/matches/' + mid + '/messages', { body: 'Hi Ben!' })).status, 201);
  assert.equal((await b('POST', '/api/matches/' + mid + '/messages', { body: 'Hello Ann' })).status, 201);

  assert.equal((await client()('POST', '/api/matches/' + mid + '/unmatch', {})).status, 401);
  assert.equal((await c('POST', '/api/matches/' + mid + '/unmatch', {})).status, 404, 'non-participant');
  assert.equal((await a('POST', '/api/matches/' + mid + '/unmatch', {}, { origin: 'https://evil.example' })).status, 403, 'CSRF');

  const u = await a('POST', '/api/matches/' + mid + '/unmatch', {});
  assert.equal(u.status, 200, JSON.stringify(u.data));
  assert.ok(!(await matchIds(a)).includes(mid), 'hidden for the unmatcher');
  assert.ok(!(await matchIds(b)).includes(mid), 'hidden for the other person too');
  assert.equal((await a('GET', '/api/matches/' + mid + '/messages')).status, 404);
  assert.equal((await b('GET', '/api/matches/' + mid + '/messages')).status, 404);
  assert.equal((await b('POST', '/api/matches/' + mid + '/messages', { body: 'still there?' })).status, 404);
  assert.equal((await a('POST', '/api/matches/' + mid + '/unmatch', {})).status, 200, 'idempotent');
  const row = await db.get('SELECT unmatched_at, unmatched_by FROM matches WHERE id = ?', [mid]);
  assert.ok(row.unmatched_at); assert.equal(row.unmatched_by, a.id);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM messages WHERE match_id = ?', [mid])).n, 2, 'chat history kept');

  assert.equal((await c('POST', '/api/matches/' + mid + '/restore', {})).status, 404, 'non-participant cannot restore');
  assert.equal((await b('POST', '/api/matches/' + mid + '/restore', {})).status, 403, 'the other participant cannot undo');
  const rs = await a('POST', '/api/matches/' + mid + '/restore', {});
  assert.equal(rs.status, 200, JSON.stringify(rs.data));
  assert.ok((await matchIds(a)).includes(mid) && (await matchIds(b)).includes(mid), 'back in both lists');
  const msgs = await b('GET', '/api/matches/' + mid + '/messages');
  assert.equal(msgs.status, 200);
  assert.deepEqual(msgs.data.messages.map(m => m.body), ['Hi Ben!', 'Hello Ann']);
});

test('restore is refused after the undo window', async () => {
  const a = await mkUser('Dee'), b = await mkUser('Eli');
  const mid = await matchUp(a, b);
  assert.equal((await b('POST', '/api/matches/' + mid + '/unmatch', {})).status, 200);
  await db.run('UPDATE matches SET unmatched_at = ? WHERE id = ?', [new Date(Date.now() - 6 * 60e3).toISOString(), mid]);
  assert.equal((await b('POST', '/api/matches/' + mid + '/restore', {})).status, 410);
  assert.ok(!(await matchIds(a)).includes(mid));
});

test('POST /api/mod/demo/match-all: admin only, matches every active demo profile, never touches real users', async () => {
  assert.equal((await client()('POST', '/api/mod/demo/match-all', {})).status, 401);
  const normal = await mkUser('Norma');
  assert.equal((await normal('POST', '/api/mod/demo/match-all', {})).status, 403);
  const admin = await mkUser('Admin', ADMIN);
  assert.equal((await db.get('SELECT is_admin FROM users WHERE id = ?', [admin.id])).is_admin, 1);
  assert.equal((await admin('POST', '/api/mod/demo/match-all', {}, { origin: 'https://evil.example' })).status, 403, 'CSRF');

  const real = await mkUser('Real');
  const realMatchesBefore = (await db.get('SELECT COUNT(*) AS n FROM matches WHERE user_a = ? OR user_b = ?', [real.id, real.id])).n;
  const realSwipesBefore = (await db.get('SELECT COUNT(*) AS n FROM swipes WHERE from_id = ? OR to_id = ?', [real.id, real.id])).n;

  // Unmatch one existing demo match first: match-all should restore it.
  const existing = (await admin('GET', '/api/matches')).data.matches[0];
  if (existing) assert.equal((await admin('POST', '/api/matches/' + existing.id + '/unmatch', {})).status, 200);

  const r = await admin('POST', '/api/mod/demo/match-all', {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const demoIds = (await db.all("SELECT id FROM users WHERE is_demo = 1 AND (lower(email) LIKE '%@fumble.app' OR lower(email) LIKE '%@demo.fumble.app') AND id != ?", [admin.id])).map(x => x.id);
  assert.ok(demoIds.length >= 20, 'demo profiles seeded: ' + demoIds.length);
  assert.equal(r.data.matched, demoIds.length);
  const mine = (await admin('GET', '/api/matches')).data.matches.map(m => m.user.id);
  for (const id of demoIds) assert.ok(mine.includes(id), 'demo ' + id + ' matched');
  for (const id of demoIds) {
    assert.ok(await db.get("SELECT 1 AS x FROM swipes WHERE from_id = ? AND to_id = ? AND direction = 'like'", [id, admin.id]));
    assert.ok(await db.get("SELECT 1 AS x FROM swipes WHERE from_id = ? AND to_id = ? AND direction = 'like'", [admin.id, id]));
  }
  assert.ok(!mine.includes(real.id), 'real user not matched by match-all');
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM matches WHERE user_a = ? OR user_b = ?', [real.id, real.id])).n, realMatchesBefore);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM swipes WHERE from_id = ? OR to_id = ?', [real.id, real.id])).n, realSwipesBefore);
  // Running it again is harmless.
  const again = await admin('POST', '/api/mod/demo/match-all', {});
  assert.equal(again.status, 200); assert.equal(again.data.matched, demoIds.length);
});

test('admin swiping right on a demo profile auto-matches; real users do not auto-match', async () => {
  const admin = client();
  assert.equal((await admin('POST', '/api/auth/login', { email: ADMIN, password: PW })).status, 200);
  admin.id = (await db.get('SELECT id FROM users WHERE email = ?', [ADMIN])).id;
  assert.equal((await admin('POST', '/api/mod/demo/reset-swipes', {})).status, 200);
  const deck = (await admin('GET', '/api/discover')).data.candidates;
  const demo = deck.find(p => p.isDemo !== false) && (await db.all("SELECT id FROM users WHERE is_demo = 1 AND id != ?", [admin.id])).map(x => x.id);
  const target = deck.map(p => p.id).find(id => demo.includes(id));
  assert.ok(target, 'a demo profile in the admin deck');
  // Make sure the demo has not already liked the admin.
  await db.run('DELETE FROM swipes WHERE from_id = ? AND to_id = ?', [target, admin.id]);
  const r = await admin('POST', '/api/swipe', { userId: target, direction: 'like' });
  assert.equal(r.status, 200); assert.equal(r.data.matched, true, 'demo reciprocates for the admin');

  const x = await mkUser('Xan'), y = await mkUser('Yas');
  const r2 = await x('POST', '/api/swipe', { userId: y.id, direction: 'like' });
  assert.equal(r2.data.matched, false, 'real people never auto-match');
});
