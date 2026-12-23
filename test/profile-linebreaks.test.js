// Profile text line breaks: bio and prompt answers keep \n through save and display (server + shared rules).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { seed } = require('../src/seed');
const S = require('../public/shared.js');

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
const JPG = fs.readFileSync(path.join(__dirname, '..', 'public', 'demo', 'robin.jpg'));
let n = 0;
async function mkUser(tag, gender) {
  const c = client();
  const r = await c('POST', '/api/auth/signup', { email: tag + '-' + Date.now() + '-' + (n++) + '@example.com', password: 'Purple-Kettle-42', displayName: tag });
  assert.equal(r.status, 201);
  await c('PUT', '/api/me/profile', { birthdate: '1993-03-03', gender, city: 'London' });
  const fd = new FormData(); fd.append('photos', new Blob([JPG], { type: 'image/jpeg' }), 'p.jpg');
  assert.equal((await c('POST', '/api/me/photos', fd)).status, 201);
  return c;
}

const BIO = 'First line\nSecond line\n\nAfter a blank line';
const PROMPT = 'Coffee\nthen a long walk';

test('bio and prompt line breaks round-trip through PUT /api/me, GET /api/me and GET /api/discover', async () => {
  const author = await mkUser('LinesAuthor', 'woman');
  let r = await author('PUT', '/api/me', { bio: BIO, prompts: { sunday: PROMPT, done: 'One\r\nTwo' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.user.bio, BIO);
  assert.equal(r.data.user.prompts.sunday, PROMPT);
  assert.equal(r.data.user.prompts.done, 'One\nTwo', 'CRLF normalised to LF');
  r = await author('GET', '/api/me');
  assert.equal(r.data.user.bio, BIO);
  assert.equal(r.data.user.prompts.sunday, PROMPT);
  // also via PUT /api/me/profile
  r = await author('PUT', '/api/me/profile', { bio: '\n  ' + BIO + '  \n' });
  assert.equal(r.data.user.bio, BIO, 'ends trimmed, inner line breaks kept');

  const viewer = await mkUser('LinesViewer', 'man');
  const deck = await viewer('GET', '/api/discover');
  const card = deck.data.candidates.find(c => c.displayName === 'LinesAuthor');
  assert.ok(card, 'author appears on Discover');
  assert.equal(card.bio, BIO);
  assert.equal(card.prompts.sunday, PROMPT);
  assert.equal(card.prompts.done, 'One\nTwo');
});

test('shared validation keeps newlines and never turns them into spaces', () => {
  const v = S.validateProfile({ bio: 'a\r\nb\rc', prompts: { done: 'd', real: 'x\r\ny' } }, {}).value;
  assert.equal(v.bio, 'a\nb\nc');
  assert.equal(JSON.parse(v.prompts).real, 'x\ny');
});

test('profile bio and prompt answers render with preserved line breaks, still HTML-escaped', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'app.css'), 'utf8');
  assert.match(css, /\.card \.bio, \.bio, \.prompt \.a \{ white-space: pre-line; overflow-wrap: anywhere;/);
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
  assert.match(js, /<p class="bio">' \+ esc\(c\.bio\)/);
  assert.match(js, /<div class="a">' \+ esc\(v\)/);
  assert.match(js, /<textarea id="pp_' \+ MANDATORY_PROMPT/);
  assert.match(js, /<p class="bio">' \+ esc\(u\.bio\)/);
});
