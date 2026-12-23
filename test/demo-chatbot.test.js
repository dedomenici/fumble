// Expanded demo roster with realistic photos, demo roster refresh, and the toggleable demo-match chatbot.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { seed, syncDemoRoster, syncDemoRosterIfStale } = require('../src/seed');
const { PROFILES, VIEWER } = require('../src/seed-data');
const { builtinReply } = require('../public/demo-chat.js');

process.env.NODE_ENV = 'test';
const ROOT = path.join(__dirname, '..');
const servers = [];
let db, base;
before(async () => {
  db = await openDb({ file: ':memory:' });
  await seed(db);
  const server = createApp(db, { log: false, adminEmails: ['boss@example.com'] }).listen(0);
  await new Promise(r => server.once('listening', r));
  servers.push(server);
  base = 'http://127.0.0.1:' + server.address().port;
});
after(() => servers.forEach(s => s.close()));

function client() {
  const jar = {};
  return async (method, p, body) => {
    const headers = {};
    const cookie = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
    if (cookie) headers.cookie = cookie;
    let payload;
    if (body) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + p, { method, headers, body: payload });
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); }
    const type = res.headers.get('content-type') || '';
    if (!type.includes('json')) return { status: res.status, buf: Buffer.from(await res.arrayBuffer()) };
    return { status: res.status, data: await res.json() };
  };
}
const PW = 'Purple-Kettle-42';
let n = 0;
async function realUser(name) {
  const c = client();
  const email = 'real' + (++n) + '_' + Date.now() + '@example.com';
  const r = await c('POST', '/api/auth/signup', { email, password: PW, displayName: name });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { c, id: r.data.user.id, email };
}
async function adminClient() {
  const c = client();
  const r = await c('POST', '/api/auth/signup', { email: 'boss@example.com', password: PW, displayName: 'Boss' });
  if (r.status !== 201) assert.equal((await c('POST', '/api/auth/login', { email: 'boss@example.com', password: PW })).status, 200);
  return c;
}
async function matchWithDemo(user, key) {
  const demo = await db.get('SELECT id FROM users WHERE is_demo = 1 AND demo_key = ?', [key]);
  const [a, b] = user.id < demo.id ? [user.id, demo.id] : [demo.id, user.id];
  const now = new Date().toISOString();
  await db.run("INSERT OR REPLACE INTO swipes (from_id,to_id,direction,created_at) VALUES (?,?,'like',?)", [user.id, demo.id, now]);
  await db.run("INSERT OR REPLACE INTO swipes (from_id,to_id,direction,created_at) VALUES (?,?,'like',?)", [demo.id, user.id, now]);
  let m = await db.get('SELECT id FROM matches WHERE user_a = ? AND user_b = ?', [a, b]);
  if (!m) { const r = await db.run('INSERT INTO matches (user_a,user_b,created_at) VALUES (?,?,?)', [a, b, now]); m = { id: r.id }; }
  return { matchId: m.id, demoId: demo.id };
}
const jpegSize = buf => {
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    const len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
};

test('demo seed creates the expanded roster (24, now 34 with global profiles) with valid, light 4:5 JPEG photos', async () => {
  const rows = await db.all('SELECT id, demo_key, email, gender, relationship_types FROM users WHERE is_demo = 1');
  assert.equal(rows.length, 34);
  assert.equal(PROFILES.length + 1, 34);
  assert.ok(rows.every(r => /@(demo\.)?fumble\.app$/.test(r.email)));
  assert.ok(new Set(rows.map(r => r.gender)).size >= 3, 'varied genders');
  assert.ok(rows.filter(r => JSON.parse(r.relationship_types).includes('enm')).length >= 4, 'includes ethical non-monogamy');
  let photos = 0;
  for (const r of rows) {
    const ph = await db.all('SELECT mime, bytes, data FROM photos WHERE user_id = ?', [r.id]);
    assert.ok(ph.length >= 1, r.demo_key + ' has a photo');
    for (const p of ph) {
      photos++;
      const buf = Buffer.from(p.data);
      assert.equal(p.mime, 'image/jpeg');
      assert.equal(buf.subarray(0, 3).toString('hex'), 'ffd8ff', r.demo_key + ' photo is a JPEG');
      assert.ok(buf.length <= 120 * 1024, r.demo_key + ' photo <= 120KB');
      const d = jpegSize(buf);
      assert.ok(d && d.width <= 800 && d.height <= 800, r.demo_key + ' photo <= 800px');
      assert.ok(Math.abs(d.width / d.height - 0.8) < 0.02, r.demo_key + ' photo is 4:5');
    }
  }
  assert.ok(photos >= 28);
  // preview roster mirrors the server roster
  const preview = fs.readFileSync(path.join(ROOT, 'public', 'demo-data.js'), 'utf8');
  for (const p of [VIEWER, ...PROFILES]) assert.ok(preview.includes("key: '" + p.key + "'"), 'preview has ' + p.key);
});

