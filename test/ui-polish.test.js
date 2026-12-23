// UI polish checks: password Show/Hide toggle, simplified Invites share card, Sam & Maya landing SVG, subtle undo button.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(ROOT, 'public', 'js', 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'public', 'css', 'app.css'), 'utf8');
const svg = fs.readFileSync(path.join(ROOT, 'public', 'anim', 'how-fumble-works.svg'), 'utf8');

test('password fields on sign-up / log-in (and the optional gate) have a Show/Hide toggle', () => {
  assert.match(js, /function pwField\(/);
  assert.match(js, /pwField\('id="apw" name="password"/);
  assert.match(js, /class="pwtoggle" data-pw-for="/);
  assert.match(js, /type="button" class="pwtoggle"/);
  assert.match(js, /aria-label="Show password"/);
  assert.match(js, /'Hide password'/);
  assert.match(js, /aria-pressed/);
  assert.match(js, /inp\.type = show \? 'text' : 'password'/);
  // keeps the input's name so form submission still reads f.password
  assert.match(js, /name="password"/);
  assert.match(css, /\.pwwrap input \{ padding-right: 52px; \}/);
});

test('Invites tab is a simple editable share card with one Copy invite button', () => {
  assert.match(js, /Hey! I\\u2019d love it if you joined me on Fumble! x\\ud83d\\ude09/);
  assert.match(js, /<textarea id="invitemsg"/);
  assert.match(js, /id="copyinvite"/);
  assert.match(js, /'Copied!'/);
  assert.match(js, /location\.origin/);
  assert.doesNotMatch(js, /id="newinvite"/);
});

test('landing SVG: only Maya (left/pass) then Sam (right/like), match pop, CSP-safe, reduced-motion aware', () => {
  assert.match(svg, /Sam, 29/);
  assert.match(svg, /Maya, 32/);
  assert.doesNotMatch(svg, /Jonah/);
  assert.match(svg, /It's a fumble!/);
  assert.match(svg, /@keyframes swipeLeftPass/);
  assert.match(svg, /@keyframes swipeRightLike/);
  // Maya is the top card and swipes left (PASS); Sam is underneath and swipes right (LIKE) into the match.
  const samStart = svg.indexOf('<g class="sam">'), mayaStart = svg.indexOf('<g class="maya">');
  assert.ok(samStart > 0 && samStart < mayaStart, 'Sam is drawn first (underneath), Maya on top');
  const samG = svg.slice(samStart, mayaStart), mayaG = svg.slice(mayaStart, svg.indexOf('<!-- pass / like buttons -->'));
  assert.match(mayaG, /Maya, 32/); assert.match(mayaG, /class="sPass"/); assert.doesNotMatch(mayaG, /Sam, 29|sLike/);
  assert.match(samG, /Sam, 29/); assert.match(samG, /class="sLike"/); assert.doesNotMatch(samG, /Maya, 32|sPass/);
  assert.match(svg, /\.maya \{ animation: swipeLeftPass/);
  assert.match(svg, /\.sam \{ animation: swipeRightLike/);
  assert.match(svg, /Maya's card swipes left \(pass\), Sam's card swipes right \(like\)/);
  assert.match(js, /swipe left on Maya to pass, swipe right on Sam to like/);
  assert.match(svg, /translate\(-170px/);
  assert.match(svg, /translate\(170px/);
  assert.match(svg, /prefers-reduced-motion: reduce/);
  assert.match(svg, /infinite/);
  assert.doesNotMatch(svg, /<script/i);
  for (const c of ['#0b6b6f', '#14b8a6', '#ffd23f', '#f97316', '#e0417a']) assert.ok(svg.includes(c), 'palette colour ' + c);
});

test('undo button is small, subtle and off to the side', () => {
  assert.match(js, /class="actions has-undo"/);
  assert.match(css, /\.actions\.has-undo \.round\.undo \{ position: absolute; left: 0;/);
  assert.match(css, /width: 38px; height: 38px;/);
});
