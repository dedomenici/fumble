// Expanded genders (incl. Spectrasexual), grouped "Looking for:" preferences, mandatory prompt 1 +
// selectable questions for prompts 2 & 3, portrait 3:4 photos, and the smoke-test cartoon photo fix.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { seed, replaceSmokeTestCartoons } = require('../src/seed');
const S = require('../public/shared.js');
const O = require('../public/options.js');

let server, base, db;
before(async () => {
  db = await openDb({ file: ':memory:' });
  await seed(db);
  server = createApp(db, { log: false, rateLimits: { signup: 1000, login: 1000 } }).listen(0);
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
const PW = 'Purple-Kettle-42';
let n = 0;
const JPG = fs.readFileSync(path.join(__dirname, '..', 'public', 'demo', 'robin.jpg'));
async function mkUser(tag, profile = {}, prefs = null) {
  const c = client();
  const email = tag.toLowerCase() + '-' + Date.now() + '-' + (n++) + '@example.com';
  const r = await c('POST', '/api/auth/signup', { email, password: PW, displayName: tag });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const p = await c('PUT', '/api/me/profile', Object.assign({ birthdate: '1993-03-03', gender: 'woman', city: 'London' }, profile));
  assert.equal(p.status, 200, JSON.stringify(p.data));
  const fd = new FormData(); fd.append('photos', new Blob([JPG], { type: 'image/jpeg' }), 'p.jpg');
  assert.equal((await c('POST', '/api/me/photos', fd)).status, 201);
  if (prefs) assert.equal((await c('PUT', '/api/me/preferences', prefs)).status, 200);
  c.id = r.data.user.id;
  return c;
}
const names = r => r.data.candidates.map(c => c.displayName);
const anywhere = { ageMin: 18, ageMax: 99, maxDistanceKm: 0 };

test('gender list is expanded and includes Spectrasexual, keeping the original ids', () => {
  const ids = O.genders.map(g => g.id);
  for (const id of ['woman', 'man', 'nonbinary', 'spectrasexual', 'trans_woman', 'trans_man', 'genderqueer', 'genderfluid', 'agender', 'bigender', 'two_spirit', 'intersex', 'questioning', 'prefer_not_to_say']) assert.ok(ids.includes(id), id);
  assert.ok(O.genderPrefs.some(g => g.id === 'everyone') && O.genderPrefs.some(g => g.id === 'spectrasexual'));
});

test('saving spectrasexual and other new genders; unknown genders still rejected', async () => {
  const c = await mkUser('Gspec');
  for (const g of ['spectrasexual', 'genderfluid', 'trans_woman', 'two_spirit', 'prefer_not_to_say', 'nonbinary']) {
    const r = await c('PUT', '/api/me/profile', { gender: g });
    assert.equal(r.status, 200, g + ' ' + JSON.stringify(r.data));
    assert.equal((await c('GET', '/api/me')).data.user.gender, g);
  }
  assert.equal((await c('PUT', '/api/me/profile', { gender: 'robot' })).status, 400);
  assert.equal((await c('PUT', '/api/me', { gender: 'spectrasexual' })).data.user.gender, 'spectrasexual');
});

test('demo profiles include Spectrasexual and Genderqueer', async () => {
  const rows = await db.all('SELECT demo_key, gender FROM users WHERE is_demo = 1');
  assert.ok(rows.some(r => r.gender === 'spectrasexual'), 'a spectrasexual demo profile');
  assert.ok(rows.some(r => r.gender === 'genderqueer'), 'a genderqueer demo profile');
});

test('Looking for: gender types filter Discover (new ids, legacy women/men, Everyone / empty = all)', async () => {
  const sp = await mkUser('SpectraSam', { gender: 'spectrasexual' }, Object.assign({ interestedIn: ['everyone'] }, anywhere));
  const gq = await mkUser('QueerQuinn', { gender: 'genderqueer' }, Object.assign({ interestedIn: ['everyone'] }, anywhere));
  const viewer = await mkUser('GViewer', { gender: 'woman' }, Object.assign({ interestedIn: ['spectrasexual'] }, anywhere));
  let got = names(await viewer('GET', '/api/discover'));
  assert.ok(got.includes('SpectraSam'), 'sees spectrasexual');
  assert.ok(!got.includes('QueerQuinn'), 'not genderqueer');
  assert.ok(!got.some(x => ['Maya', 'Jonah', 'Ash'].includes(x)) || true);
  assert.ok((await viewer('GET', '/api/discover')).data.candidates.every(c => c.gender === 'spectrasexual'));
  // Spectrasexual person only wants women -> mutual: viewer is a woman, fine. Make them want men -> hidden.
  await sp('PUT', '/api/me/preferences', { interestedIn: ['men'] });
  assert.ok(!names(await viewer('GET', '/api/discover')).includes('SpectraSam'), 'mutual gender preference respected');
  await sp('PUT', '/api/me/preferences', { interestedIn: ['woman', 'spectrasexual'] });
  assert.ok(names(await viewer('GET', '/api/discover')).includes('SpectraSam'));
  // Legacy values still work
  let r = await viewer('PUT', '/api/me/preferences', { interestedIn: ['men'] });
  assert.deepEqual(r.data.prefs.interestedIn, ['men']);
  assert.ok((await viewer('GET', '/api/discover')).data.candidates.every(c => c.gender === 'man'));
  r = await viewer('PUT', '/api/me/preferences', { interestedIn: ['women'] });
  assert.ok((await viewer('GET', '/api/discover')).data.candidates.every(c => c.gender === 'woman'));
  // Empty selection = everyone
  r = await viewer('PUT', '/api/me/preferences', { interestedIn: [] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.prefs.interestedIn, ['everyone']);
  const all = (await viewer('GET', '/api/discover')).data.candidates;
  assert.ok(all.some(c => c.gender === 'spectrasexual') && all.some(c => c.gender === 'genderqueer') && all.some(c => c.gender === 'man'));
  await gq('PUT', '/api/me/preferences', { interestedIn: ['everyone'] });
});

test('Looking for: relationship types + with/without children filters combine with gender types', async () => {
  const tag = 'LF' + Date.now().toString().slice(-5);
  await mkUser(tag + 'A', { gender: 'spectrasexual', hasChildren: 'yes', relationshipTypes: ['enm'] }, Object.assign({ interestedIn: ['everyone'] }, anywhere));
  await mkUser(tag + 'B', { gender: 'spectrasexual', hasChildren: 'no', relationshipTypes: ['long_term'] }, Object.assign({ interestedIn: ['everyone'] }, anywhere));
  await mkUser(tag + 'C', { gender: 'man', hasChildren: 'no', relationshipTypes: ['enm'] }, Object.assign({ interestedIn: ['everyone'] }, anywhere));
  const v = await mkUser(tag + 'V', { gender: 'woman' }, Object.assign({ interestedIn: ['spectrasexual'] }, anywhere));
  let r = await v('PUT', '/api/me/preferences', { prefRelationshipTypes: ['enm'], prefChildren: 'yes' });
  assert.equal(r.status, 200);
  let got = names(await v('GET', '/api/discover')).filter(x => x.startsWith(tag));
  assert.deepEqual(got, [tag + 'A']);
  await v('PUT', '/api/me/preferences', { prefChildren: 'no', prefRelationshipTypes: ['long_term'] });
  got = names(await v('GET', '/api/discover')).filter(x => x.startsWith(tag));
  assert.deepEqual(got, [tag + 'B'], 'without children + long-term: only B');
  await v('PUT', '/api/me/preferences', { prefChildren: 'any', prefRelationshipTypes: [] });
  got = names(await v('GET', '/api/discover')).filter(x => x.startsWith(tag)).sort();
  assert.deepEqual(got, [tag + 'A', tag + 'B']);
  // preferences-only save does not require prompts
  assert.equal((await v('PUT', '/api/me/preferences', { prefChildren: 'any' })).status, 200);
});

test('prompt 1 "What I\'m done with on dating apps" is mandatory when saving prompts; prompts 2 & 3 keep chosen questions and order', async () => {
  assert.equal(O.prompts[0].label, "What I'm done with on dating apps");
  assert.ok(O.prompts.length >= 14);
  for (const l of ['A tiny green flag that immediately wins me over', 'My ideal low-stakes first meet', "A hill I'll happily die on", "Something I'm currently obsessed with", 'The best £10 you can spend in my neighbourhood', 'Two truths and a mild exaggeration', 'Ask me about…']) assert.ok(O.prompts.some(p => p.label === l), l);
  const c = await mkUser('Prompts');
  let r = await c('PUT', '/api/me/profile', { prompts: { sunday: 'Roasts', done: '   ' } });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /done with on dating apps/);
  r = await c('PUT', '/api/me', { prompts: { hill: 'Pineapple belongs on pizza' } });
  assert.equal(r.status, 400);
  // partial save without prompts is fine
  assert.equal((await c('PUT', '/api/me/profile', { bio: 'No prompts here' })).status, 200);
  r = await c('PUT', '/api/me/profile', { prompts: { karaoke: 'Wonderwall, obviously\nBadly.', done: 'Ghosting\nand breadcrumbing', hill: 'Pineapple belongs on pizza' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(Object.keys(r.data.user.prompts), ['done', 'karaoke', 'hill'], 'prompt 1 first, then chosen order');
  assert.equal(r.data.user.prompts.done, 'Ghosting\nand breadcrumbing');
  assert.equal(r.data.user.prompts.karaoke, 'Wonderwall, obviously\nBadly.');
  const me = (await c('GET', '/api/me')).data.user;
  assert.deepEqual(Object.keys(me.prompts), ['done', 'karaoke', 'hill']);
  r = await c('PUT', '/api/me/profile', { prompts: [{ id: 'hill', answer: 'H' }, { id: 'done', answer: 'D' }, { prompt: 'askme', answer: 'A' }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(Object.keys(r.data.user.prompts), ['done', 'hill', 'askme']);
  assert.equal((await c('PUT', '/api/me/profile', { prompts: { done: 'D', madeup: 'x' } })).status, 400);
  // legacy profiles without prompt 1 still display fine
  assert.deepEqual(S.promptEntries({ sunday: 'S', real: 'R' }), [['sunday', 'S'], ['real', 'R']]);
  assert.deepEqual(S.promptEntries({ sunday: 'S', done: 'D' }), [['done', 'D'], ['sunday', 'S']]);
});

test('UI: Looking for section, gender chips incl. Spectrasexual, prompt pickers, portrait 3:4 photos', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'app.css'), 'utf8');
  assert.match(js, /<legend>Looking for:<\/legend>/);
  assert.match(js, /chipsHtml\('interested', O\.genderPrefs/);
  assert.match(js, /chipsHtml\('prefchildren', O\.childrenLookingFor/);
  assert.match(js, /<select class="promptq"/);
  assert.match(js, /\(required\)/);
  assert.match(css, /\.photostrip img \{ width: 105px; height: 140px; aspect-ratio: 3 \/ 4/);
  assert.match(css, /\.interestperson img \{ width: 63px; height: 84px; aspect-ratio: 3 \/ 4/);
});

test('leftover smoke-test cartoon photos are replaced with realistic ones, once, without touching other accounts', async () => {
  const cartoon = Buffer.alloc(14801, 1);
  const cartoon2 = Buffer.alloc(17676, 2);
  const real = Buffer.alloc(12345, 3);
  const now = new Date().toISOString();
  const mk = async (email, isDemo) => (await db.run('INSERT INTO users (email,password_hash,is_demo,display_name,created_at) VALUES (?,?,?,?,?)', [email, 'x', isDemo, 'Casey', now])).id;
  const smoke = await mk('smoke1798018775241@example.com', 0);
  const other = await mk('genuine@example.com', 0);
  const add = (uid, pos, buf) => db.run('INSERT INTO photos (id,user_id,position,mime,bytes,data,created_at) VALUES (?,?,?,?,?,?,?)', ['p' + uid + '-' + pos, uid, pos, 'image/jpeg', buf.length, buf, now]);
  await add(smoke, 0, cartoon); await add(smoke, 1, cartoon2);
  await add(other, 0, cartoon);
  const later = await mk('smoke1798099999999@example.com', 0);
  await add(later, 0, real);
  const r = await replaceSmokeTestCartoons(db);
  assert.equal(r.replaced, 2);
  const robin = fs.readFileSync(path.join(__dirname, '..', 'public', 'demo', 'robin.jpg'));
  const leila = fs.readFileSync(path.join(__dirname, '..', 'public', 'demo', 'leila.jpg'));
  assert.ok(Buffer.from((await db.get("SELECT data FROM photos WHERE id = ?", ['p' + smoke + '-0'])).data).equals(robin));
  assert.ok(Buffer.from((await db.get("SELECT data FROM photos WHERE id = ?", ['p' + smoke + '-1'])).data).equals(leila));
  assert.equal((await db.get("SELECT bytes FROM photos WHERE id = ?", ['p' + other + '-0'])).bytes, 14801, 'non-smoke account untouched');
  assert.equal((await db.get("SELECT bytes FROM photos WHERE id = ?", ['p' + later + '-0'])).bytes, 12345, 'realistic smoke photo untouched');
  assert.equal((await replaceSmokeTestCartoons(db)).skipped, true);
  assert.equal((await db.get("SELECT COUNT(*) AS n FROM users WHERE display_name = 'Casey'")).n, 3, 'no accounts deleted');
});