test('demo chatbot toggle is admin-only, defaults on, and persists', async () => {
  const anon = client();
  assert.equal((await anon('PUT', '/api/admin/settings', { demoChatbot: false })).status, 401);
  const u = await realUser('Norma');
  assert.equal((await u.c('PUT', '/api/admin/settings', { demoChatbot: false })).status, 403);
  assert.equal((await u.c('GET', '/api/admin/settings')).status, 403);
  assert.equal((await u.c('POST', '/api/admin/demo/refresh', {})).status, 403);
  const admin = await adminClient();
  const s = await admin('GET', '/api/admin/settings');
  assert.equal(s.status, 200);
  assert.equal(s.data.demoChatbot.enabled, true);
  assert.equal(s.data.demoChatbot.engine, 'builtin');
  assert.equal((await admin('PUT', '/api/admin/settings', { demoChatbot: 'nope' })).status, 400);
  const off = await admin('PUT', '/api/admin/settings', { demoChatbot: false });
  assert.equal(off.status, 200);
  assert.equal(off.data.demoChatbot.enabled, false);
  assert.equal((await admin('GET', '/api/admin/debug')).data.demoChatbot.enabled, false);
  assert.equal((await db.get("SELECT value FROM app_meta WHERE key = 'demo_chatbot_enabled'")).value, '0');
  assert.equal((await admin('PUT', '/api/admin/settings', { demoChatbot: true })).data.demoChatbot.enabled, true);
});

test('a message to a demo match gets an in-character reply when enabled, none when disabled', async () => {
  const admin = await adminClient();
  await admin('PUT', '/api/admin/settings', { demoChatbot: true });
  const u = await realUser('Riley');
  const { matchId, demoId } = await matchWithDemo(u, 'maya');
  const before = (await db.get('SELECT COUNT(*) AS n FROM messages WHERE match_id = ?', [matchId])).n;
  const sent = await u.c('POST', '/api/matches/' + matchId + '/messages', { body: 'Hey Maya! Fancy a drink this week?' });
  assert.equal(sent.status, 201);
  const got = await u.c('GET', '/api/matches/' + matchId + '/messages');
  assert.equal(got.data.match.demoChat, true);
  const msgs = got.data.messages;
  assert.equal(msgs.length, before + 2);
  const reply = msgs[msgs.length - 1];
  assert.equal(reply.mine, false);
  assert.ok(reply.body.length > 5);
  assert.equal((await db.get('SELECT sender_id FROM messages WHERE id = ?', [reply.id])).sender_id, demoId);

  // photo message also gets a reply
  const jpg = fs.readFileSync(path.join(ROOT, 'public', 'demo', 'ben.jpg'));
  const ph = await u.c('POST', '/api/matches/' + matchId + '/messages', { image: 'data:image/jpeg;base64,' + jpg.toString('base64') });
  assert.equal(ph.status, 201, JSON.stringify(ph.data));
  const after1 = (await u.c('GET', '/api/matches/' + matchId + '/messages')).data.messages;
  assert.equal(after1[after1.length - 1].mine, false);

  // replies don't repeat back to back
  const a = await realUser('Casey');
  const mm = await matchWithDemo(a, 'leila');
  const replies = [];
  for (const body of ['hi', 'hi again', 'hello?', 'hey hey']) {
    await a.c('POST', '/api/matches/' + mm.matchId + '/messages', { body });
    const ms = (await a.c('GET', '/api/matches/' + mm.matchId + '/messages')).data.messages;
    replies.push(ms[ms.length - 1].body);
  }
  for (let i = 1; i < replies.length; i++) assert.notEqual(replies[i], replies[i - 1]);

  // disabled: no reply, no demo badge
  await admin('PUT', '/api/admin/settings', { demoChatbot: false });
  const n0 = (await db.get('SELECT COUNT(*) AS n FROM messages WHERE match_id = ?', [matchId])).n;
  await u.c('POST', '/api/matches/' + matchId + '/messages', { body: 'Anyone there?' });
  const off = await u.c('GET', '/api/matches/' + matchId + '/messages');
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM messages WHERE match_id = ?', [matchId])).n, n0 + 1);
  assert.equal(off.data.match.demoChat, false);
  await admin('PUT', '/api/admin/settings', { demoChatbot: true });
});

test('chats between two real users never get a chatbot reply, even when enabled', async () => {
  const admin = await adminClient();
  await admin('PUT', '/api/admin/settings', { demoChatbot: true });
  const a = await realUser('Alex');
  const b = await realUser('Blair');
  // even a real account on a lookalike address isn't a demo account
  const now = new Date().toISOString();
  const [x, y] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
  const m = await db.run('INSERT INTO matches (user_a,user_b,created_at) VALUES (?,?,?)', [x, y, now]);
  await a.c('POST', '/api/matches/' + m.id + '/messages', { body: 'Hi Blair!' });
  await b.c('POST', '/api/matches/' + m.id + '/messages', { body: 'Hey Alex!' });
  await new Promise(r => setTimeout(r, 50));
  const got = await a.c('GET', '/api/matches/' + m.id + '/messages');
  assert.equal(got.data.messages.length, 2);
  assert.equal(got.data.match.demoChat, false);

  const tricky = client();
  assert.equal((await tricky('POST', '/api/auth/signup', { email: 'lookalike' + Date.now() + '@fumble.app', password: PW, displayName: 'Lookalike' })).status, 201);
  const t = await db.get('SELECT id FROM users WHERE display_name = ? AND is_demo = 0', ['Lookalike']);
  const c = await realUser('Chris');
  const [p, q] = c.id < t.id ? [c.id, t.id] : [t.id, c.id];
  const m2 = await db.run('INSERT INTO matches (user_a,user_b,created_at) VALUES (?,?,?)', [p, q, now]);
  await c.c('POST', '/api/matches/' + m2.id + '/messages', { body: 'Hello?' });
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM messages WHERE match_id = ?', [m2.id])).n, 1);
});

