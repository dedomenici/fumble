const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { openDb, migrate } = require('../src/db');
const { createApp } = require('../src/app');
const { seed, refreshDemoLifestyle } = require('../src/seed');

let db, server, base;
const PW = 'Purple-Kettle-42';
let seq = 0;
const JPG = fs.readFileSync(path.join(__dirname, '..', 'public', 'demo', 'robin.jpg'));

function client() {
  let cookie = '';
  return async function req(method, url, body) {
    const headers = cookie ? { Cookie: cookie } : {};
    let payload;
    if (body instanceof FormData) { payload = body; }
    else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const r = await fetch(base + url, { method, headers, body: payload });
    const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
    for (const c of sc) {
      const m = /^fumble_session=([^;]+)/.exec(c);
      if (m) cookie = m[1] ? 'fumble_session=' + m[1] : '';
    }
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data };
  };
}

async function mkUser(tag, profile = {}, emailOverride) {
  const c = client();
  const email = emailOverride || (tag + '-' + Date.now() + '-' + (seq++) + '@example.com');
  const r = await c('POST', '/api/auth/signup', { email, password: PW, displayName: tag });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const p = await c('PUT', '/api/me/profile', Object.assign({ birthdate: '1993-04-04', gender: 'woman', city: 'London' }, profile));
  assert.equal(p.status, 200, JSON.stringify(p.data));
  const fd = new FormData(); fd.append('photos', new Blob([JPG], { type: 'image/jpeg' }), 'p.jpg');
  assert.equal((await c('POST', '/api/me/photos', fd)).status, 201);
  c.id = r.data.user.id;
  return c;
}

before(async () => {
  db = await openDb({ file: ':memory:', tursoUrl: '' });
  await seed(db);
  const app = createApp(db, { sitePassword: '', isProd: false, requireInvite: false, adminEmails: ['mod@example.com'] });
  server = http.createServer(app);
  await new Promise(res => server.listen(0, '127.0.0.1', res));
  base = 'http://127.0.0.1:' + server.address().port;
});

after(async () => {
  await new Promise(res => server.close(res));
  await db.close();
});

test('migration adds lifestyle, political_views, violent_sexual_offence and preference columns idempotently', async () => {
  const cols = await db.all('PRAGMA table_info(users)');
  const names = new Set(cols.map(c => c.name));
  for (const col of ['smokes', 'drinks', 'drugs', 'religious', 'political_views', 'violent_sexual_offence', 'pref_smokes', 'pref_drinks', 'pref_drugs', 'pref_religious', 'pref_politics']) {
    assert.ok(names.has(col), 'missing column ' + col);
  }
  await migrate(db);
  const cols2 = await db.all('PRAGMA table_info(users)');
  assert.equal(cols2.length, cols.length);
});

test('saving smokes, drinks, drugs, religious, politicalViews and violentSexualOffence on PUT /api/me/profile returns them on GET /api/me and Discover', async () => {
  const tag = 'life' + Date.now();
  const alice = await mkUser(tag + 'Alice', {
    smokes: 'yes',
    drinks: 'no',
    drugs: 'yes',
    religious: 'no',
    politicalViews: 'anarchist',
    violentSexualOffence: 'yes',
  });
  const me = (await alice('GET', '/api/me')).data.user;
  assert.equal(me.smokes, 'yes');
  assert.equal(me.drinks, 'no');
  assert.equal(me.drugs, 'yes');
  assert.equal(me.religious, 'no');
  assert.equal(me.politicalViews, 'anarchist');
  assert.equal(me.violentSexualOffence, 'yes');

  // Prefer not to say accepted on lifestyle/political views
  const p2 = await alice('PUT', '/api/me/profile', { smokes: 'prefer_not', politicalViews: 'prefer_not' });
  assert.equal(p2.status, 200);
  assert.equal(p2.data.user.smokes, 'prefer_not');
  assert.equal(p2.data.user.politicalViews, 'prefer_not');

  // Restore values and check visibility on Discover
  await alice('PUT', '/api/me/profile', { smokes: 'yes', politicalViews: 'anarchist' });
  const bob = await mkUser(tag + 'Bob');
  const disc = await bob('GET', '/api/discover');
  const found = disc.data.candidates.find(c => c.displayName === tag + 'Alice');
  assert.ok(found, 'Alice should appear in Discover');
  assert.equal(found.smokes, 'yes');
  assert.equal(found.drinks, 'no');
  assert.equal(found.drugs, 'yes');
  assert.equal(found.religious, 'no');
  assert.equal(found.politicalViews, 'anarchist');
  assert.equal(found.violentSexualOffence, 'yes');

  // Invalid values rejected
  assert.equal((await alice('PUT', '/api/me/profile', { smokes: 'maybe' })).status, 400);
  assert.equal((await alice('PUT', '/api/me/profile', { drugs: 'sometimes' })).status, 400);
  assert.equal((await alice('PUT', '/api/me/profile', { politicalViews: 'monarchist' })).status, 400);
  assert.equal((await alice('PUT', '/api/me/profile', { violentSexualOffence: 'maybe' })).status, 400);
});

