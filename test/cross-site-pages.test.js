// Cross-site GitHub Pages (https://dedomenici.github.io) CORS, Bearer auth (no cookies),
// profile & chat photo loading, host-aware liveApiBase resolution, and cold-start wake-up retries.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { seed } = require('../src/seed');

const PAGES_ORIGIN = 'https://dedomenici.github.io';
const EVIL_ORIGIN = 'https://evil.example';
const PW = 'Purple-Kettle-42';
const JPG = fs.readFileSync(path.join(__dirname, '..', 'public', 'demo', 'ben.jpg'));
const JPG_URL = 'data:image/jpeg;base64,' + JPG.toString('base64');

let server, base, db;
let gatedServer, gatedBase, gatedDb;

before(async () => {
  db = await openDb({ file: ':memory:' });
  await seed(db);
  server = createApp(db, { log: false, rateLimits: { signup: 1000, login: 1000, writes: 1000, photos: 1000, messages: 1000, matchSearch: 1000 }, chatPhotoPurgeMs: 0 }).listen(0);
  await new Promise(r => server.once('listening', r));
  base = 'http://127.0.0.1:' + server.address().port;

  gatedDb = await openDb({ file: ':memory:' });
  await seed(gatedDb);
  gatedServer = createApp(gatedDb, { log: false, sitePassword: 'secret-gate-pw', rateLimits: { gate: 1000, signup: 1000, photos: 1000 } }).listen(0);
  await new Promise(r => gatedServer.once('listening', r));
  gatedBase = 'http://127.0.0.1:' + gatedServer.address().port;
});

after(() => { server.close(); gatedServer.close(); });

// Pure cross-site Bearer client (never stores or sends cookies — mirrors iPhone Safari ITP).
function bearerClient(origin = PAGES_ORIGIN, targetBase = base) {
  let token = null;
  let gateToken = null;
  const call = async (method, p, body, { raw = false, formData = false } = {}) => {
    const headers = { Origin: origin };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (gateToken) headers['X-Site-Gate'] = gateToken;
    let payload;
    if (formData) {
      payload = body;
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(targetBase + p, { method, headers, body: payload });
    if (raw) return { status: res.status, headers: res.headers, buf: Buffer.from(await res.arrayBuffer()) };
    return { status: res.status, headers: res.headers, data: await res.json().catch(() => ({})) };
  };
  call.setToken = t => { token = t; };
  call.setGate = g => { gateToken = g; };
  call.getToken = () => token;
  return call;
}

test('CORS preflight & config headers allow https://dedomenici.github.io and reject evil origins', async () => {
  const pre = await fetch(base + '/api/me/profile', {
    method: 'OPTIONS',
    headers: {
      Origin: PAGES_ORIGIN,
      'Access-Control-Request-Method': 'PUT',
      'Access-Control-Request-Headers': 'Authorization, Content-Type, X-Site-Gate',
    },
  });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), PAGES_ORIGIN);
  assert.equal(pre.headers.get('access-control-allow-credentials'), 'true');
  assert.match(pre.headers.get('access-control-allow-headers') || '', /Authorization/i);
  assert.match(pre.headers.get('access-control-allow-headers') || '', /X-Site-Gate/i);
  assert.equal(pre.headers.get('access-control-max-age'), '600');

  const cfg = await fetch(base + '/api/config', { headers: { Origin: PAGES_ORIGIN } });
  assert.equal(cfg.status, 200);
  assert.equal(cfg.headers.get('access-control-allow-origin'), PAGES_ORIGIN);
  assert.equal(cfg.headers.get('access-control-allow-credentials'), 'true');

  const evil = await fetch(base + '/api/config', { headers: { Origin: EVIL_ORIGIN } });
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
});

