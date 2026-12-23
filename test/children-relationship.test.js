// Children + relationship types (incl. ethical non-monogamy): profile fields, dating preferences and Discover filters.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { seed, refreshDemoTraits } = require('../src/seed');
const S = require('../public/shared.js');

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
async function mkUser(tag, profile = {}) {
  const c = client();
  const r = await c('POST', '/api/auth/signup', { email: tag + '-' + Date.now() + '-' + (n++) + '@example.com', password: PW, displayName: tag });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const p = await c('PUT', '/api/me/profile', Object.assign({ birthdate: '1993-03-03', gender: 'woman', city: 'London' }, profile));
  assert.equal(p.status, 200, JSON.stringify(p.data));
  const fd = new FormData(); fd.append('photos', new Blob([JPG], { type: 'image/jpeg' }), 'p.jpg');
  assert.equal((await c('POST', '/api/me/photos', fd)).status, 201);
  c.id = r.data.user.id;
  return c;
}
const names = r => r.data.candidates.map(c => c.displayName);

test('migration adds the four columns with safe defaults (idempotent on re-open)', async () => {
  const cols = await db.all('PRAGMA table_info(users)');
  const by = Object.fromEntries(cols.map(c => [c.name, c]));
  assert.equal(by.has_children.dflt_value, "''");
  assert.equal(by.pref_children.dflt_value, "'any'");
  assert.equal(by.relationship_types.dflt_value, "'[]'");
  assert.equal(by.pref_relationship_types.dflt_value, "'[]'");
  const { migrate } = require('../src/db');
  await migrate(db);
  assert.equal((await db.all('PRAGMA table_info(users)')).filter(c => /children|relationship_types/.test(c.name)).length, 4);
});

test('new accounts start unset / any / empty; /api/me returns the new fields', async () => {
  const c = await mkUser('fresh');
  const me = (await c('GET', '/api/me')).data.user;
  assert.equal(me.hasChildren, '');
  assert.deepEqual(me.relationshipTypes, []);
  assert.equal(me.prefChildren, 'any');
  assert.deepEqual(me.prefRelationshipTypes, []);
});

