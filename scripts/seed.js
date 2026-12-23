// Usage: npm run seed            (seeds only if there are no demo profiles yet)
//        npm run seed -- --force (removes and recreates the demo profiles)
const { openDb } = require('../src/db');
const { seed } = require('../src/seed');
(async () => {
  const db = await openDb();
  const r = await seed(db, { force: process.argv.includes('--force') });
  console.log(r.seeded ? `Seeded ${r.count} demo profiles. Demo login: ${r.demoEmail} / ${r.demoPassword}` : 'Demo profiles already exist (use --force to reset them).');
  await db.close();
})().catch(e => { console.error(e); process.exit(1); });
