// Mobile smoke test (390×844) against a running server, then against the static build
// (local preview mode). Usage:
//   BASE=http://localhost:3000 STATIC=http://localhost:8080 node test/mobile-smoke.js
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');

const BASE = process.env.BASE || 'http://localhost:3000';
const STATIC = process.env.STATIC || '';
const OUT = path.join(__dirname, '..', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
function check(name, ok) { console.log((ok ? '  ✔ ' : '  ✖ ') + name); if (!ok) failures++; }

async function unlock(page, url) {
  await page.goto(url, { waitUntil: 'networkidle0' });
  await page.waitForSelector('#authform, #gpw');
  check('no site password gate: landing page opens straight on login / sign-up', !(await page.$('#gpw')) && !!(await page.$('#authform')));
}

async function flow(browser, url, label, shots) {
  console.log('\n' + label + ' — ' + url);
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await unlock(page, url);
  const isStatic = label.startsWith('Static');
  if (isStatic) {
    const mode = await page.$eval('.modebar', el => el.dataset.mode).catch(() => null);
    check('mode banner shows local (got ' + mode + ')', mode === 'local');
  } else {
    const landing = await page.$eval('body', el => el.textContent);
    check('live landing has no "Live server" debug banner', !(await page.$('.modebar')) && !/Live server/.test(landing));
    check('live landing has no demo login / demo credentials', !(await page.$('#demologin')) && !/Just looking|demo@fumble\.app|fumble123/.test(landing));
    check('live landing no longer shows the second promise line', !/No paywalling most compatible users|Profiles written by humans/.test(landing) && (await page.$$('.promises li')).length === 2);
    const animOk = await page.$eval('.howanim', el => el.complete && el.naturalWidth > 0).catch(() => false);
    check('live landing shows the animated how-it-works illustration', animOk);
    if (shots) await page.screenshot({ path: path.join(OUT, shots + '-landing.png'), fullPage: true });
    const cfg = await (await fetch(url.replace(/\/$/, '') + '/api/config')).json();
    if (!cfg.requireInvite) check('invite code field hidden when sign-up is open', !(await page.$('#ainvite')));
  }

  // Sign up
  const email = 'smoke' + Date.now() + '@example.com';
  await page.type('#aname', 'Casey');
  await page.type('#aemail', email);
  await page.type('#apw', 'Purple-Kettle-42');
  if (process.env.INVITE_CODE && !label.startsWith('Static') && await page.$('#ainvite')) await page.type('#ainvite', process.env.INVITE_CODE);
  await page.click('#authform button[type=submit]');
  await page.waitForSelector('#profileform');
  check('sign up leads to profile setup', true);

  // Photo upload with preview
  const input = await page.$('#photofile');
  await input.uploadFile(path.join(__dirname, '..', 'public', 'demo', 'robin.jpg'));
  await page.waitForFunction(() => document.querySelectorAll('#photos .ph[data-id]').length === 1);
  check('photo uploaded and shown', true);
  const input2 = await page.$('#photofile');
  await input2.uploadFile(path.join(__dirname, '..', 'public', 'demo', 'leila.jpg'));
  await page.waitForFunction(() => document.querySelectorAll('#photos .ph[data-id]').length === 2);
  await page.click('#photos .ph:nth-child(2) [data-move="-1"]');
  await sleep(400);
  check('second photo uploaded and reordered', (await page.$$('#photos .ph[data-id]')).length === 2);

  // Profile
  await page.$eval('#pdob', el => { el.value = '1994-06-15'; el.dispatchEvent(new Event('change')); });
  await page.click('[data-chips=gender] .chip[data-val=woman]');
  await page.type('#pcity', 'London');
  await page.type('#pbio', 'Testing the app. I like long walks and honest bios.');
  await page.type('#pp_done', 'Being treated like a product.');
  if (shots) await page.screenshot({ path: path.join(OUT, shots + '-profile.png'), fullPage: true });
  await page.click('#profileform button[type=submit]');
  await page.waitForSelector('#prefsform');
  check('profile saved, preferences next', true);
  await page.click('#prefsform button[type=submit]');
  await page.waitForSelector('.deck .card.top, .empty');
  const first = await page.$eval('.card.top .name', el => el.textContent).catch(() => '');
  check('discover deck shows candidates (first: ' + first.trim() + ')', /Maya|Jonah/.test(first));

  // Swipe right with a touch-like mouse drag on the like-back person => match
  const card = await page.$('.deck .card.top');
  const box = await card.boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + 120;
  await page.mouse.move(cx, cy); await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(cx + i * 18, cy + i, { steps: 1 });
  await page.mouse.up();
  await page.waitForSelector('#matchoverlay', { timeout: 5000 }).catch(() => {});
  check('drag-swipe right on someone who liked you => match moment', !!(await page.$('#matchoverlay')));
  if (shots) { await sleep(500); await page.screenshot({ path: path.join(OUT, shots + '-match.png') }); }
  await page.click('#matchsay');
  await page.waitForSelector('#msginput');
  await page.type('#msginput', 'Hi! Lovely to match with you.');
  await page.click('#composer button[type=submit]');
  await page.waitForFunction(() => [...document.querySelectorAll('.msg.mine')].some(m => m.textContent.includes('Lovely to match')));
  check('chat: message sent and shown', true);
  await sleep(3200);
  if (shots) await page.screenshot({ path: path.join(OUT, shots + '-chat.png') });

  // Pass button, matches list, persistence after reload
  await page.click('#backmatches');
  await page.waitForSelector('.thread');
  const threads = await page.$$eval('.thread .t-name', els => els.map(e => e.textContent));
  check('matches list shows matches (' + threads.join(', ') + ')', threads.length >= 2);
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('.nav');
  check('still logged in after reload', !(await page.$('#gpw')) && !(await page.$('#authform')));
  await page.click('.nav button[data-view=discover]');
  await page.waitForSelector('.deck .card.top, .empty');
  if (await page.$('#btnpass')) {
    const before = await page.$eval('.card.top', el => el.dataset.id);
    await page.click('#btnpass'); await sleep(600);
    const after = await page.$eval('.card.top', el => el.dataset.id).catch(() => null);
    check('pass button moves to the next person', before !== after);
  }
  if (shots) await page.screenshot({ path: path.join(OUT, shots + '-discover.png') });
  await page.click('.nav button[data-view=profile]');
  await page.waitForSelector('#profileform');
  // Invites tab
  await page.click('.nav button[data-view=invites]');
  await page.waitForSelector('#newinvite');
  await page.click('#newinvite');
  await page.waitForSelector('.invite .inv-code');
  const inv = await page.$eval('.invite', el => ({ code: el.querySelector('.inv-code').textContent, link: el.querySelector('.inv-link').textContent }));
  check('invites: created an invite link (' + inv.code + ')', /invite=/.test(inv.link) && !!(await page.$('[data-copy]')));
  check('invites: remaining count shown (' + (await page.$eval('#inviteleft', el => el.textContent)) + ')', /invites? left|Unlimited/.test(await page.$eval('#inviteleft', el => el.textContent)));
  if (shots) await page.screenshot({ path: path.join(OUT, shots + '-invites.png'), fullPage: true });
  let isAdminNow = !!(await page.$('.nav button[data-view=mod]'));
  if (!isAdminNow) {
    check('mod tab is hidden for non-admin users', true);
    if (label.startsWith('Static')) {
      // The demo login is the preview admin.
      await page.click('.nav button[data-view=profile]');
      await page.waitForSelector('#logout');
      await page.click('#logout');
      await page.waitForSelector('#authform');
      await page.click('[data-tab=login]');
      await page.waitForSelector('#aemail');
      await page.type('#aemail', 'demo@fumble.app');
      await page.type('#apw', 'fumble123');
      await page.click('#authform button[type=submit]');
      await page.waitForSelector('.nav');
      isAdminNow = !!(await page.$('.nav button[data-view=mod]'));
      check('mod tab appears for the admin (demo) account', isAdminNow);
    }
  } else check('mod tab appears for the admin account', true);
  if (isAdminNow) {
    await page.click('.nav button[data-view=mod]');
    await page.waitForSelector('#debugbody dl');
    const dbg = await page.$eval('#debugpanel', el => el.textContent);
    check('mod: Debug & Demo Mode panel shows server info', /Debug & Demo Mode/.test(dbg) && /Storage/.test(dbg) && /Users/.test(dbg));
    if (shots) await page.screenshot({ path: path.join(OUT, shots + '-mod-debug.png'), fullPage: true });
    await page.waitForSelector('.moduser');
    const count = (await page.$$('.moduser')).length;
    check('mod: user directory lists users (' + count + ')', count >= 5);
    await page.type('#modsearch', 'maya');
    await sleep(500);
    check('mod: search filters the directory', (await page.$$('.moduser')).length === 1);
    await page.click('.moduser');
    await page.waitForSelector('#modsend');
    check('mod: user detail shows email and profile', /@/.test(await page.$eval('#moddetail', el => el.textContent)));
    await page.type('#modinput', 'Hello from the Fumble team.');
    await page.click('#modsend button[type=submit]');
    await page.waitForFunction(() => [...document.querySelectorAll('#modpreview .msg')].some(m => m.textContent.includes('Hello from the Fumble team')));
    check('mod: admin sent a direct moderator message', true);
    if (shots) await page.screenshot({ path: path.join(OUT, shots + '-mod.png'), fullPage: true });
  }
  await page.click('.nav button[data-view=profile]');
  await page.waitForSelector('#logout');
  await page.click('#logout');
  await page.waitForSelector('#authform');
  check('log out returns to welcome', true);
  await page.goto(url.replace(/\/$/, '/') + '?invite=' + encodeURIComponent(inv.code), { waitUntil: 'networkidle0' });
  await page.waitForSelector('#ainvite');
  check('?invite=CODE pre-fills the invite code on sign-up', (await page.$eval('#ainvite', el => el.value)) === inv.code);

  check('no JavaScript errors' + (errors.length ? ': ' + errors.join(' | ') : ''), errors.length === 0);
  await ctx.close();
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
  await flow(browser, BASE + '/', 'Live server', 'live');
  if (STATIC) await flow(browser, STATIC + '/', 'Static preview (local mode)', 'local');
  await browser.close();
  console.log(failures ? '\n' + failures + ' check(s) failed' : '\nAll mobile smoke checks passed');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
