// Undo swipe, reporting, blocking, and the admin reports queue.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { seed } = require('../src/seed');

const ADMIN = 'boss-urb@example.com';
let server, base, db;
before(async () => {
  db = await openDb({ file: ':memory:' });
  await seed(db);
  server = createApp(db, { log: false, adminEmails: [ADMIN], rateLimits: { signup: 1000 } }).listen(0);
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
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
async function mkUser(tag, emailAddr) {
  const c = client();
  const email = emailAddr || tag + '-' + Date.now() + '-' + (n++) + '@example.com';
  const r = await c('POST', '/api/auth/signup', { email, password: PW, displayName: tag });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.user.id;
  await db.run("UPDATE users SET birthdate = '1993-01-01', gender = 'nonbinary', prefs = ? WHERE id = ?", [JSON.stringify({ interestedIn: ['everyone'], ageMin: 18, ageMax: 99 }), id]);
  await db.run('INSERT INTO photos (id,user_id,position,mime,bytes,data,created_at) VALUES (?,?,?,?,?,?,?)', ['ph-' + id, id, 0, 'image/png', PNG.length, PNG, new Date().toISOString()]);
  // New accounts start with a seeded welcome match (Priya) whose swipe rows would otherwise be "the last swipe".
  await db.run('DELETE FROM swipes WHERE from_id = ?', [id]);
  return { c, id, email };
}
const deckIds = async u => (await u.c('GET', '/api/discover')).data.candidates.map(x => x.id);
const matchIds = async u => (await u.c('GET', '/api/matches')).data.matches.map(m => m.id);

// ---------- schema ----------
test('reports and blocks tables exist (idempotent migration)', async () => {
  const names = (await db.all("SELECT name FROM sqlite_master WHERE type = 'table'")).map(r => r.name);
  assert.ok(names.includes('reports') && names.includes('blocks'));
  const { migrate } = require('../src/db');
  await migrate(db);
  const cols = (await db.all('PRAGMA table_info(reports)')).map(c => c.name);
  for (const c of ['id', 'reporter_id', 'reported_user_id', 'context', 'match_id', 'reason', 'details', 'status', 'created_at', 'resolved_at', 'resolved_by']) assert.ok(cols.includes(c), c);
});

// ---------- undo ----------
test('undo requires login', async () => {
  assert.equal((await client()('POST', '/api/swipes/undo', {})).status, 401);
});

test('undo with nothing to undo returns 404', async () => {
  const a = await mkUser('undo-none');
  const r = await a.c('POST', '/api/swipes/undo', {});
  assert.equal(r.status, 404);
  assert.equal(r.data.code, 'nothing_to_undo');
  assert.equal((await a.c('GET', '/api/discover')).data.canUndo, false);
});

test('undo a pass restores that profile to the top of Discover', async () => {
  const a = await mkUser('undo-pass');
  const b = await mkUser('undo-pass-b');
  assert.ok((await deckIds(a)).includes(b.id));
  assert.equal((await a.c('POST', '/api/swipe', { userId: b.id, direction: 'pass' })).status, 200);
  assert.ok(!(await deckIds(a)).includes(b.id));
  assert.equal((await a.c('GET', '/api/discover')).data.canUndo, true);
  const u = await a.c('POST', '/api/swipes/undo', {});
  assert.equal(u.status, 200);
  assert.equal(u.data.profile.id, b.id);
  assert.equal(u.data.direction, 'pass');
  assert.ok(Array.isArray(u.data.profile.photos) && u.data.profile.photos.length === 1);
  assert.ok('distanceKm' in u.data.profile && 'prompts' in u.data.profile);
  assert.ok((await deckIds(a)).includes(b.id));
});

test('undo only reverts the most recent swipe', async () => {
  const a = await mkUser('undo-order');
  const b = await mkUser('undo-order-b');
  const c = await mkUser('undo-order-c');
  await a.c('POST', '/api/swipe', { userId: b.id, direction: 'pass' });
  await a.c('POST', '/api/swipe', { userId: c.id, direction: 'like' });
  const u = await a.c('POST', '/api/swipes/undo', {});
  assert.equal(u.data.profile.id, c.id);
  const deck = await deckIds(a);
  assert.ok(deck.includes(c.id) && !deck.includes(b.id));
  const u2 = await a.c('POST', '/api/swipes/undo', {});
  assert.equal(u2.data.profile.id, b.id);
  assert.equal((await a.c('POST', '/api/swipes/undo', {})).status, 404);
});

test('undo a like that made a match with no messages removes the match', async () => {
  const a = await mkUser('undo-match');
  const b = await mkUser('undo-match-b');
  await b.c('POST', '/api/swipe', { userId: a.id, direction: 'like' });
  const s = await a.c('POST', '/api/swipe', { userId: b.id, direction: 'like' });
  assert.equal(s.data.matched, true);
  const mid = s.data.match.id;
  assert.ok((await matchIds(a)).includes(mid));
  const u = await a.c('POST', '/api/swipes/undo', {});
  assert.equal(u.status, 200);
  assert.equal(u.data.matchRemoved, true);
  assert.equal(u.data.profile.id, b.id);
  assert.ok(!(await matchIds(a)).includes(mid));
  assert.ok(!(await matchIds(b)).includes(mid));
  assert.ok((await deckIds(a)).includes(b.id));
});

test('undo is refused once the match has messages', async () => {
  const a = await mkUser('undo-chat');
  const b = await mkUser('undo-chat-b');
  await b.c('POST', '/api/swipe', { userId: a.id, direction: 'like' });
  const s = await a.c('POST', '/api/swipe', { userId: b.id, direction: 'like' });
  const mid = s.data.match.id;
  assert.equal((await b.c('POST', '/api/matches/' + mid + '/messages', { body: 'Hello!' })).status, 201);
  assert.equal((await a.c('GET', '/api/discover')).data.canUndo, false);
  const u = await a.c('POST', '/api/swipes/undo', {});
  assert.equal(u.status, 409);
  assert.equal(u.data.code, 'conversation_started');
  assert.ok((await matchIds(a)).includes(mid));
  assert.ok(!(await deckIds(a)).includes(b.id));
});

test('swipes older than 24 hours cannot be undone', async () => {
  const a = await mkUser('undo-old');
  const b = await mkUser('undo-old-b');
  await a.c('POST', '/api/swipe', { userId: b.id, direction: 'pass' });
  await db.run('UPDATE swipes SET created_at = ? WHERE from_id = ?', [new Date(Date.now() - 25 * 3600e3).toISOString(), a.id]);
  assert.equal((await a.c('POST', '/api/swipes/undo', {})).status, 404);
});

// ---------- reports ----------
let admin;
test('reporting a profile from Discover', async () => {
  const a = await mkUser('rep-a');
  const b = await mkUser('rep-b');
  assert.equal((await client()('POST', '/api/reports', { reported_user_id: b.id, reason: 'Other' })).status, 401);
  assert.equal((await a.c('POST', '/api/reports', { reported_user_id: a.id, reason: 'Other' })).status, 400);
  assert.equal((await a.c('POST', '/api/reports', { reported_user_id: b.id, reason: 'Because' })).status, 400);
  assert.equal((await a.c('POST', '/api/reports', { reported_user_id: b.id, context: 'elsewhere', reason: 'Other' })).status, 400);
  assert.equal((await a.c('POST', '/api/reports', { reported_user_id: b.id, reason: 'Other', details: 'x'.repeat(501) })).status, 400);
  assert.equal((await a.c('POST', '/api/reports', { reported_user_id: 999999, reason: 'Other' })).status, 404);
  const r = await a.c('POST', '/api/reports', { reported_user_id: b.id, context: 'profile', reason: 'Fake profile / spam', details: 'Stock photos.' });
  assert.equal(r.status, 201);
  assert.equal(r.data.message, 'Report sent to the moderator');
  const row = await db.get('SELECT * FROM reports WHERE id = ?', [r.data.report.id]);
  assert.equal(row.reporter_id, a.id); assert.equal(row.reported_user_id, b.id); assert.equal(row.context, 'profile'); assert.equal(row.status, 'open');
});

test('reporting from chat checks the match belongs to the reporter', async () => {
  const a = await mkUser('repc-a');
  const b = await mkUser('repc-b');
  const c = await mkUser('repc-c');
  await b.c('POST', '/api/swipe', { userId: a.id, direction: 'like' });
  const mid = (await a.c('POST', '/api/swipe', { userId: b.id, direction: 'like' })).data.match.id;
  assert.equal((await c.c('POST', '/api/reports', { reported_user_id: b.id, context: 'chat', match_id: mid, reason: 'Harassment / abusive' })).status, 404);
  assert.equal((await a.c('POST', '/api/reports', { reported_user_id: c.id, context: 'chat', match_id: mid, reason: 'Harassment / abusive' })).status, 400);
  const r = await a.c('POST', '/api/reports', { reported_user_id: b.id, context: 'chat', match_id: mid, reason: 'Harassment / abusive', details: 'Rude messages' });
  assert.equal(r.status, 201);
  const row = await db.get('SELECT * FROM reports WHERE id = ?', [r.data.report.id]);
  assert.equal(row.context, 'chat'); assert.equal(row.match_id, mid);
});

// ---------- blocks ----------
test('blocking removes the match, blocks messages and hides each other on Discover both ways', async () => {
  const a = await mkUser('blk-a');
  const b = await mkUser('blk-b');
  assert.equal((await client()('POST', '/api/blocks', { blocked_user_id: b.id })).status, 401);
  assert.equal((await a.c('POST', '/api/blocks', { blocked_user_id: a.id })).status, 400);
  await b.c('POST', '/api/swipe', { userId: a.id, direction: 'like' });
  const mid = (await a.c('POST', '/api/swipe', { userId: b.id, direction: 'like' })).data.match.id;
  assert.equal((await a.c('POST', '/api/matches/' + mid + '/messages', { body: 'hi' })).status, 201);
  const blk = await a.c('POST', '/api/blocks', { blocked_user_id: b.id });
  assert.equal(blk.status, 200); assert.deepEqual(blk.data, { ok: true });
  assert.equal((await a.c('POST', '/api/blocks', { blocked_user_id: b.id })).status, 200, 'idempotent');
  assert.equal((await db.all('SELECT * FROM blocks WHERE blocker_id = ? AND blocked_id = ?', [a.id, b.id])).length, 1);
  assert.ok(!(await matchIds(a)).includes(mid));
  assert.ok(!(await matchIds(b)).includes(mid));
  assert.equal((await a.c('GET', '/api/matches/' + mid + '/messages')).status, 404);
  assert.equal((await b.c('POST', '/api/matches/' + mid + '/messages', { body: 'still here?' })).status, 404);
  assert.ok(!(await deckIds(a)).includes(b.id), 'blocker does not see blocked');
  assert.ok(!(await deckIds(b)).includes(a.id), 'blocked does not see blocker');
  assert.equal((await b.c('POST', '/api/swipe', { userId: a.id, direction: 'like' })).status, 403);
  assert.equal((await a.c('POST', '/api/swipe', { userId: b.id, direction: 'like' })).status, 403);
});

test('a block before matching keeps both out of each other\'s deck', async () => {
  const a = await mkUser('blk2-a');
  const b = await mkUser('blk2-b');
  assert.ok((await deckIds(b)).includes(a.id));
  assert.equal((await b.c('POST', '/api/blocks', { blocked_user_id: a.id })).status, 200);
  assert.ok(!(await deckIds(a)).includes(b.id));
  assert.ok(!(await deckIds(b)).includes(a.id));
});

// ---------- admin reports ----------
test('admin reports list and resolve are admin-only', async () => {
  admin = await mkUser('Admin', ADMIN);
  const u = await mkUser('plain');
  assert.equal((await client()('GET', '/api/admin/reports')).status, 401);
  assert.equal((await u.c('GET', '/api/admin/reports')).status, 403);
  assert.equal((await u.c('POST', '/api/admin/reports/1/resolve', {})).status, 403);
  const list = await admin.c('GET', '/api/admin/reports');
  assert.equal(list.status, 200);
  assert.ok(list.data.reports.length >= 2);
  assert.ok(list.data.open >= 2);
  const chat = list.data.reports.find(r => r.context === 'chat');
  assert.ok(chat && chat.reporter.email && chat.reported.email && chat.reason && chat.details === 'Rude messages' && chat.createdAt);
  assert.doesNotMatch(JSON.stringify(list.data), /password_hash/);

  // Resolve one, then check ordering: open first, newest first.
  const target = list.data.reports.find(r => r.status === 'open');
  const res = await admin.c('POST', '/api/admin/reports/' + target.id + '/resolve', {});
  assert.equal(res.status, 200);
  assert.equal(res.data.report.status, 'resolved');
  assert.ok(res.data.report.resolvedAt);
  assert.equal(res.data.report.resolvedBy, admin.id);
  assert.equal((await admin.c('POST', '/api/admin/reports/999999/resolve', {})).status, 404);
  const after = (await admin.c('GET', '/api/admin/reports')).data;
  const statuses = after.reports.map(r => r.status);
  assert.ok(statuses.lastIndexOf('open') < statuses.indexOf('resolved'));
  const openOnes = after.reports.filter(r => r.status === 'open').map(r => r.createdAt);
  assert.deepEqual(openOnes, openOnes.slice().sort().reverse());
  assert.equal(after.open, after.reports.filter(r => r.status === 'open').length);
});

test('undo, report and block endpoints are rate limited per user', async () => {
  const db2 = await openDb({ file: ':memory:' });
  const s2 = createApp(db2, { log: false, rateLimits: { writes: 2 } }).listen(0);
  await new Promise(r => s2.once('listening', r));
  const b2 = 'http://127.0.0.1:' + s2.address().port;
  const r = await fetch(b2 + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'rl@example.com', password: PW, displayName: 'RL' }) });
  const token = (await r.json()).token;
  const statuses = [];
  for (let i = 0; i < 3; i++) statuses.push((await fetch(b2 + '/api/blocks', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: '{}' })).status);
  s2.close();
  assert.equal(statuses[2], 429);
});
