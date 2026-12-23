// Matches search (GET /api/matches/search) and in-chat search UI tests.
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
  server = createApp(db, {
    log: false,
    rateLimits: { signup: 1000, login: 1000, writes: 1000, messages: 1000, matchSearch: 1000 },
  }).listen(0);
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
let seq = 0;
async function mkUser(name, profile = {}) {
  const c = client();
  const email = name.toLowerCase().replace(/[^a-z0-9]/g, '') + '-' + Date.now() + '-' + (seq++) + '@example.com';
  const r = await c('POST', '/api/auth/signup', { email, password: PW, displayName: name });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const p = Object.assign({ birthdate: '1993-04-10', gender: 'woman', city: 'London', bio: 'Hello there', interests: [] }, profile);
  assert.equal((await c('PUT', '/api/me/profile', p)).status, 200);
  c.id = r.data.user.id;
  return c;
}
async function matchUp(a, b) {
  assert.equal((await a('POST', '/api/swipe', { userId: b.id, direction: 'like' })).status, 200);
  const r = await b('POST', '/api/swipe', { userId: a.id, direction: 'like' });
  assert.equal(r.data.matched, true, JSON.stringify(r.data));
  return r.data.match.id;
}

test('GET /api/matches/search requires authentication (401)', async () => {
  const r = await client()('GET', '/api/matches/search?q=hello');
  assert.equal(r.status, 401);
});

test('GET /api/matches/search returns empty list for blank query', async () => {
  const a = await mkUser('BlankQ');
  const r = await a('GET', '/api/matches/search?q=%20%20');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { query: '', matches: [] });
});

test('GET /api/matches/search finds matches by name, location, bio, interests, and older message text', async () => {
  const me = await mkUser('Alex');
  const clara = await mkUser('Clara', { city: 'Brighton', bio: 'Loves sourdough baking', interests: ['Ceramics', 'Sea swimming'] });
  const marcus = await mkUser('Marcus', { city: 'Glasgow', bio: 'Vinyl collector', interests: ['Jazz', 'Cycling'] });
  const zoe = await mkUser('Zoe', { city: 'Bristol', bio: 'Cinema fan', interests: ['Film'] });

  const mClara = await matchUp(me, clara);
  const mMarcus = await matchUp(me, marcus);
  const mZoe = await matchUp(me, zoe);

  // Send an older message with a distinctive keyword, followed by newer messages without it.
  const firstMsg = await me('POST', '/api/matches/' + mClara + '/messages', { body: 'Shall we meet at the botanical conservatory on Saturday?' });
  assert.equal(firstMsg.status, 201);
  assert.equal((await clara('POST', '/api/matches/' + mClara + '/messages', { body: 'Sounds wonderful!' })).status, 201);
  assert.equal((await me('POST', '/api/matches/' + mClara + '/messages', { body: 'See you at 2pm.' })).status, 201);

  assert.equal((await marcus('POST', '/api/matches/' + mMarcus + '/messages', { body: 'Just spun a Miles Davis record.' })).status, 201);
  assert.equal((await zoe('POST', '/api/matches/' + mZoe + '/messages', { body: 'Nothing matching here.' })).status, 201);

  // 1. Name (case-insensitive)
  const byName = await me('GET', '/api/matches/search?q=clara');
  assert.equal(byName.status, 200);
  assert.deepEqual(byName.data.matches.map(m => m.id), [mClara]);
  assert.ok(byName.data.matches[0].matchedFields.includes('name'));

  // 2. Location
  const byLoc = await me('GET', '/api/matches/search?q=glasgow');
  assert.equal(byLoc.status, 200);
  assert.deepEqual(byLoc.data.matches.map(m => m.id), [mMarcus]);
  assert.ok(byLoc.data.matches[0].matchedFields.includes('location'));

  // 3. Bio
  const byBio = await me('GET', '/api/matches/search?q=sourdough');
  assert.equal(byBio.status, 200);
  assert.deepEqual(byBio.data.matches.map(m => m.id), [mClara]);
  assert.ok(byBio.data.matches[0].matchedFields.includes('bio'));

  // 4. Interests
  const byInt = await me('GET', '/api/matches/search?q=ceramics');
  assert.equal(byInt.status, 200);
  assert.deepEqual(byInt.data.matches.map(m => m.id), [mClara]);
  assert.ok(byInt.data.matches[0].matchedFields.includes('interests'));

  // 5. Older message text (not the latest message!)
  const byOldMsg = await me('GET', '/api/matches/search?q=conservatory');
  assert.equal(byOldMsg.status, 200);
  assert.deepEqual(byOldMsg.data.matches.map(m => m.id), [mClara]);
  assert.ok(byOldMsg.data.matches[0].matchedMessage, 'includes matchedMessage');
  assert.equal(byOldMsg.data.matches[0].matchedMessage.id, firstMsg.data.message.id);
  assert.match(byOldMsg.data.matches[0].matchedMessage.snippet, /conservatory/i);
  assert.equal(byOldMsg.data.matches[0].matchedMessage.mine, true);
  assert.equal(byOldMsg.data.matches[0].matchedMessage.count, 1);

  // 6. SQL LIKE wildcards (%) do not match everything
  const byWildcard = await me('GET', '/api/matches/search?q=%25');
  assert.equal(byWildcard.status, 200);
  assert.equal(byWildcard.data.matches.length, 0);
});

