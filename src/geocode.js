// Location search checker: turns a typed place ("Greenwich") into disambiguated places
// ("Greenwich, London, United Kingdom", "Greenwich, New York, United States", ...).
// Asks OpenStreetMap Nominatim, and falls back to the built-in list in public/places.js
// in tests, when Nominatim is slow or unavailable, or returns nothing.
const P = require('../public/places.js');

const NOMINATIM = 'https://nominatim.openstreetmap.org';
const USER_AGENT = 'FumbleDatingApp/1.0 (https://fumble-itoa.onrender.com)';
const TIMEOUT_MS = 4000;
const TTL_MS = 20 * 60e3;
const MAX_CACHE = 500;

const cache = new Map(); // key -> { at, value }
function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > TTL_MS) { cache.delete(key); return null; }
  // refresh recency (Map keeps insertion order)
  cache.delete(key); cache.set(key, hit);
  return hit.value;
}
function cacheSet(key, value) {
  cache.delete(key);
  cache.set(key, { at: Date.now(), value });
  while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
}

// Be polite to Nominatim: at most one upstream request per second, app-wide.
let chain = Promise.resolve();
let lastCall = 0;
function polite(fn) {
  const run = chain.then(async () => {
    const wait = Math.max(0, lastCall + 1000 - Date.now());
    if (wait) await new Promise(r => setTimeout(r, wait));
    try { return await fn(); } finally { lastCall = Date.now(); }
  });
  chain = run.catch(() => {});
  return run;
}

async function getJson(url, fetchImpl) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await polite(() => (fetchImpl || fetch)(url, { signal: ctl.signal, headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } }));
    if (!res.ok) throw new Error('Nominatim HTTP ' + res.status);
    return await res.json();
  } finally { clearTimeout(t); }
}

function createGeocoder(opts = {}) {
  // Tests never call the internet; GEOCODER=offline forces the built-in list; opts.offline / opts.fetchImpl override.
  const offline = opts.offline !== undefined ? !!opts.offline
    : (process.env.NODE_ENV === 'test' || process.env.GEOCODER === 'offline') && !opts.fetchImpl;

  async function search(q) {
    const query = String(q || '').trim().slice(0, 100);
    const key = 's:' + P.normPlace(query);
    const cached = cacheGet(key);
    if (cached) return Object.assign({}, cached, { cached: true });
    const local = P.searchLocal(query, 8);
    let results = local, source = 'builtin';
    if (!offline) {
      try {
        const url = NOMINATIM + '/search?format=jsonv2&addressdetails=1&limit=8&accept-language=en&q=' + encodeURIComponent(query);
        const data = await getJson(url, opts.fetchImpl);
        const osm = (Array.isArray(data) ? data : []).map(P.fromNominatim).filter(Boolean)
          .sort((a, b) => a._rank - b._rank);
        if (osm.length) {
          // Built-in exact-name matches (e.g. both Greenwiches) lead, then OpenStreetMap results.
          const nq = P.normPlace(query).split(' ')[0];
          const exact = local.filter(r => P.normPlace(r.shortName.split(',')[0]) === nq || P.normPlace(r.shortName).startsWith(nq));
          results = P.mergeResults(exact, [...osm, ...local], 8);
          source = 'osm';
        }
      } catch (e) { /* fall back to the built-in list */ }
    }
    const value = { results, source };
    cacheSet(key, value);
    return Object.assign({}, value, { cached: false });
  }

  async function reverse(lat, lng) {
    const key = 'r:' + lat.toFixed(3) + ',' + lng.toFixed(3);
    const cached = cacheGet(key);
    if (cached) return Object.assign({}, cached, { cached: true });
    const near = P.nearestLocal(lat, lng);
    let place = near && near.distanceKm <= 40 ? near : null, source = 'builtin';
    if (!offline) {
      try {
        const url = NOMINATIM + '/reverse?format=jsonv2&addressdetails=1&zoom=14&accept-language=en&lat=' + lat + '&lon=' + lng;
        const data = await getJson(url, opts.fetchImpl);
        const p = P.fromNominatim(Object.assign({}, data, { lat, lon: lng }));
        if (p) { place = { label: p.label, shortName: p.shortName, lat: p.lat, lng: p.lng, country: p.country }; source = 'osm'; }
      } catch (e) { /* built-in nearest place */ }
    }
    const value = { place, source };
    cacheSet(key, value);
    return Object.assign({}, value, { cached: false });
  }

  return { search, reverse, offline, clearCache: () => cache.clear() };
}

module.exports = { createGeocoder, USER_AGENT };
