// Entry point: opens the database, seeds demo profiles on first run, starts the server.
const config = require('./src/config');
const { openDb } = require('./src/db');
const { createApp } = require('./src/app');
const { seedIfEmpty, refreshDemoTraits, refreshDemoInterests, refreshDemoCaptions, refreshDemoOrientations, refreshDemoLifestyle, syncDemoRosterIfStale, replaceSmokeTestCartoons } = require('./src/seed');

(async () => {
  const db = await openDb();
  // Give already-seeded demo profiles their children / relationship-type details (only while still unset).
  await refreshDemoTraits(db).catch(e => console.error('demo trait refresh failed:', e && e.message));
  // Give already-seeded demo profiles their interests (only while still empty).
  await refreshDemoInterests(db).catch(e => console.error('demo interests refresh failed:', e && e.message));
  // Give seeded demo photos their photo comments (only while still empty).
  await refreshDemoCaptions(db).catch(e => console.error('demo caption refresh failed:', e && e.message));
  // Give already-seeded demo profiles their sexual orientation (only while still empty; never real accounts).
  await refreshDemoOrientations(db).catch(e => console.error('demo orientation refresh failed:', e && e.message));
  await refreshDemoLifestyle(db).catch(e => console.error('demo lifestyle refresh failed:', e && e.message));
  // Refresh demo photos and add newly introduced demo profiles (once per change; never touches real accounts).
  await syncDemoRosterIfStale(db).catch(e => console.error('demo roster sync failed:', e && e.message));
  // Replace cartoon photos left on leftover smoke-test accounts on the live database (once; never deletes accounts).
  await replaceSmokeTestCartoons(db).catch(e => console.error('smoke-test photo fix failed:', e && e.message));
  if (config.autoSeed) {
    const r = await seedIfEmpty(db);
    if (r.seeded) console.log(`Seeded ${r.count} demo profiles (demo login: ${r.demoEmail} / ${r.demoPassword})`);
  }
  const app = createApp(db);
  app.listen(config.port, () => console.log(`${config.brand.name} running on http://localhost:${config.port} (db: ${db.kind})`));
})().catch(err => { console.error(err); process.exit(1); });
