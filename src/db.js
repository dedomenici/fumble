// Database layer with one async API over two backends (same approach as reduced-to-clear):
//   - Turso / libSQL when TURSO_DATABASE_URL is set  -> hosted, persistent on free Render (no disk needed)
//   - local SQLite file via sql.js (WASM)            -> local dev / tests
const fs = require('fs');
const path = require('path');

const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS users (
     id INTEGER PRIMARY KEY,
     email TEXT UNIQUE NOT NULL,
     password_hash TEXT NOT NULL,
     is_demo INTEGER NOT NULL DEFAULT 0,
     demo_key TEXT,
     display_name TEXT NOT NULL DEFAULT '',
     birthdate TEXT,
     gender TEXT,
     city TEXT NOT NULL DEFAULT '',
     lat REAL, lng REAL,
     bio TEXT NOT NULL DEFAULT '',
     prompts TEXT NOT NULL DEFAULT '{}',
     prefs TEXT NOT NULL DEFAULT '{}',
     created_at TEXT NOT NULL,
     updated_at TEXT
   );
   CREATE TABLE IF NOT EXISTS sessions (
     token_hash TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL,
     created_at TEXT NOT NULL,
     expires_at TEXT NOT NULL
   );
   CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
   CREATE TABLE IF NOT EXISTS photos (
     id TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL,
     position INTEGER NOT NULL,
     mime TEXT NOT NULL,
     bytes INTEGER NOT NULL,
     data BLOB NOT NULL,
     created_at TEXT NOT NULL
   );
   CREATE INDEX IF NOT EXISTS photos_user ON photos(user_id, position);
   CREATE TABLE IF NOT EXISTS swipes (
     from_id INTEGER NOT NULL,
     to_id INTEGER NOT NULL,
     direction TEXT NOT NULL,
     created_at TEXT NOT NULL,
     PRIMARY KEY (from_id, to_id)
   );
   CREATE INDEX IF NOT EXISTS swipes_to ON swipes(to_id, direction);
   CREATE TABLE IF NOT EXISTS matches (
     id INTEGER PRIMARY KEY,
     user_a INTEGER NOT NULL,
     user_b INTEGER NOT NULL,
     created_at TEXT NOT NULL,
     UNIQUE (user_a, user_b)
   );
   CREATE TABLE IF NOT EXISTS messages (
     id INTEGER PRIMARY KEY,
     match_id INTEGER NOT NULL,
     sender_id INTEGER NOT NULL,
     body TEXT NOT NULL,
     created_at TEXT NOT NULL
   );
   CREATE INDEX IF NOT EXISTS messages_match ON messages(match_id, id);`,
];

// Columns added after the first release. Added with ALTER TABLE only when missing, so
// fresh databases and existing ones (SQLite file or Turso) both end up with the same schema.
const ADDED_COLUMNS = [
  ['users', 'invited_by_user_id', 'INTEGER'],
  ['users', 'invite_quota', 'INTEGER NOT NULL DEFAULT 5'],
  ['users', 'is_admin', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'suspended', 'INTEGER NOT NULL DEFAULT 0'],
  // Chat photos: a message can carry text, a photo (data URL), or both. Photos expire after 24 hours.
  ['messages', 'image_data', 'TEXT'],
  ['messages', 'image_expires_at', 'TEXT'],
  ['messages', 'image_expired', 'INTEGER NOT NULL DEFAULT 0'],
  // Children + relationship types (incl. ethical non-monogamy) and the matching Discover preferences.
  ['users', 'has_children', "TEXT NOT NULL DEFAULT ''"],
  ['users', 'pref_children', "TEXT NOT NULL DEFAULT 'any'"],
  ['users', 'relationship_types', "TEXT NOT NULL DEFAULT '[]'"],
  ['users', 'pref_relationship_types', "TEXT NOT NULL DEFAULT '[]'"],
  // Interests: JSON array of strings shown as clickable bubbles on profiles.
  ['users', 'interests', "TEXT NOT NULL DEFAULT '[]'"],
  // Photo comments: an optional caption shown over each photo.
  ['photos', 'caption', "TEXT NOT NULL DEFAULT ''"],
  // Sexual orientation (profile) and preferred sexual orientations for Discover (JSON array; [] = everyone).
  ['users', 'sexual_orientation', "TEXT NOT NULL DEFAULT ''"],
  ['users', 'pref_orientations', "TEXT NOT NULL DEFAULT '[]'"],
  // Reversible unmatch: an unmatched match (and its chat) is hidden, and can be restored with Undo.
  ['matches', 'unmatched_at', 'TEXT'],
  ['matches', 'unmatched_by', 'INTEGER'],
  // Lifestyle, political views & safety disclosure (profile) and matching Discover preferences.
  ['users', 'smokes', "TEXT NOT NULL DEFAULT ''"],
  ['users', 'drinks', "TEXT NOT NULL DEFAULT ''"],
  ['users', 'drugs', "TEXT NOT NULL DEFAULT ''"],
  ['users', 'religious', "TEXT NOT NULL DEFAULT ''"],
  ['users', 'political_views', "TEXT NOT NULL DEFAULT ''"],
  ['users', 'violent_sexual_offence', "TEXT NOT NULL DEFAULT ''"],
  ['users', 'pref_smokes', "TEXT NOT NULL DEFAULT 'any'"],
  ['users', 'pref_drinks', "TEXT NOT NULL DEFAULT 'any'"],
  ['users', 'pref_drugs', "TEXT NOT NULL DEFAULT 'any'"],
  ['users', 'pref_religious', "TEXT NOT NULL DEFAULT 'any'"],
  ['users', 'pref_politics', "TEXT NOT NULL DEFAULT '[]'"],
];

const CHAT_PHOTO_TTL_MS = 24 * 60 * 60e3;

// Clears the data of chat photos whose 24 hours are up, keeping the message (and any text) in place.
async function purgeExpiredChatPhotos(db, at = new Date()) {
  const r = await db.run(
    'UPDATE messages SET image_data = NULL, image_expired = 1 WHERE image_data IS NOT NULL AND image_expires_at IS NOT NULL AND image_expires_at <= ?',
    [new Date(at).toISOString()]);
  return r.changes;
}

const LATER_TABLES = `
   CREATE TABLE IF NOT EXISTS invites (
     id INTEGER PRIMARY KEY,
     code TEXT UNIQUE NOT NULL,
     created_by_user_id INTEGER,
     used_by_user_id INTEGER,
     is_founder INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL,
     used_at TEXT,
     revoked_at TEXT
   );
   CREATE INDEX IF NOT EXISTS invites_creator ON invites(created_by_user_id);
   CREATE TABLE IF NOT EXISTS mod_messages (
     id INTEGER PRIMARY KEY,
     user_id INTEGER NOT NULL,
     sender_id INTEGER,
     sender_role TEXT NOT NULL,
     body TEXT NOT NULL,
     created_at TEXT NOT NULL,
     read_at TEXT
   );
   CREATE INDEX IF NOT EXISTS mod_messages_user ON mod_messages(user_id, id);
   CREATE TABLE IF NOT EXISTS app_meta (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   );
   CREATE TABLE IF NOT EXISTS reports (
     id INTEGER PRIMARY KEY,
     reporter_id INTEGER NOT NULL,
     reported_user_id INTEGER NOT NULL,
     context TEXT NOT NULL DEFAULT 'profile',
     match_id INTEGER,
     reason TEXT NOT NULL,
     details TEXT NOT NULL DEFAULT '',
     status TEXT NOT NULL DEFAULT 'open',
     created_at TEXT NOT NULL,
     resolved_at TEXT,
     resolved_by INTEGER
   );
   CREATE INDEX IF NOT EXISTS reports_status ON reports(status, id);
   CREATE TABLE IF NOT EXISTS blocks (
     id INTEGER PRIMARY KEY,
     blocker_id INTEGER NOT NULL,
     blocked_id INTEGER NOT NULL,
     created_at TEXT NOT NULL,
     UNIQUE (blocker_id, blocked_id)
   );
   CREATE INDEX IF NOT EXISTS blocks_blocked ON blocks(blocked_id);`;

async function addColumnIfMissing(db, table, column, decl) {
  const cols = await db.all('PRAGMA table_info(' + table + ')');
  if (cols.some(c => c.name === column)) return false;
  try { await db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + column + ' ' + decl); }
  catch (e) {
    // Another process may have added it between the check and the ALTER.
    if (!/duplicate column/i.test(String(e && e.message))) throw e;
  }
  return true;
}

// The gender option formerly saved as "spectrasexual" is now "spectragender" ("spectrasexual" is a sexual
// orientation instead). Idempotent: converts saved genders and saved gender preferences (the prefs JSON,
// whose interestedIn list holds the "Looking for: gender types" choices). Safe on SQLite files and Turso.
async function renameSpectrasexualGender(db) {
  let changed = 0;
  changed += (await db.run("UPDATE users SET gender = 'spectragender' WHERE gender = 'spectrasexual'")).changes || 0;
  const rows = await db.all("SELECT id, prefs FROM users WHERE prefs LIKE '%spectrasexual%'");
  for (const r of rows) {
    let p;
    try { p = JSON.parse(r.prefs || '{}'); } catch { continue; }
    if (!p || !Array.isArray(p.interestedIn) || !p.interestedIn.includes('spectrasexual')) continue;
    p.interestedIn = [...new Set(p.interestedIn.map(x => (x === 'spectrasexual' ? 'spectragender' : x)))];
    await db.run('UPDATE users SET prefs = ? WHERE id = ?', [JSON.stringify(p), r.id]);
    changed++;
  }
  return changed;
}

async function migrate(db) {
  await db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const row = await db.get('SELECT MAX(version) AS v FROM schema_migrations');
  const current = (row && row.v) || 0;
  for (let i = current; i < MIGRATIONS.length; i++) {
    await db.exec(MIGRATIONS[i]);
    await db.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [i + 1, new Date().toISOString()]);
  }
  // Idempotent upgrades, re-checked on every start.
  await db.exec(LATER_TABLES);
  for (const [t, c, d] of ADDED_COLUMNS) await addColumnIfMissing(db, t, c, d);
  await renameSpectrasexualGender(db);
}

async function openSqlJs(file) {
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const mem = file === ':memory:';
  const abs = mem ? null : path.resolve(file);
  const db = !mem && fs.existsSync(abs) ? new SQL.Database(fs.readFileSync(abs)) : new SQL.Database();
  let timer = null;
  const writeNow = () => { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs + '.tmp', Buffer.from(db.export())); fs.renameSync(abs + '.tmp', abs); };
  const save = () => { if (mem) return; clearTimeout(timer); timer = setTimeout(writeNow, 50); };
  const allSync = (sql, params = []) => {
    const st = db.prepare(sql); st.bind(params); const rows = [];
    while (st.step()) rows.push(st.getAsObject());
    st.free(); return rows;
  };
  return {
    kind: mem ? 'sqljs-memory' : 'sqljs-file',
    async exec(sql) { db.exec(sql); save(); },
    async all(sql, params) { return allSync(sql, params); },
    async get(sql, params) { return allSync(sql, params)[0]; },
    async run(sql, params) { db.run(sql, params || []); const id = allSync('SELECT last_insert_rowid() AS id')[0].id; const changes = db.getRowsModified(); save(); return { id, changes }; },
    async batch(stmts) {
      db.exec('BEGIN');
      try { for (const [sql, params] of stmts) db.run(sql, params || []); db.exec('COMMIT'); }
      catch (e) { db.exec('ROLLBACK'); throw e; }
      save();
    },
    async flush() { if (!mem) { clearTimeout(timer); writeNow(); } },
    async close() { await this.flush(); db.close(); },
  };
}

async function openLibsql(url, authToken) {
  const { createClient } = require('@libsql/client');
  const client = createClient({ url, authToken, intMode: 'number' });
  const toObjects = r => r.rows.map(row => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])));
  return {
    kind: url.startsWith('file:') ? 'libsql-file' : 'libsql-remote',
    async exec(sql) { await client.executeMultiple(sql); },
    async all(sql, params = []) { return toObjects(await client.execute({ sql, args: params })); },
    async get(sql, params = []) { return toObjects(await client.execute({ sql, args: params }))[0]; },
    async run(sql, params = []) {
      const r = await client.execute({ sql, args: params });
      return { id: r.lastInsertRowid != null ? Number(r.lastInsertRowid) : undefined, changes: r.rowsAffected };
    },
    async batch(stmts) { await client.batch(stmts.map(([sql, params]) => ({ sql, args: params || [] })), 'write'); },
    async flush() {},
    async close() { client.close(); },
  };
}

async function openDb(opts = {}) {
  const config = require('./config');
  const tursoUrl = opts.tursoUrl !== undefined ? opts.tursoUrl : config.tursoUrl;
  const db = tursoUrl ? await openLibsql(tursoUrl, opts.tursoToken ?? config.tursoToken) : await openSqlJs(opts.file || config.dbFile);
  await migrate(db);
  await purgeExpiredChatPhotos(db);
  return db;
}

module.exports = { renameSpectrasexualGender, openDb, MIGRATIONS, migrate, purgeExpiredChatPhotos, CHAT_PHOTO_TTL_MS };
