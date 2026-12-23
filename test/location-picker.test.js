// Location search checker (GET /api/geocode) and saving a picked place's coordinates.
process.env.NODE_ENV = 'test';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { seed } = require('../src/seed');
const { createGeocoder } = require('../src/geocode');
const P = require('../public/places.js');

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
  const email = tag.toLowerCase() + '-geo-' + Date.now() + '-' + (n++) + '@example.com';
  const r = await c('POST', '/api/auth/signup', { email, password: PW, displayName: tag });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const p = await c('PUT', '/api/me/profile', Object.assign({ birthdate: '1993-03-03', gender: 'woman', city: 'London' }, profile));
  assert.equal(p.status, 200, JSON.stringify(p.data));
  const fd = new FormData(); fd.append('photos', new Blob([JPG], { type: 'image/jpeg' }), 'p.jpg');
  assert.equal((await c('POST', '/api/me/photos', fd)).status, 201);
  assert.equal((await c('PUT', '/api/me/preferences', { ageMin: 18, ageMax: 99, maxDistanceKm: 0, interestedIn: ['everyone'] })).status, 200);
  c.id = r.data.user.id;
  return c;
}

test('GET /api/geocode requires login', async () => {
  const anon = client();
  assert.equal((await anon('GET', '/api/geocode?q=Greenwich')).status, 401);
  assert.equal((await anon('GET', '/api/geocode/reverse?lat=51.48&lng=-0.01')).status, 401);
});

test('GET /api/geocode?q=Greenwich returns disambiguated Greenwich, London and Greenwich, New York', async () => {
  const c = await mkUser('Geo');
  const r = await c('GET', '/api/geocode?q=Greenwich');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const labels = r.data.results.map(x => x.label);
  const lon = r.data.results.find(x => x.label === 'Greenwich, London, United Kingdom');
  const ny = r.data.results.find(x => x.label === 'Greenwich, New York, United States');
  const village = r.data.results.find(x => x.label === 'Greenwich Village, New York, United States');
  assert.ok(lon, 'London result: ' + labels.join(' | '));
  assert.ok(ny, 'New York result: ' + labels.join(' | '));
  assert.ok(village, 'Greenwich Village result: ' + labels.join(' | '));
  assert.deepEqual([lon.lat, lon.lng, lon.shortName], [51.4826, -0.0077, 'Greenwich, London']);
  assert.deepEqual([ny.lat, ny.lng, ny.shortName], [43.0906, -73.4987, 'Greenwich, New York']);
  assert.deepEqual([village.lat, village.lng], [40.7336, -74.0027]);
  for (const x of r.data.results) {
    assert.deepEqual(Object.keys(x).sort(), ['country', 'label', 'lat', 'lng', 'shortName']);
    assert.doesNotMatch(x.label, /\b\d{1,5}\s+\w+\s+(street|st|road|rd|avenue|ave)\b/i, 'no street addresses');
    assert.doesNotMatch(x.label, /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/, 'no postcodes');
  }
  assert.equal((await c('GET', '/api/geocode?q=G')).status, 400);
});

test('OpenStreetMap results are cleaned to neighbourhood level and merged with built-in disambiguations', async () => {
  const osm = [
    { lat: '51.4820845', lon: '-0.0045417', addresstype: 'town', name: 'Greenwich', address: { town: 'Greenwich', city: 'Greater London', state: 'England', postcode: 'SE10 9HF', country: 'United Kingdom', country_code: 'gb' } },
    { lat: '40.7351234', lon: '-74.0031234', addresstype: 'house', name: '', address: { house_number: '12', road: 'Bedford Avenue', neighbourhood: 'Williamsburg Test Quarter', city: 'New York', state: 'New York', country: 'United States', country_code: 'us' } },
  ];
  let calls = 0;
  const g = createGeocoder({ offline: false, fetchImpl: async (url, init) => { calls++; assert.match(init.headers['User-Agent'], /^FumbleDatingApp\/1\.0/); return { ok: true, json: async () => osm }; } });
  g.clearCache();
  const r = await g.search('Greenwich');
  assert.equal(r.source, 'osm');
  const labels = r.results.map(x => x.label);
  assert.ok(labels.includes('Greenwich, London, United Kingdom'), labels.join(' | '));
  assert.ok(labels.includes('Greenwich, New York, United States'), labels.join(' | '));
  const v = P.fromNominatim(osm[1]);
  assert.ok(v && v.lat === 40.735 && v.lng === -74.003, 'house result lifted to neighbourhood and rounded: ' + JSON.stringify(v));
  assert.ok(!labels.some(l => /Christopher|Bedford|SE10/.test(l)));
  assert.equal(P.fromNominatim(osm[0]).label, 'Greenwich, London, United Kingdom');
  const again = await g.search('greenwich ');
  assert.equal(again.cached, true);
  assert.equal(calls, 1, 'cached lookups do not call OpenStreetMap again');
  // Upstream failure -> built-in list.
  const bad = createGeocoder({ offline: false, fetchImpl: async () => { throw new Error('timeout'); } });
  bad.clearCache();
  const f = await bad.search('Greenwich');
  assert.equal(f.source, 'builtin');
  assert.ok(f.results.some(x => x.label === 'Greenwich, New York, United States'));
});

