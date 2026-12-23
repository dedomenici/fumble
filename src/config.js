// Server + brand configuration. Brand strings live in ONE place: public/brand.json
// (the browser reads the same file), so renaming the app later is a one-file edit.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Minimal .env loader (no dependency). Existing environment variables win.
function loadEnv(file = path.join(__dirname, '..', '.env')) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
loadEnv();

const brand = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'brand.json'), 'utf8'));

// Site-access gate password: SITE_PASSWORD env overrides the default.
const sitePassword = process.env.SITE_PASSWORD || 'intentionality';

module.exports = {
  brand,
  port: Number(process.env.PORT) || 3000,
  dbFile: process.env.DB_FILE || path.join(__dirname, '..', 'data', 'fumble.sqlite'),
  tursoUrl: process.env.TURSO_DATABASE_URL || '',
  tursoToken: process.env.TURSO_AUTH_TOKEN || '',
  // Comma-separated origins allowed to call the API from another site (the GitHub Pages preview).
  corsOrigins: (process.env.CORS_ORIGINS || 'https://dedomenici.github.io').split(',').map(s => s.trim()).filter(Boolean),
  autoSeed: process.env.AUTO_SEED !== 'false',
  sitePassword,
  // Signs the gate cookie; changing the password invalidates existing gate cookies.
  gateSecret: process.env.GATE_SECRET || '',
  gateToken: crypto.createHmac('sha256', process.env.GATE_SECRET || 'fumble-gate').update('gate:' + sitePassword).digest('hex'),
  sessionDays: 90,
  maxPhotos: 5,
  maxPhotoBytes: 3 * 1024 * 1024,
  isProd: process.env.NODE_ENV === 'production',
  // Requests allowed per window (see src/ratelimit.js). Override with RATE_LIMIT_<NAME> env vars if needed.
  rateLimits: {
    gate: Number(process.env.RATE_LIMIT_GATE) || 20,        // per IP / 15 min (site password attempts)
    login: Number(process.env.RATE_LIMIT_LOGIN) || 20,      // per IP / 15 min
    signup: Number(process.env.RATE_LIMIT_SIGNUP) || 15,    // per IP / hour
    photos: Number(process.env.RATE_LIMIT_PHOTOS) || 40,    // per user / 15 min
    messages: Number(process.env.RATE_LIMIT_MESSAGES) || 40, // per user / minute
    writes: Number(process.env.RATE_LIMIT_WRITES) || 120,   // per user / minute (swipes)
  },
};
