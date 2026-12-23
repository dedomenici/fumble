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

// Optional site-access gate. Off unless SITE_PASSWORD is set to a non-empty value.
const sitePassword = String(process.env.SITE_PASSWORD || '').trim();

module.exports = {
  brand,
  port: Number(process.env.PORT) || 3000,
  dbFile: process.env.DB_FILE || path.join(__dirname, '..', 'data', 'fumble.sqlite'),
  tursoUrl: process.env.TURSO_DATABASE_URL || '',
  tursoToken: process.env.TURSO_AUTH_TOKEN || '',
  // Comma-separated origins allowed to call the API from another site (the GitHub Pages preview).
  corsOrigins: (process.env.CORS_ORIGINS || 'https://dedomenici.github.io').split(',').map(s => s.trim()).filter(Boolean),
  // Demo profiles: seeded on first start in dev/tests, but NOT on production startup unless AUTO_SEED=true.
  // In production an admin can seed or clear them from the Mod tab (Debug & Demo Mode).
  autoSeed: process.env.AUTO_SEED === 'true' ? true : process.env.AUTO_SEED === 'false' ? false : process.env.NODE_ENV !== 'production',
  sitePassword,
  // Signs the gate cookie; changing the password invalidates existing gate cookies.
  gateSecret: process.env.GATE_SECRET || '',
  gateToken: crypto.createHmac('sha256', process.env.GATE_SECRET || 'fumble-gate').update('gate:' + sitePassword).digest('hex'),
  siteGateEnabled: !!sitePassword,
  // Invite-only sign-up. Off by default (open sign-up); set REQUIRE_INVITE=true to require an invite code.
  requireInvite: process.env.REQUIRE_INVITE === 'true',
  defaultInviteQuota: Number.isFinite(Number(process.env.DEFAULT_INVITE_QUOTA)) && process.env.DEFAULT_INVITE_QUOTA !== undefined && process.env.DEFAULT_INVITE_QUOTA !== '' ? Math.max(0, Math.floor(Number(process.env.DEFAULT_INVITE_QUOTA))) : 5,
  // Comma-separated emails that become admins on sign-up / login (case-insensitive) and may sign up without an invite.
  adminEmails: String(process.env.ADMIN_EMAIL || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
  // One-time founder code: whoever signs up with it becomes an admin.
  founderInviteCode: String(process.env.FOUNDER_INVITE_CODE || '').trim(),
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
    invites: Number(process.env.RATE_LIMIT_INVITES) || 20,  // per user / hour (creating invite codes)
    modMessages: Number(process.env.RATE_LIMIT_MOD_MESSAGES) || 20, // per user / minute (mod thread replies)
    admin: Number(process.env.RATE_LIMIT_ADMIN) || 60,      // per admin / minute (admin writes)
  },
};