test('Discover filters accurately for prefChildren, prefSmokes, prefDrinks, prefDrugs, prefReligious and prefPolitics', async () => {
  const tag = 'flt' + Date.now() + '_';
  const viewer = await mkUser(tag + 'Viewer');
  await mkUser(tag + 'SmokerAnarchist', { hasChildren: 'yes', smokes: 'yes', drinks: 'yes', drugs: 'yes', religious: 'no', politicalViews: 'anarchist' });
  await mkUser(tag + 'SoberRight', { hasChildren: 'no', smokes: 'no', drinks: 'no', drugs: 'no', religious: 'yes', politicalViews: 'right' });
  await mkUser(tag + 'LeftCentre', { hasChildren: 'no', smokes: 'no', drinks: 'yes', drugs: 'no', religious: 'no', politicalViews: 'left' });

  const mine = async () => (await viewer('GET', '/api/discover')).data.candidates
    .map(c => c.displayName)
    .filter(n => n.startsWith(tag))
    .sort();

  // Default: everyone
  assert.deepEqual(await mine(), [tag + 'LeftCentre', tag + 'SmokerAnarchist', tag + 'SoberRight']);

  // prefSmokes = 'no' excludes smokers; 'yes' shows only smokers
  assert.equal((await viewer('PUT', '/api/me/preferences', { prefSmokes: 'no' })).status, 200);
  assert.deepEqual(await mine(), [tag + 'LeftCentre', tag + 'SoberRight']);
  assert.equal((await viewer('PUT', '/api/me/preferences', { prefSmokes: 'yes' })).status, 200);
  assert.deepEqual(await mine(), [tag + 'SmokerAnarchist']);

  // prefDrinks = 'no' excludes drinkers
  assert.equal((await viewer('PUT', '/api/me/preferences', { prefSmokes: 'any', prefDrinks: 'no' })).status, 200);
  assert.deepEqual(await mine(), [tag + 'SoberRight']);

  // prefDrugs = 'yes' shows only drug users; 'no' excludes them
  assert.equal((await viewer('PUT', '/api/me/preferences', { prefDrinks: 'any', prefDrugs: 'yes' })).status, 200);
  assert.deepEqual(await mine(), [tag + 'SmokerAnarchist']);
  assert.equal((await viewer('PUT', '/api/me/preferences', { prefDrugs: 'no' })).status, 200);
  assert.deepEqual(await mine(), [tag + 'LeftCentre', tag + 'SoberRight']);

  // prefReligious = 'yes' shows only religious; 'no' excludes religious
  assert.equal((await viewer('PUT', '/api/me/preferences', { prefDrugs: 'any', prefReligious: 'yes' })).status, 200);
  assert.deepEqual(await mine(), [tag + 'SoberRight']);
  assert.equal((await viewer('PUT', '/api/me/preferences', { prefReligious: 'no' })).status, 200);
  assert.deepEqual(await mine(), [tag + 'LeftCentre', tag + 'SmokerAnarchist']);

  // prefPolitics: single string ('anarchist'), multi-select array (['left', 'anarchist']), and 'any' (don't care)
  let r = await viewer('PUT', '/api/me/preferences', { prefReligious: 'any', prefPolitics: 'anarchist' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.prefPolitics, ['anarchist']);
  assert.deepEqual(await mine(), [tag + 'SmokerAnarchist']);

  r = await viewer('PUT', '/api/me/preferences', { prefPolitics: ['left', 'anarchist'] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.prefPolitics, ['left', 'anarchist']);
  assert.deepEqual(await mine(), [tag + 'LeftCentre', tag + 'SmokerAnarchist']);

  r = await viewer('PUT', '/api/me/preferences', { prefPolitics: 'any' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.prefPolitics, []);
  assert.deepEqual(await mine(), [tag + 'LeftCentre', tag + 'SmokerAnarchist', tag + 'SoberRight']);

  // Invalid preference values rejected
  assert.equal((await viewer('PUT', '/api/me/preferences', { prefDrugs: 'always' })).status, 400);
  assert.equal((await viewer('PUT', '/api/me/preferences', { prefPolitics: ['pirate'] })).status, 400);
});

test('seeded demo profiles have varied lifestyle/political values, offence=no, and refreshDemoLifestyle never touches real users', async () => {
  const demos = await db.all('SELECT demo_key, smokes, drinks, drugs, religious, political_views, violent_sexual_offence FROM users WHERE is_demo = 1');
  assert.equal(demos.length, 34);
  const polSet = new Set(demos.map(d => d.political_views));
  assert.ok(polSet.has('left') && polSet.has('centre') && polSet.has('right') && polSet.has('anarchist'), 'all political views represented');
  assert.ok(demos.some(d => d.smokes === 'yes') && demos.some(d => d.smokes === 'no'));
  assert.ok(demos.some(d => d.drinks === 'yes') && demos.some(d => d.drinks === 'no'));
  assert.ok(demos.some(d => d.drugs === 'yes') && demos.some(d => d.drugs === 'no'));
  assert.ok(demos.some(d => d.religious === 'yes') && demos.some(d => d.religious === 'no'));
  assert.ok(demos.every(d => d.violent_sexual_offence === 'no'));

  // Blank one demo row and one real user; refreshDemoLifestyle backfills only the demo row
  await db.run("UPDATE users SET drugs = '', political_views = '' WHERE is_demo = 1 AND demo_key = 'sam'");
  const real = await mkUser('realUnset', { drugs: '', politicalViews: '' });
  const changed = await refreshDemoLifestyle(db);
  assert.ok(changed >= 2);
  const sam = await db.get("SELECT drugs, political_views FROM users WHERE demo_key = 'sam'");
  assert.equal(sam.drugs, 'yes');
  assert.equal(sam.political_views, 'anarchist');
  const realRow = await db.get('SELECT drugs, political_views FROM users WHERE id = ?', [real.id]);
  assert.equal(realRow.drugs, '');
  assert.equal(realRow.political_views, '');
});

test('admin users endpoint exposes violentSexualOffence disclosure for Mod tab', async () => {
  const mod = await mkUser('ModUser', {}, 'mod@example.com');
  const disclosed = await mkUser('DisclosedUser', { violentSexualOffence: 'yes' });
  const r = await mod('GET', '/api/admin/users?q=DisclosedUser');
  assert.equal(r.status, 200);
  const u = r.data.users.find(x => x.id === disclosed.id);
  assert.ok(u);
  assert.equal(u.violentSexualOffence, 'yes');
});

test('UI separates Bio (About you) and Seeking (Looking for) into dedicated bottom tabs with all lifestyle, political and safety controls', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'app.css'), 'utf8');
  // Bottom nav has separate Bio (profile) and Seeking (prefs) tabs
  assert.match(js, /item\('profile',[^\n]+?'Bio'\)/);
  assert.match(js, /item\('prefs',[^\n]+?'Seeking'\)/);
  assert.match(js, /class="nav' \+ \(me && me\.isAdmin \? ' nav-admin' : ' nav-5'\)/);
  // Bio (renderProfile) has About you and no duplicate Looking for block
  const profileFn = js.slice(js.indexOf('async function renderProfile'), js.indexOf('function showPendingPreviews'));
  assert.match(profileFn, /id="profile-about-you"/);
  assert.doesNotMatch(profileFn, /id="profile-looking-for"/);
  // Seeking (renderPrefs) has Seeking heading and Looking for section
  const prefsFn = js.slice(js.indexOf('async function renderPrefs'), js.indexOf('// ---------- invites'));
  assert.match(prefsFn, /<h2 class="section-title">Seeking<\/h2>/);
  assert.match(prefsFn, /id="profile-looking-for"/);
  // All lifestyle, political and safety controls exist
  assert.match(js, /Do they have children\?/);
  assert.match(js, /Do they smoke\?/);
  assert.match(js, /Do they drink\?/);
  assert.match(js, /Do they use drugs\?/);
  assert.match(js, /Are they religious\?/);
  assert.match(js, /Political views/);
  assert.match(js, /Have you ever been convicted of a violent or sexual offence\?/);
  // Photo caption input matches Crop button font size (11px)
  assert.match(css, /\.ph \.cropbtn\s*\{[^}]*font-size:\s*11px/);
  assert.match(css, /\.phcap \.phcapinput\s*\{[^}]*font-size:\s*11px/);
});
