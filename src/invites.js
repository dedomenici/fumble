// Invite codes and admin bootstrap (founder code).
const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I, easy to read out
const now = () => new Date().toISOString();

function newInviteCode() {
  const bytes = crypto.randomBytes(10);
  let s = '';
  for (let i = 0; i < 10; i++) s += ALPHABET[bytes[i] % ALPHABET.length];
  return s.slice(0, 5) + '-' + s.slice(5);
}

// Codes are compared case-insensitively and ignoring spaces / dashes.
function normaliseCode(code) {
  return String(typeof code === 'string' ? code : '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 64);
}

async function uniqueCode(db) {
  for (let i = 0; i < 20; i++) {
    const code = newInviteCode();
    if (!(await db.get('SELECT id FROM invites WHERE code = ?', [normaliseCode(code)]))) return code;
  }
  throw new Error('Could not generate a unique invite code');
}

async function findInvite(db, code) {
  const n = normaliseCode(code);
  if (!n) return null;
  return db.get('SELECT * FROM invites WHERE code = ?', [n]);
}

const inviteUsable = inv => !!inv && !inv.used_at && !inv.revoked_at;

// Founder code: lets the first admin create their account on an invite-only site.
//  - FOUNDER_INVITE_CODE set: that code is stored as the founder invite (unless it was already used).
//  - otherwise, while no admin exists and no usable founder invite exists, generate one and log it.
async function ensureFounderInvite(db, { founderInviteCode = '', log = true } = {}) {
  const founder = await db.get('SELECT * FROM invites WHERE is_founder = 1 ORDER BY id DESC LIMIT 1');
  if (founderInviteCode) {
    const n = normaliseCode(founderInviteCode);
    if (n.length < 6) { if (log) console.warn('FOUNDER_INVITE_CODE is too short (min 6 letters/digits); ignoring it.'); }
    else {
      const existing = await db.get('SELECT * FROM invites WHERE code = ?', [n]);
      if (existing && existing.is_founder) return existing;
      if (existing) { if (log) console.warn('FOUNDER_INVITE_CODE clashes with an existing invite code; ignoring it.'); }
      else {
        if (founder && !founder.used_at) await db.run('UPDATE invites SET revoked_at = ? WHERE id = ?', [now(), founder.id]);
        const display = String(founderInviteCode).trim().slice(0, 64);
        await db.run('INSERT INTO invites (code, is_founder, created_at) VALUES (?, 1, ?)', [n, now()]);
        await db.run("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('founder_invite_display', ?)", [display]);
        return db.get('SELECT * FROM invites WHERE code = ?', [n]);
      }
    }
  }
  if (founder && inviteUsable(founder)) {
    const admin = await db.get('SELECT id FROM users WHERE is_admin = 1 LIMIT 1');
    if (!admin && log) {
      const d = await db.get("SELECT value FROM app_meta WHERE key = 'founder_invite_display'");
      console.log('No admin account yet. Founder invite code (sign up with it to become admin): ' + ((d && d.value) || founder.code));
    }
    return founder;
  }
  const admin = await db.get('SELECT id FROM users WHERE is_admin = 1 LIMIT 1');
  if (admin) return null;
  const code = await uniqueCode(db);
  await db.run('INSERT INTO invites (code, is_founder, created_at) VALUES (?, 1, ?)', [normaliseCode(code), now()]);
  await db.run("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('founder_invite_display', ?)", [code]);
  if (log) console.log('No admin account yet. Founder invite code (sign up with it to become admin): ' + code);
  return db.get('SELECT * FROM invites WHERE code = ?', [normaliseCode(code)]);
}

// Promote configured admin emails (ADMIN_EMAIL) at startup, so existing accounts become admins too.
async function promoteAdmins(db, adminEmails = []) {
  for (const email of adminEmails) await db.run('UPDATE users SET is_admin = 1 WHERE email = ?', [email]);
}

module.exports = { newInviteCode, normaliseCode, uniqueCode, findInvite, inviteUsable, ensureFounderInvite, promoteAdmins };