test('refresh demo profiles & photos adds missing demo profiles and replaces old photos, leaving real accounts alone', async () => {
  const admin = await adminClient();
  const real = await realUser('Dana');
  const realPhoto = fs.readFileSync(path.join(ROOT, 'public', 'demo', 'sam.jpg'));
  await db.run("INSERT INTO photos (id,user_id,position,mime,bytes,data,created_at) VALUES ('realphoto',?,0,'image/jpeg',?,?,'x')", [real.id, realPhoto.length, realPhoto]);
  const realBefore = await db.all('SELECT id, email, display_name, bio FROM users WHERE is_demo = 0 ORDER BY id');
  // Simulate an older deployment: only the original roster, with old placeholder photo bytes.
  const oldKeys = ['omar', 'ellie', 'kofi', 'mei', 'jules', 'sofia', 'dev', 'amara', 'luca'];
  for (const k of oldKeys) {
    const u = await db.get('SELECT id FROM users WHERE demo_key = ?', [k]);
    await db.run('DELETE FROM photos WHERE user_id = ?', [u.id]);
    await db.run('DELETE FROM swipes WHERE from_id = ? OR to_id = ?', [u.id, u.id]);
    await db.run('DELETE FROM users WHERE id = ?', [u.id]);
  }
  const maya = await db.get("SELECT id FROM users WHERE demo_key = 'maya'");
  await db.run("UPDATE photos SET data = ?, bytes = 3 WHERE user_id = ?", [Buffer.from([0xff, 0xd8, 0xff]), maya.id]);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM users WHERE is_demo = 1')).n, 25);

  const r = await admin('POST', '/api/admin/demo/refresh', {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.added, 9);
  assert.equal(r.data.demo.count, 34);
  const ph = await db.get('SELECT data FROM photos WHERE user_id = ? ORDER BY position LIMIT 1', [maya.id]);
  assert.ok(Buffer.from(ph.data).equals(fs.readFileSync(path.join(ROOT, 'public', 'demo', 'maya.jpg'))));
  assert.deepEqual(await db.all('SELECT id, email, display_name, bio FROM users WHERE is_demo = 0 ORDER BY id'), realBefore);
  assert.equal((await db.get("SELECT COUNT(*) AS n FROM photos WHERE id = 'realphoto'")).n, 1);

  // startup sync is idempotent and does nothing when the admin has cleared demo profiles
  await syncDemoRosterIfStale(db);
  assert.equal((await syncDemoRosterIfStale(db)).skipped, true);
  await admin('POST', '/api/admin/demo/clear', {});
  await db.run("DELETE FROM app_meta WHERE key = 'demo_roster_version'");
  const s = await syncDemoRosterIfStale(db);
  assert.equal(s.present, false);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM users WHERE is_demo = 1')).n, 0);
  assert.equal((await syncDemoRoster(db)).present, false);
});

test('built-in persona engine reacts to context and avoids repeating its recent replies', () => {
  const persona = { key: 'sam', name: 'Sam', bio: 'Bookseller in Bloomsbury.', prompts: { real: 'I read a lot.' }, relationshipTypes: ['long_term'] };
  const h = [{ mine: true, body: 'hi there' }];
  assert.equal(builtinReply(persona, h).intent, 'greeting');
  assert.equal(builtinReply(persona, [{ mine: true, body: 'you look gorgeous' }]).intent, 'flirty');
  assert.equal(builtinReply(persona, [{ mine: true, body: '', hasPhoto: true }]).intent, 'photo');
  assert.equal(builtinReply(persona, [{ mine: true, body: 'want to grab a coffee?' }]).intent, 'invite');
  const seen = [];
  const hist = [];
  for (let i = 0; i < 5; i++) {
    hist.push({ mine: true, body: 'hello' });
    const r = builtinReply(persona, hist).text;
    assert.ok(!seen.includes(r), 'no repeat');
    seen.push(r);
    hist.push({ mine: false, body: r });
  }
});

test('landing animation has the "Chat now!" pill under "You both said yes."', () => {
  const svg = fs.readFileSync(path.join(ROOT, 'public', 'anim', 'how-fumble-works.svg'), 'utf8');
  assert.match(svg, /Chat now!/);
  assert.ok(svg.indexOf('>You both said yes.<') < svg.indexOf('>Chat now!<'));
  const js = fs.readFileSync(path.join(ROOT, 'public', 'js', 'app.js'), 'utf8');
  assert.match(js, /Demo chat/);
  assert.match(js, /Demo-match chatbot mode/);
});
