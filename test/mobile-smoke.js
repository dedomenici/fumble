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
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource.*(tile\.openstreetmap|favicon)/.test(m.text()) && !((m.text().includes('401') && /\/api\/me$/.test((m.location() || {}).url || '')) || (m.text().includes('404') && /\/api\/health$/.test((m.location() || {}).url || '')))) errors.push('console: ' + m.text()); });
  await page.evaluateOnNewDocument(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)); });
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

  // Photo upload opens the Zoom & crop modal first
  const cropSave = async (label) => {
    await page.waitForSelector('#cropmodal #cropframe', { timeout: 5000 }).catch(() => {});
    const ok = !!(await page.$('#cropmodal #cropframe'));
    check(label + ': Zoom & crop modal opens', ok);
    if (!ok) return;
    const geo = await page.evaluate(() => {
      const f = document.getElementById('cropframe'); const b = f.getBoundingClientRect();
      return { ratio: b.width / b.height, ta: getComputedStyle(f).touchAction, min: document.getElementById('cropzoom').min, max: document.getElementById('cropzoom').max, inView: b.left >= 0 && b.right <= document.documentElement.clientWidth };
    });
    check(label + ': crop frame is 3:4 portrait (' + geo.ratio.toFixed(3) + '), touch-action none (' + geo.ta + '), zoom 1–3×, fits screen', Math.abs(geo.ratio - 3 / 4) < 0.03 && geo.ta === 'none' && geo.min === '1' && geo.max === '3' && geo.inView);
    return true;
  };
  const input = await page.$('#photofile');
  await input.uploadFile(path.join(__dirname, '..', 'public', 'demo', 'robin.jpg'));
  if (await cropSave('new photo')) {
    if (shots) { await sleep(300); await page.screenshot({ path: path.join(OUT, shots + '-crop.png') }); }
    // Drag to pan, then zoom with the slider
    const fb = await (await page.$('#cropframe')).boundingBox();
    await page.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2); await page.mouse.down();
    await page.mouse.move(fb.x + fb.width / 2 + 20, fb.y + fb.height / 2 - 25, { steps: 5 }); await page.mouse.up();
    await page.$eval('#cropzoom', el => { el.value = '1.8'; el.dispatchEvent(new Event('input')); });
    check('crop: zoom slider updates the zoom label (' + (await page.$eval('#cropzoomval', el => el.textContent)) + ')', (await page.$eval('#cropzoomval', el => el.textContent)).startsWith('1.8'));
    await page.click('#cropsave');
  }
  await page.waitForFunction(() => document.querySelectorAll('#photos .ph[data-id]').length === 1);
  check('photo cropped, uploaded and shown', !(await page.$('#cropmodal')));
  const input2 = await page.$('#photofile');
  await input2.uploadFile(path.join(__dirname, '..', 'public', 'demo', 'leila.jpg'));
  await page.waitForSelector('#cropmodal #cropsave');
  await page.click('#cropsave');
  await page.waitForFunction(() => document.querySelectorAll('#photos .ph[data-id]').length === 2);
  await sleep(300);
  const dragArrows = (await page.$$('#photos [data-move], #photos .ctrls')).length;
  check('photo tiles: old reorder arrow buttons are gone (' + dragArrows + ')', dragArrows === 0 && /Drag photos to reorder/.test(await page.$eval('body', el => el.textContent)));
  const dragIds0 = await page.$$eval('#photos .ph[data-id]', els => els.map(e => e.dataset.id));
  const dragTile = async i => (await page.$$('#photos .ph[data-id]'))[i].boundingBox();
  const a0 = await dragTile(0), a1 = await dragTile(1);
  // mouse drag: second photo onto the first slot
  await page.mouse.move(a1.x + a1.width / 2, a1.y + a1.height / 2); await page.mouse.down();
  await page.mouse.move(a1.x + a1.width / 2 - 12, a1.y + a1.height / 2, { steps: 3 });
  const dragLifted = await page.evaluate(() => ({ ghost: !!document.querySelector('.dragghost'), dragging: !!document.querySelector('.phcell.dragging') }));
  await page.mouse.move(a0.x + a0.width / 2, a0.y + a0.height / 2, { steps: 8 });
  const dragTargetHl = await page.evaluate(() => !!document.querySelector('.phcell.droptarget'));
  if (shots) await page.screenshot({ path: path.join(OUT, shots + '-drag.png') });
  await page.mouse.up();
  await sleep(700);
  const dragIds1 = await page.$$eval('#photos .ph[data-id]', els => els.map(e => e.dataset.id));
  check('drag-to-reorder (mouse): lifted tile + target highlight, order swapped (' + dragIds0.join(',') + ' -> ' + dragIds1.join(',') + ')',
    dragLifted.ghost && dragLifted.dragging && dragTargetHl && dragIds1[0] === dragIds0[1] && dragIds1[1] === dragIds0[0] && !(await page.$('.dragghost')));
  // touch: press-and-hold, then drag the first photo onto the second slot
  const dragB0 = await dragTile(0), dragB1 = await dragTile(1);
  const dragCdp = await page.createCDPSession();
  const tx = dragB0.x + dragB0.width / 2, ty = dragB0.y + dragB0.height / 2;
  await dragCdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tx, y: ty }] });
  await sleep(320);
  const dragTouchLifted = await page.evaluate(() => !!document.querySelector('.dragghost'));
  for (let i = 1; i <= 8; i++) { await dragCdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: tx + (dragB1.x + dragB1.width / 2 - tx) * i / 8, y: ty }] }); await sleep(30); }
  await dragCdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(700);
  const dragIds2 = await page.$$eval('#photos .ph[data-id]', els => els.map(e => e.dataset.id));
  await dragCdp.detach();
  check('drag-to-reorder (touch hold + drag): order swapped back (' + dragIds2.join(',') + ')', dragTouchLifted && dragIds2[0] === dragIds0[0] && dragIds2[1] === dragIds0[1]);
  // persisted on the server / local store
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('#photos .ph[data-id], .nav');
  if (!(await page.$('#photos .ph[data-id]'))) { await page.click('.nav button[data-view=profile]'); await page.waitForSelector('#photos .ph[data-id]'); }
  const dragIds3 = await page.$$eval('#photos .ph[data-id]', els => els.map(e => e.dataset.id));
  check('drag-to-reorder: order persisted after reload (' + dragIds3.join(',') + ')', dragIds3.join(',') === dragIds0.join(','));

  // Profile
  await page.$eval('#pdob', el => { el.value = '1994-06-15'; el.dispatchEvent(new Event('change')); });
  const selects = await page.evaluate(() => ({
    g: !!document.querySelector('select#pgender'), o: !!document.querySelector('select#porientation'),
    gChips: document.querySelectorAll('[data-chips=gender]').length,
    gTag: (document.querySelector('#pgender') || {}).tagName, oTag: (document.querySelector('#porientation') || {}).tagName,
    gOpts: [...document.querySelectorAll('#pgender option')].map(o => o.textContent), oOpts: [...document.querySelectorAll('#porientation option')].map(o => o.textContent),
  }));
  check('profile setup: Gender and Sexual orientation are <select> drop-downs (' + selects.gTag + ', ' + selects.oTag + '), no gender chips', selects.g && selects.o && selects.gChips === 0);
  check('gender drop-down has Spectragender, not Spectrasexual (' + selects.gOpts.length + ' options)', selects.gOpts.includes('Spectragender') && !selects.gOpts.includes('Spectrasexual'));
  check('sexual orientation drop-down includes Spectrasexual (' + selects.oOpts.filter(Boolean).join(', ') + ')', selects.oOpts.includes('Spectrasexual') && selects.oOpts.includes('Bisexual'));
  await page.select('#pgender', 'woman');
  await page.select('#porientation', 'bisexual');
  await page.type('#pcity', 'London');
  await page.type('#pbio', 'Testing the app. I like long walks and honest bios.');
  await page.type('#pp_done', 'Being treated like a product.');
  // Interests: pick from the list + add a custom one (Enter key), duplicates ignored
  check('profile: interests picker with curated list (' + (await page.$$('#interestpicker [data-pick]')).length + ' options)', (await page.$$('#interestpicker [data-pick]')).length >= 24);
  await page.click('#interestpicker [data-pick="Books"]');
  await page.click('#interestpicker [data-pick="Film & cinema"]');
  await page.type('#interestinput', '  pottery   classes ');
  await page.keyboard.press('Enter');
  await page.type('#interestinput', 'POTTERY CLASSES');
  await page.click('#interestaddbtn');
  const picked = await page.$$eval('#interestpicker .chip[aria-pressed="true"]', els => els.map(e => e.textContent.replace(/\s*×$/, '').trim()));
  check('profile: interests picked + custom added once (' + picked.join(', ') + ')', JSON.stringify(picked) === JSON.stringify(['Film & cinema', 'Books', 'pottery classes']) && !!(await page.$('#profileform')));
  const tile = await page.$eval('#photos .ph[data-id]', el => { const b = el.getBoundingClientRect(); return b.width / b.height; });
  check('profile setup: photo tiles are 3:4 portrait (' + tile.toFixed(3) + ')', Math.abs(tile - 3 / 4) < 0.03);
  // Verify Bio (About you) setup has About you only (no duplicate Looking for) + matching photo caption / Crop font sizes
  const bioParts = await page.evaluate(() => {
    const crop = document.querySelector('#photos .ph .cropbtn');
    const cap = document.querySelector('#photos .phcapinput');
    return {
      aboutH: (document.querySelector('#profile-about-you .part-heading') || {}).textContent || '',
      hasDuplicateLooking: !!document.querySelector('#profile-looking-for'),
      ownSelects: ['#phaschildren', '#psmokes', '#pdrinks', '#pdrugs', '#preligious', '#ppolitics'].every(s => !!document.querySelector('#profile-about-you ' + s)),
      offenceLabel: (document.querySelector('#offence-field label') || {}).textContent || '',
      offenceBtns: [...document.querySelectorAll('[data-chips=offence] .chip')].map(c => c.textContent),
      cropFs: crop ? getComputedStyle(crop).fontSize : '',
      capFs: cap ? getComputedStyle(cap).fontSize : '',
    };
  });
  check('Bio setup: shows "About you" without duplicate Looking for block', bioParts.aboutH === 'About you' && !bioParts.hasDuplicateLooking);
  check('About you: all 6 lifestyle/political dropdowns + violent/sexual offence Yes/No click box present', bioParts.ownSelects && /violent or sexual offence/i.test(bioParts.offenceLabel) && bioParts.offenceBtns.includes('Yes') && bioParts.offenceBtns.includes('No'));
  check('Bio photos: "Add comment" font size matches Crop button (' + bioParts.capFs + ' === ' + bioParts.cropFs + ')', !!bioParts.cropFs && bioParts.capFs === bioParts.cropFs);
  await page.select('#psmokes', 'no');
  await page.select('#pdrinks', 'yes');
  await page.select('#pdrugs', 'no');
  await page.select('#preligious', 'no');
  await page.select('#ppolitics', 'left');
  await page.click('[data-chips=offence] .chip[data-val=no]');
  if (shots) await page.screenshot({ path: path.join(OUT, shots + '-profile.png'), fullPage: true });
  await page.click('#profileform button[type=submit]');
  // Onboarding advances to Seeking (Looking for)
  await page.waitForSelector('#prefsform #profile-looking-for');
  const seekingParts = await page.evaluate(() => ({
    title: (document.querySelector('.section-title') || {}).textContent || '',
    lookingH: (document.querySelector('#profile-looking-for .part-heading') || {}).textContent || '',
    lfSelects: ['#pref-children', '#pref-smokes', '#pref-drinks', '#pref-drugs', '#pref-religious'].every(s => !!document.querySelector('#profile-looking-for ' + s)),
    lfPolitics: [...document.querySelectorAll('[data-chips="pref-politics"] .chip')].map(c => c.textContent),
    orient: [...document.querySelectorAll('#profile-looking-for [data-chips=preforient] .chip')].map(c => c.textContent),
    genders: [...document.querySelectorAll('#profile-looking-for [data-chips=interested] .chip')].map(c => c.textContent),
  }));
  check('Seeking setup: heading is "Seeking" with "Looking for" section', seekingParts.title === 'Seeking' && seekingParts.lookingH === 'Looking for');
  check('Looking for: all 5 dropdowns + Political views click boxes (' + seekingParts.lfPolitics.join(' / ') + ') + Sexual orientations', seekingParts.lfSelects && seekingParts.lfPolitics.includes("Don't care") && seekingParts.lfPolitics.includes('Anarchist') && seekingParts.orient.includes('Spectrasexual') && seekingParts.genders.includes('Spectragender'));
  if (shots) await page.screenshot({ path: path.join(OUT, shots + '-seeking.png'), fullPage: true });
  await page.click('#prefsform button[type=submit]');
  await page.waitForSelector('.deck .card.top, .empty');
  // Verify 5-tab bottom nav (Discover, Matches, Invites, Bio, Seeking) fits cleanly at 390px without overflow or wrapping
  const nav5 = await page.evaluate(() => {
    const nav = document.querySelector('.nav');
    const btns = [...document.querySelectorAll('.nav button')];
    const labels = btns.map(b => b.textContent.trim());
    const views = btns.map(b => b.dataset.view);
    const fits = btns.every(b => {
      const lbl = b.querySelector('.nav-label') || b;
      return lbl.scrollWidth <= lbl.clientWidth + 1 && b.getBoundingClientRect().height <= 64;
    });
    const navOverflow = nav ? nav.scrollWidth > nav.clientWidth + 1 : true;
    const docOverflow = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
    return { labels, views, fits, navOverflow, docOverflow };
  });
  check('bottom nav (regular user): 5 tabs (' + nav5.labels.join(', ') + ') fit cleanly at 390px with no overflow',
    JSON.stringify(nav5.views) === JSON.stringify(['discover', 'matches', 'invites', 'profile', 'prefs']) &&
    JSON.stringify(nav5.labels) === JSON.stringify(['Discover', 'Matches', 'Invites', 'Bio', 'Seeking']) &&
    nav5.fits && !nav5.navOverflow && !nav5.docOverflow);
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
  // Sticky chat header: add filler messages so the page scrolls, then scroll down.
  const sticky = await page.evaluate(async () => {
    const msgs = document.getElementById('msgs');
    for (let i = 0; i < 40; i++) { const d = document.createElement('div'); d.className = 'msg ' + (i % 2 ? 'mine' : 'them'); d.textContent = 'Filler message ' + i + ' to make the chat scroll.'; msgs.appendChild(d); }
    window.scrollTo(0, 0);
    const head = document.querySelector('.chat-head');
    window.scrollTo(0, 600);
    await new Promise(r => setTimeout(r, 150));
    const r = head.getBoundingClientRect();
    const cs = getComputedStyle(head);
    const mid = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    document.getElementById('chatmenu').click();
    const menu = document.getElementById('chatmenuopts');
    const mr = menu.getBoundingClientRect();
    const menuTop = document.elementFromPoint(mr.left + mr.width / 2, mr.top + 12);
    const menuOpen = !menu.hidden && !!menuTop && menu.contains(menuTop);
    document.getElementById('chatmenu').click();
    return { scrolled: window.scrollY, top: r.top, pos: cs.position, bg: cs.backgroundColor, z: cs.zIndex, covers: !!mid && head.contains(mid), menuOpen };
  });
  if (shots) await page.screenshot({ path: path.join(OUT, shots + '-chat-sticky.png') });
  check('chat header stays pinned at the top when scrolling (scrolled ' + Math.round(sticky.scrolled) + 'px, head top ' + sticky.top.toFixed(1) + ', ' + sticky.pos + ', z ' + sticky.z + ')',
    sticky.scrolled > 100 && sticky.pos === 'sticky' && Math.abs(sticky.top) < 2 && sticky.covers);
  check('chat header has a solid/frosted background (' + sticky.bg + ') and the menu opens on top', !/rgba[(]0, 0, 0, 0[)]/.test(sticky.bg) && sticky.menuOpen);
  await page.evaluate(() => { window.scrollTo(0, 0); });

  // Pass button, matches list, persistence after reload
  await page.click('#backmatches');
  await page.waitForSelector('.thread');
  const threads = await page.$$eval('.thread .t-name', els => els.map(e => e.textContent));
  check('matches list shows matches (' + threads.join(', ') + ')', threads.length >= 2);

  // Matches list search + in-chat search
  {
    const totalBefore = (await page.$$('.mswipe')).length;
    const firstName = await page.$eval('.mswipe .t-name', e => e.textContent.trim());
    await page.waitForSelector('#msearchinput', { timeout: 4000 });
    // 1) Filter by match name, then clear
    await page.click('#msearchinput');
    await page.type('#msearchinput', firstName);
    await sleep(300);
    const byName = await page.$$eval('.mswipe .t-name', els => els.map(e => e.textContent.trim()));
    check('matches search: typing "' + firstName + '" filters rows (' + totalBefore + ' -> ' + byName.length + ')',
      byName.length >= 1 && byName.length <= totalBefore && byName.every(n => n.toLowerCase().includes(firstName.toLowerCase())));
    if (shots) await page.screenshot({ path: path.join(OUT, shots + '-match-search-name.png') });
    await page.click('#msearchclear');
    await sleep(200);
    const afterClear = (await page.$$('.mswipe')).length;
    check('matches search: clear restores all rows (' + afterClear + ' === ' + totalBefore + ')', afterClear === totalBefore);

    // 2) Search a word from a chat message ("Lovely") -> finds that match and shows snippet
    await page.type('#msearchinput', 'Lovely');
    await sleep(350);
    const msgSearch = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.mswipe')];
      const marks = [...document.querySelectorAll('.mswipe mark.search-hit')].map(m => m.textContent);
      const snippets = rows.map(r => (r.querySelector('.t-last') || {}).textContent || '');
      return { count: rows.length, marks, snippets };
    });
    if (shots) await page.screenshot({ path: path.join(OUT, shots + '-match-search-msg.png') });
    check('matches search: searching message word "Lovely" finds match with snippet (' + JSON.stringify(msgSearch) + ')',
      msgSearch.count >= 1 && msgSearch.snippets.some(s => /Lovely/i.test(s)) && msgSearch.marks.some(m => /Lovely/i.test(m)));

    // 3) Tap that message-matched row -> opens chat with search bar at top & pre-filled highlight
    await page.click('.mswipe .mswipe-row');
    await page.waitForSelector('#chatsearchinput', { timeout: 4000 });
    await sleep(300);
    // Send a second message with "Lovely" so we can verify 1 / 2 -> Next -> 2 / 2 -> Prev -> 1 / 2
    await page.type('#msginput', 'Lovely to chat more!');
    await page.click('#composer button[type=submit]');
    await page.waitForFunction(() => [...document.querySelectorAll('.msg.mine .msgtext')].some(e => e.textContent.includes('Lovely to chat more')));
    // Clear and re-type in #chatsearchinput to exercise fresh in-chat search
    await page.click('#chatsearchclear');
    await sleep(100);
    await page.type('#chatsearchinput', 'Lovely');
    await sleep(250);
    const cs1 = await page.evaluate(() => ({
      hits: document.querySelectorAll('#msgs mark.search-hit').length,
      active: document.querySelectorAll('#msgs mark.search-hit.active').length,
      count: (document.querySelector('#chatsearchcount') || {}).textContent || '',
      prevVis: !document.querySelector('#chatsearchprev').hidden,
      nextVis: !document.querySelector('#chatsearchnext').hidden,
      inHead: !!document.querySelector('.chat-head #chatsearchinput'),
    }));
    if (shots) await page.screenshot({ path: path.join(OUT, shots + '-chat-search.png') });
    check('in-chat search: bar pinned in header, highlights bubbles & shows counter (' + JSON.stringify(cs1) + ')',
      cs1.inHead && cs1.hits >= 2 && cs1.active === 1 && /^1 \/ [2-9]/.test(cs1.count) && cs1.prevVis && cs1.nextVis);

    await page.click('#chatsearchnext');
    await sleep(150);
    const cs2 = await page.$eval('#chatsearchcount', e => e.textContent);
    check('in-chat search: Next steps to 2 / N (' + cs2 + ')', /^2 \/ [2-9]/.test(cs2));

    await page.click('#chatsearchprev');
    await sleep(150);
    const cs3 = await page.$eval('#chatsearchcount', e => e.textContent);
    check('in-chat search: Prev steps back to 1 / N (' + cs3 + ')', /^1 \/ [2-9]/.test(cs3));

    await page.click('#chatsearchclear');
    await sleep(150);
    const csCleared = await page.evaluate(() => ({
      hits: document.querySelectorAll('#msgs mark.search-hit').length,
      countHidden: document.querySelector('#chatsearchcount').hidden,
    }));
    check('in-chat search: Clear removes highlights and hides counter (' + JSON.stringify(csCleared) + ')',
      csCleared.hits === 0 && csCleared.countHidden);

    await page.click('#backmatches');
    await page.waitForSelector('.mswipe', { timeout: 4000 });
  }

  // Swipe right on a match row: Unmatch / Report, "Are you sure?", Undo
  {
    const rowsBefore = await page.$$eval('.mswipe', els => els.map(e => Number(e.dataset.mid)));
    const first = await page.$('.mswipe');
    const box = first && await first.boundingBox();
    if (box) {
      const y = box.y + box.height / 2, x0 = box.x + 40;
      await page.touchscreen.touchStart(x0, y);
      for (let i = 1; i <= 10; i++) { await page.touchscreen.touchMove(x0 + i * 20, y); await sleep(16); }
      await page.touchscreen.touchEnd();
      await sleep(400);
    }
    const rev = await page.evaluate(() => {
      const w = document.querySelector('.mswipe'); if (!w) return null;
      const wr = w.getBoundingClientRect();
      const vis = sel => { const b = w.querySelector(sel); const r = b.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.left >= wr.left - 1 && !!t && (t === b || b.contains(t)); };
      return { open: w.classList.contains('open'), unmatch: vis('.mswipe-btn.unmatch'), report: vis('.mswipe-btn.report'), hash: location.hash, chat: !!document.querySelector('.chat-head'), name: w.querySelector('.t-name').textContent };
    });
    if (shots) await page.screenshot({ path: path.join(OUT, shots + '-match-swipe.png') });
    check('matches: swipe right reveals Unmatch and Report (' + JSON.stringify(rev) + ')', !!rev && rev.open && rev.unmatch && rev.report && !rev.chat);
    await page.click('.mswipe.open .mswipe-btn.unmatch');
    await page.waitForSelector('#unmatchyes', { timeout: 4000 }).catch(() => {});
    const conf = await page.evaluate(() => { const o = document.querySelector('.unmatchoverlay'); return o ? o.textContent : ''; });
    check('matches: tapping Unmatch asks "Are you sure?" with Yes, unmatch + Cancel', /Are you sure\?/.test(conf) && /Yes, unmatch/.test(conf) && /Cancel/.test(conf));
    if (shots) await page.screenshot({ path: path.join(OUT, shots + '-match-unmatch-confirm.png') });
    await page.click('#unmatchcancel');
    await sleep(200);
    check('matches: Cancel keeps the match', !(await page.$('.unmatchoverlay')) && (await page.$$('.mswipe')).length === rowsBefore.length);
    // Re-open actions via the desktop-friendly ⋯ button, then confirm.
    await page.$eval('.mswipe .mswipe-more', b => b.click());
    await sleep(300);
    await page.click('.mswipe.open .mswipe-btn.unmatch');
    await page.waitForSelector('#unmatchyes');
    await page.click('#unmatchyes');
    await page.waitForSelector('#undotoast.show', { timeout: 4000 }).catch(() => {});
    await sleep(300);
    const afterUn = await page.evaluate(() => ({ ids: [...document.querySelectorAll('.mswipe')].map(e => Number(e.dataset.mid)), toast: (document.querySelector('#undotoast.show') || {}).textContent || '', undo: !!document.querySelector('#undotoast.show #undotoastbtn') }));
    if (shots) await page.screenshot({ path: path.join(OUT, shots + '-match-undo-toast.png') });
    check('matches: confirming unmatch removes the row (' + rowsBefore.length + ' -> ' + afterUn.ids.length + ')', afterUn.ids.length === rowsBefore.length - 1 && !afterUn.ids.includes(rowsBefore[0]));
    check('matches: Undo toast shows "' + afterUn.toast.trim() + '"', /^Unmatched with /.test(afterUn.toast.trim()) && /Undo/.test(afterUn.toast) && afterUn.undo);
    await page.click('#undotoastbtn');
    await page.waitForFunction(n => document.querySelectorAll('.mswipe').length === n, { timeout: 4000 }, rowsBefore.length).catch(() => {});
    const afterUndo = await page.evaluate(() => ({ ids: [...document.querySelectorAll('.mswipe')].map(e => Number(e.dataset.mid)), toast: !!document.querySelector('#undotoast.show') }));
    check('matches: Undo restores the match (' + afterUndo.ids.length + ' rows)', afterUndo.ids.length === rowsBefore.length && afterUndo.ids.includes(rowsBefore[0]) && !afterUndo.toast);
    // Tapping a row still opens the chat.
    await page.click('.mswipe .mswipe-row');
    await page.waitForSelector('.chat-head', { timeout: 4000 }).catch(() => {});
    check('matches: tapping a match row still opens the chat', !!(await page.$('.chat-head')));
    if (await page.$('#backmatches')) await page.click('#backmatches');
    await page.waitForSelector('.mswipe');
  }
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
  // Interests on Discover cards: bubbles at the bottom, no duplicate gender / looking-for bubbles
  const dc = await page.evaluate(() => {
    const card = document.querySelector('.deck .card.top'); if (!card) return null;
    const info = card.querySelector('.info'); info.scrollTop = info.scrollHeight;
    const ph = card.querySelector('.photo').getBoundingClientRect();
    return { interests: [...card.querySelectorAll('.interest[data-interest]')].map(b => b.textContent), previewBadges: card.querySelectorAll('.previewbadges').length, ratio: ph.width / ph.height, id: card.dataset.id };
  });
  check('discover: card shows interest bubbles (' + (dc && dc.interests.join(', ')) + ')', !!dc && dc.interests.length > 0);
  check('discover: card photo is 3:4 portrait (' + (dc && dc.ratio.toFixed(3)) + ')', !!dc && Math.abs(dc.ratio - 3 / 4) < 0.03);
  if (dc && dc.interests.length) {
    const tag = dc.interests[0];
    await page.click('.deck .card.top .interest[data-interest]');
    await page.waitForSelector('#interestsheet', { timeout: 5000 }).catch(() => {});
    await page.waitForFunction(() => { const s = document.getElementById('interestsub'); return s && !/Finding/.test(s.textContent); }, { timeout: 5000 }).catch(() => {});
    const sh = await page.evaluate(() => {
      const o = document.getElementById('interestsheet'); if (!o) return null;
      return { title: o.querySelector('#interesttitle').textContent, people: [...o.querySelectorAll('.interestperson')].map(b => b.querySelector('.ip-name').textContent.trim() + ' | ' + b.querySelector('.ip-meta').textContent.trim()), top: document.querySelector('.deck .card.top') && document.querySelector('.deck .card.top').dataset.id };
    });
    check('interest sheet opens for "' + tag + '" (' + (sh && sh.title) + '): ' + (sh ? sh.people.join('; ') : ''), !!sh && sh.title.toLowerCase().startsWith(tag.toLowerCase()) && sh.people.length >= 1);
    check('tapping an interest bubble does not swipe the card', !!sh && sh.top === dc.id);
    const kms = (sh ? sh.people : []).map(t => { const m = /(\d+) km away/.exec(t); return m ? Number(m[1]) : (/under 1 km/.test(t) ? 0 : null); }).filter(x => x != null);
    check('interest sheet lists people nearest first (' + kms.join(', ') + ' km)', kms.every((v, i) => i === 0 || kms[i - 1] <= v));
    if (shots) { await sleep(300); await page.screenshot({ path: path.join(OUT, shots + '-interest.png') }); }
    if (sh && sh.people.length) {
      await page.click('#interestsheet .interestperson');
      await page.waitForSelector('.interestprofile .card', { timeout: 5000 }).catch(() => {});
      const ip = await page.evaluate(() => { const o = document.querySelector('.interestprofile'); if (!o) return null; const ph = o.querySelector('.photo').getBoundingClientRect(); return { name: o.querySelector('.card .name').textContent.trim(), action: !!(o.querySelector('#iplike') || o.querySelector('#ipchat')), ratio: ph.width / ph.height, interests: o.querySelectorAll('.interest').length }; });
      check('interest sheet: tapping a person shows their full card with an action (' + (ip && ip.name) + '), 3:4 portrait photo (' + (ip && ip.ratio.toFixed(3)) + ')', !!ip && ip.action && Math.abs(ip.ratio - 3 / 4) < 0.03);
      if (ip) { await page.click('.interestprofile #ipclose'); await sleep(150); }
    }
    if (await page.$('#interestclose')) { await page.click('#interestclose'); await sleep(150); }
    check('interest sheet closes', !(await page.$('#interestsheet')) && !(await page.$('.interestprofile')));
  }

  await page.click('.nav button[data-view=profile]');
  await page.waitForSelector('#profileform');
  // Location search checker + map picker
  {
    const ui = await page.evaluate(() => ({ check: !!document.querySelector('#loccheck'), map: !!document.querySelector('#locmap'), me: !!document.querySelector('#locme'), label: (document.querySelector('label[for=pcity]') || {}).textContent }));
    check('location: Check location, Choose on map and Use my location buttons beside the Location field (' + ui.label + ')', ui.check && ui.map && ui.me);
    await page.$eval('#pcity', el => { el.value = ''; });
    await page.click('#pcity');
    await page.type('#pcity', 'Greenwich');
    await sleep(900);
    const live = await page.$$eval('#locresults li[data-i] .locname', els => els.map(e => e.textContent)).catch(() => []);
    await page.click('#loccheck');
    await page.waitForSelector('#locresults li[data-i]', { timeout: 8000 }).catch(() => {});
    const opts = await page.$$eval('#locresults li[data-i] .locname', els => els.map(e => e.textContent));
    check('location: typing Greenwich + Check location lists distinct Greenwiches (' + opts.join(' | ') + '); live suggestions: ' + live.length, opts.includes('Greenwich, London, United Kingdom') && opts.includes('Greenwich, New York, United States'));
    const fitsList = await page.evaluate(() => { const l = document.getElementById('locresults').getBoundingClientRect(); return l.left >= 0 && l.right <= document.documentElement.clientWidth; });
    check('location: results list fits the 390px screen', fitsList);
    if (shots) await page.screenshot({ path: path.join(OUT, shots + '-location-results.png') });
    const nyIdx = opts.indexOf('Greenwich, New York, United States');
    if (nyIdx >= 0) { const sel = '#locresults li[data-i="' + nyIdx + '"]'; await page.$eval(sel, el => el.scrollIntoView({ block: 'center' })); await sleep(150); await page.click(sel); }
    await sleep(200);
    const picked = await page.evaluate(() => ({ v: document.getElementById('pcity').value, pill: (document.getElementById('locpill') || {}).textContent || '', hidden: document.getElementById('locresults').hidden }));
    check('location: picking Greenwich, New York fills the field (' + picked.v + ') and shows the confirmed pill (' + picked.pill + ')', picked.v === 'Greenwich, New York' && /✓ Greenwich, New York \(43\.09, -73\.50\)/.test(picked.pill) && picked.hidden);
    await page.click('#profileform button[type=submit]');
    await sleep(800);
    await page.click('.nav button[data-view=discover]'); await sleep(500);
    await page.click('.nav button[data-view=profile]'); await page.waitForSelector('#profileform');
    const saved = await page.evaluate(() => ({ v: document.getElementById('pcity').value, pill: (document.getElementById('locpill') || {}).textContent || '' }));
    check('location: saved pick survives reload of the profile (' + saved.v + ', ' + saved.pill + ')', saved.v === 'Greenwich, New York' && /43\.09, -73\.50/.test(saved.pill));
    // Choose on map
    await page.click('#locmap');
    await page.waitForSelector('#locmapmodal #locmapview', { timeout: 5000 }).catch(() => {});
    await sleep(2500);
    const m1 = await page.evaluate(() => { const m = document.getElementById('locmapmodal'); if (!m) return null; const imgs = [...m.querySelectorAll('.locmaptiles img')]; const b = m.querySelector('#locmapview').getBoundingClientRect(); const pin = m.querySelector('#locmappin'); return { tiles: imgs.length, loaded: imgs.filter(i => i.complete && i.naturalWidth > 0).length, w: Math.round(b.width), inView: b.left >= 0 && b.right <= document.documentElement.clientWidth, pin: !pin.hidden, info: m.querySelector('#locmapinfo').textContent, confirm: !!m.querySelector('#locmapconfirm') }; });
    check('location: Choose on map opens a tile map with the pin (' + JSON.stringify(m1) + ')', !!m1 && m1.tiles > 0 && m1.pin && m1.inView && m1.confirm);
    check('location: map tiles load from OpenStreetMap (' + (m1 ? m1.loaded + '/' + m1.tiles : 'no map') + ')', !!m1 && m1.loaded > 0);
    if (m1) {
      if (shots) await page.screenshot({ path: path.join(OUT, shots + '-location-map.png') });
      const box = await (await page.$('#locmapview')).boundingBox();
      await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.35);
      await sleep(1500);
      const m2 = await page.evaluate(() => { const pin = document.querySelector('#locmappin'); const v = document.querySelector('#locmapview').getBoundingClientRect(); const t = new DOMMatrixReadOnly(getComputedStyle(pin).transform); return { x: Math.round(v.left + t.m41), y: Math.round(v.top + t.m42), info: document.querySelector('#locmapinfo').textContent }; });
      const tx = box.x + box.width * 0.3, ty = box.y + box.height * 0.35;
      check('location: tapping the map moves the pin (' + Math.round(m2.x) + ',' + Math.round(m2.y) + ' vs tap ' + Math.round(tx) + ',' + Math.round(ty) + '; ' + m2.info.trim() + ')', Math.abs(m2.x - tx) < 4 && Math.abs(m2.y - ty) < 10);
      await page.click('#loczoomin'); await sleep(800);
      await page.click('#locmapconfirm');
      await sleep(300);
      const after = await page.evaluate(() => ({ open: !!document.getElementById('locmapmodal'), pill: (document.getElementById('locpill') || {}).textContent || '' }));
      check('location: confirming the map pin closes the map and updates the confirmed coordinates (' + after.pill + ')', !after.open && /✓/.test(after.pill) && !/43\.09, -73\.50/.test(after.pill));
    }
    // Put London back so the rest of the flow is unchanged.
    await page.$eval('#pcity', el => { el.value = ''; });
    await page.type('#pcity', 'London');
    await page.keyboard.press('Escape');
    await page.click('#profileform button[type=submit]');
    await sleep(800);
    await page.click('.nav button[data-view=profile]'); await page.waitForSelector('#profileform');
  }
  // View profile preview
  check('profile: View profile button near the top', !!(await page.$('#viewprofile')));
  await page.click('#viewprofile');
  await page.waitForSelector('#profilepreview .card', { timeout: 5000 }).catch(() => {});
  const pv = await page.evaluate(() => {
    const o = document.getElementById('profilepreview'); if (!o) return null;
    const card = o.querySelector('.card');
    return { name: card.querySelector('.name').textContent.trim(), photos: card.querySelectorAll('.dots i').length, report: !!o.querySelector('.reportflag'), actions: !!o.querySelector('.round'), close: !!o.querySelector('#previewclose'), badges: o.querySelectorAll('.previewbadges .badge').length, bio: !!card.querySelector('.bio'), src: card.querySelector('.photo img').getAttribute('src') };
  });
  const pv2 = await page.evaluate(() => { const o = document.getElementById('profilepreview'); if (!o) return null; const ph = o.querySelector('.photo').getBoundingClientRect(); return { interests: [...o.querySelectorAll('.interest[data-interest]')].map(b => b.textContent), ratio: ph.width / ph.height, badges: [...o.querySelectorAll('.badges .badge')].map(b => b.textContent) }; });
  check('preview: saved interests show as bubbles (' + (pv2 && pv2.interests.join(', ')) + ')', !!pv2 && JSON.stringify(pv2.interests) === JSON.stringify(['Books', 'Film & cinema', 'pottery classes']));
  check('preview: no duplicate gender / looking-for bubbles (' + (pv2 && pv2.badges.join(', ')) + ')', !!pv2 && !pv2.badges.some(b => /^(Woman|Man|Female|Male|Non-binary)$/.test(b.trim()) || /^Looking for:/.test(b.trim())));
  check('preview: photo is 3:4 portrait (' + (pv2 && pv2.ratio.toFixed(3)) + ')', !!pv2 && Math.abs(pv2.ratio - 3 / 4) < 0.03);
  check('preview: modal shows own card (' + (pv && pv.name) + ') with bio, no Report / Pass / Like, Close button', !!pv && /^Casey/.test(pv.name) && pv.bio && !pv.report && !pv.actions && pv.close);
  if (shots) await page.screenshot({ path: path.join(OUT, shots + '-preview.png') });
  if (pv) { await page.click('#previewclose'); await sleep(150); }
  check('preview: Close (×) closes the modal', !(await page.$('#profilepreview')));

  // ---------- Photo comments + vertical photo reel ----------
  await page.click('.nav button[data-view=profile]');
  await page.waitForSelector('#photos .phcapinput');
  const capInputs = await page.$$('#photos .phcapinput');
  check('profile setup: a comment field under each photo (' + capInputs.length + ')', capInputs.length === 2);
  const CAP1 = 'Sunday <market> stroll';
  await capInputs[0].click();
  await capInputs[0].type(CAP1);
  await page.keyboard.press('Enter');
  await page.waitForFunction(c => { const i = document.querySelector('#photos .phcapinput'); return i && !i.disabled && i.value === c; }, { timeout: 5000 }, CAP1).catch(() => {});
  await sleep(500);
  const savedCap = await page.$eval('#photos .phcapinput', el => el.value);
  check('profile setup: photo comment saved (' + savedCap + ')', savedCap === CAP1);
  if (shots) await page.screenshot({ path: path.join(OUT, shots + '-photo-comment.png'), fullPage: true });
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('.nav');
  await page.click('.nav button[data-view=profile]');
  await page.waitForSelector('#photos .phcapinput');
  check('profile setup: photo comment persists after reload', (await page.$eval('#photos .phcapinput', el => el.value)) === CAP1);

  const reelState = sel => page.evaluate(sel => {
    const card = document.querySelector(sel + ' .card.top') || document.querySelector(sel + ' .card'); if (!card) return null;
    const reel = card.querySelector('.photoreel'); if (!reel) return null;
    const cs = getComputedStyle(reel);
    const hint = card.querySelector('.vhint');
    return {
      slides: reel.querySelectorAll('.photoslide').length, vind: card.querySelectorAll('.vind button').length, on: [...card.querySelectorAll('.vind button')].findIndex(b => b.classList.contains('on')),
      hint: !!hint && !hint.classList.contains('gone') && getComputedStyle(hint).display !== 'none', hintAnim: hint ? getComputedStyle(hint.querySelector('i')).animationName : null,
      snap: cs.scrollSnapType, oy: cs.overflowY, ta: cs.touchAction, sbw: cs.scrollbarWidth,
      idx: Math.round(reel.scrollTop / Math.max(1, reel.clientHeight)), auto: reel.dataset.autoscroll, taps: card.querySelectorAll('.tap').length, hd: card.querySelectorAll('.dots').length,
      captions: [...reel.querySelectorAll('.photocaption span')].map(e => e.textContent), rawHtml: /<market>|<b>/.test(reel.innerHTML),
      ratio: (() => { const b = card.querySelector('.photo').getBoundingClientRect(); return b.width / b.height; })(),
    };
  }, sel);

  await page.click('#viewprofile');
  await page.waitForSelector('#profilepreview .photoreel');
  await sleep(300);
  let rs = await reelState('#profilepreview');
  check('preview: vertical photo reel (' + rs.slides + ' slides, snap ' + rs.snap + ', overflow-y ' + rs.oy + ', touch-action ' + rs.ta + '), no old tap zones / horizontal dots', rs.slides === 2 && /mandatory/.test(rs.snap) && rs.oy === 'auto' && rs.ta === 'pan-y' && rs.taps === 0 && rs.hd === 0);
  check('preview: 3:4 portrait frame kept (' + rs.ratio.toFixed(3) + ')', Math.abs(rs.ratio - 3 / 4) < 0.03);
  check('preview: vertical indicator (' + rs.vind + ' segments) and swipe up/down suggestion dot (' + rs.hintAnim + ')', rs.vind === 2 && rs.hint && rs.hintAnim === 'vhintbob');
  check('preview: saved photo comment shown on the photo, escaped (' + JSON.stringify(rs.captions) + ')', rs.captions.length === 1 && rs.captions[0] === CAP1 && !rs.rawHtml);
  await sleep(2200);
  const rs2 = await reelState('#profilepreview');
  check('preview: auto-scroll moves up to the next photo by itself (photo ' + (rs2.idx + 1) + ', indicator ' + rs2.on + ')', rs.idx === 0 && rs2.idx === 1 && rs2.on === 1);
  if (shots) await page.screenshot({ path: path.join(OUT, shots + '-reel-preview.png') });
  const rb = await (await page.$('#profilepreview .photoreel')).boundingBox();
  await page.touchscreen.tap(rb.x + rb.width / 2, rb.y + rb.height / 2);
  await sleep(200);
  const rs3 = await reelState('#profilepreview');
  await sleep(3400);
  const rs4 = await reelState('#profilepreview');
  check('preview: tapping the photo stops auto-scroll (' + rs3.auto + ') and hides the suggestion dot', rs3.auto === 'stopped' && !rs3.hint && rs4.idx === rs3.idx);
  {
    const ridx = () => page.evaluate(() => { const reel = document.querySelector('#profilepreview .photoreel'); return { idx: Math.round(reel.scrollTop / reel.clientHeight), top: Math.round(document.querySelector('#profilepreview .card').scrollTop) }; });
    await page.$eval('#profilepreview .photoreel', el => { el.scrollTop = 0; });
    await page.$eval('#profilepreview .card', el => { el.scrollTop = 0; }); await sleep(300);
    const pb2 = await (await page.$('#profilepreview .photoreel')).boundingBox();
    await page.touchscreen.tap(pb2.x + pb2.width / 2, pb2.y + pb2.height * 0.75); await sleep(900);
    const t1 = await ridx();
    await page.touchscreen.tap(pb2.x + pb2.width / 2, pb2.y + pb2.height * 0.25); await sleep(900);
    const t2 = await ridx();
    check('preview: tapping the bottom of the photo advances to the next photo (' + (t1.idx + 1) + '), tapping the top goes back (' + (t2.idx + 1) + ')', t1.idx === 1 && t2.idx === 0);
    const cdp2 = await page.createCDPSession();
    const ib2 = await (await page.$('#profilepreview .info')).boundingBox();
    const cb2 = await (await page.$('#profilepreview .card')).boundingBox();
    const y2 = Math.min(ib2.y + 40, cb2.y + cb2.height - 15);
    const x2 = ib2.x + ib2.width / 2;
    await cdp2.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x2, y: y2 }] });
    for (let i = 1; i <= 10; i++) { await cdp2.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x2, y: y2 - (y2 - cb2.y - 10) * i / 10 }] }); await sleep(16); }
    await cdp2.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(1000);
    const sc = await page.evaluate(() => { const card = document.querySelector('#profilepreview .card'); const pr = card.querySelector('.photo').getBoundingClientRect(), cr = card.getBoundingClientRect(); return { top: Math.round(card.scrollTop), shown: Math.round(Math.max(0, pr.bottom - cr.top)), pos: getComputedStyle(card.querySelector('.photo')).position }; });
    check('preview: swiping up on the profile text scrolls the photo up and away with it (card scrollTop ' + sc.top + ', photo visible ' + sc.shown + 'px, photo position ' + sc.pos + ')', sc.top > 50 && sc.shown < pb2.height - 50 && sc.pos !== 'sticky' && sc.pos !== 'fixed');
    await page.$eval('#profilepreview .card', el => { el.scrollTop = 0; }); await sleep(300);
  }
  await page.click('#profilepreview .vind button');
  await sleep(900);
  const rs5 = await reelState('#profilepreview');
  check('preview: tapping the first indicator segment scrolls back to photo 1 (' + (rs5.idx + 1) + ')', rs5.idx === 0 && rs5.on === 0);
  // Auto-scroll runs one full pass, returns to photo 1 and stops (no looping)
  await page.click('#previewclose'); await sleep(200);
  await page.click('#viewprofile');
  await page.waitForSelector('#profilepreview .photoreel');
  const passSeq = [];
  for (let k = 0; k < 16; k++) { const st = await reelState('#profilepreview'); passSeq.push(st.idx + ':' + st.auto); await sleep(500); }
  const passIdx = passSeq.map(x => Number(x.split(':')[0]));
  const lastAuto = passSeq[passSeq.length - 1].split(':')[1];
  check('preview: auto-scroll does one full pass then returns to photo 1 and stops (' + passSeq.join(' ') + ')', passIdx.includes(1) && passIdx[passIdx.length - 1] === 0 && lastAuto === 'done' && passIdx.lastIndexOf(1) < passIdx.length - 1);
  await page.click('#previewclose'); await sleep(200);

  // Discover: find a multi-photo card and check vertical scrolling does not swipe the card
  await page.click('.nav button[data-view=discover]');
  await page.waitForSelector('.deck .card.top, .empty');
  let found = null;
  for (let k = 0; k < 12; k++) {
    const st = await reelState('#deck');
    if (st && st.slides > 1) { found = st; break; }
    if (!(await page.$('#btnpass'))) break;
    await page.click('#btnpass'); await sleep(600);
  }
  check('discover: found a multi-photo card' + (found ? ' with captions ' + JSON.stringify(found.captions) : ''), !!found);
  if (found) {
    check('discover: vertical indicator + suggestion dot on multi-photo card, auto-scroll on (' + found.auto + ')', found.vind === found.slides && found.hint && found.auto === 'on');
    const beforeId = await page.$eval('.deck .card.top', el => el.dataset.id);
    const pb = await (await page.$('.deck .card.top .photoreel')).boundingBox();
    const x = pb.x + pb.width / 2, yb = pb.y + pb.height * 0.75, yt = pb.y + pb.height * 0.25;
    // vertical touch drag (up) inside the photo reel
    const cdp = await page.createCDPSession();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: yb }] });
    for (let i = 1; i <= 8; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 6, y: yb - (yb - yt) * i / 8 }] }); await sleep(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(900);
    const afterId = await page.$eval('.deck .card.top', el => el.dataset.id).catch(() => null);
    const ds = await reelState('#deck');
    check('discover: vertical swipe on photos does not pass/like the card (same card: ' + (afterId === beforeId) + '), photo now ' + (ds && ds.idx + 1) + ', auto-scroll ' + (ds && ds.auto), afterId === beforeId && ds && ds.auto === 'stopped' && !(await page.$('#matchoverlay')));
    // mostly-horizontal drag starting on the photo still swipes the card
    if (await page.$('#btnpass')) {
      await page.mouse.move(x, pb.y + pb.height / 2); await page.mouse.down();
      for (let i = 1; i <= 10; i++) await page.mouse.move(x - i * 18, pb.y + pb.height / 2 + i, { steps: 1 });
      await page.mouse.up();
      await sleep(800);
      const id3 = await page.$eval('.deck .card.top', el => el.dataset.id).catch(() => null);
      check('discover: horizontal swipe starting on the photo still passes', id3 !== beforeId);
    }
    if (shots) await page.screenshot({ path: path.join(OUT, shots + '-reel-discover.png') });
  }
  // Unified card scroll + tap to change photo (Richard's UX clarification)
  await page.click('.nav button[data-view=discover]');
  await page.waitForSelector('.deck .card.top, .empty');
  {
    const cdp = await page.createCDPSession();
    const vswipe = async (x, y1, y2) => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y1 }] });
      for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y1 + (y2 - y1) * i / 10 }] }); await sleep(16); }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(1000);
    };
    const cst = () => page.evaluate(() => { const card = document.querySelector('.deck .card.top'); if (!card) return null; const reel = card.querySelector('.photoreel'); const pr = card.querySelector('.photo').getBoundingClientRect(), cr = card.getBoundingClientRect(); return { id: card.dataset.id, overflow: getComputedStyle(card).overflowY, scrollable: card.scrollHeight > card.clientHeight, top: Math.round(card.scrollTop), shown: Math.round(Math.max(0, pr.bottom - cr.top)), photoH: Math.round(pr.height), sticky: getComputedStyle(card.querySelector('.photo')).position, idx: Math.round(reel.scrollTop / reel.clientHeight), slides: reel.querySelectorAll('.photoslide').length }; });
    for (let k = 0; k < 10; k++) { const c = await cst(); if (c && c.slides > 1) break; if (!(await page.$('#btnpass'))) break; await page.click('#btnpass'); await sleep(600); }
    await page.$eval('.deck .card.top', c => { c.scrollTop = 0; }); await sleep(200);
    let c0 = await cst();
    const ib = await (await page.$('.deck .card.top .info')).boundingBox();
    const cb = await (await page.$('.deck .card.top')).boundingBox();
    const iy = Math.min(ib.y + 40, cb.y + cb.height - 15);
    await vswipe(ib.x + ib.width / 2, iy, Math.max(cb.y + 10, iy - 260));
    const c1 = await cst();
    check('discover: card scrolls as one (' + c0.overflow + '), swiping up on the profile text scrolls the photo up and away (photo visible ' + c0.shown + 'px -> ' + c1.shown + 'px), photo not sticky (' + c1.sticky + ')', c0.scrollable && c1.top > 50 && c1.shown < c0.shown - 50 && c1.sticky !== 'sticky' && c1.sticky !== 'fixed' && c1.id === c0.id);
    if (shots) await page.screenshot({ path: path.join(OUT, shots + '-unified-scroll.png') });
    await page.$eval('.deck .card.top', c => { c.scrollTop = 0; const r = c.querySelector('.photoreel'); if (r) r.scrollTop = 0; }); await sleep(300);
    if (c0.slides > 1) {
      const pb = await (await page.$('.deck .card.top .photoreel')).boundingBox();
      await page.touchscreen.tap(pb.x + pb.width / 2, pb.y + pb.height * 0.75); await sleep(900);
      const t1 = await cst();
      await page.touchscreen.tap(pb.x + pb.width / 2, pb.y + pb.height * 0.25); await sleep(900);
      const t2 = await cst();
      check('discover: tapping the bottom of the photo advances to the next photo (' + (t1.idx + 1) + '), tapping the top goes back (' + (t2.idx + 1) + ')', t1.idx === 1 && t2.idx === 0 && t1.top === 0);
    }
  }

  await page.click('.nav button[data-view=profile]');
  await page.waitForSelector('#photos .ph[data-id]');
  // Re-crop an existing photo (Crop button) keeps its slot
  const idsBefore = await page.$$eval('#photos .ph[data-id]', els => els.map(e => e.dataset.id));
  const srcBefore = await page.$eval('#photos .ph[data-id] img', el => el.src);
  check('profile: each photo has a Crop button (' + (await page.$$('#photos [data-crop]')).length + ')', (await page.$$('#photos [data-crop]')).length === idsBefore.length && idsBefore.length > 0);
  await page.click('#photos .ph[data-id] [data-crop]');
  if (await cropSave('re-crop')) {
    await page.click('#cropsave');
    await page.waitForFunction(src => { const i = document.querySelector('#photos .ph[data-id] img'); return !document.getElementById('cropmodal') && i && i.src !== src; }, { timeout: 8000 }, srcBefore).catch(() => {});
    const idsAfter = await page.$$eval('#photos .ph[data-id]', els => els.map(e => e.dataset.id));
    const srcAfter = await page.$eval('#photos .ph[data-id] img', el => el.src);
    check('re-crop: photo replaced in the same slot with the new image', JSON.stringify(idsAfter) === JSON.stringify(idsBefore) && srcAfter !== srcBefore);
  }
  if (shots) await page.screenshot({ path: path.join(OUT, shots + '-profile-photos.png'), fullPage: true });
  // Password Show/Hide toggle (checked on the Log in tab after logout, below) and Discover undo layout
  await page.click('.nav button[data-view=discover]');
  await page.waitForSelector('.deck .card.top, .empty');
  if (await page.$('.actions.has-undo #btnundo')) {
    const lay = await page.evaluate(() => {
      const r = s => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, w: b.width, cx: b.left + b.width / 2 }; };
      return { undo: r('#btnundo'), pass: r('#btnpass'), like: r('#btnlike'), bar: r('.actions'), vw: document.documentElement.clientWidth };
    });
    if (lay.pass && lay.like) {
      const mid = (lay.pass.cx + lay.like.cx) / 2;
      check('undo button is small (' + Math.round(lay.undo.w) + 'px) and left of Pass', lay.undo.w <= 42 && lay.undo.r <= lay.pass.l);
      check('Pass and Like stay centred (mid ' + Math.round(mid) + ' vs bar centre ' + Math.round((lay.bar.l + lay.bar.r) / 2) + ')', Math.abs(mid - (lay.bar.l + lay.bar.r) / 2) < 3);
    }
  }

  // Lifestyle & political filters: Bio tab persistence + Seeking tab persistence + Discover Filters sheet
  await page.click('.nav button[data-view=profile]');
  await page.waitForSelector('#profile-about-you');
  const profSaved = await page.evaluate(() => ({
    hasLooking: !!document.querySelector('#profile-looking-for'),
    smokes: (document.querySelector('#psmokes') || {}).value,
    drugs: (document.querySelector('#pdrugs') || {}).value,
    politics: (document.querySelector('#ppolitics') || {}).value,
    offence: ((document.querySelector('[data-chips=offence] .chip[aria-pressed="true"]') || {}).dataset || {}).val || '',
  }));
  check('Bio tab: About you lifestyle, politics & offence answer persist without Looking for block (' + JSON.stringify(profSaved) + ')', !profSaved.hasLooking && profSaved.smokes === 'no' && profSaved.drugs === 'no' && profSaved.politics === 'left' && profSaved.offence === 'no');

  // Tap Seeking tab in bottom nav, save a preference, and confirm it applies
  await page.click('.nav button[data-view=prefs]');
  await page.waitForSelector('#prefsform #profile-looking-for');
  await page.select('#pref-smokes', 'no');
  await page.click('#prefsform button[type=submit]');
  await page.waitForSelector('.deck .card.top, .empty');
  await page.click('.nav button[data-view=prefs]');
  await page.waitForSelector('#prefsform #pref-smokes');
  const seekingSaved = await page.$eval('#pref-smokes', el => el.value);
  check('Seeking tab: preferences save cleanly and persist (' + seekingSaved + ')', seekingSaved === 'no');
  await page.select('#pref-smokes', 'any');
  await page.click('#prefsform button[type=submit]');
  await page.waitForSelector('.deck .card.top, .empty');

  await page.click('.nav button[data-view=discover]');
  await page.waitForSelector('#discover-children-btn');
  await page.click('#discover-children-btn');
  await page.waitForSelector('#discover-children-modal #df-children');
  // Filter: Children = Yes -> every visible card must have "Has children"
  await page.select('#df-children', 'yes');
  await page.click('#dfilter-apply');
  await page.waitForFunction(() => !document.getElementById('discover-children-modal') && (document.getElementById('discover-children-val') || {}).textContent === 'Children: Yes', { timeout: 6000 });
  await page.waitForSelector('.deck .card.top, .empty');
  const onlyParentsOk = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.deck .card')];
    return cards.length > 0 && cards.every(c => [...c.querySelectorAll('.badge.kids')].some(b => b.textContent === 'Has children'));
  });
  check('discover filter: Children = Yes shows only profiles with children', onlyParentsOk);
  // Filter: Children = No -> no visible card may have "Has children"
  await page.click('#discover-children-btn');
  await page.waitForSelector('#discover-children-modal #df-children');
  await page.select('#df-children', 'no');
  await page.click('#dfilter-apply');
  await page.waitForFunction(() => !document.getElementById('discover-children-modal') && (document.getElementById('discover-children-val') || {}).textContent === 'Children: No', { timeout: 6000 });
  await page.waitForSelector('.deck .card.top, .empty');
  const noParentsOk = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.deck .card')];
    return cards.length > 0 && cards.every(c => ![...c.querySelectorAll('.badge.kids')].some(b => b.textContent === 'Has children'));
  });
  check('discover filter: Children = No hides profiles with children', noParentsOk);
  // Filter: Drugs = Yes + Political views = Anarchist -> only anarchist drug users
  await page.click('#discover-children-btn');
  await page.waitForSelector('#discover-children-modal #df-drugs');
  await page.select('#df-children', 'any');
  await page.select('#df-drugs', 'yes');
  await page.click('#discover-children-modal [data-chips="df-politics"] .chip[data-val=anarchist]');
  await page.click('#dfilter-apply');
  await page.waitForFunction(() => !document.getElementById('discover-children-modal') && /2 active/.test((document.getElementById('discover-children-val') || {}).textContent || ''), { timeout: 6000 });
  await page.waitForSelector('.deck .card.top, .empty');
  const anarchDrugsOk = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.deck .card')];
    return cards.length > 0 && cards.every(c => {
      const bs = [...c.querySelectorAll('.badge.kids')].map(b => b.textContent);
      return bs.includes('Uses drugs') && bs.includes('Anarchist');
    });
  });
  check('discover filter: Drugs = Yes + Political views = Anarchist filters accurately', anarchDrugsOk);
  // Reset restores Everyone
  await page.click('#discover-children-btn');
  await page.waitForSelector('#dfilter-reset');
  await page.click('#dfilter-reset');
  await page.waitForFunction(() => !document.getElementById('discover-children-modal') && (document.getElementById('discover-children-val') || {}).textContent === 'Everyone', { timeout: 6000 });
  await page.waitForSelector('.deck .card.top, .empty');
  check('discover filter: Reset restores the full deck', !!(await page.$('.deck .card.top')));

  // Invites tab: simple share card
  await page.click('.nav button[data-view=invites]');
  await page.waitForSelector('#copyinvite');
  const defMsg = await page.$eval('#invitemsg', el => el.value);
  check('invites: editable message pre-filled (' + defMsg + ')', defMsg === 'Hey! I\u2019d love it if you joined me on Fumble! x\ud83d\ude09' && !(await page.$eval('#invitemsg', el => el.readOnly)));
  check('invites: old multi-code UI removed', !(await page.$('#newinvite')) && !(await page.$('.inv-code')));
  await page.$eval('#invitemsg', el => { el.value = 'Come join me on Fumble! x'; el.dispatchEvent(new Event('input')); });
  await page.evaluate(() => { window.__copied = null; const orig = navigator.clipboard && navigator.clipboard.writeText; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { window.__copied = t; } } }); });
  await page.click('#copyinvite');
  await page.waitForFunction(() => document.getElementById('copyinvite').textContent === 'Copied!');
  const copied = await page.evaluate(() => window.__copied);
  const origin = new URL(url).origin;
  check('invites: Copy invite copies edited message + Fumble URL (' + JSON.stringify(copied) + ')', copied === 'Come join me on Fumble! x\n\n' + origin);
  check('invites: button flashes "Copied!"', (await page.$eval('#copyinvite', el => el.textContent)) === 'Copied!');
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
      const nav6 = await page.evaluate(() => {
        const nav = document.querySelector('.nav');
        const btns = [...document.querySelectorAll('.nav button')];
        const labels = btns.map(b => b.textContent.trim());
        const views = btns.map(b => b.dataset.view);
        const fits = btns.every(b => {
          const lbl = b.querySelector('.nav-label') || b;
          return lbl.scrollWidth <= lbl.clientWidth + 1 && b.getBoundingClientRect().height <= 64;
        });
        const navOverflow = nav ? nav.scrollWidth > nav.clientWidth + 1 : true;
        const docOverflow = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
        return { labels, views, fits, navOverflow, docOverflow };
      });
      check('bottom nav (admin with Mod): 6 tabs (' + nav6.labels.join(', ') + ') fit cleanly at 390px with no overflow',
        JSON.stringify(nav6.views) === JSON.stringify(['discover', 'matches', 'invites', 'profile', 'prefs', 'mod']) &&
        JSON.stringify(nav6.labels) === JSON.stringify(['Discover', 'Matches', 'Invites', 'Bio', 'Seeking', 'Mod']) &&
        nav6.fits && !nav6.navOverflow && !nav6.docOverflow);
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
    // Mod demo tool: Match me with all demo profiles
    if (await page.$('#backmod')) { await page.click('#backmod'); await sleep(500); }
    await page.click('.nav button[data-view=mod]');
    await page.waitForSelector('#debugbody dl');
    const hasMatchAll = !!(await page.$('#demomatchall'));
    const nextToReset = await page.evaluate(() => { const r = document.getElementById('demoresetswipes'), m = document.getElementById('demomatchall'); return !!(r && m && r.parentElement === m.parentElement); });
    check('mod: "Match me with all demo profiles" button sits with "Reset demo swipes"', hasMatchAll && nextToReset);
    if (hasMatchAll) {
      await page.$eval('#demomatchall', b => b.click());
      await page.waitForFunction(() => /Matched with \d+ demo profile/.test((document.getElementById('toast') || {}).textContent || ''), { timeout: 6000 }).catch(() => {});
      const tt = await page.$eval('#toast', t => t.textContent);
      const mm = await page.evaluate(async () => (await (window.__api || { matches: async () => null }).matches()));
      await page.click('.nav button[data-view=matches]');
      await page.waitForSelector('#matchlist');
      await sleep(800);
      const nRows = (await page.$$('.mswipe')).length;
      check('mod: match-all matched the demo profiles (' + tt + '; ' + nRows + ' matches listed)', /Matched with ([2-9]|\d\d+) demo profiles/.test(tt) && nRows >= 20);
      if (shots) await page.screenshot({ path: path.join(OUT, shots + '-mod-match-all.png'), fullPage: true });
    }
  }
  if (!isAdminNow && !label.startsWith('Static')) {
    // Live server: log in as the seeded demo admin to check the Mod "Match me with all demo profiles" tool.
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
    if (await page.$('.nav button[data-view=mod]')) {
      await page.click('.nav button[data-view=mod]');
      await page.waitForSelector('#debugbody dl');
      const hasMatchAll = !!(await page.$('#demomatchall'));
      const nextToReset = await page.evaluate(() => { const r = document.getElementById('demoresetswipes'), m = document.getElementById('demomatchall'); return !!(r && m && r.parentElement === m.parentElement); });
      check('mod: "Match me with all demo profiles" button sits with "Reset demo swipes"', hasMatchAll && nextToReset);
      if (hasMatchAll) {
        await page.$eval('#demomatchall', b => b.click());
        await page.waitForFunction(() => /Matched with \d+ demo profile/.test((document.getElementById('toast') || {}).textContent || ''), { timeout: 6000 }).catch(() => {});
        const tt = await page.$eval('#toast', t => t.textContent);
        await page.click('.nav button[data-view=matches]');
        await page.waitForSelector('#matchlist');
        await sleep(800);
        const nRows = (await page.$$('.mswipe')).length;
        check('mod: match-all matched the demo profiles (' + tt + '; ' + nRows + ' matches listed)', /Matched with ([2-9]|\d\d+) demo profiles/.test(tt) && nRows >= 20);
      }
    } else check('mod: demo admin login shows the Mod tab', false);
  }
  await page.click('.nav button[data-view=profile]');
  await page.waitForSelector('#logout');
  await page.click('#logout');
  await page.waitForSelector('#authform');
  check('log out returns to welcome', true);
  for (const tab of ['signup', 'login']) {
    await page.click('[data-tab=' + tab + ']');
    await page.waitForSelector('#apw');
    const tg = await page.$('.pwtoggle[data-pw-for=apw]');
    await page.$eval('#apw', el => { el.value = ''; });
    await page.type('#apw', 'Purple-Kettle-42');
    const before = await page.$eval('#apw', el => el.type);
    const lbl1 = tg && await page.$eval('.pwtoggle[data-pw-for=apw]', el => el.getAttribute('aria-label') + '|' + el.getAttribute('type'));
    if (tg) await page.click('.pwtoggle[data-pw-for=apw]');
    const shown = await page.$eval('#apw', el => el.type + '|' + el.value);
    const lbl2 = tg && await page.$eval('.pwtoggle[data-pw-for=apw]', el => el.getAttribute('aria-label'));
    if (tg) await page.click('.pwtoggle[data-pw-for=apw]');
    const hidden = await page.$eval('#apw', el => el.type);
    const fits = await page.evaluate(() => { const i = document.getElementById('apw').getBoundingClientRect(); const b = document.querySelector('.pwtoggle[data-pw-for=apw]').getBoundingClientRect(); const pad = parseFloat(getComputedStyle(document.getElementById('apw')).paddingRight); return b.right <= i.right && b.left >= i.right - pad && document.documentElement.scrollWidth <= window.innerWidth; });
    check(tab + ': password toggle shows then hides (' + before + ' -> ' + shown + ' -> ' + hidden + ', ' + lbl1 + ' / ' + lbl2 + ')', before === 'password' && shown === 'text|Purple-Kettle-42' && hidden === 'password' && lbl1 === 'Show password|button' && lbl2 === 'Hide password');
    check(tab + ': toggle sits inside the field without overlapping text or overflowing', fits);
    check(tab + ': toggling did not submit the form', !!(await page.$('#authform')));
    if (shots && tab === 'login') { await page.click('.pwtoggle[data-pw-for=apw]'); await page.screenshot({ path: path.join(OUT, shots + '-password-shown.png'), fullPage: true }); }
  }
  const anim = await page.evaluate(async () => {
    const t = await (await fetch('anim/how-fumble-works.svg')).text();
    const mayaAt = t.indexOf('<g class="maya">'), samAt = t.indexOf('<g class="sam">');
    const samG = t.slice(samAt, mayaAt), mayaG = t.slice(mayaAt, t.indexOf('<!-- pass / like buttons -->'));
    const alt = (document.querySelector('.howanim') || {}).alt || '';
    return /Sam, 29/.test(t) && /Maya, 32/.test(t) && !/Jonah/.test(t) && samAt > 0 && samAt < mayaAt
      && /Maya, 32/.test(mayaG) && /sPass/.test(mayaG) && /Sam, 29/.test(samG) && /sLike/.test(samG)
      && /\.maya \{ animation: swipeLeftPass/.test(t) && /\.sam \{ animation: swipeRightLike/.test(t)
      && /swipe left on Maya/.test(alt) && /swipe right on Sam/.test(alt);
  });
  check('landing animation loop: Maya swiped left (pass) first, then Sam swiped right (like) into the match', anim);
  await page.goto(url.replace(/\/$/, '/') + '?invite=ABCDE-FGHIJ', { waitUntil: 'networkidle0' });
  await page.waitForSelector('#ainvite');
  check('?invite=CODE still pre-fills the invite code on sign-up', (await page.$eval('#ainvite', el => el.value)) === 'ABCDE-FGHIJ');

  const csp = await page.evaluate(() => window.__csp || []);
  check('no CSP violations' + (csp.length ? ': ' + csp.join(' | ') : ''), csp.length === 0);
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
