// Seeds demo profiles (realistic-looking generated portraits of fictional people) so the app can be tried straight away.
//  - Robin is the demo login (demo@fumble.app / fumble123).
//  - Maya and Jonah have already liked Robin, so liking them back is an instant match.
//  - Priya and Sam are already matched with Robin and have chat messages.
//  - New sign-ups get the same treatment: Maya + Jonah like them, Priya is pre-matched with a hello.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { hashPassword } = require('./auth');
const { locate } = require('../public/shared.js');
const { DEMO_PASSWORD, VIEWER, PROFILES, PHOTO_CAPTIONS } = require('./seed-data');
const demoCaption = (key, position) => ((PHOTO_CAPTIONS || {})[key] || [])[position] || '';

const DEMO_DIR = path.join(__dirname, '..', 'public', 'demo');
const now = () => new Date().toISOString();

async function addPhoto(db, userId, file, position, caption = '') {
  const data = fs.readFileSync(path.join(DEMO_DIR, file));
  await db.run('INSERT INTO photos (id,user_id,position,mime,bytes,data,created_at,caption) VALUES (?,?,?,?,?,?,?,?)',
    [crypto.randomUUID(), userId, position, 'image/jpeg', data.length, data, now(), caption]);
}

// Give seeded demo photos their photo comments while the comment is still empty (never touches real accounts,
// and never overwrites a comment a demo profile has since been given).
async function refreshDemoCaptions(db) {
  let updated = 0;
  for (const [key, caps] of Object.entries(PHOTO_CAPTIONS || {})) {
    for (let i = 0; i < caps.length; i++) {
      const r = await db.run(
        "UPDATE photos SET caption = ? WHERE position = ? AND (caption IS NULL OR caption = '') AND user_id IN (SELECT id FROM users WHERE " + DEMO_WHERE + " AND demo_key = ?)",
        [caps[i], i, key]);
      updated += r.changes || 0;
    }
  }
  return updated;
}

