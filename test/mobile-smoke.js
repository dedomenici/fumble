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
  await page.waitForSelector('#gpw');
  await page.type('#gpw', 'wrong-password');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.gate .error');
  check('gate rejects a wrong password', true);
  await page.type('#gpw', 'intentionality');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#authform');
  check('gate opens with the right password', true);
}

async function flow(browser, url, label, shots) {
  console.log('\n' + label + ' — ' + url);
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await unlock(page, url);
  const mode = await page.$eval('.modebar', el => el.dataset.mode);
  check('mode banner shows ' + (label.startsWith('Static') ? 'local' : 'live') + ' (got ' + mode + ')', mode === (label.startsWith('Static') ? 'local' : 'live'));

  // Sign up
  const email = 'smoke' + Date.now() + '@example.com';
  await page.type('#aname', 'Casey');
  await page.type('#aemail', email);
  await page.type('#apw', 'Purple-Kettle-42');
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
  check('still logged in and past the gate after reload', !(await page.$('#gpw')));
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
  await page.click('#logout');
  await page.waitForSelector('#authform');
  check('log out returns to welcome', true);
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
