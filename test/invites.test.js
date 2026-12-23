// Invites, admin/mod tools, mod messaging, optional site gate, and schema upgrades.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { seed } = require('../src/seed');

const servers = [];
async function start(opts = {}, dbOpts = { file: ':memory:' }) {
  const db = await openDb(dbOpts);
  await seed(db);
  const server = createApp(db, Object.assign({ log: false }, opts)).listen(0);
  await new Promise(r => server.once('listening', r));
  servers.push(server);
  return { db, base: 'http://127.0.0.1:' + server.address().port };
}
after(() => servers.forEach(s => s.close()));

function client(base) {
  const jar = {};
  return async (method, p, body, opts = {}) => {
    const headers = Object.assign({}, opts.headers || {});
    const cookie = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
    if (cookie) headers.cookie = cookie;
    if (opts.bearer) headers.authorization = 'Bearer ' + opts.bearer;
    let payload;
    if (body !== undefined && body !== null) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + p, { method, headers, body: payload });
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); }
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json().catch(() => ({})) : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data };
  };
}
const PW = 'Purple-Kettle-42';
let n = 0;
const email = tag => tag + Date.now() + '_' + (n++) + '@example.com';
async function signup(base, body) {
  const c = client(base);
  const r = await c('POST', '/api/auth/signup', Object.assign({ password: PW }, body));
  return { c, r, user: r.data.user };
}
const noSecrets = obj => {
  const s = JSON.stringify(obj);
  assert.doesNotMatch(s, /password_hash|passwordHash|scrypt\$|token_hash|"token"/);
};

// Invite-only app with a known founder code and an admin email.
let app;
before(async () => {
  app = await start({ requireInvite: true, founderInviteCode: 'FOUNDER-TEST-1', adminEmails: ['Boss@Example.com'], defaultInviteQuota: 2 });
});

let admin, userA, userB, codeA, codeB;

test('config reports invite-only and no site gate', async () => {
  const c = client(app.base);
  const cfg = await c('GET', '/api/config');
  assert.equal(cfg.status, 200);
  assert.equal(cfg.data.requireInvite, true);
  assert.equal(cfg.data.gated, false);
});

test('sign-up without an invite is rejected when invites are required', async () => {
  const { r } = await signup(app.base, { email: email('noinvite'), displayName: 'No Invite' });
  assert.equal(r.status, 403);
  assert.match(r.data.error, /invite/i);
  const bad = await signup(app.base, { email: email('badinvite'), displayName: 'Bad', inviteCode: 'ZZZZZ-ZZZZZ' });
  assert.equal(bad.r.status, 403);
});

test('founder invite code creates an admin once, and is marked used', async () => {
  const a = await signup(app.base, { email: email('founder'), displayName: 'Founder', inviteCode: 'founder test 1' });
  assert.equal(a.r.status, 201, JSON.stringify(a.r.data));
  assert.equal(a.user.isAdmin, true);
  admin = a;
  const row = await app.db.get('SELECT * FROM invites WHERE is_founder = 1');
  assert.ok(row.used_at);
  assert.equal(row.used_by_user_id, a.user.id);
  const again = await signup(app.base, { email: email('founder2'), displayName: 'Second', inviteCode: 'FOUNDER-TEST-1' });
  assert.equal(again.r.status, 403);
});

test('ADMIN_EMAIL can sign up without an invite and becomes admin (case-insensitive)', async () => {
  const a = await signup(app.base, { email: 'boss@example.com', displayName: 'Boss' });
  assert.equal(a.r.status, 201, JSON.stringify(a.r.data));
  assert.equal(a.user.isAdmin, true);
});

