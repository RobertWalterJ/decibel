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
    pink: writeWav('pink', 4, pinkNoise(0.08))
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
async function open(browser, { scheme = 'light', storage = null, query = '?test', sw = 'block' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 400, height: 889 }, colorScheme: scheme, serviceWorkers: sw, acceptDownloads: true });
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
    await see('#dial', 'How loud');
    await see('#leq', 'Level readings'); await see('#trace', 'Last minute'); await see('#spec', 'Bands'); await see('#echobtn', 'Echo');
    await listenFor(page, 'note'); await see('#pf-screen', 'Find'); await see('#pf-spec', 'Find');
    await click(page, '#pseg button[data-v="tune"]'); await see('#tn-screen', 'Tune');
    await see('#tp-chart', 'Overtones');
    await click(page, '#tmode'); await see('#tc-screen', 'Several notes');
    await listenFor(page, 'where'); await see('#f-cv', 'Where from');
    await click(page, '#fmode button[data-v="closer"]'); await see('#f-cv', 'Compare levels');
    await click(page, '.tab[data-tab="sound"]'); await see('#pane-tone', 'Tone'); await see('#rf', 'ruler');
    await click(page, '#mseg button[data-v="noise"]'); await see('#pane-noise', 'Noise');
    await see('#nbw', 'Mix');
    await see('#nsl', 'Shape');
    await click(page, '#mseg button[data-v="tone"]');
    for (const [opener, sheet, closer] of [['#setbtn', '#setsheet', '#setx'], ['#dfreq', '#fsheet', '#fshx'], ['#dnote', '#pick', '#pickx'], ['#gpresets', '#psheet', '#psx'], ['#timerchip', '#slsheet', '#slx'], ['#aboutbtn', '#absheet', '#abx']]) {
      if (opener === '#aboutbtn') { await listenFor(page, 'note'); await click(page, '#pseg button[data-v="find"]'); }
      await click(page, opener); await see(sheet, sheet); await click(page, closer);
      assert(!(await visible(page, sheet)), sheet + ' did not close');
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
    await click(page, '#echobtn');
    await page.waitForFunction(() => document.getElementById('echo-st').textContent === 'Waiting', null, { timeout: 5000 });
    await click(page, '#echobtn'); // cancel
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
    await click(page, '#gadapt');
    assert(await page.evaluate(() => window.__decibel.adState().phase === 'off' && !window.__decibel.mic().listening), 'adaptive did not stop cleanly');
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
    await click(page, '#kadd');
    assert(await page.locator('#lchips .lchip').count() === 2, 'second tone not added');
    await click(page, '#gpresets'); await click(page, '#gsave'); await click(page, '#psx');
    assert(await page.evaluate(() => JSON.parse(localStorage.getItem('decibel:presets')).length === 1), 'preset not saved');
    await click(page, '#gplay');
    assert((await text(page, '#statl')) === 'Off', 'tone did not stop');
    noErrors(page);
    await page.context().close();
  });

  await test('old saved state loads', async () => {
    const storage = {
      'decibel:tab': '"sound"', 'decibel:weighting': '"C"', 'decibel:response': '"slow"', 'decibel:offset': '-3',
      'decibel:gen': JSON.stringify({ layers: [{ wave: 'square', freq: 220, level: 40, mute: true }, null, null, null], noise: { on: true, color: 'brown', level: 40 }, vol: 55 }),
      'decibel:findMode': '"camera"', 'decibel:findBand': '"all"', 'decibel:adaptive': '{"mode":"hold","target":45}', 'decibel:a4': '432', 'decibel:transpose': '"Bb"', 'decibel:instrument': '"guitar"',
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
    await page.waitForSelector('#pf-cards .cbe[data-id="smoke"]', { timeout: 30000 });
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
    await page.waitForFunction(() => document.getElementById('tn-l').textContent === 'A' && document.getElementById('tn-o').textContent === '4', null, { timeout: 8000 });
    const s = await page.evaluate(() => window.__tuner.state());
    assert(Math.abs(s.f - 440) < 0.5, 'frequency ' + s.f);
    assert(s.worklet, 'the tuner fell back from the AudioWorklet');
    noErrors(page);
    await b.close();
  });

  await test('tab bar: four tabs, aria-current follows, and the choice is saved', async () => {
    const page = await open(quiet);
    assert((await page.$$('.tabbar .tab')).length === 4, 'expected four tabs');
    for (const [nav, shows] of [['pitch', '#hero-note'], ['dir', '#hero-where'], ['sound', '#view-make'], ['level', '#hero-loud']]) {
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
    await see(page, '#safetybtn', 'banner in Tune'); await see(page, '#src-panel', 'Possible sources in Tune while alarmed');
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
      for (const nav of ['level', 'pitch', 'dir', 'sound']) {
        await click(page, '.tab[data-tab="' + nav + '"]');
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert(over <= 0, nav + ' scrolls sideways at ' + size.width + ' by ' + over);
        const small = await page.$$eval('.tabbar .tab, .keyrow .pill, .chips button, .toggle button, .topbar button', l => l.filter(e => e.offsetParent || e.getClientRects().length)
          .map(e => [e.id || e.textContent.trim(), Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)]).filter(x => x[1] && (x[1] < 43 || x[2] < 43)));
        assert(!small.length, nav + ' at ' + size.width + ': small targets ' + JSON.stringify(small));
      }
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