async function insertProfile(db, p, email, passwordHash) {
  const ll = (typeof p.lat === 'number' && typeof p.lng === 'number') ? [p.lat, p.lng] : (locate(p.city) || [null, null]);
  const r = await db.run(
    `INSERT INTO users (email,password_hash,is_demo,demo_key,display_name,birthdate,gender,city,lat,lng,bio,prompts,prefs,has_children,relationship_types,interests,created_at)
     VALUES (?,?,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [email, passwordHash, p.key, p.name, p.birthdate, p.gender, p.city, ll[0], ll[1], p.bio || '',
     JSON.stringify(p.prompts || {}), JSON.stringify(p.prefs || {}), p.hasChildren || '', JSON.stringify(p.relationshipTypes || []), JSON.stringify(p.interests || []), now()]);
  if (p.sexualOrientation) await db.run('UPDATE users SET sexual_orientation = ? WHERE id = ?', [p.sexualOrientation, r.id]);
  await db.run(
    'UPDATE users SET smokes = ?, drinks = ?, drugs = ?, religious = ?, political_views = ?, violent_sexual_offence = ? WHERE id = ?',
    [p.smokes || '', p.drinks || '', p.drugs || '', p.religious || '', p.politicalViews || '', p.violentSexualOffence || 'no', r.id]
  );
  await addPhoto(db, r.id, p.key + '.jpg', 0, demoCaption(p.key, 0));
  if (fs.existsSync(path.join(DEMO_DIR, p.key + '-2.jpg'))) await addPhoto(db, r.id, p.key + '-2.jpg', 1, demoCaption(p.key, 1));
  return r.id;
}

async function like(db, from, to) {
  await db.run('INSERT OR REPLACE INTO swipes (from_id,to_id,direction,created_at) VALUES (?,?,?,?)', [from, to, 'like', now()]);
}

async function match(db, a, b) {
  const [x, y] = a < b ? [a, b] : [b, a];
  await like(db, a, b); await like(db, b, a);
  const ex = await db.get('SELECT id FROM matches WHERE user_a = ? AND user_b = ?', [x, y]);
  if (ex) return ex.id;
  return (await db.run('INSERT INTO matches (user_a,user_b,created_at) VALUES (?,?,?)', [x, y, now()])).id;
}

async function seed(db, { force = false } = {}) {
  const existing = await db.get('SELECT COUNT(*) AS n FROM users WHERE is_demo = 1');
  if (existing.n > 0 && !force) return { seeded: false };
  if (force) {
    const ids = (await db.all('SELECT id FROM users WHERE is_demo = 1')).map(r => r.id);
    for (const id of ids) {
      await db.run('DELETE FROM messages WHERE match_id IN (SELECT id FROM matches WHERE user_a = ? OR user_b = ?)', [id, id]);
      await db.run('DELETE FROM matches WHERE user_a = ? OR user_b = ?', [id, id]);
      await db.run('DELETE FROM swipes WHERE from_id = ? OR to_id = ?', [id, id]);
      await db.run('DELETE FROM photos WHERE user_id = ?', [id]);
      await db.run('DELETE FROM sessions WHERE user_id = ?', [id]);
      await db.run('DELETE FROM users WHERE id = ?', [id]);
    }
  }
  const hash = await hashPassword(DEMO_PASSWORD);
  const viewerId = await insertProfile(db, VIEWER, VIEWER.email, hash);
  for (const p of PROFILES) {
    const id = await insertProfile(db, p, p.key + '@demo.fumble.app', hash);
    if (p.likesViewer) await like(db, id, viewerId);
    if (p.matched) {
      const mid = await match(db, viewerId, id);
      for (const [who, body] of p.chat || []) {
        await db.run('INSERT INTO messages (match_id,sender_id,body,created_at) VALUES (?,?,?,?)', [mid, who === 'me' ? viewerId : id, body, now()]);
      }
    }
  }
  return { seeded: true, count: PROFILES.length + 1, demoEmail: VIEWER.email, demoPassword: DEMO_PASSWORD };
}

// Demo profiles seeded before children / relationship types existed still have the defaults.
// Fill those in from the seed data (only where still unset, so anything changed later is kept).
async function refreshDemoTraits(db) {
  let updated = 0;
  for (const p of [VIEWER, ...PROFILES]) {
    if (!p.hasChildren && !(p.relationshipTypes || []).length) continue;
    const r = await db.run(
      "UPDATE users SET has_children = ?, relationship_types = ? WHERE is_demo = 1 AND demo_key = ? AND has_children = '' AND relationship_types = '[]'",
      [p.hasChildren || '', JSON.stringify(p.relationshipTypes || []), p.key]);
    updated += r.changes || 0;
  }
  return updated;
}

// Demo profiles seeded before interests existed still have an empty list.
// Fill those in from the seed data, only while still empty, and only for seeded demo accounts.
async function refreshDemoInterests(db) {
  let updated = 0;
  for (const p of [VIEWER, ...PROFILES]) {
    if (!(p.interests || []).length) continue;
    const r = await db.run(
      "UPDATE users SET interests = ? WHERE " + DEMO_WHERE + " AND demo_key = ? AND (interests IS NULL OR interests = '' OR interests = '[]')",
      [JSON.stringify(p.interests), p.key]);
    updated += r.changes || 0;
  }
  return updated;
}

// Demo profiles seeded before sexual orientation existed still have it empty.
// Fill it in from the seed data, only while still empty, and only for seeded demo accounts.
async function refreshDemoOrientations(db) {
  let updated = 0;
  for (const p of [VIEWER, ...PROFILES]) {
    if (!p.sexualOrientation) continue;
    const r = await db.run(
      "UPDATE users SET sexual_orientation = ? WHERE " + DEMO_WHERE + " AND demo_key = ? AND (sexual_orientation IS NULL OR sexual_orientation = '')",
      [p.sexualOrientation, p.key]);
    updated += r.changes || 0;
  }
  return updated;
}

// Demo profiles seeded before lifestyle / political / safety fields existed still have them empty.
// Backfill only where still unset, and only for seeded demo accounts (never touches real users).
async function refreshDemoLifestyle(db) {
  let updated = 0;
  for (const p of [VIEWER, ...PROFILES]) {
    for (const [col, val] of [
      ['smokes', p.smokes || ''],
      ['drinks', p.drinks || ''],
      ['drugs', p.drugs || ''],
      ['religious', p.religious || ''],
      ['political_views', p.politicalViews || ''],
      ['violent_sexual_offence', p.violentSexualOffence || 'no'],
    ]) {
      if (!val) continue;
      const r = await db.run(
        `UPDATE users SET ${col} = ? WHERE ` + DEMO_WHERE + ` AND demo_key = ? AND (${col} IS NULL OR ${col} = '')`,
        [val, p.key]);
      updated += r.changes || 0;
    }
  }
  return updated;
}

async function seedIfEmpty(db) { const r = await seed(db); await refreshDemoTraits(db); await refreshDemoInterests(db); return r; }

// Seeded demo accounts only: flagged is_demo AND on the reserved demo domains
// (demo login demo@fumble.app, profiles <key>@demo.fumble.app). Real accounts never match.
const DEMO_WHERE = "is_demo = 1 AND (lower(email) LIKE '%@fumble.app' OR lower(email) LIKE '%@demo.fumble.app')";

async function demoStatus(db) {
  const demoUsers = (await db.get('SELECT COUNT(*) AS n FROM users WHERE ' + DEMO_WHERE)).n;
  const viewer = await db.get('SELECT id FROM users WHERE ' + DEMO_WHERE + ' AND email = ?', [VIEWER.email]);
  return { demoUsers, demoLoginAvailable: !!viewer };
}

// Removes ONLY seeded demo accounts and everything that hangs off them. Real accounts are never touched.
async function clearDemo(db) {
  const ids = (await db.all('SELECT id FROM users WHERE ' + DEMO_WHERE)).map(r => Number(r.id));
  if (!ids.length) return { removed: 0 };
  const stmts = [];
  for (const id of ids) {
    stmts.push(
      ['DELETE FROM messages WHERE match_id IN (SELECT id FROM matches WHERE user_a = ? OR user_b = ?)', [id, id]],
      ['DELETE FROM matches WHERE user_a = ? OR user_b = ?', [id, id]],
      ['DELETE FROM swipes WHERE from_id = ? OR to_id = ?', [id, id]],
      ['DELETE FROM photos WHERE user_id = ?', [id]],
      ['DELETE FROM sessions WHERE user_id = ?', [id]],
      ['DELETE FROM blocks WHERE blocker_id = ? OR blocked_id = ?', [id, id]],
      ['DELETE FROM mod_messages WHERE user_id = ?', [id]],
      ['UPDATE mod_messages SET sender_id = NULL WHERE sender_id = ?', [id]],
      ['DELETE FROM invites WHERE created_by_user_id = ? AND used_at IS NULL', [id]],
      ['UPDATE invites SET created_by_user_id = NULL WHERE created_by_user_id = ?', [id]],
      ['UPDATE invites SET used_by_user_id = NULL WHERE used_by_user_id = ?', [id]],
      ['UPDATE users SET invited_by_user_id = NULL WHERE invited_by_user_id = ?', [id]],
      ['DELETE FROM users WHERE id = ? AND ' + DEMO_WHERE, [id]],
    );
  }
  await db.batch(stmts);
  return { removed: ids.length };
}

// Called after a real sign-up so matching + chat can be tried immediately.
async function welcomeNewUser(db, userId) {
  const demos = await db.all("SELECT id, demo_key FROM users WHERE is_demo = 1 AND demo_key IS NOT NULL");
  const byKey = Object.fromEntries(demos.map(d => [d.demo_key, d.id]));
  for (const p of PROFILES.filter(p => p.likesViewer)) if (byKey[p.key]) await like(db, byKey[p.key], userId);
  const priya = PROFILES.find(p => p.key === 'priya');
  if (priya && byKey.priya) {
    const mid = await match(db, userId, byKey.priya);
    await db.run('INSERT INTO messages (match_id,sender_id,body,created_at) VALUES (?,?,?,?)',
      [mid, byKey.priya, "Hi, I'm Priya! Welcome to the app. Say hello whenever you like.", now()]);
  }
}

// Brings an existing demo roster up to date WITHOUT touching real accounts:
//  - adds any demo profiles from the seed data that are missing (e.g. the expanded roster),
//  - replaces the photos of every seeded demo profile with the current files in public/demo/,
//  - gives newly added profiles the same likes / pre-match treatment for the demo login.
// If there are no demo profiles at all (admin cleared them), nothing is added.
async function syncDemoRoster(db) {
  const demos = await db.all('SELECT id, demo_key, email FROM users WHERE ' + DEMO_WHERE);
  if (!demos.length) return { present: false, added: 0, refreshed: 0 };
  const byKey = Object.fromEntries(demos.filter(d => d.demo_key).map(d => [d.demo_key, Number(d.id)]));
  // Older demo rows may have lost their demo_key: recognise them by their reserved demo email instead,
  // so their photos are refreshed too rather than a duplicate being inserted.
  for (const d of demos) {
    if (d.demo_key) continue;
    const email = String(d.email || '').toLowerCase();
    const key = email === String(VIEWER.email).toLowerCase() ? VIEWER.key : (email.match(/^([a-z0-9_-]+)@demo\.fumble\.app$/) || [])[1];
    if (key && !byKey[key]) {
      byKey[key] = Number(d.id);
      await db.run('UPDATE users SET demo_key = ? WHERE id = ? AND ' + DEMO_WHERE, [key, d.id]);
    }
  }
  const hash = await hashPassword(DEMO_PASSWORD);
  let added = 0, refreshed = 0;
  const all = [VIEWER, ...PROFILES];
  for (const p of all) {
    let id = byKey[p.key];
    if (!id) {
      id = await insertProfile(db, p, p === VIEWER ? VIEWER.email : p.key + '@demo.fumble.app', hash);
      byKey[p.key] = id;
      added++;
    } else {
      await db.run('DELETE FROM photos WHERE user_id = ?', [id]);
      await addPhoto(db, id, p.key + '.jpg', 0, demoCaption(p.key, 0));
      // Keep seeded demo profiles on the gender in the seed data (e.g. newly introduced gender options).
      if (p.gender) await db.run('UPDATE users SET gender = ? WHERE id = ? AND ' + DEMO_WHERE, [p.gender, id]);
      if (fs.existsSync(path.join(DEMO_DIR, p.key + '-2.jpg'))) await addPhoto(db, id, p.key + '-2.jpg', 1, demoCaption(p.key, 1));
      refreshed++;
    }
  }
  const viewerId = byKey[VIEWER.key];
  if (viewerId) {
    for (const p of PROFILES) {
      const id = byKey[p.key];
      if (p.likesViewer) await db.run("INSERT OR IGNORE INTO swipes (from_id,to_id,direction,created_at) VALUES (?,?,?,?)", [id, viewerId, 'like', now()]);
    }
  }
  await refreshDemoTraits(db);
  await refreshDemoInterests(db);
  await refreshDemoOrientations(db);
  await refreshDemoLifestyle(db);
  return { present: true, added, refreshed };
}

function demoRosterVersion() {
  const h = crypto.createHash('sha256');
  for (const f of fs.readdirSync(DEMO_DIR).filter(f => f.endsWith('.jpg')).sort()) { h.update(f); h.update(fs.readFileSync(path.join(DEMO_DIR, f))); }
  h.update(JSON.stringify([VIEWER, ...PROFILES].map(p => [p.key, p.gender])));
  // Bumped to force one more full demo photo refresh (replaces any lingering cartoon / SVG demo photos).
  h.update('demo-photo-refresh-v4-global-roster');
  return h.digest('hex').slice(0, 16);
}

// Leftover automated smoke-test sign-ups: earlier mobile smoke runs were pointed at the live site and
// created "Casey" accounts (smoke<timestamp>@example.com) that uploaded the OLD cartoon demo portraits
// (robin.jpg, then leila.jpg). Those accounts are not seeded demo profiles, so the demo photo refresh
// never touched them, and their cartoons kept showing up in Discover.
// Fix, run once per deploy marker: give exactly those accounts the current realistic photo of the demo
// profile the smoke test copied (1st photo robin.jpg, 2nd leila.jpg), and only when the stored photo is
// still one of the old cartoon uploads (same byte size as uploaded; realistic uploads differ in size).
// Accounts are never deleted and no other account is touched.
const SMOKE_WHERE = "COALESCE(is_demo, 0) = 0 AND (lower(email) LIKE 'smoke%@example.com' OR lower(email) LIKE 'livecasey%@example.com')";
// Byte sizes of the cartoon photos as stored after the smoke test's crop + compression.
const SMOKE_CARTOON_SIZES = new Set([14801, 17676]);
const SMOKE_FIX_KEY = 'smoke_cartoon_photo_fix';
const SMOKE_FIX_VERSION = 'v1-realistic';
async function replaceSmokeTestCartoons(db, { force = false } = {}) {
  const row = await db.get('SELECT value FROM app_meta WHERE key = ?', [SMOKE_FIX_KEY]);
  if (!force && row && row.value === SMOKE_FIX_VERSION) return { skipped: true, replaced: 0 };
  const rows = await db.all('SELECT p.id, p.position, p.bytes, p.mime FROM photos p JOIN users u ON u.id = p.user_id WHERE ' + SMOKE_WHERE);
  let replaced = 0;
  for (const r of rows) {
    if (r.mime === 'image/jpeg' && !SMOKE_CARTOON_SIZES.has(Number(r.bytes))) continue;
    const file = Number(r.position) >= 1 ? 'leila.jpg' : 'robin.jpg';
    const data = fs.readFileSync(path.join(DEMO_DIR, file));
    await db.run('UPDATE photos SET mime = ?, bytes = ?, data = ?, created_at = ? WHERE id = ?', ['image/jpeg', data.length, data, now(), r.id]);
    replaced++;
  }
  await db.run('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)', [SMOKE_FIX_KEY, SMOKE_FIX_VERSION]);
  return { skipped: false, replaced };
}

// On startup: refresh demo photos / add missing demo profiles once per change of the demo files or roster.
async function syncDemoRosterIfStale(db) {
  const v = demoRosterVersion();
  const row = await db.get("SELECT value FROM app_meta WHERE key = 'demo_roster_version'");
  // Even when the marker matches, re-run if any seeded demo photo is still an SVG / non-JPEG placeholder.
  const stalePhoto = await db.get("SELECT COUNT(*) AS n FROM photos p JOIN users u ON u.id = p.user_id WHERE " + DEMO_WHERE + " AND p.mime <> 'image/jpeg'");
  if (row && row.value === v && !(stalePhoto && stalePhoto.n > 0)) return { skipped: true };
  const r = await syncDemoRoster(db);
  await db.run("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('demo_roster_version', ?)", [v]);
  return r;
}

module.exports = { DEMO_WHERE, refreshDemoOrientations, refreshDemoLifestyle, refreshDemoCaptions, replaceSmokeTestCartoons, seed, seedIfEmpty, refreshDemoTraits, refreshDemoInterests, welcomeNewUser, demoStatus, clearDemo, syncDemoRoster, syncDemoRosterIfStale };