test('admin has unlimited invites; invite chain admin -> A -> B', async () => {
  const list = await admin.c('GET', '/api/invites');
  assert.equal(list.status, 200);
  assert.equal(list.data.unlimited, true);
  const mk = await admin.c('POST', '/api/invites', {});
  assert.equal(mk.status, 201);
  codeA = mk.data.invite.code;
  assert.match(codeA, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);

  // ?invite=CODE flow: the code from a shared link is sent as inviteCode at sign-up.
  const a = await signup(app.base, { email: email('usera'), displayName: 'User A', inviteCode: codeA.toLowerCase() });
  assert.equal(a.r.status, 201, JSON.stringify(a.r.data));
  assert.equal(a.user.isAdmin, false);
  userA = a;
  const rowA = await app.db.get('SELECT invited_by_user_id, invite_quota FROM users WHERE id = ?', [a.user.id]);
  assert.equal(rowA.invited_by_user_id, admin.user.id);
  assert.equal(rowA.invite_quota, 2);

  // used code cannot be reused
  const reuse = await signup(app.base, { email: email('reuse'), displayName: 'Reuse', inviteCode: codeA });
  assert.equal(reuse.r.status, 403);

  const adminInv = await admin.c('GET', '/api/invites');
  assert.ok(adminInv.data.joined.some(j => j.id === userA.user.id && j.displayName === 'User A'));

  // A invites B
  const mkB = await userA.c('POST', '/api/invites', {});
  assert.equal(mkB.status, 201);
  assert.equal(mkB.data.remaining, 1);
  codeB = mkB.data.invite.code;
  const b = await signup(app.base, { email: email('userb'), displayName: 'User B', inviteCode: codeB });
  assert.equal(b.r.status, 201);
  userB = b;
  assert.equal((await app.db.get('SELECT invited_by_user_id FROM users WHERE id = ?', [b.user.id])).invited_by_user_id, userA.user.id);
  const bInv = await userB.c('GET', '/api/invites');
  assert.equal(bInv.data.invitedBy, 'User A');
  assert.equal(bInv.data.remaining, 2);
});

test('invite quota is enforced, and revoking an unused invite frees a slot', async () => {
  const mk2 = await userA.c('POST', '/api/invites', {});
  assert.equal(mk2.status, 201);
  assert.equal(mk2.data.remaining, 0);
  const mk3 = await userA.c('POST', '/api/invites', {});
  assert.equal(mk3.status, 403);
  // cannot revoke a used invite
  const mine = (await userA.c('GET', '/api/invites')).data.invites;
  const used = mine.find(i => i.status === 'used');
  assert.equal((await userA.c('DELETE', '/api/invites/' + used.id)).status, 400);
  // someone else cannot revoke A's invite
  assert.equal((await userB.c('DELETE', '/api/invites/' + mk2.data.invite.id)).status, 404);
  const rev = await userA.c('DELETE', '/api/invites/' + mk2.data.invite.id);
  assert.equal(rev.status, 200);
  assert.equal(rev.data.remaining, 1);
  const gone = await signup(app.base, { email: email('revoked'), displayName: 'Revoked', inviteCode: mk2.data.invite.code });
  assert.equal(gone.r.status, 403);
});

test('invite endpoints need a login', async () => {
  const c = client(app.base);
  assert.equal((await c('GET', '/api/invites')).status, 401);
  assert.equal((await c('POST', '/api/invites', {})).status, 401);
});

const ADMIN_ROUTES = [
  ['GET', '/api/admin/users'],
  ['GET', '/api/admin/users/1'],
  ['POST', '/api/admin/users/1/invites', { add: 1 }],
  ['DELETE', '/api/admin/users/1'],
  ['GET', '/api/admin/messages/1'],
  ['POST', '/api/admin/messages/1', { body: 'hi' }],
  ['POST', '/api/admin/invites', {}],
  ['GET', '/api/admin/anything'],
];

test('admin routes: 401 when logged out, 403 for non-admins', async () => {
  const anon = client(app.base);
  for (const [m, p, b] of ADMIN_ROUTES) {
    const r = await anon(m, p, b);
    assert.equal(r.status, 401, m + ' ' + p + ' anon -> ' + r.status);
  }
  for (const [m, p, b] of ADMIN_ROUTES) {
    const r = await userA.c(m, p, b);
    assert.equal(r.status, 403, m + ' ' + p + ' user -> ' + r.status);
  }
});