test('saving and reading hasChildren + relationshipTypes (incl. enm) via PUT /api/me/profile, login payload and PUT /api/me', async () => {
  const c = await mkUser('save');
  let r = await c('PUT', '/api/me/profile', { hasChildren: 'yes', relationshipTypes: ['enm', 'long_term', 'enm'] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.user.hasChildren, 'yes');
  assert.deepEqual(r.data.user.relationshipTypes, ['enm', 'long_term']);
  r = await c('PUT', '/api/me', { hasChildren: 'no', relationshipTypes: ['polyamory', 'enm', 'open'] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.user.hasChildren, 'no');
  assert.deepEqual(r.data.user.relationshipTypes, ['polyamory', 'enm', 'open']);
  // snake_case is accepted too
  r = await c('PUT', '/api/me/profile', { has_children: 'yes' });
  assert.equal(r.data.user.hasChildren, 'yes');
  // clearing
  r = await c('PUT', '/api/me/profile', { hasChildren: '', relationshipTypes: [] });
  assert.equal(r.data.user.hasChildren, '');
  assert.deepEqual(r.data.user.relationshipTypes, []);
});

test('saving and reading prefChildren + prefRelationshipTypes via preferences and PUT /api/me', async () => {
  const c = await mkUser('prefsave');
  let r = await c('PUT', '/api/me/preferences', { prefChildren: 'no', prefRelationshipTypes: ['enm'] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.prefChildren, 'no');
  assert.deepEqual(r.data.prefRelationshipTypes, ['enm']);
  r = await c('GET', '/api/me/preferences');
  assert.equal(r.data.prefChildren, 'no');
  assert.deepEqual(r.data.prefRelationshipTypes, ['enm']);
  // existing prefs untouched
  assert.deepEqual(r.data.prefs.interestedIn, ['everyone']);
  r = await c('PUT', '/api/me', { prefChildren: 'yes', prefRelationshipTypes: ['long_term', 'polyamory'], ageMin: 25, ageMax: 45 });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.prefChildren, 'yes');
  assert.deepEqual(r.data.user.prefRelationshipTypes, ['long_term', 'polyamory']);
  assert.equal(r.data.user.prefs.ageMin, 25);
  const me = (await c('GET', '/api/me')).data.user;
  assert.equal(me.prefChildren, 'yes');
  r = await c('PUT', '/api/me/preferences', { prefChildren: 'any', prefRelationshipTypes: [] });
  assert.equal(r.data.prefChildren, 'any');
  assert.deepEqual(r.data.prefRelationshipTypes, []);
});

test('invalid values are rejected with 400 and nothing is saved', async () => {
  const c = await mkUser('invalid');
  await c('PUT', '/api/me/profile', { hasChildren: 'yes', relationshipTypes: ['enm'] });
  for (const bad of [{ hasChildren: 'maybe' }, { hasChildren: true }, { hasChildren: 1 }, { relationshipTypes: 'enm' }, { relationshipTypes: ['marriage'] }, { relationshipTypes: [3] }, { relationshipTypes: {} }]) {
    const r = await c('PUT', '/api/me/profile', bad);
    assert.equal(r.status, 400, JSON.stringify(bad) + ' -> ' + JSON.stringify(r.data));
    assert.ok(r.data.error);
  }
  for (const bad of [{ prefChildren: 'sometimes' }, { prefChildren: ['no'] }, { prefRelationshipTypes: 'enm' }, { prefRelationshipTypes: ['hookups'] }]) {
    const r = await c('PUT', '/api/me/preferences', bad);
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.equal((await c('PUT', '/api/me', bad)).status, 400, 'PUT /api/me ' + JSON.stringify(bad));
  }
  const me = (await c('GET', '/api/me')).data.user;
  assert.equal(me.hasChildren, 'yes');
  assert.deepEqual(me.relationshipTypes, ['enm']);
  assert.equal(me.prefChildren, 'any');
});

test('Discover cards show children + relationship types but never private preference filters', async () => {
  const viewer = await mkUser('viewerpub', { gender: 'man' });
  const other = await mkUser('CardPerson', { hasChildren: 'yes', relationshipTypes: ['enm', 'open'] });
  await other('PUT', '/api/me/preferences', { prefChildren: 'no', prefRelationshipTypes: ['polyamory'] });
  const r = await viewer('GET', '/api/discover');
  const card = r.data.candidates.find(c => c.displayName === 'CardPerson');
  assert.ok(card, 'candidate visible: ' + names(r).join(', '));
  assert.equal(card.hasChildren, 'yes');
  assert.deepEqual(card.relationshipTypes, ['enm', 'open']);
  for (const k of ['prefChildren', 'prefRelationshipTypes', 'pref_children', 'pref_relationship_types', 'email']) assert.equal(card[k], undefined, k + ' leaked');
});

test('Discover children filter: any = all, no = hide parents, yes = only parents', async () => {
  const tag = 'kid' + Date.now();
  const viewer = await mkUser('KidViewer' + tag, { gender: 'man' });
  await mkUser(tag + 'Parent', { hasChildren: 'yes' });
  await mkUser(tag + 'NoKids', { hasChildren: 'no' });
  await mkUser(tag + 'Unknown', {});
  const mine = r => names(r).filter(x => x.startsWith(tag)).sort();
  let r = await viewer('GET', '/api/discover');
  assert.deepEqual(mine(r), [tag + 'NoKids', tag + 'Parent', tag + 'Unknown']);
  await viewer('PUT', '/api/me/preferences', { prefChildren: 'no' });
  r = await viewer('GET', '/api/discover');
  assert.deepEqual(mine(r), [tag + 'NoKids', tag + 'Unknown']);
  await viewer('PUT', '/api/me/preferences', { prefChildren: 'yes' });
  r = await viewer('GET', '/api/discover');
  assert.deepEqual(mine(r), [tag + 'Parent']);
  await viewer('PUT', '/api/me/preferences', { prefChildren: 'any' });
  r = await viewer('GET', '/api/discover');
  assert.deepEqual(mine(r), [tag + 'NoKids', tag + 'Parent', tag + 'Unknown']);
});

test('Discover relationship-type filter: empty = all, single, multi overlap, ethical non-monogamy', async () => {
  const tag = 'rel' + Date.now();
  const viewer = await mkUser('RelViewer' + tag, { gender: 'man' });
  await mkUser(tag + 'Enm', { relationshipTypes: ['enm', 'polyamory'] });
  await mkUser(tag + 'Long', { relationshipTypes: ['long_term'] });
  await mkUser(tag + 'OpenLong', { relationshipTypes: ['open', 'long_term'] });
  await mkUser(tag + 'Unset', {});
  const mine = r => names(r).filter(x => x.startsWith(tag)).sort();
  const all = [tag + 'Enm', tag + 'Long', tag + 'OpenLong', tag + 'Unset'].sort();
  assert.deepEqual(mine(await viewer('GET', '/api/discover')), all);
  await viewer('PUT', '/api/me/preferences', { prefRelationshipTypes: ['enm'] });
  assert.deepEqual(mine(await viewer('GET', '/api/discover')), [tag + 'Enm']);
  await viewer('PUT', '/api/me/preferences', { prefRelationshipTypes: ['enm', 'open'] });
  assert.deepEqual(mine(await viewer('GET', '/api/discover')), [tag + 'Enm', tag + 'OpenLong'].sort());
  await viewer('PUT', '/api/me/preferences', { prefRelationshipTypes: ['long_term'] });
  assert.deepEqual(mine(await viewer('GET', '/api/discover')), [tag + 'Long', tag + 'OpenLong'].sort());
  // combined with children filter
  await viewer('PUT', '/api/me/preferences', { prefRelationshipTypes: [] });
  assert.deepEqual(mine(await viewer('GET', '/api/discover')), all);
});

test('demo profiles have varied children + relationship types, including ethical non-monogamy', async () => {
  const rows = await db.all("SELECT demo_key, has_children, relationship_types FROM users WHERE is_demo = 1");
  assert.ok(rows.length >= 10);
  assert.ok(rows.some(r => r.has_children === 'yes'));
  assert.ok(rows.some(r => r.has_children === 'no'));
  assert.ok(rows.filter(r => JSON.parse(r.relationship_types).includes('enm')).length >= 3);
});

test('refreshDemoTraits fills older demo rows but leaves real users and edited demo rows alone', async () => {
  const d = await openDb({ file: ':memory:' });
  await seed(d);
  await d.run("UPDATE users SET has_children = '', relationship_types = '[]' WHERE is_demo = 1");
  await d.run("UPDATE users SET relationship_types = '[\"friends_first\"]' WHERE demo_key = 'maya'");
  const real = await d.run("INSERT INTO users (email,password_hash,display_name,created_at) VALUES ('real@example.com','x','Real',?)", [new Date().toISOString()]);
  const updated = await refreshDemoTraits(d);
  assert.ok(updated >= 10);
  const maya = await d.get("SELECT relationship_types FROM users WHERE demo_key = 'maya'");
  assert.deepEqual(JSON.parse(maya.relationship_types), ['friends_first']);
  const sam = await d.get("SELECT relationship_types FROM users WHERE demo_key = 'sam'");
  assert.ok(JSON.parse(sam.relationship_types).includes('enm'));
  const ru = await d.get('SELECT has_children, relationship_types, pref_children FROM users WHERE id = ?', [real.id]);
  assert.deepEqual([ru.has_children, ru.relationship_types, ru.pref_children], ['', '[]', 'any']);
  await d.close();
});

test('shared rules used by the static preview match the spec', () => {
  assert.equal(S.matchesExtras({ pref_children: 'no' }, { has_children: 'yes' }), false);
  assert.equal(S.matchesExtras({ pref_children: 'no' }, { has_children: '' }), true);
  assert.equal(S.matchesExtras({ pref_children: 'yes' }, { has_children: 'no' }), false);
  assert.equal(S.matchesExtras({ pref_children: 'yes' }, { has_children: 'yes' }), true);
  assert.equal(S.matchesExtras({ pref_relationship_types: '[]' }, { relationship_types: '[]' }), true);
  assert.equal(S.matchesExtras({ pref_relationship_types: ['enm'] }, { relationship_types: ['open', 'enm'] }), true);
  assert.equal(S.matchesExtras({ pref_relationship_types: ['enm'] }, { relationship_types: ['open'] }), false);
  assert.equal(S.matchesExtras({ pref_relationship_types: ['enm', 'open'] }, { relationship_types: ['open'] }), true);
});


test('partial prefChildren update preserves other preferences and filters Discover across all 3 modes', async () => {
  const tag = 'chsec' + Date.now();
  const viewer = await mkUser('ChSecViewer' + tag, { gender: 'man' });
  await mkUser(tag + 'WithKids', { hasChildren: 'yes', relationshipTypes: ['long_term'] });
  await mkUser(tag + 'WithoutKids', { hasChildren: 'no', relationshipTypes: ['long_term'] });
  await viewer('PUT', '/api/me/preferences', { ageMin: 22, ageMax: 48, maxDistanceKm: 0, prefRelationshipTypes: ['long_term'], prefChildren: 'any' });
  const mine = r => names(r).filter(x => x.startsWith(tag)).sort();
  assert.deepEqual(mine(await viewer('GET', '/api/discover')), [tag + 'WithKids', tag + 'WithoutKids']);

  // Partial update to 'no' (People without children) keeps age/relationship prefs intact
  let r = await viewer('PUT', '/api/me/preferences', { prefChildren: 'no' });
  assert.equal(r.status, 200);
  assert.equal(r.data.prefChildren, 'no');
  assert.equal(r.data.prefs.ageMin, 22);
  assert.equal(r.data.prefs.ageMax, 48);
  assert.deepEqual(r.data.prefRelationshipTypes, ['long_term']);
  assert.deepEqual(mine(await viewer('GET', '/api/discover')), [tag + 'WithoutKids']);

  // Partial update to 'yes' (People with children)
  r = await viewer('PUT', '/api/me/preferences', { prefChildren: 'yes' });
  assert.equal(r.status, 200);
  assert.equal(r.data.prefChildren, 'yes');
  assert.deepEqual(mine(await viewer('GET', '/api/discover')), [tag + 'WithKids']);

  // Back to 'any' (Everyone)
  r = await viewer('PUT', '/api/me/preferences', { prefChildren: 'any' });
  assert.equal(r.status, 200);
  assert.equal(r.data.prefChildren, 'any');
  assert.deepEqual(mine(await viewer('GET', '/api/discover')), [tag + 'WithKids', tag + 'WithoutKids']);
});

test('UI has a dedicated "Children — who you want to see" section separate from own status', () => {
  const fs = require('fs');
  const path = require('path');
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
  const O = require('../public/options.js');
  assert.deepEqual(O.childrenPrefs.map(x => x.id), ['any', 'no', 'yes']);
  assert.equal(O.childrenPrefs[0].label, 'Everyone');
  assert.equal(O.childrenPrefs[1].label, 'People without children');
  assert.equal(O.childrenPrefs[2].label, 'People with children');
  assert.match(js, /Do you have children\?/);
  assert.match(js, /Children — who you want to see/);
  assert.match(js, /discover-children-btn/);
  assert.match(js, /discover-children-modal/);
});
