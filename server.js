// Entry point: opens the database, seeds demo profiles on first run, starts the server.
const config = require('./src/config');
const { openDb } = require('./src/db');
const { createApp } = require('./src/app');
const { seedIfEmpty } = require('./src/seed');

(async () => {
  const db = await openDb();
  if (config.autoSeed) {
    const r = await seedIfEmpty(db);
    if (r.seeded) console.log(`Seeded ${r.count} demo profiles (demo login: ${r.demoEmail} / ${r.demoPassword})`);
  }
  const app = createApp(db);
  app.listen(config.port, () => console.log(`${config.brand.name} running on http://localhost:${config.port} (db: ${db.kind})`));
})().catch(err => { console.error(err); process.exit(1); });