test('admin sees all users with profile data, inviter and stats, but no password hashes', async () => {
  const r = await admin.c('GET', '/api/admin/users');
  assert.equal(r.status, 200);
  noSecrets(r.data);
  const a = r.data.users.find(u => u.id === userA.user.id);
  for (const k of ['id', 'email', 'name', 'age', 'location', 'bio', 'prompts', 'preferences', 'photos', 'isAdmin', 'invitedByUserId', 'invitedByName', 'inviteQuota', 'createdAt', 'matchCount', 'messageCount', 'suspended']) assert.ok(k in a, k);
  assert.equal(a.invitedByName, 'Founder');
  assert.ok(a.matchCount >= 1); // pre-matched with Priya
  const found = await admin.c('GET', '/api/admin/users?q=' + encodeURIComponent('User B'));
  assert.deepEqual(found.data.users.map(u => u.id), [userB.user.id]);

  const d = await admin.c('GET', '/api/admin/users/' + userA.user.id);
  assert.equal(d.status, 200);
  noSecrets(d.data);
  assert.ok(d.data.invites.some(i => i.code === codeB && i.status === 'used'));
  assert.ok(Array.isArray(d.data.modMessages));
  assert.equal((await admin.c('GET', '/api/admin/users/999999')).status, 404);
});

test('admin grants extra invites and creates invite codes', async () => {
  const g = await admin.c('POST', '/api/admin/users/' + userA.user.id + '/invites', { add: 3 });
  assert.equal(g.status, 200);
  assert.equal(g.data.user.inviteQuota, 5);
  assert.equal((await userA.c('GET', '/api/invites')).data.remaining, 4);
  assert.equal((await admin.c('POST', '/api/admin/users/' + userA.user.id + '/invites', { add: -1 })).status, 400);
  const code = await admin.c('POST', '/api/admin/invites', {});
  assert.equal(code.status, 201);
  const joined = await signup(app.base, { email: email('viadmin'), displayName: 'Via Admin Code', inviteCode: code.data.invite.code });
  assert.equal(joined.r.status, 201);
});

test('direct mod messaging: admin -> user, user sees and replies, admin reads reply', async () => {
  assert.equal((await userB.c('GET', '/api/mod-messages/unread')).data.hasThread, false);
  assert.equal((await userB.c('POST', '/api/mod-messages', { body: 'hello?' })).status, 403); // cannot start a thread
  const sent = await admin.c('POST', '/api/admin/messages/' + userB.user.id, { body: 'Hi, this is the Fumble team.' });
  assert.equal(sent.status, 201);
  const unread = await userB.c('GET', '/api/mod-messages/unread');
  assert.equal(unread.data.hasThread, true);
  assert.equal(unread.data.unread, 1);
  const thread = await userB.c('GET', '/api/mod-messages');
  assert.equal(thread.data.messages.length, 1);
  assert.equal(thread.data.messages[0].fromAdmin, true);
  assert.equal(thread.data.messages[0].mine, false);
  assert.equal((await userB.c('GET', '/api/mod-messages/unread')).data.unread, 0);
  // another user cannot see B's thread
  assert.equal((await userA.c('GET', '/api/mod-messages')).data.messages.length, 0);
  const reply = await userB.c('POST', '/api/mod-messages', { body: 'Thanks, all good.' });
  assert.equal(reply.status, 201);
  assert.equal(reply.data.message.mine, true);
  const adminView = await admin.c('GET', '/api/admin/messages/' + userB.user.id);
  assert.deepEqual(adminView.data.messages.map(m => [m.body, m.mine]), [['Hi, this is the Fumble team.', true], ['Thanks, all good.', false]]);
  noSecrets(adminView.data);
  const detail = await admin.c('GET', '/api/admin/users/' + userB.user.id);
  assert.equal(detail.data.modMessages.length, 2);
  assert.equal((await admin.c('POST', '/api/admin/messages/' + userB.user.id, { body: '  ' })).status, 400);
  // mod thread does not need a match
  assert.equal((await admin.c('POST', '/api/admin/messages/999999', { body: 'x' })).status, 404);
});

test('admin deletes a user (but not themselves); deleted user is logged out', async () => {
  assert.equal((await admin.c('DELETE', '/api/admin/users/' + admin.user.id)).status, 400);
  const victim = await signup(app.base, { email: email('spam'), displayName: 'Spam', inviteCode: (await admin.c('POST', '/api/invites', {})).data.invite.code });
  assert.equal(victim.r.status, 201);
  const del = await admin.c('DELETE', '/api/admin/users/' + victim.user.id);
  assert.equal(del.status, 200);
  assert.equal((await victim.c('GET', '/api/me')).status, 401);
  assert.equal(await app.db.get('SELECT id FROM users WHERE id = ?', [victim.user.id]), undefined);
  assert.equal((await app.db.get('SELECT COUNT(*) AS n FROM matches WHERE user_a = ? OR user_b = ?', [victim.user.id, victim.user.id])).n, 0);
  assert.equal((await admin.c('DELETE', '/api/admin/users/' + victim.user.id)).status, 404);
});