test('reverse lookup labels a map pin with the nearest built-in place', async () => {
  const c = await mkUser('Rev');
  const r = await c('GET', '/api/geocode/reverse?lat=43.09&lng=-73.50');
  assert.equal(r.status, 200);
  assert.equal(r.data.place.shortName, 'Greenwich, New York');
  assert.equal((await c('GET', '/api/geocode/reverse?lat=abc&lng=1')).status, 400);
  assert.equal(P.nearestLocal(51.48, -0.01).shortName, 'Greenwich, London');
});

test('saving a picked location keeps its coordinates, and Discover distances follow the chosen Greenwich', async () => {
  const londoner = await mkUser('LonPerson', { city: 'Greenwich, London', lat: 51.4826, lng: -0.0077 });
  const yorker = await mkUser('YorkPerson', { city: 'Greenwich, New York', lat: 43.0906, lng: -73.4987 });
  const viewer = await mkUser('Viewer', { city: 'Greenwich, New York', lat: 43.0906, lng: -73.4987 });
  const row = async c => db.get('SELECT city, lat, lng FROM users WHERE id = ?', [c.id]);
  assert.deepEqual(await row(yorker), { city: 'Greenwich, New York', lat: 43.091, lng: -73.499 });
  const meY = (await yorker('GET', '/api/me')).data.user;
  assert.equal(meY.lat, 43.091);

  const distTo = async (viewer, other) => {
    const d = (await viewer('GET', '/api/discover')).data.candidates.find(x => x.id === other.id);
    assert.ok(d, 'candidate visible');
    return d.distanceKm;
  };
  const dNY = await distTo(viewer, yorker), dLon = await distTo(viewer, londoner);
  assert.ok(dNY < 5, 'same Greenwich, New York: ' + dNY);
  assert.ok(dLon > 5000, 'Greenwich, London is far from Greenwich, New York: ' + dLon);

  // Switch to Greenwich, London: now the Londoner is near and the New Yorker far.
  assert.equal((await viewer('PUT', '/api/me/profile', { city: 'Greenwich, London', lat: 51.4826, lng: -0.0077 })).status, 200);
  assert.ok(await distTo(viewer, londoner) < 5);
  assert.ok(await distTo(viewer, yorker) > 5000);

  // Saving the same text again without coordinates (e.g. editing the bio) keeps the picked place.
  assert.equal((await viewer('PUT', '/api/me/profile', { city: 'Greenwich, London', bio: 'Hello' })).status, 200);
  assert.deepEqual(await row(viewer), { city: 'Greenwich, London', lat: 51.483, lng: -0.008 });
  // Typing a different location without picking resets to the typed-location lookup.
  assert.equal((await viewer('PUT', '/api/me/profile', { city: 'Tokyo' })).status, 200);
  assert.deepEqual(await row(viewer), { city: 'Tokyo', lat: 35.6762, lng: 139.6503 });
  // Bad coordinates are rejected.
  assert.equal((await viewer('PUT', '/api/me/profile', { city: 'Tokyo', lat: 123, lng: 0 })).status, 400);
  assert.equal((await viewer('PUT', '/api/me/profile', { city: 'Tokyo', lat: 'x', lng: 0 })).status, 400);
});

test('other people never see your coordinates', async () => {
  const a = await mkUser('PrivA', { city: 'Greenwich, New York', lat: 43.0906, lng: -73.4987 });
  const b = await mkUser('PrivB');
  const seen = (await b('GET', '/api/discover')).data.candidates.find(x => x.id === a.id);
  assert.ok(seen);
  assert.equal(seen.lat, undefined);
  assert.equal(seen.lng, undefined);
});