test('Full cross-site Bearer-only flow (auth, profile, photos, swipes, matches, search, chat photo, logout)', async () => {
  const alice = bearerClient(PAGES_ORIGIN);
  const bob = bearerClient(PAGES_ORIGIN);
  const suf = Date.now();

  // Signup returns Bearer token + CORS headers
  const sa = await alice('POST', '/api/auth/signup', { email: 'alice-' + suf + '@example.com', password: PW, displayName: 'Alice Pages' });
  assert.equal(sa.status, 201);
  assert.equal(sa.headers.get('access-control-allow-origin'), PAGES_ORIGIN);
  assert.ok(sa.data.token, 'signup returns Bearer token');
  alice.setToken(sa.data.token);

  const sb = await bob('POST', '/api/auth/signup', { email: 'bob-' + suf + '@example.com', password: PW, displayName: 'Bob Pages' });
  assert.equal(sb.status, 201);
  bob.setToken(sb.data.token);

  // Profile & preferences updates over Bearer + Origin: https://dedomenici.github.io (no cookies!)
  const pa = await alice('PUT', '/api/me/profile', { displayName: 'Alice Pages', birthdate: '1993-04-10', gender: 'woman', city: 'London', bio: 'Cross-site test bio' });
  assert.equal(pa.status, 200);
  assert.equal(pa.data.user.displayName, 'Alice Pages');

  const pb = await bob('PUT', '/api/me/profile', { displayName: 'Bob Pages', birthdate: '1992-08-15', gender: 'man', city: 'London', bio: 'Loves coffee' });
  assert.equal(pb.status, 200);

  assert.equal((await alice('PUT', '/api/me/preferences', { interestedIn: ['everyone'], ageMin: 18, ageMax: 99 })).status, 200);
  assert.equal((await bob('PUT', '/api/me/preferences', { interestedIn: ['everyone'], ageMin: 18, ageMax: 99 })).status, 200);

  // Profile photo upload + cross-origin <img> fetch (no cookies, no Authorization header on <img>)
  const fda = new FormData();
  fda.append('photos', new Blob([JPG], { type: 'image/jpeg' }), 'alice.jpg');
  const upa = await alice('POST', '/api/me/photos', fda, { formData: true });
  assert.equal(upa.status, 201, JSON.stringify(upa.data));
  assert.ok(upa.data.photos[0].url.startsWith('/api/photos/'));

  const fdb = new FormData();
  fdb.append('photos', new Blob([JPG], { type: 'image/jpeg' }), 'bob.jpg');
  assert.equal((await bob('POST', '/api/me/photos', fdb, { formData: true })).status, 201);

  const photoImg = await fetch(base + upa.data.photos[0].url);
  assert.equal(photoImg.status, 200);
  assert.equal(photoImg.headers.get('cross-origin-resource-policy'), 'cross-origin');
  assert.equal(photoImg.headers.get('content-type'), 'image/jpeg');

  // Discover, swipe, match
  const disc = await alice('GET', '/api/discover');
  assert.equal(disc.status, 200);
  assert.ok(disc.data.candidates.some(p => p.id === sb.data.user.id));

  assert.equal((await alice('POST', '/api/swipe', { userId: sb.data.user.id, direction: 'like' })).status, 200);
  const matchRes = await bob('POST', '/api/swipe', { userId: sa.data.user.id, direction: 'like' });
  assert.equal(matchRes.status, 200);
  assert.equal(matchRes.data.matched, true);
  const matchId = matchRes.data.match.id;

  // Matches list + disappearing chat photo (inline data URL, works cross-site without cookies!)
  const sendPhoto = await alice('POST', '/api/matches/' + matchId + '/messages', { body: 'Look at this croissant', image: JPG_URL });
  assert.equal(sendPhoto.status, 201, JSON.stringify(sendPhoto.data));

  const msgs = await bob('GET', '/api/matches/' + matchId + '/messages?after=0');
  assert.equal(msgs.status, 200);
  assert.equal(msgs.data.messages.length, 1);
  assert.match(msgs.data.messages[0].image_data, /^data:image\/jpeg;base64,/);

  // Matches search over Bearer + Origin: https://dedomenici.github.io
  const srch = await bob('GET', '/api/matches/search?q=croissant');
  assert.equal(srch.status, 200);
  assert.equal(srch.data.matches.length, 1);
  assert.equal(srch.data.matches[0].id, matchId);

  // CSRF rejects evil origin even with valid Bearer token
  const evilPut = await fetch(base + '/api/me/profile', {
    method: 'PUT',
    headers: { Origin: EVIL_ORIGIN, Authorization: 'Bearer ' + alice.getToken(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: 'Evil' }),
  });
  assert.equal(evilPut.status, 403);

  // Logout over Bearer retires the session cleanly
  const out = await alice('POST', '/api/auth/logout');
  assert.equal(out.status, 200);
  const afterLogout = await alice('GET', '/api/me');
  assert.equal(afterLogout.status, 401);
});