test('REQUIRE_INVITE=false allows open sign-up; an invalid code is still rejected', async () => {
  const open = await start({ requireInvite: false });
  const ok = await signup(open.base, { email: email('open'), displayName: 'Open' });
  assert.equal(ok.r.status, 201);
  const bad = await signup(open.base, { email: email('openbad'), displayName: 'Open', inviteCode: 'NOPE-NOPE' });
  assert.equal(bad.r.status, 403);
});

test('a generated founder code lets the first admin in when none is configured', async () => {
  const s = await start({ requireInvite: true, founderInviteCode: '', adminEmails: [] });
  await fetch(s.base + '/api/health');
  const f = await s.db.get('SELECT * FROM invites WHERE is_founder = 1');
  assert.ok(f && !f.used_at);
  const a = await signup(s.base, { email: email('gen'), displayName: 'Gen', inviteCode: f.code });
  assert.equal(a.r.status, 201);
  assert.equal(a.user.isAdmin, true);
});

test('ADMIN_EMAIL promotes an existing account on login', async () => {
  const s = await start({ requireInvite: false, adminEmails: [] });
  const e = email('later');
  const a = await signup(s.base, { email: e, displayName: 'Later' });
  assert.equal(a.user.isAdmin, false);
  // restart the app with ADMIN_EMAIL configured
  const server2 = createApp(s.db, { log: false, adminEmails: [e.toUpperCase()] }).listen(0);
  await new Promise(r => server2.once('listening', r));
  servers.push(server2);
  const base2 = 'http://127.0.0.1:' + server2.address().port;
  assert.equal((await client(base2)('GET', '/api/admin/users')).status, 401);
  const c = client(base2);
  const li = await c('POST', '/api/auth/login', { email: e, password: PW });
  assert.equal(li.data.user.isAdmin, true);
  assert.equal((await c('GET', '/api/admin/users')).status, 200);
});

test('rate limits apply to invite creation and mod messages', async () => {
  const s = await start({ requireInvite: false, adminEmails: ['rl-admin@example.com'], rateLimits: { invites: 2, modMessages: 2 } });
  const a = await signup(s.base, { email: 'rl-admin@example.com', displayName: 'RL Admin' });
  const codes = [];
  for (let i = 0; i < 3; i++) codes.push((await a.c('POST', '/api/invites', {})).status);
  assert.deepEqual(codes, [201, 201, 429]);
  const u = await signup(s.base, { email: email('rlu'), displayName: 'RL User' });
  await a.c('POST', '/api/admin/messages/' + u.user.id, { body: 'hello' });
  const r = [];
  for (let i = 0; i < 3; i++) r.push((await u.c('POST', '/api/mod-messages', { body: 'reply ' + i })).status);
  assert.deepEqual(r, [201, 201, 429]);
});

test('existing databases upgrade cleanly (columns + tables added, data kept), and migration is idempotent', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fumble-mig-'));
  const file = path.join(dir, 'old.sqlite');
  // Build an old-style database: schema version 1 only.
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const old = new SQL.Database();
  const { MIGRATIONS } = require('../src/db');
  old.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  old.exec(MIGRATIONS[0]);
  old.run('INSERT INTO schema_migrations VALUES (1, ?)', [new Date().toISOString()]);
  old.run("INSERT INTO users (email,password_hash,display_name,created_at) VALUES ('old@example.com','x','Old User','2026-01-01')");
  fs.writeFileSync(file, Buffer.from(old.export()));
  old.close();
  for (let i = 0; i < 2; i++) {
    const db = await openDb({ file });
    const cols = (await db.all('PRAGMA table_info(users)')).map(c => c.name);
    for (const c of ['invited_by_user_id', 'invite_quota', 'is_admin', 'suspended']) assert.ok(cols.includes(c), c);
    const u = await db.get('SELECT * FROM users WHERE email = ?', ['old@example.com']);
    assert.equal(u.display_name, 'Old User');
    assert.equal(u.invite_quota, 5);
    assert.equal(u.is_admin, 0);
    await db.exec('SELECT COUNT(*) FROM invites; SELECT COUNT(*) FROM mod_messages;');
    await db.close();
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
