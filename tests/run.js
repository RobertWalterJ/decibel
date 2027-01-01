// Smoke and behaviour tests: serves the app locally, feeds Chromium generated wav files as the microphone, and checks what the screen says.
// Run with `npm test` (needs: npm install --save-dev playwright && npx playwright install chromium).
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'decibel-test-'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

// ---- static server, under /decibel/ like the real site ----
let serverDown = false;
const server = http.createServer((req, res) => {
  if (serverDown) { req.socket.destroy(); return; }
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (!url.startsWith('/decibel/')) { res.writeHead(404); res.end(); return; }
  let file = path.join(ROOT, url.slice('/decibel/'.length));
  if (url.endsWith('/')) file = path.join(file, 'index.html');
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
});
let BASE = '';

// ---- test signals: 48 kHz, 16-bit mono; Chromium loops them ----
const SR = 48000;
function rng(seed) { return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; }
function writeWav(name, seconds, sample) {
  const n = Math.round(seconds * SR), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample(i / SR, i))) * 32767), 44 + i * 2);
  const file = path.join(TMP, name + '.wav');
  fs.writeFileSync(file, b);
  return file;
}
function pinkNoise(amp) {
  const r = rng(12345); let b0 = 0, b1 = 0, b2 = 0;
  return () => { const w = r() * 2 - 1; b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913; return (b0 + b1 + b2 + w * 0.1848) * 0.25 * amp; };
}
const sine = (f, amp) => t => amp * Math.sin(2 * Math.PI * f * t);
function signals() {
  const pinkA = pinkNoise(0.05), pinkB = pinkNoise(0.004), high = sine(15600, 0.05), beep = sine(3100, 0.2);
  return {
    k1: writeWav('tone-1k', 2, sine(1000, 0.1)),
    high: writeWav('tone-15k6-pink', 4, t => high(t) + pinkA()),
    beeps: writeWav('smoke-3k1', 4, t => (t < 0.5 || (t >= 1 && t < 1.5) || (t >= 2 && t < 2.5) ? beep(t) : 0) + pinkB()),
    a440: writeWav('tone-440', 2, sine(440, 0.2)),
    pink: writeWav('pink', 4, pinkNoise(0.08)),
    hush: writeWav('hush', 4, pinkNoise(0.0005))
  };
}