test('Gated backend serves cross-site profile photos via ?g= token for <img> tags', async () => {
  const c = bearerClient(PAGES_ORIGIN, gatedBase);
  const un = await c('POST', '/api/gate', { password: 'secret-gate-pw' });
  assert.equal(un.status, 200);
  assert.ok(un.data.gateToken);
  c.setGate(un.data.gateToken);

  const su = await c('POST', '/api/auth/signup', { email: 'gated-' + Date.now() + '@example.com', password: PW, displayName: 'Gated' });
  assert.equal(su.status, 201);
  c.setToken(su.data.token);

  const fd = new FormData();
  fd.append('photos', new Blob([JPG], { type: 'image/jpeg' }), 'g.jpg');
  const up = await c('POST', '/api/me/photos', fd, { formData: true });
  assert.equal(up.status, 201);
  const photoPath = up.data.photos[0].url;

  // Without gate token -> 401; with ?g= query param (as fixPhotos appends) -> 200 + CORP: cross-origin
  assert.equal((await fetch(gatedBase + photoPath)).status, 401);
  const okImg = await fetch(gatedBase + photoPath + '&g=' + encodeURIComponent(un.data.gateToken));
  assert.equal(okImg.status, 200);
  assert.equal(okImg.headers.get('cross-origin-resource-policy'), 'cross-origin');
});

test('brand.json & api.js host-aware resolution + cold-start wake-up retry', async () => {
  const brand = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'brand.json'), 'utf8'));
  assert.equal(brand.liveApiBase, 'https://fumble-itoa.onrender.com');
  assert.equal(brand.apiBase, '');

  const apiCode = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'api.js'), 'utf8');
  const events = [];
  const store = new Map();
  let healthCalls = 0;

  const sandbox = {
    window: {
      FUMBLE_BRAND: brand,
      FumbleLocal: { init: async () => {} },
      dispatchEvent(ev) { events.push(ev); },
    },
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    Event: class Event { constructor(type) { this.type = type; } },
    location: { href: 'https://dedomenici.github.io/fumble/', origin: 'https://dedomenici.github.io', hostname: 'dedomenici.github.io', protocol: 'https:', search: '' },
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    URL,
    URLSearchParams,
    AbortController,
    setTimeout,
    clearTimeout,
    fetch: async (u) => {
      if (u === 'https://fumble-itoa.onrender.com/api/health') {
        healthCalls++;
        if (healthCalls < 3) return { ok: false, status: 503, json: async () => ({}) };
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      throw new Error('Unexpected fetch: ' + u);
    },
  };
  vm.runInNewContext(apiCode, sandbox);

  const resolve = (...a) => ({ ...sandbox.window.FumbleResolveTarget(...a) });
  assert.deepEqual(
    resolve(brand, { hostname: 'dedomenici.github.io', origin: 'https://dedomenici.github.io', protocol: 'https:' }, ''),
    { kind: 'remote', base: 'https://fumble-itoa.onrender.com' }
  );
  assert.deepEqual(
    resolve(brand, { hostname: 'fumble-itoa.onrender.com', origin: 'https://fumble-itoa.onrender.com', protocol: 'https:' }, ''),
    { kind: 'same-origin', base: '' }
  );
  assert.deepEqual(
    resolve(brand, { hostname: 'localhost', origin: 'http://localhost:3000', protocol: 'http:' }, ''),
    { kind: 'local-probe', base: '' }
  );
  assert.deepEqual(
    resolve(brand, { hostname: '127.0.0.1', origin: 'http://127.0.0.1:4173', protocol: 'http:' }, ''),
    { kind: 'local-probe', base: '' }
  );
  assert.deepEqual(
    resolve(brand, { hostname: '127.0.0.1', origin: 'http://127.0.0.1:4173', protocol: 'http:' }, 'https://fumble-itoa.onrender.com/'),
    { kind: 'remote', base: 'https://fumble-itoa.onrender.com' }
  );

  // Cold-start retry: 2x 503 then 200 -> wakes up cleanly, emits waking:true then waking:false, stays live!
  const cli = await sandbox.window.FumbleConnect();
  assert.equal(cli.mode, 'live');
  assert.equal(cli.base, 'https://fumble-itoa.onrender.com');
  assert.equal(cli.crossSite, true);
  assert.equal(healthCalls, 3);
  const wakeEvents = events.filter(e => e.type === 'fumble:wakeup').map(e => e.detail);
  assert.equal(wakeEvents[0].waking, true);
  assert.equal(wakeEvents[wakeEvents.length - 1].waking, false);
});