test('GET /api/matches/search excludes unmatched matches and never leaks other users matches or messages', async () => {
  const a = await mkUser('Alice');
  const b = await mkUser('Bob');
  const c = await mkUser('Charlie');
  const d = await mkUser('Dana');

  const mAB = await matchUp(a, b);
  const mCD = await matchUp(c, d);

  assert.equal((await a('POST', '/api/matches/' + mAB + '/messages', { body: 'Secret zeppelin rendezvous' })).status, 201);
  assert.equal((await c('POST', '/api/matches/' + mCD + '/messages', { body: 'Private flamingo code' })).status, 201);

  // Alice cannot see Charlie & Dana's messages or matches
  const leakCheck1 = await a('GET', '/api/matches/search?q=flamingo');
  assert.equal(leakCheck1.status, 200);
  assert.equal(leakCheck1.data.matches.length, 0);

  const leakCheck2 = await a('GET', '/api/matches/search?q=Dana');
  assert.equal(leakCheck2.status, 200);
  assert.equal(leakCheck2.data.matches.length, 0);

  // Alice finds Bob before unmatching
  const beforeUn = await a('GET', '/api/matches/search?q=zeppelin');
  assert.equal(beforeUn.status, 200);
  assert.deepEqual(beforeUn.data.matches.map(m => m.id), [mAB]);

  // After unmatching, neither Alice nor Bob finds the unmatched match or its messages
  assert.equal((await a('POST', '/api/matches/' + mAB + '/unmatch', {})).status, 200);
  const afterUnA = await a('GET', '/api/matches/search?q=zeppelin');
  assert.equal(afterUnA.status, 200);
  assert.equal(afterUnA.data.matches.length, 0);
  const afterUnName = await a('GET', '/api/matches/search?q=Bob');
  assert.equal(afterUnName.status, 200);
  assert.equal(afterUnName.data.matches.length, 0);
  const afterUnB = await b('GET', '/api/matches/search?q=zeppelin');
  assert.equal(afterUnB.status, 200);
  assert.equal(afterUnB.data.matches.length, 0);

  // Restoring brings it back in search
  assert.equal((await a('POST', '/api/matches/' + mAB + '/restore', {})).status, 200);
  const afterRestore = await a('GET', '/api/matches/search?q=zeppelin');
  assert.equal(afterRestore.status, 200);
  assert.deepEqual(afterRestore.data.matches.map(m => m.id), [mAB]);
});

test('frontend & static preview wire matches search and safe in-chat highlighting', () => {
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
  const apiJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'api.js'), 'utf8');
  const localApiJs = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'local-api.js'), 'utf8');
  assert.match(apiJs, /searchMatches:/);
  assert.match(localApiJs, /async searchMatches\(/);
  assert.match(appJs, /id="msearchinput"/);
  assert.match(appJs, /id="chatsearchinput"/);
  assert.match(appJs, /document\.createElement\('mark'\)/);
  assert.match(appJs, /document\.createTextNode\(/);
});
