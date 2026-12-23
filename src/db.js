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

async function migrate(db) {
  await db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const row = await db.get('SELECT MAX(version) AS v FROM schema_migrations');
  const current = (row && row.v) || 0;
  for (let i = current; i < MIGRATIONS.length; i++) {
    await db.exec(MIGRATIONS[i]);
    await db.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', [i + 1, new Date().toISOString()]);
  }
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
  return db;
}

module.exports = { openDb, MIGRATIONS };