// ---- helpers ----
const results = [];
async function test(name, fn) {
  const t0 = Date.now();
  try { await fn(); results.push({ name, ok: true }); console.log('  pass  ' + name + '  (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)'); }
  catch (e) { results.push({ name, ok: false }); console.log('  FAIL  ' + name + '\n        ' + String(e && e.message || e).split('\n').join('\n        ')); }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const browsers = [];
async function launch(wav) {
  const args = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
  if (wav) args.push('--use-file-for-fake-audio-capture=' + wav);
  const b = await chromium.launch({ args });
  browsers.push(b);
  return b;
}
// A fresh profile and page at 400 x 889. Errors raised by the page are collected in page.errors.
async function open(browser, { scheme = 'light', storage = null, query = '?test', sw = 'block', motion = 'no-preference' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 400, height: 889 }, colorScheme: scheme, serviceWorkers: sw, acceptDownloads: true, reducedMotion: motion });
  await ctx.grantPermissions(['microphone'], { origin: new URL(BASE).origin });
  if (storage) await ctx.addInitScript(s => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); for (const k in s) localStorage.setItem(k, s[k]); } }, storage);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push('page error: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') page.errors.push('console: ' + m.text()); });
  page.on('response', r => { if (r.status() >= 400) page.errors.push('HTTP ' + r.status() + ' ' + r.url()); });
  await page.goto(BASE + query, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelectorAll('#lchips .lc-sel').length > 0 && document.getElementById('gvolv').textContent !== '');
  await page.evaluate(() => document.fonts.ready);
  return page;
}
const see = (page, sel, what) => page.waitForSelector(sel, { state: 'visible', timeout: 5000 }).catch(() => { throw new Error('not shown: ' + (what || sel)); });
const noErrors = page => assert(!page.errors.length, page.errors.join('\n'));
const noOverflow = async (page, where) => {
  const o = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
  assert(o.s <= o.c, where + ': page is ' + o.s + ' px wide in a ' + o.c + ' px window');
};
const text = (page, sel) => page.locator(sel).textContent();
const visible = (page, sel) => page.locator(sel).isVisible();
const click = (page, sel) => page.locator(sel).click();
const NAV = { loud: 'level', note: 'pitch', where: 'dir' };
const listenFor = async (page, what) => { await click(page, '.tab[data-tab="' + NAV[what] + '"]'); };
const statusIs = (page, what) => page.waitForFunction(w => document.getElementById('statl').textContent === w, what, { timeout: 8000 });
// the detail sheets: wait until the named one has come to rest, open or closed
const sheetIs = (page, id, open) => page.waitForFunction(([id, open]) => { const c = document.getElementById(id).classList; return c.contains('open') === open && !c.contains('moving'); }, [id, open], { timeout: 5000 });
const drawerId = (page, panel) => page.evaluate(p => document.getElementById(p).closest('.drawer').id, panel);
async function openPanel(page, panel) {
  await click(page, '#tab-' + panel);
  await sheetIs(page, await drawerId(page, panel), true);
  await see(page, '#' + panel, panel + ' panel');
}
async function closeSheet(page) {
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.drawer.open, .drawer.moving'), null, { timeout: 5000 });
}
const focused = page => page.evaluate(() => { const a = document.activeElement; return a === document.body ? 'body' : a.id || a.className || a.tagName; });
async function startListening(page) {
  await click(page, '#go');
  await page.waitForFunction(() => document.getElementById('statl').textContent === 'Listening' && !document.getElementById('go').disabled, null, { timeout: 8000 });
}

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  BASE = 'http://localhost:' + server.address().port + '/decibel/';
  const wav = signals();
  const quiet = await launch(wav.k1);

  console.log('Decibel tests');

  for (const scheme of ['light', 'dark']) {
    await test('loads with no errors or horizontal overflow, ' + scheme, async () => {
      const page = await open(quiet, { scheme, query: '' });
      await sleep(500);
      assert(await visible(page, '#hero-loud'), 'How loud is not the opening screen');
      assert((await text(page, '#statl')) === 'Off', 'status is not Off');
      assert(await page.evaluate(() => !window.__decibel && !window.__tuner && !window.__find && !window.__pitch), 'test hooks exist without ?test');
      const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      assert(bg === (scheme === 'light' ? 'rgb(243, 243, 243)' : 'rgb(10, 10, 10)'), 'unexpected background ' + bg);
      const font = await page.evaluate(() => [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family.replace(/"/g, '')));
      assert(font.includes('Space Grotesk') && font.includes('Space Mono') && font.includes('Doto'), 'fonts not loaded: ' + font.join(', '));
      await noOverflow(page, scheme);
      noErrors(page);
      await page.context().close();
    });
  }

  await test('every tab, sub-screen and sheet opens', async () => {
    const page = await open(quiet);
    const see = async (sel, where) => { assert(await visible(page, sel), where + ': ' + sel + ' is not visible'); await noOverflow(page, where); };
    const panel = async (id, sel, where) => { await openPanel(page, id); await see(sel, where); };
    await see('#dial', 'How loud');
    await panel('p-read', '#leq', 'Level readings'); await panel('p-min', '#trace', 'Last minute'); await panel('p-bands', '#spec', 'Bands'); await panel('p-echo', '#echobtn', 'Echo');
    await closeSheet(page);
    await listenFor(page, 'note'); await see('#pf-screen', 'Find'); await see('#pf-spec', 'Find');
    await panel('src-panel', '#aboutbtn', 'Possible sources'); await panel('p-fall', '#pf-wf', 'Waterfall'); await closeSheet(page);
    await click(page, '#pseg button[data-v="tune"]'); await see('#tn-screen', 'Tune');
    assert(!(await visible(page, '#tab-src-panel')) && !(await visible(page, '#tab-p-fall')), 'Tune should offer only Overtones');
    await panel('tp-wrap', '#tp-chart', 'Overtones'); await closeSheet(page);
    await click(page, '#tmode'); await see('#tc-screen', 'Several notes');
    await listenFor(page, 'where'); await see('#f-cv', 'Where from');
    await panel('p-setup', '#f-bnote', 'Setup'); await panel('p-about', '#p-about h4 >> nth=0', 'About'); await closeSheet(page);
    await click(page, '#fmode button[data-v="closer"]'); await see('#f-cv', 'Compare levels');
    await click(page, '.tab[data-tab="sound"]'); await see('#pane-tone', 'Tone'); await see('#rf', 'ruler');
    await panel('p-keys', '#lchips', 'Keys and tones'); await panel('p-wave', '#wkeys', 'Wave'); await closeSheet(page);
    await click(page, '#mseg button[data-v="noise"]'); await see('#pane-noise', 'Noise');
    await panel('p-mix', '#nbw', 'Mix'); await panel('p-shape', '#nsl', 'Shape'); await panel('adsec', '#gadapts', 'Adaptive'); await closeSheet(page);
    await click(page, '#adjust'); await sheetIs(page, 'pane-noise', true); await see('#adsec', 'Adjust opens the remembered tab'); await closeSheet(page);
    assert((await focused(page)) === 'adjust', 'focus did not return to Adjust: ' + await focused(page));
    await click(page, '#mseg button[data-v="tone"]');
    for (const [opener, sheet, closer, on] of [['#setbtn', '#setsheet', '#setx'], ['#dfreq', '#fsheet', '#fshx'], ['#dnote', '#pick', '#pickx'], ['#gpresets', '#psheet', '#psx', 'p-keys'], ['#timerchip', '#slsheet', '#slx'], ['#aboutbtn', '#absheet', '#abx', 'src-panel']]) {
      if (on === 'src-panel') { await listenFor(page, 'note'); await click(page, '#pseg button[data-v="find"]'); }
      if (on) await openPanel(page, on);
      await click(page, opener); await see(sheet, sheet); await click(page, closer);
      assert(!(await visible(page, sheet)), sheet + ' did not close');
      if (on) await closeSheet(page);
    }
    await click(page, '.tab[data-tab="level"]'); await see('#view-listen', 'back to Level');
    noErrors(page);
    await page.context().close();
  });

  await test('Settings: theme, night vision, calibration, advanced', async () => {
    const page = await open(quiet);
    await click(page, '#setbtn');
    await click(page, '#themeseg button[data-v="dark"]');
    assert(await page.evaluate(() => document.documentElement.getAttribute('data-theme')) === 'dark', 'dark theme not set');
    await click(page, '#nightset');
    assert(await page.evaluate(() => document.documentElement.classList.contains('night')), 'night vision not set');
    await click(page, '#calp'); await click(page, '#calp');
    assert((await text(page, '#calv')) === '+2', 'calibration offset did not step');
    await click(page, '#advbtn'); assert(await visible(page, '#ra4'), 'Advanced did not open');
    await click(page, '#a4chips button[data-v="442"]');
    assert((await text(page, '#a4v')) === '442.0 Hz', 'A4 reference not changed');
    assert(await page.evaluate(() => localStorage.getItem('decibel:offsets') === '{"default":2}' && localStorage.getItem('decibel:a4') === '442' && localStorage.getItem('decibel:theme') === '"dark"' && localStorage.getItem('decibel:night') === 'true'), 'settings not saved under decibel:');
    assert(await page.evaluate(() => Object.keys(localStorage).every(k => k.startsWith('decibel:'))), 'a storage key is missing the decibel: prefix');
    noErrors(page);
    await page.context().close();
  });

  await test('Microphone picker: list, choice, offset per microphone, restart, missing and Bluetooth inputs', async () => {
    const b = await launch(); // Chromium's own fake inputs
    const page = await open(b);
    const live = () => page.evaluate(() => { const t = window.__decibel.mic().track; return t && t.readyState === 'live' ? t.label : null; });
    const options = () => page.locator('#micsel option').allTextContents();
    const pick = label => page.locator('#micsel').selectOption({ label });
    await click(page, '#setbtn');
    await page.waitForFunction(() => document.querySelectorAll('#micsel option').length >= 3);
    const names = await options();
    assert(names[0] === 'Phone default' && names.includes('Fake Audio Input 1') && names.includes('Fake Audio Input 2'), 'inputs listed: ' + names.join(', '));
    await pick('Fake Audio Input 1');
    await click(page, '#calp'); await click(page, '#calp'); await click(page, '#calp');
    await click(page, '#setx');
    await startListening(page);
    assert((await live()) === 'Fake Audio Input 1', 'opened ' + await live());
    await click(page, '#setbtn');
    assert(/^Using: Fake Audio Input 1, [\d.]+ kHz$/.test(await text(page, '#micuse')), await text(page, '#micuse'));
    await page.evaluate(() => { window.__old = window.__decibel.mic().track; });
    await pick('Fake Audio Input 2');
    await page.waitForFunction(() => /Using: Fake Audio Input 2/.test(document.getElementById('micuse').textContent) && document.getElementById('statl').textContent === 'Listening');
    assert((await live()) === 'Fake Audio Input 2' && await page.evaluate(() => window.__old.readyState === 'ended'), 'the old input was not closed');
    assert((await text(page, '#calv')) === '0' && (await text(page, '#calfor')) === 'Saved for: Fake Audio Input 2', 'the second microphone should have its own offset');
    await click(page, '#calm');
    await pick('Fake Audio Input 1');
    await page.waitForFunction(() => /Using: Fake Audio Input 1/.test(document.getElementById('micuse').textContent));
    assert((await text(page, '#calv')) === '+3', 'offset of the first microphone not restored');
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => { const s = document.getElementById('micsel'); return s.selectedOptions[0] && s.selectedOptions[0].textContent === 'Fake Audio Input 1'; });
    assert((await text(page, '#calv')) === '+3', 'offset not kept after a reload');
    // the id has changed but the label has not
    await page.evaluate(() => localStorage.setItem('decibel:mic', JSON.stringify({ id: 'stale', label: 'Fake Audio Input 2' })));
    await page.reload({ waitUntil: 'load' });
    await startListening(page);
    assert((await live()) === 'Fake Audio Input 2', 'not matched by label: ' + await live());
    await click(page, '#go');
    // the chosen device is gone
    await page.evaluate(() => localStorage.setItem('decibel:mic', JSON.stringify({ id: 'gone', label: 'Old headset' })));
    await page.reload({ waitUntil: 'load' });
    await startListening(page);
    await click(page, '#setbtn');
    assert(/^Old headset is not available\. Using: /.test(await text(page, '#micuse')), await text(page, '#micuse'));
    assert((await options()).includes('Old headset (not connected)'), 'the saved choice should still be shown');
    assert(!(await visible(page, '#micnarrow')), 'narrowband note on a wideband input');
    noErrors(page);
    // a 16 kHz Bluetooth input
    await page.addInitScript(() => {
      localStorage.removeItem('decibel:mic');
      const get = MediaStreamTrack.prototype.getSettings;
      MediaStreamTrack.prototype.getSettings = function () { return { ...get.call(this), sampleRate: 16000 }; };
      Object.defineProperty(MediaStreamTrack.prototype, 'label', { get: () => 'Bluetooth headset' });
    });
    await page.reload({ waitUntil: 'load' });
    await listenFor(page, 'note');
    await startListening(page);
    await page.waitForFunction(() => document.getElementById('pf-top').textContent === '8 kHz top');
    await click(page, '#setbtn');
    assert(await visible(page, '#micnarrow') && await visible(page, '#miccall'), 'Bluetooth notes missing');
    assert((await text(page, '#micuse')) === 'Using: Bluetooth headset, 16 kHz', await text(page, '#micuse'));
    assert((await text(page, '#calfor')) === 'Saved for: Bluetooth headset', 'a headset behind the phone default needs its own offset');
    await noOverflow(page, 'Settings with a headset');
    noErrors(page);
    // before permission the browser gives no names
    const fresh = await open(b, { query: '' });
    await fresh.addInitScript(() => { navigator.mediaDevices.enumerateDevices = async () => [{ kind: 'audioinput', deviceId: '', label: '' }]; });
    await fresh.reload({ waitUntil: 'load' });
    await click(fresh, '#setbtn');
    assert((await fresh.locator('#micsel option').count()) === 1 && await visible(fresh, '#micwait'), 'before permission only the phone default should be listed');
    await b.close();
  });

  await test('How loud reads a 1 kHz tone, holds, and exports CSV', async () => {
    const page = await open(quiet);
    await startListening(page);
    await sleep(2500);
    const seen = [];
    for (let i = 0; i < 6; i++) { seen.push(Number(await text(page, '#num'))); await sleep(300); }
    assert(seen.every(v => v >= 64 && v <= 78), 'reading out of range for a -20 dBFS peak tone: ' + seen.join(', '));
    assert(Math.max(...seen) - Math.min(...seen) <= 1, 'reading not stable: ' + seen.join(', '));
    const bands = await page.evaluate(() => window.__decibel.bands());
    assert(bands.indexOf(Math.max(...bands)) === 4, 'the 1 kHz octave band is not the loudest');
    await page.waitForFunction(() => /Strongest pitch: 1\.00 kHz/.test(document.getElementById('pitch').textContent), null, { timeout: 5000 });
    await click(page, '#dialw'); assert((await text(page, '#holdt')) === 'Held', 'dial did not hold');
    await click(page, '#dialw');
    await openPanel(page, 'p-echo');
    await click(page, '#echobtn');
    await page.waitForFunction(() => document.getElementById('echo-st').textContent === 'Waiting', null, { timeout: 5000 });
    await click(page, '#echobtn'); // cancel
    await closeSheet(page);
    await click(page, '#setbtn');
    const [dl] = await Promise.all([page.waitForEvent('download'), click(page, '#export')]);
    const csv = fs.readFileSync(await dl.path(), 'utf8');
    assert(/^decibel-\d{8}-\d{4}\.csv$/.test(dl.suggestedFilename()) && csv.startsWith('Decibel session'), 'CSV export looks wrong');
    await click(page, '#setx');
    await click(page, '#go');
    assert((await text(page, '#statl')) === 'Off', 'did not stop listening');
    noErrors(page);
    await page.context().close();
  });

  await test('Where from: a synthetic scan finds its direction', async () => {
    const page = await open(quiet);
    await listenFor(page, 'where');
    await startListening(page);
    assert(await visible(page, '#fd-sec'), 'no SCAN key once listening');
    const s = await page.evaluate(() => {
      const pts = []; for (let h = 0; h <= 360; h += 5) pts.push([h % 360, -50 + 20 * Math.max(0, Math.cos((h - 90) * Math.PI / 180))]);
      return window.__find.synth(pts, 0);
    });
    assert(s.res && Math.abs(s.res.bearing - 90) < 10, 'bearing should be near 90 degrees: ' + JSON.stringify(s.res));
    noErrors(page);
    await page.context().close();
  });

  await test('Noise plays (Playing) and stops; blend, timer and presets work', async () => {
    const page = await open(quiet);
    await click(page, '.tab[data-tab="sound"]');
    await click(page, '#mseg button[data-v="noise"]');
    await click(page, '#gplay');
    await page.waitForFunction(() => document.getElementById('statl').textContent === 'Playing' && document.getElementById('dvoice').textContent === 'Playing' && window.__decibelGenRms > 0.005, null, { timeout: 10000 });
    await click(page, '#ncseg button[data-v="brown"]');
    assert(await page.evaluate(() => window.__decibel.noiseState().noise.mix.brown === 100), 'colour key did not change the blend');
    await click(page, '#timerchip'); await click(page, '#slseg button[data-m="15"]');
    assert(!(await visible(page, '#slsheet')), 'the timer dialog did not close');
    await page.waitForFunction(() => /^Stops in 1[45]:\d\d/.test(document.getElementById('gslt').textContent));
    await click(page, '#gslc');
    await click(page, '#gplay');
    assert((await text(page, '#statl')) === 'Off', 'noise did not stop');
    noErrors(page);
    await page.context().close();
  });

  await test('Adaptive noise measures the speaker, runs, and stops', async () => {
    const page = await open(quiet);
    await click(page, '.tab[data-tab="sound"]');
    await click(page, '#mseg button[data-v="noise"]');
    await page.evaluate(() => window.__decibel.adTest(0.02, 0.001));
    await click(page, '#gadapt');
    await page.waitForFunction(() => ['run', 'fixed'].includes(window.__decibel.adState().phase), null, { timeout: 15000 });
    assert(await page.evaluate(() => window.__decibel.mic().listening && window.__decibel.state().playing), 'adaptive should be listening and playing');
    await sheetIs(page, 'pane-noise', true); await see(page, '#adpanel', 'the Adaptive panel');
    // in the night mode the sheet and the key docked over it stay above the dimmer
    assert(await page.evaluate(() => { document.documentElement.classList.add('addim'); const z = id => Number(getComputedStyle(document.getElementById(id)).zIndex), ok = z('pane-noise') > z('nightdim') && z('playrow') > z('pane-noise'); document.documentElement.classList.remove('addim'); return ok; }), 'the sheet is not lifted above the night dimmer');
    await see(page, '#gplay2', 'Play docked over the open Sound sheet');
    // the panel has its own switch, in step with the chip, and it turns adaptive off and on inside the sheet
    const checked = () => page.$$eval('#gadapt, #adsw', l => l.map(b => b.getAttribute('aria-checked')).join());
    assert((await checked()) === 'true,true', 'switch and chip should both be on: ' + await checked());
    await click(page, '#adsw');
    assert((await checked()) === 'false,false' && await page.evaluate(() => window.__decibel.adState().phase === 'off' && !window.__decibel.mic().listening), 'the panel switch did not stop adaptive');
    await click(page, '#adsw');
    await page.waitForFunction(() => ['run', 'fixed'].includes(window.__decibel.adState().phase), null, { timeout: 15000 });
    assert((await checked()) === 'true,true', 'the panel switch did not start adaptive');
    await closeSheet(page);
    await click(page, '#gadapt');
    assert(await page.evaluate(() => window.__decibel.adState().phase === 'off' && !window.__decibel.mic().listening), 'adaptive did not stop cleanly');
    noErrors(page);
    await page.context().close();
  });

  await test('Adaptive noise starts no quieter than the noise already playing', async () => {
    const page = await open(await launch(wav.hush)); // a quiet room, so the speaker test succeeds
    assert(await page.evaluate(() => window.__decibel.adState().off === 10) && await page.inputValue('#adoff') === '10', 'a fresh profile should start at 10 dB above the room');
    await click(page, '.tab[data-tab="sound"]');
    await click(page, '#mseg button[data-v="noise"]');
    await click(page, '#gplay');
    await sleep(500);
    const before = await page.evaluate(() => window.__decibel.adState().gain);
    assert(before > 0, 'noise is not playing');
    await page.evaluate(() => window.__decibel.adTest(0.02, 0.001));
    await click(page, '#gadapt');
    await page.waitForFunction(() => ['run', 'fixed'].includes(window.__decibel.adState().phase), null, { timeout: 15000 });
    await sleep(4000); // past the fade up from the speaker test
    let low = Infinity, high = -Infinity;
    for (let i = 0; i < 20; i++) { // and on past the settling time, 8 s
      const g = await page.evaluate(() => window.__decibel.adState().gain), d = 20 * Math.log10(g / before);
      low = Math.min(low, d); high = Math.max(high, d); await sleep(500);
    }
    const s = await page.evaluate(() => { const s = window.__decibel.adState(); return { phase: s.phase, off: s.off, userOff: s.userOff, cant: s.cant }; });
    assert(s.phase === 'run' && low > -1 && high < 0.5, 'output moved ' + low.toFixed(2) + ' to ' + high.toFixed(2) + ' dB: ' + JSON.stringify(s));
    assert(s.off > 10 && s.userOff === 10 && !s.cant && await page.inputValue('#adoff') === String(s.off), 'offset: ' + JSON.stringify(s));
    await click(page, '#adsw');
    assert(await page.evaluate(() => window.__decibel.adState().off === 10) && await page.inputValue('#adoff') === '10', 'stopping should put the saved offset back');
    const saved = await page.evaluate(() => localStorage.getItem('decibel:adaptive'));
    assert(saved === null || JSON.parse(saved).off === 10, 'the raised offset was saved: ' + saved);
    noErrors(page);
    await page.context().close();
  });

  await test('Tone plays and stops; frequency entry, note picker, layers', async () => {
    const page = await open(quiet);
    await click(page, '.tab[data-tab="sound"]');
    await click(page, '#gplay');
    await page.waitForFunction(() => document.getElementById('statl').textContent === 'Playing' && window.__decibelGenRms > 0.02, null, { timeout: 8000 });
    await click(page, '#dfreq'); await page.locator('#fin').fill('1000'); await click(page, '#fset');
    assert((await text(page, '#dfv')) === '1000.00', 'typed frequency not shown');
    await click(page, '#dnote'); await click(page, '#pgrid button[data-pc="9"]');
    assert(/^\d+\.00$/.test(await text(page, '#dfv')), 'note picker did not set an A');
    await openPanel(page, 'p-keys');
    await click(page, '#kadd');
    assert(await page.locator('#lchips .lchip').count() === 2, 'second tone not added');
    await click(page, '#gpresets'); await click(page, '#gsave'); await click(page, '#psx');
    assert(await page.evaluate(() => JSON.parse(localStorage.getItem('decibel:presets')).length === 1), 'preset not saved');
    await click(page, '#gplay2');
    assert((await text(page, '#statl')) === 'Off', 'tone did not stop');
    noErrors(page);
    await page.context().close();
  });

  await test('old saved state loads', async () => {
    const storage = {
      'decibel:tab': '"sound"', 'decibel:weighting': '"C"', 'decibel:response': '"slow"', 'decibel:offset': '-3',
      'decibel:gen': JSON.stringify({ layers: [{ wave: 'square', freq: 220, level: 40, mute: true }, null, null, null], noise: { on: true, color: 'brown', level: 40 }, vol: 55 }),
      'decibel:findMode': '"camera"', 'decibel:findBand': '"all"', 'decibel:adaptive': '{"mode":"hold","target":45,"off":6}', 'decibel:a4': '432', 'decibel:transpose': '"Bb"', 'decibel:instrument': '"guitar"',
      'decibel:welcomed': 'true', 'decibel:hints': '{}', 'decibel:aimOn': 'true', 'decibel:target': '60', 'other-app:keep': '1'
    };
    const page = await open(quiet, { storage });
    assert(await visible(page, '#view-make') && await visible(page, '#pane-noise'), 'an old "sound" tab with noise on should open MAKE, NOISE');
    assert((await text(page, '#gvolv')) === '55%', 'volume not restored');
    assert((await text(page, '#dfv')) === 'Brown', 'brown noise not restored');
    assert((await text(page, '#calv')) === '-3', 'calibration offset not restored');
    assert(await page.evaluate(() => localStorage.getItem('decibel:offset') === null && localStorage.getItem('decibel:offsets') === '{"default":-3}'), 'the single offset should move to the phone default');
    assert((await text(page, '#a4v')) === '432.0 Hz', 'A4 not restored');
    assert(await page.locator('#tn-strings button').count() === 6, 'guitar strings not restored');
    assert(await page.evaluate(() => ['welcomed', 'hints', 'aimOn', 'target'].every(k => localStorage.getItem('decibel:' + k) === null) && localStorage.getItem('other-app:keep') === '1'), 'old keys should be removed, other apps left alone');
    await click(page, '.tab[data-tab="level"]');
    assert(await visible(page, '#hero-loud'), 'Level did not open');
    noErrors(page);
    await page.context().close();
  });

  await test('Find reports about 15.6 kHz for a 15.6 kHz tone over pink noise', async () => {
    const b = await launch(wav.high);
    const page = await open(b);
    await listenFor(page, 'note');
    await startListening(page);
    await page.waitForFunction(() => { const r = window.__pitch.state().read; return r && Math.abs(r.hz - 15600) < 60; }, null, { timeout: 12000 });
    await page.waitForFunction(() => document.getElementById('pf-num').textContent.startsWith('15.6') && document.getElementById('pf-unit').textContent === 'kHz', null, { timeout: 3000 });
    await click(page, '#pf-hold'); assert((await text(page, '#pf-state')) === 'Held', 'Hold did not hold');
    noErrors(page);
    await b.close();
  });

  await test('Find shows a smoke alarm card for a 3.1 kHz three-beep pattern', async () => {
    const b = await launch(wav.beeps);
    const page = await open(b);
    await listenFor(page, 'note');
    await startListening(page);
    await page.waitForSelector('#pf-cards .cbe[data-id="smoke"]', { state: 'attached', timeout: 30000 });
    await openPanel(page, 'src-panel'); await see(page, '#pf-cards .cbe[data-id="smoke"]', 'the smoke alarm card');
    assert(/Smoke alarm/.test(await text(page, '#pf-cards .cbe[data-id="smoke"] h3')), 'card title');
    assert(/911/.test(await text(page, '#pf-cards .cbe[data-id="smoke"] p')), 'the card should say to call 911');
    noErrors(page);
    await b.close();
  });

  await test('Tune shows A for 440 Hz', async () => {
    const b = await launch(wav.a440);
    const page = await open(b);
    await listenFor(page, 'note');
    await click(page, '#pseg button[data-v="tune"]');
    await startListening(page);
    // The first windows after Listen are only part filled with sound and read a little sharp, so wait until the tuner
    // itself calls the reading stable (under half a cent of spread for a second) before judging the number.
    await page.waitForFunction(() => { const s = window.__tuner.state(); return s.stable && document.getElementById('tn-l').textContent === 'A' && document.getElementById('tn-o').textContent === '4'; }, null, { timeout: 10000 });
    const s = await page.evaluate(() => window.__tuner.state());
    assert(Math.abs(s.f - 440) < 0.5, 'frequency ' + s.f);
    assert(s.worklet, 'the tuner fell back from the AudioWorklet');
    noErrors(page);
    await b.close();
  });

  await test('tab bar: five tabs, aria-current follows, and the choice is saved', async () => {
    const page = await open(quiet);
    assert((await page.$$('.tabbar .tab')).length === 5, 'expected five tabs');
    for (const [nav, shows] of [['pitch', '#hero-note'], ['dir', '#hero-where'], ['sound', '#view-make'], ['log', '#view-log'], ['level', '#hero-loud']]) {
      await click(page, '.tab[data-tab="' + nav + '"]'); await see(page, shows, nav);
      const cur = await page.$$eval('.tab[aria-current="page"]', l => l.map(b => b.dataset.tab).join());
      assert(cur === nav, 'aria-current is "' + cur + '" on ' + nav);
    }
    await click(page, '.tab[data-tab="dir"]'); await page.reload(); await see(page, '#hero-where', 'Direction after reload');
  });

  await test('the Listen pill is one state across tabs, and any tab can stop it', async () => {
    const page = await open(quiet);
    const label = async () => (await text(page, '#gol')).trim();
    await startListening(page);
    for (const nav of ['level', 'pitch']) {
      await click(page, '.tab[data-tab="' + nav + '"]');
      assert(await visible(page, '#go'), 'no pill on ' + nav);
      assert((await label()) === 'Listening' && (await text(page, '#statl')) === 'Listening', nav + ' does not show listening');
    }
    await click(page, '#go'); await statusIs(page, 'Off');
    await click(page, '.tab[data-tab="level"]'); assert((await label()) === 'Listen', 'Level still shows listening after stopping on Pitch');
    await startListening(page);
    await click(page, '.tab[data-tab="dir"]');
    assert(/stop/i.test(await page.$eval('#go', e => e.getAttribute('aria-label'))), 'Direction has no named Stop key');
    await click(page, '#go'); await statusIs(page, 'Off');
    await startListening(page);
    await click(page, '.tab[data-tab="sound"]');
    assert(!(await visible(page, '#go')), 'Sound should have no pill');
    assert((await visible(page, '#status')) && /dB|Listening/.test(await text(page, '#statl')), 'no microphone indicator on Sound');
    await click(page, '#status'); await statusIs(page, 'Off');
    await click(page, '.tab[data-tab="level"]'); assert((await label()) === 'Listen', 'the pill did not follow the header stop');
  });

  await test('an alarm-like match raises the safety banner, which stays reachable from Tune and clears', async () => {
    const b = await launch(wav.beeps);
    const page = await open(b);
    assert(!(await visible(page, '#safetybtn')), 'banner before listening');
    await listenFor(page, 'note'); await startListening(page);
    await page.waitForSelector('#safetybtn:not([hidden])', { timeout: 30000 });
    assert(/smoke alarm/i.test(await text(page, '#safety-t')), 'banner title is not the card title');
    await click(page, '#pseg button[data-v="tune"]');
    await see(page, '#safetybtn', 'banner in Tune'); await see(page, '#tab-src-panel', 'Possible sources in Tune while alarmed');
    await click(page, '#safetybtn'); await sheetIs(page, 'more-note', true);
    await see(page, '#pf-cards .cbe[data-id="smoke"]', 'the banner opens the card');
    assert((await focused(page)) === 'tab-src-panel', 'focus should be on the sheet tab: ' + await focused(page));
    await closeSheet(page);
    assert((await focused(page)) === 'safetybtn', 'focus should return to the banner: ' + await focused(page));
    await click(page, '#pseg button[data-v="find"]');
    await click(page, '#go'); await statusIs(page, 'Off');
    await page.waitForSelector('#safetybtn', { state: 'hidden', timeout: 5000 });
    noErrors(page);
    await b.close();
  });

  await test('a long "no pitch" message stays inside the face at 360x640', async () => {
    const b = await launch(wav.pink);
    const page = await open(b);
    await page.setViewportSize({ width: 360, height: 640 });
    await listenFor(page, 'note'); await startListening(page);
    await page.waitForFunction(() => document.getElementById('pf-msg').textContent === 'No single pitch stands out' && !document.getElementById('pf-msg').hidden, null, { timeout: 15000 });
    const out = await page.evaluate(() => { const f = document.getElementById('pface').getBoundingClientRect(); return ['pf-num', 'pf-msg', 'pf-sub', 'pf-plot', 'pf-picked', 'h-note'].filter(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.height && (r.left < f.left || r.right > f.right + 0.5 || r.top < f.top || r.bottom > f.bottom + 0.5); }); });
    assert(!out.length, 'outside the face: ' + out.join(', '));
    noErrors(page);
    await b.close();
  });

  await test('fits 360 px wide and 860x400 landscape: no sideways scroll, controls at least 44 px', async () => {
    const page = await open(quiet);
    for (const size of [{ width: 360, height: 640 }, { width: 860, height: 400 }]) {
      await page.setViewportSize(size);
      for (const nav of ['level', 'pitch', 'dir', 'sound', 'log']) {
        await click(page, '.tab[data-tab="' + nav + '"]');
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert(over <= 0, nav + ' scrolls sideways at ' + size.width + ' by ' + over);
        const small = await page.$$eval('.tabbar .tab, .keyrow .pill, .chips button, .toggle button, .topbar button, .drawer .grab, .dtabs button, .snap, .logfoot button', l => l.filter(e => e.offsetParent || e.getClientRects().length)
          .map(e => [e.id || e.textContent.trim(), Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)]).filter(x => x[1] && (x[1] < 43 || x[2] < 43)));
        assert(!small.length, nav + ' at ' + size.width + ': small targets ' + JSON.stringify(small));
      }
    }
  });

  await test('sheet: opens and closes by tap, Escape, scrim and drag; behind it is inert; the tab is remembered', async () => {
    const page = await open(quiet);
    const grab = '#more-loud .grab';
    const inert = () => page.evaluate(() => [...document.querySelectorAll('.hero')].every(h => h.inert));
    const expanded = () => page.$eval(grab, b => b.getAttribute('aria-expanded'));
    const top = () => page.$eval('#more-loud', e => e.getBoundingClientRect().top);
    const rest = await top();
    assert(!(await visible(page, '#leq')) && !(await inert()), 'the sheet should start closed');
    await click(page, grab); await sheetIs(page, 'more-loud', true);
    assert((await expanded()) === 'true' && await inert() && await visible(page, '#leq'), 'tap did not open the sheet');
    assert((await focused(page)) === 'tab-p-read', 'focus did not move to the selected tab: ' + await focused(page));
    const share = await page.evaluate(() => document.getElementById('more-loud').offsetHeight / (innerHeight - document.querySelector('.topbar').offsetHeight - document.querySelector('.tabbar').offsetHeight));
    assert(share > 0.8 && share < 0.9, 'open height is ' + share.toFixed(2) + ' of the screen area');
    assert(await page.$eval('#more-loud .dscroll', e => e.scrollHeight > e.clientHeight), 'the open sheet should scroll inside');
    await closeSheet(page);
    assert((await expanded()) === 'false' && !(await inert()) && (await focused(page)) === 'grab', 'Escape: ' + await focused(page));
    await click(page, grab); await sheetIs(page, 'more-loud', true);
    await page.mouse.click(200, 70); await sheetIs(page, 'more-loud', false);
    assert(!(await inert()), 'still inert after closing on the scrim');
    // drag up from the head, then down again
    const drag = async dy => {
      const r = await page.$eval(grab, e => { const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; });
      await page.mouse.move(r[0], r[1]); await page.mouse.down();
      for (let i = 1; i <= 8; i++) { await page.mouse.move(r[0], r[1] + dy * i / 8); await sleep(20); }
      await page.mouse.up();
    };
    await drag(-450); await sheetIs(page, 'more-loud', true);
    assert(await inert() && (await top()) < rest - 300, 'drag did not open the sheet');
    await drag(450); await sheetIs(page, 'more-loud', false);
    assert(!(await inert()) && Math.abs((await top()) - rest) < 1, 'drag did not close the sheet');
    await drag(-40); await sheetIs(page, 'more-loud', false);
    // canvases have a size once their panel shows, and the tab is kept
    await startListening(page); await sleep(700);
    for (const [panel, canvas] of [['p-min', '#trace'], ['p-bands', '#spec']]) {
      await openPanel(page, panel);
      assert(await page.$eval(canvas, c => c.width > 100 && c.height > 100), canvas + ' was not drawn');
    }
    assert(/^63 Hz, rumble, -?\d+ decibels$/.test(await page.$eval('#bands button', b => b.getAttribute('aria-label'))), 'band name has no level');
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => document.getElementById('tab-p-bands').getAttribute('aria-selected') === 'true');
    assert(await page.evaluate(() => JSON.parse(localStorage.getItem('decibel:sheet')).level === 'p-bands'), 'sheet tab not saved');
    assert(!(await visible(page, '#spec')), 'the sheet should start closed after a reload');
    noErrors(page);
    await page.context().close();
  });

  await test('tab lists: roles, panels and arrow keys', async () => {
    const page = await open(quiet);
    const bad = await page.evaluate(() => [...document.querySelectorAll('[role="tab"]')].filter(t => { const p = document.getElementById(t.getAttribute('aria-controls')); return !p || p.getAttribute('role') !== 'tabpanel' || t.parentElement.getAttribute('role') !== 'tablist'; }).map(t => t.id));
    assert(!bad.length, 'tabs without a panel: ' + bad.join(', '));
    const selected = list => page.$$eval(list + ' [role="tab"][aria-selected="true"]', l => l.map(t => t.id).join());
    const walk = async (list, from, steps) => {
      await page.focus('#' + from);
      for (const [key, want] of steps) {
        await page.keyboard.press(key);
        assert((await selected(list)) === want && (await focused(page)) === want, list + ' ' + key + ': selected ' + await selected(list) + ', focus ' + await focused(page));
        assert((await page.$$(list + ' [role="tab"][tabindex="0"]')).length === 1, list + ' should have one tab stop');
      }
    };
    await walk('#more-loud .dtabs', 'tab-p-read', [['ArrowRight', 'tab-p-min'], ['End', 'tab-p-echo'], ['ArrowRight', 'tab-p-read'], ['ArrowLeft', 'tab-p-echo'], ['Home', 'tab-p-read']]);
    assert(!(await page.$('.drawer.open')), 'arrows should not open the sheet');
    await listenFor(page, 'note');
    await walk('#pseg', 't-find', [['ArrowRight', 't-tune'], ['ArrowLeft', 't-find'], ['End', 't-tune'], ['Home', 't-find']]);
    await listenFor(page, 'where');
    await walk('#fmode', 't-radar', [['ArrowRight', 't-closer'], ['ArrowLeft', 't-radar']]);
    await click(page, '.tab[data-tab="sound"]');
    await walk('#mseg', 't-tone', [['ArrowLeft', 't-noise'], ['ArrowRight', 't-tone']]);
    noErrors(page);
    await page.context().close();
  });

  await test('focus is trapped in an open sheet and a dialog, and returned; dialogs have names', async () => {
    const page = await open(quiet);
    const where = () => page.evaluate(() => { const a = document.activeElement; return a.closest('#more-loud') ? 'sheet' : a.closest('#keyrow') ? 'dock' : a.closest('#setsheet') ? 'dialog' : 'outside: ' + (a.id || a.tagName); });
    const tabRound = async (n, ok, what) => {
      const seen = new Set();
      for (let i = 0; i < n; i++) { await page.keyboard.press(i % 7 === 6 ? 'Shift+Tab' : 'Tab'); const w = await where(); seen.add(w); assert(ok.includes(w), what + ': focus went ' + w); }
      return seen;
    };
    await click(page, '#more-loud .grab'); await sheetIs(page, 'more-loud', true);
    const seen = await tabRound(30, ['sheet', 'dock'], 'sheet');
    assert(seen.has('sheet') && seen.has('dock'), 'the docked Listen key should be reachable with the sheet open');
    await page.keyboard.press('Shift+Tab'); await tabRound(6, ['sheet', 'dock'], 'sheet, backwards');
    await closeSheet(page);
    await page.focus('#setbtn'); await page.keyboard.press('Enter');
    assert((await where()) === 'dialog', 'focus did not move into Settings');
    assert(await page.evaluate(() => [...document.querySelectorAll('body > header, body > main, body > nav')].every(e => e.inert)), 'the page behind a dialog is not inert');
    await tabRound(30, ['dialog'], 'Settings');
    const unnamed = await page.evaluate(() => [...document.querySelectorAll('[role="dialog"]')].filter(d => { const l = document.getElementById(d.getAttribute('aria-labelledby')); return !l || !l.textContent.trim(); }).length);
    assert(!unnamed, unnamed + ' dialogs without a name');
    await page.keyboard.press('Escape');
    assert((await focused(page)) === 'setbtn' && await page.evaluate(() => !document.querySelector('main').inert), 'focus not returned from Settings: ' + await focused(page));
    // an info popover
    await openPanel(page, 'p-read');
    await click(page, '#p-read .info >> nth=0');
    assert(await visible(page, '#pop') && await page.$eval('#p-read .info', b => b.getAttribute('aria-expanded') === 'true' && b.getAttribute('aria-describedby') === 'pop'), 'no popover');
    await page.keyboard.press('Escape');
    assert(!(await visible(page, '#pop')) && await page.$('#more-loud.open'), 'Escape should close the popover and leave the sheet');
    noErrors(page);
    await page.context().close();
  });

  await test('Overtones is worked out only while its panel is open', async () => {
    const page = await open(quiet);
    await listenFor(page, 'note'); await click(page, '#pseg button[data-v="tune"]');
    const rows = () => page.locator('#tp-body tr').count();
    assert((await rows()) === 0, 'drawn while the sheet is closed');
    await openPanel(page, 'tp-wrap');
    assert((await rows()) === 10 && await page.$eval('#tp-chart', c => c.width > 100), 'not drawn when opened');
    await closeSheet(page);
    noErrors(page);
    await page.context().close();
  });

  await test('at 360x700 nothing is hidden behind the sheet or the pill, and toasts cover no control', async () => {
    const page = await open(quiet);
    await page.setViewportSize({ width: 360, height: 700 });
    const check = async what => {
      const bad = await page.evaluate(() => {
        scrollTo(0, 0);
        const box = e => e.getBoundingClientRect(), vis = e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
        const d = [...document.querySelectorAll('.drawer')].find(e => vis(e)), pill = [...document.querySelectorAll('.keyrow .pill')].filter(vis), out = [];
        const top = box(d).top, nav = box(document.querySelector('.tabbar')).top;
        const hero = [...document.querySelectorAll('.hero')].find(vis);
        for (const e of hero.querySelectorAll('.title, .face, .face > *, .face button, .face canvas, .chips button, .gstat button, .caught, .tstr button')) if (vis(e) && box(e).height && box(e).bottom > top + 0.5) out.push((e.id || e.className) + ' ends ' + Math.round(box(e).bottom) + ', sheet at ' + Math.round(top));
        for (const t of d.querySelectorAll('.dtabs button')) if (vis(t) && (box(t).bottom > nav || pill.some(p => box(t).bottom > box(p).top))) out.push('tab ' + t.textContent + ' behind the dock');
        if (vis(d.querySelector('.dscroll'))) out.push('sheet content shows at rest');
        if (document.documentElement.scrollHeight > innerHeight) out.push('page scrolls ' + (document.documentElement.scrollHeight - innerHeight));
        return out;
      });
      assert(!bad.length, what + ': ' + bad.join('; '));
    };
    const toastClear = async what => {
      const hit = await page.evaluate(() => {
        const t = document.getElementById('toast'); if (t.hidden) return ['no toast'];
        const a = t.getBoundingClientRect();
        return [...document.querySelectorAll('button, input, select')].filter(b => { if (!b.getClientRects().length || getComputedStyle(b).visibility === 'hidden') return false; const r = b.getBoundingClientRect(); return r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top; }).map(b => b.id || b.textContent.trim());
      });
      assert(!hit.length, what + ': the toast covers ' + hit.join(', '));
    };
    await check('Level, idle');
    for (const nav of ['pitch', 'dir', 'level']) { await click(page, '.tab[data-tab="' + nav + '"]'); await check(nav + ', idle'); }
    await startListening(page); await check('Level');
    await listenFor(page, 'note'); await check('Find');
    await click(page, '#pseg button[data-v="tune"]'); await check('Tune');
    await click(page, '#tmode'); await check('Several notes'); await click(page, '#tmode');
    await click(page, '#setbtn'); await click(page, '#inseg button[data-v="guitar"]'); await click(page, '#setx'); await check('Tune with guitar strings');
    await listenFor(page, 'where'); await check('Direction');
    await click(page, '.tab[data-tab="sound"]'); await check('Tone, listening');
    await click(page, '#mseg button[data-v="noise"]'); await check('Noise');
    await click(page, '#gplay'); await click(page, '#timerchip'); await click(page, '#slseg button[data-m="15"]');
    await toastClear('Noise with the timer toast'); await check('Noise with the timer');
    await click(page, '#status'); await statusIs(page, 'Playing'); await click(page, '#gplay'); await check('Noise stopped');
    noErrors(page);
    await page.context().close();
  });

  const logOf = page => page.evaluate(() => JSON.parse(localStorage.getItem('decibel:log') || 'null'));
  const csvOf = async page => {
    const [dl] = await Promise.all([page.waitForEvent('download'), click(page, '#logcsv')]);
    assert(/^decibel-log-\d{8}-\d{4}\.csv$/.test(dl.suggestedFilename()), 'file name ' + dl.suggestedFilename());
    return fs.readFileSync(await dl.path(), 'utf8');
  };

  await test('Log: snapshot from Level, note, reload, export, delete and undo', async () => {
    const page = await open(quiet, { storage: { 'other-app:keep': '1' } });
    assert(await page.locator('#snap-level').isDisabled() && await page.locator('#snap-pitch').isDisabled(), 'snapshot offered with no reading');
    await click(page, '.tab[data-tab="log"]');
    assert(/No snapshots yet\. Tap the camera on Level or Pitch/.test(await text(page, '#logempty')) && await visible(page, '#logempty'), 'no empty state');
    assert(await page.locator('#logcsv').isDisabled(), 'export offered for an empty log');
    await click(page, '.tab[data-tab="level"]');
    await startListening(page); await sleep(1500);
    await click(page, '#snap-level');
    await see(page, '#toast button', 'the View action');
    await page.waitForFunction(() => /^Saved to Log: \d+ dB\(A\)$/.test(document.getElementById('toastsr').textContent));
    assert(await visible(page, '#logbadge'), 'no badge for an unseen snapshot');
    await click(page, '#toast button');
    await see(page, '#loglist li', 'the entry');
    assert(!(await visible(page, '#logbadge')), 'badge left on after looking');
    let log = await logOf(page);
    const e = log.items[0];
    assert(log.v === 1 && log.items.length === 1 && e.kind === 'level' && /^\d+ dB\(A\)$/.test(e.value) && e.sub === 'Busy restaurant' && e.mic === 'Phone default', 'stored: ' + JSON.stringify(e));
    assert(e.spark.length === 48 && e.spark.every(v => v >= 0 && v <= 255) && Math.abs(Date.now() - e.t) < 60000 && (await page.$$('#loglist svg.spark polyline')).length === 1, 'thumbnail or time');
    await page.locator('#loglist .logn').fill('=HYPERLINK("x") kitchen, "fan"');
    await page.reload({ waitUntil: 'load' });
    await see(page, '#loglist li', 'the entry after a reload');
    assert((await page.inputValue('#loglist .logn')) === '=HYPERLINK("x") kitchen, "fan"', 'note not kept');
    const csv = await csvOf(page);
    assert(csv.startsWith('\uFEFF"time","kind","value","detail","note","microphone"\r\n'), 'header: ' + csv.slice(0, 80));
    assert(csv.includes('"level","' + e.value + '","Busy restaurant","\'=HYPERLINK(""x"") kitchen, ""fan""","Phone default"'), 'row: ' + csv);
    assert(csv.includes('"' + new Date(e.t).toISOString() + '"'), 'time in the export');
    await click(page, '#loglist .logdel');
    assert((await logOf(page)).items.length === 0 && await visible(page, '#logempty'), 'not deleted');
    assert((await page.$eval('#toast button', b => b.textContent)) === 'Undo', 'no Undo');
    await page.focus('#toast button'); await sleep(5600);
    assert(await visible(page, '#toast button'), 'the toast should wait while Undo has the focus');
    await page.keyboard.press('Enter');
    log = await logOf(page);
    assert(log.items.length === 1 && log.items[0].id === e.id && /kitchen/.test(log.items[0].note), 'undo did not restore the entry');
    await click(page, '#logclear'); assert((await logOf(page)).items.length === 1, 'one tap must not delete all');
    await click(page, '#logclear'); assert((await logOf(page)) === null && await visible(page, '#logempty'), 'delete all');
    assert(await page.evaluate(() => localStorage.getItem('other-app:keep') === '1'), 'another app\u2019s key was touched');
    noErrors(page);
    await page.context().close();
  });

  await test('Log: snapshots from Pitch, Find and Tune', async () => {
    const b = await launch(wav.a440);
    const page = await open(b);
    await listenFor(page, 'note'); await startListening(page);
    await page.waitForFunction(() => !document.getElementById('snap-pitch').disabled, null, { timeout: 10000 });
    await click(page, '#snap-pitch');
    await click(page, '#pseg button[data-v="tune"]');
    await page.waitForFunction(() => window.__tuner.state().stable && !document.getElementById('snap-pitch').disabled, null, { timeout: 10000 });
    await click(page, '#tn-hold');
    await click(page, '#snap-pitch');
    const [tune, find] = (await logOf(page)).items;
    assert(find.kind === 'find' && /^4(39|40|41)(\.\d)? Hz$/.test(find.value) && find.spark.length === 48 && find.mark >= 0 && find.mark < 48, 'Find entry: ' + JSON.stringify(find));
    assert(tune.kind === 'tune' && tune.value === 'A4' && /^4(39|40|41)\.\d\d Hz · [+-]\d+\.\d cents$/.test(tune.sub) && tune.spark.length > 1, 'Tune entry: ' + JSON.stringify(tune));
    await click(page, '#go'); await statusIs(page, 'Off');
    assert(await page.locator('#snap-pitch').isDisabled(), 'snapshot offered after the reading went');
    noErrors(page);
    await b.close();
  });

  await test('Log: when full it refuses and asks, and an unreadable log is left alone', async () => {
    const items = Array.from({ length: 200 }, (_, i) => ({ id: 'x' + i, t: 1700000000000 + i, kind: 'level', value: i + ' dB(A)', sub: '', note: '', spark: [], mark: null }));
    const page = await open(quiet, { storage: { 'decibel:log': JSON.stringify({ v: 1, items }) } });
    await startListening(page); await sleep(1500);
    await click(page, '#snap-level');
    await see(page, '#logfull', 'the full-log question');
    const log = await logOf(page);
    assert(log.items.length === 200 && log.items.every(e => /^x\d+$/.test(e.id)), 'a full log was changed');
    await click(page, '#lfview');
    assert(/^200 of 200, full$/.test(await text(page, '#logcount')) && (await page.$$('#loglist li')).length === 200, 'count: ' + await text(page, '#logcount'));
    assert((await text(page, '#loglist li .logv >> nth=0')) === '199 dB(A)', 'newest should be first');
    await page.evaluate(() => localStorage.setItem('decibel:log', 'not json{'));
    await click(page, '.tab[data-tab="level"]'); await click(page, '#snap-level');
    await page.waitForFunction(() => /could not be read/.test(document.getElementById('toast').textContent));
    await click(page, '.tab[data-tab="log"]');
    assert(await visible(page, '#logbroken') && await page.evaluate(() => localStorage.getItem('decibel:log') === 'not json{'), 'an unreadable log was overwritten');
    noErrors(page);
    await page.context().close();
  });

  await test('motion: screens slide and indicators move, and reduced motion turns both off', async () => {
    const probe = page => page.evaluate(() => {
      const hero = document.getElementById('hero-note');
      return { enter: getComputedStyle(hero).animationName, toggle: getComputedStyle(document.getElementById('pseg'), '::after').transitionDuration,
        tabs: getComputedStyle(document.querySelector('#more-note .dtabs'), '::after').transitionDuration, nav: getComputedStyle(document.querySelector('.tab'), '::before').transitionDuration };
    });
    for (const motion of ['no-preference', 'reduce']) {
      const page = await open(quiet, { motion });
      await click(page, '.tab[data-tab="pitch"]');
      const p = await probe(page);
      await page.waitForFunction(() => document.getElementById('pseg').classList.contains('slid'));
      const q = await probe(page);
      if (motion === 'reduce') assert(p.enter === 'none' && q.toggle === '0s' && q.tabs === '0s' && q.nav === '0s' && !(await page.$('.enter')), 'motion left on: ' + JSON.stringify([p, q]));
      else assert(p.enter === 'enter' && q.toggle !== '0s' && q.tabs !== '0s' && q.nav !== '0s', 'no motion: ' + JSON.stringify([p, q]));
      // the underline sits under the chosen title toggle
      await click(page, '#pseg button[data-v="tune"]');
      const want = await page.$eval('#t-tune', t => t.offsetLeft + t.offsetWidth / 2 - 12);
      assert(await page.$eval('#pseg', l => parseFloat(l.style.getPropertyValue('--ix'))) === want, 'indicator not under Tune');
      noErrors(page);
      await page.context().close();
    }
  });

  await test('service worker registers, caches under decibel-, and the app opens offline', async () => {
    const page = await open(quiet, { sw: 'allow', query: '' });
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 10000 });
    const names = await page.evaluate(() => caches.keys());
    assert(names.length === 1 && /^decibel-v\d+$/.test(names[0]), 'cache names: ' + names.join(', '));
    const cached = await page.evaluate(async () => (await (await caches.open((await caches.keys())[0])).keys()).map(r => new URL(r.url).pathname));
    assert(!cached.some(p => p.endsWith('manifest.webmanifest')), 'the manifest must not be cached');
    serverDown = true;
    try {
      page.errors.length = 0;
      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => document.querySelectorAll('#lchips .lc-sel').length > 0, null, { timeout: 8000 });
      await page.evaluate(() => document.fonts.ready);
      await click(page, '.tab[data-tab="sound"]'); await click(page, '#gplay');
      await page.waitForFunction(() => document.getElementById('statl').textContent === 'Playing', null, { timeout: 8000 });
      await click(page, '#gplay');
      await listenFor(page, 'note'); await click(page, '#pseg button[data-v="tune"]');
      await startListening(page);
      await sleep(800);
      const own = page.errors.filter(e => !/manifest|ERR_EMPTY_RESPONSE|ERR_FAILED|Failed to load resource/.test(e));
      assert(!own.length, own.join('\n'));
    } finally { serverDown = false; }
    await page.context().close();
  });
}

main().catch(e => { results.push({ name: 'test runner', ok: false }); console.log('  FAIL  test runner\n        ' + (e && e.stack || e)); }).finally(async () => {
  for (const b of browsers) await b.close().catch(() => {});
  server.close();
  fs.rmSync(TMP, { recursive: true, force: true });
  const bad = results.filter(r => !r.ok);
  console.log('\n' + (results.length - bad.length) + ' of ' + results.length + ' passed' + (bad.length ? '; failed: ' + bad.map(r => r.name).join('; ') : ''));
  process.exit(bad.length || !results.length ? 1 : 0);
});
