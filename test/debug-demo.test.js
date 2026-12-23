// Open sign-up by default, invite-only when REQUIRE_INVITE=true, production startup seeding,
// and the admin-only Debug & Demo Mode endpoints.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { seed } = require('../src/seed');

const ROOT = path.join(__dirname, '..');
const servers = [];
async function start(opts = {}, { withDemo = true } = {}) {
  const db = await openDb({ file: ':memory:' });
  if (withDemo) await seed(db);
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
    let payload;
    if (body !== undefined && body !== null) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + p, { method, headers, body: payload });
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); }
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  };
}
const PW = 'Purple-Kettle-42';
let n = 0;
const email = tag => tag + Date.now() + '_' + (n++) + '@example.com';

function configInEnv(env) {
  const clean = Object.assign({}, process.env);
  delete clean.REQUIRE_INVITE; delete clean.AUTO_SEED; delete clean.NODE_ENV;
  const r = spawnSync(process.execPath, ['-e', "const c = require('./src/config'); console.log(JSON.stringify({ requireInvite: c.requireInvite, autoSeed: c.autoSeed }))"],
    { cwd: ROOT, env: Object.assign(clean, env), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

test('sign-up is open by default; REQUIRE_INVITE=true turns invite-only on', () => {
  assert.equal(configInEnv({}).requireInvite, false);
  assert.equal(configInEnv({ NODE_ENV: 'production' }).requireInvite, false);
  assert.equal(configInEnv({ NODE_ENV: 'production', REQUIRE_INVITE: 'false' }).requireInvite, false);
  assert.equal(configInEnv({ REQUIRE_INVITE: 'true' }).requireInvite, true);
  assert.equal(configInEnv({ NODE_ENV: 'production', REQUIRE_INVITE: 'true' }).requireInvite, true);
});

test('demo profiles are not auto-seeded on production startup unless AUTO_SEED=true', () => {
  assert.equal(configInEnv({}).autoSeed, true);
  assert.equal(configInEnv({ NODE_ENV: 'production' }).autoSeed, false);
  assert.equal(configInEnv({ NODE_ENV: 'production', AUTO_SEED: 'true' }).autoSeed, true);
  assert.equal(configInEnv({ AUTO_SEED: 'false' }).autoSeed, false);
});

test('open sign-up without an invite code works when invites are not required', async () => {
  const s = await start({ requireInvite: false });
  assert.equal((await client(s.base)('GET', '/api/config')).data.requireInvite, false);
  const r = await client(s.base)('POST', '/api/auth/signup', { email: email('open'), password: PW, displayName: 'Open' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
});

test('invite links still attribute the inviter when sign-up is open', async () => {
  const s = await start({ requireInvite: false });
  const a = client(s.base);
  const ar = await a('POST', '/api/auth/signup', { email: email('inviter'), password: PW, displayName: 'Inviter' });
  assert.equal(ar.status, 201);
  const inv = await a('POST', '/api/invites', {});
  assert.equal(inv.status, 201, JSON.stringify(inv.data));
  const b = client(s.base);
  const br = await b('POST', '/api/auth/signup', { email: email('invitee'), password: PW, displayName: 'Invitee', inviteCode: inv.data.invite.code });
  assert.equal(br.status, 201, JSON.stringify(br.data));
  const row = await s.db.get('SELECT invited_by_user_id FROM users WHERE id = ?', [br.data.user.id]);
  assert.equal(row.invited_by_user_id, ar.data.user.id);
});

test('invite-only enforcement when REQUIRE_INVITE=true', async () => {
  const s = await start({ requireInvite: true });
  assert.equal((await client(s.base)('GET', '/api/config')).data.requireInvite, true);
  const r = await client(s.base)('POST', '/api/auth/signup', { email: email('noinvite'), password: PW, displayName: 'NoInvite' });
  assert.equal(r.status, 403);
});

test('production server start does not seed demo profiles into an empty database', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fumble-seed-'));
  const file = path.join(dir, 'prod.sqlite');
  const env = Object.assign({}, process.env, { NODE_ENV: 'production', DB_FILE: file, PORT: '0', TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '' });
  delete env.AUTO_SEED;
  const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  const deadline = Date.now() + 15000;
  while (!/running on/.test(out) && Date.now() < deadline) await new Promise(r => setTimeout(r, 100));
  child.kill();
  await new Promise(r => child.once('exit', r));
  assert.match(out, /running on/, out);
  assert.doesNotMatch(out, /Seeded/);
  const db = await openDb({ file });
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM users')).n, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('debug & demo endpoints are admin-only (anonymous 401, non-admin 403)', async () => {
  const s = await start({ adminEmails: ['boss-' + Date.now() + '@example.com'] });
  const anon = client(s.base);
  for (const [m, p] of [['GET', '/api/admin/debug'], ['POST', '/api/admin/demo/seed'], ['POST', '/api/admin/demo/clear']]) {
    assert.equal((await anon(m, p, m === 'POST' ? {} : undefined)).status, 401, m + ' ' + p);
  }
  const user = client(s.base);
  assert.equal((await user('POST', '/api/auth/signup', { email: email('plain'), password: PW, displayName: 'Plain' })).status, 201);
  for (const [m, p] of [['GET', '/api/admin/debug'], ['POST', '/api/admin/demo/seed'], ['POST', '/api/admin/demo/clear']]) {
    assert.equal((await user(m, p, m === 'POST' ? {} : undefined)).status, 403, m + ' ' + p);
  }
  // Non-admin attempts did not change the demo data.
  assert.ok((await s.db.get('SELECT COUNT(*) AS n FROM users WHERE is_demo = 1')).n > 0);
});

test('admin debug info, demo clear (only demo accounts) and demo re-seed', async () => {
  const adminEmail = 'boss' + Date.now() + '@example.com';
  const s = await start({ adminEmails: [adminEmail], requireInvite: false });
  const admin = client(s.base);
  assert.equal((await admin('POST', '/api/auth/signup', { email: adminEmail, password: PW, displayName: 'Boss' })).status, 201);
  const real = client(s.base);
  const rr = await real('POST', '/api/auth/signup', { email: email('real'), password: PW, displayName: 'Real' });
  assert.equal(rr.status, 201);
  // A real account that merely uses a fumble.app-like address must survive too.
  const tricky = client(s.base);
  assert.equal((await tricky('POST', '/api/auth/signup', { email: 'person' + Date.now() + '@fumble.app', password: PW, displayName: 'Tricky' })).status, 201);

  const d = await admin('GET', '/api/admin/debug');
  assert.equal(d.status, 200);
  assert.equal(d.data.requireInvite, false);
  assert.equal(d.data.storage, 'sqljs-memory');
  assert.match(d.data.apiUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(d.data.demo.present, true);
  assert.equal(d.data.demo.login.email, 'demo@fumble.app');
  assert.equal(d.data.users.demo, 34);
  assert.equal(d.data.users.real, 3);
  assert.ok(d.data.version);

  const realBefore = (await s.db.all('SELECT id, email FROM users WHERE is_demo = 0 ORDER BY id')).map(u => u.email);
  const c = await admin('POST', '/api/admin/demo/clear', {});
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.equal(c.data.removed, 34);
  assert.equal(c.data.demo.present, false);
  assert.equal(c.data.demo.login, null);
  const left = (await s.db.all('SELECT email FROM users ORDER BY id')).map(u => u.email);
  assert.deepEqual(left, realBefore);
  assert.equal((await s.db.get('SELECT COUNT(*) AS n FROM photos WHERE user_id NOT IN (SELECT id FROM users)')).n, 0);
  assert.equal((await s.db.get('SELECT COUNT(*) AS n FROM swipes WHERE from_id NOT IN (SELECT id FROM users) OR to_id NOT IN (SELECT id FROM users)')).n, 0);
  assert.equal((await s.db.get('SELECT COUNT(*) AS n FROM matches WHERE user_a NOT IN (SELECT id FROM users) OR user_b NOT IN (SELECT id FROM users)')).n, 0);
  // Admin session still works after clearing.
  assert.equal((await admin('GET', '/api/me')).status, 200);
  assert.equal((await admin('POST', '/api/admin/demo/clear', {})).data.removed, 0);

  const sd = await admin('POST', '/api/admin/demo/seed', {});
  assert.equal(sd.status, 200);
  assert.equal(sd.data.seeded, true);
  assert.equal(sd.data.demo.count, 34);
  assert.equal((await admin('POST', '/api/admin/demo/seed', {})).data.seeded, false);
  assert.equal((await client(s.base)('POST', '/api/auth/login', { email: 'demo@fumble.app', password: 'fumble123' })).status, 200);
});

test('public frontend no longer shows the live debug banner, demo login or the old copy', () => {
  const js = fs.readFileSync(path.join(ROOT, 'public', 'js', 'app.js'), 'utf8');
  assert.doesNotMatch(js, /Just looking\?/);
  assert.doesNotMatch(js, /Profiles written by humans/);
  assert.doesNotMatch(js, /No paywalling most compatible users/);
  assert.match(js, /anim\/how-fumble-works\.svg/);
  assert.ok(fs.existsSync(path.join(ROOT, 'public', 'anim', 'how-fumble-works.svg')));
  assert.match(js, /if \(api\.mode !== 'local'\) return '';/);
});
