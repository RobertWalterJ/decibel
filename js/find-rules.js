// FIND rules: on/off pulse patterns, steadiness, and what a sound could be.
import { cl } from './util.js';
import { findPeaks, peakSlots } from './dsp.js';
import { PF, PF_MATCH, PF_PROM_CATCH_DB, PF_STEADY_DB, PF_STEADY_DRIFT, PF_STEADY_MS } from './find.js';

// ---- pulses: when the watched pitch switches on and off ----
export function cadStep(now) {
  const f = PF.watch; if (f < 200) return;
  const d = PF.dbCad; PF.cad.getFloatFrequencyData(d);
  const k = Math.round(f / PF.binCad); if (k < 2 || k > d.length - 22) return;
  const pk = Math.max(d[k - 1], d[k], d[k + 1]);
  let s = 0, n = 0; for (let j = 6; j <= 20; j++) { if (k - j >= 1) { s += Math.max(-200, d[k - j]); n++; } s += Math.max(-200, d[k + j]); n++; }
  const prom = pk - s / n, on = cl(PF.watchProm - 10, 12, 22), high = prom > (PF.high ? on - 5 : on);
  if (high === PF.high) return;
  if (high) {
    const lastP = PF.pulses[PF.pulses.length - 1];
    if (lastP && now - lastP.off < 60) { PF.pulses.pop(); PF.onAt = lastP.on; } // a very short gap is part of the same pulse
    else PF.onAt = now;
  } else if (now - PF.onAt >= 30) {
    // a pulse already sounding when listening began has no known start
    PF.pulses.push({ on: PF.onAt, off: now, cut: PF.onAt - PF.listenAt < 400 });
    if (PF.pulses.length > 24) PF.pulses.shift();
  }
  PF.high = high;
}
// A low-battery chirp is too short and too rare for the averaged peak, so it is followed frame by frame: short bursts at the same pitch.
export function chirpStep(now, ready) {
  if (!ready || !findPeaks(PF.inst, PF.bin, 2000, 5000, PF_PROM_CATCH_DB)) return;
  const f = peakSlots[0].hz, last = PF.bursts[PF.bursts.length - 1];
  if (last && now - last.off < 200 && Math.abs(f - last.f) <= last.f * 0.02) last.off = now;
  else { PF.bursts.push({ f, on: now, off: now }); if (PF.bursts.length > 12) PF.bursts.shift(); }
}
function chirps(now) { // two short bursts at one pitch, 25 to 70 s apart
  const B = PF.bursts, b = B[B.length - 1]; if (!b || b.off - b.on > 450 || now - b.on > 90000) return null;
  for (let i = B.length - 2; i >= 0; i--) {
    const a = B[i]; if (Math.abs(a.f - b.f) > b.f * 0.02) continue;
    const every = b.on - a.on; return every >= 25000 && every <= 70000 && a.off - a.on <= 450 ? { type: 'chirp', period: every / 1000, f: b.f } : null;
  }
  return null;
}
const midOf = a => a.slice().sort((x, y) => x - y)[a.length >> 1];
// Returns { type, period } where type is t3 (three beeps, pause), t4 (four, pause), chirp, beeps, pulsing or irregular; or null.
export function cadence(now) {
  const chirp = chirps(now); if (chirp) return chirp;
  const P = PF.pulses; if (!P.length) return null;
  const last = P[P.length - 1], quiet = PF.high ? 0 : now - last.off, W = P.filter(p => !p.cut);
  if (quiet > 8000) return null;
  // groups separated by a pause
  const R = P.filter(p => p.off > now - 30000);
  const groups = []; let g = [];
  R.forEach((p, i) => { if (i && p.on - R[i - 1].off > 850) { groups.push(g); g = []; } g.push(p); });
  if (g.length) groups.push(g);
  for (let i = groups.length - 1; i >= 0; i--) {
    const gr = groups[i], before = i > 0 || (!gr[0].cut && gr[0].on - PF.listenAt > 2000), after = i < groups.length - 1 ? groups[i + 1][0].on - gr[gr.length - 1].off : quiet;
    if (!before || after <= 850) continue;
    const len = gr.map(p => p.off - p.on);
    if (gr.length === 3 && len.every(d => d > 250 && d < 800) && after < 2600) return { type: 't3', period: 4 };
    if (gr.length === 4 && len.every(d => d < 300) && after > 2500) return { type: 't4', period: 5.8 };
  }
  const r = W.filter(p => p.off > now - 10000);
  if (r.length >= 4) {
    const per = r.slice(1).map((p, i) => p.on - r[i].on), m = midOf(per), duty = midOf(r.map(p => p.off - p.on)) / m;
    // fast pulsing needs more in a row, so that the four quick beeps of a CO alarm are not taken for it
    const run = m < 600 ? 6 : 3;
    if (per.length >= run && per.slice(-Math.max(run, 4)).every(x => Math.abs(x - m) <= m * 0.15) && quiet < 2.5 * m) return { type: m < 600 ? 'pulsing' : m <= 1600 && duty > 0.15 && duty < 0.8 ? 'beeps' : 'irregular', period: m / 1000 };
  }
  return P.filter(p => p.off > now - 6000).length >= 2 ? { type: 'irregular', period: 0 } : null;
}
export function steadiness(now, cad) {
  if (cad && (cad.type === 'beeps' || cad.type === 'pulsing' || cad.type === 't3' || cad.type === 't4')) return 'Pulsing';
  if (cad || now - Math.max(0, ...PF.tracks.filter(t => t.mask && Math.abs(t.hz - PF.dom.hz) <= PF.dom.hz * PF_MATCH).map(t => t.seenAt)) > 400) return 'Comes and goes';
  const h = PF.hist.filter(x => x.t >= now - PF_STEADY_MS && Math.abs(x.hz - PF.dom.hz) <= PF.dom.hz * 0.03);
  if (h.length < 20) return 'Checking';
  if (h.filter(x => !x.on).length > h.length * 0.2) return 'Comes and goes';
  const hz = h.map(x => x.hz).sort((a, b) => a - b), lv = h.map(x => x.db).sort((a, b) => a - b), q = (a, p) => a[Math.round(p * (a.length - 1))];
  return (q(hz, 0.95) - q(hz, 0.05)) / q(hz, 0.5) < PF_STEADY_DRIFT && q(lv, 0.95) - q(lv, 0.05) < PF_STEADY_DB ? 'Steady' : 'Wavering';
}

// ---- could be: rules from pitch, width, harmonics and on/off pattern. A pitch alone rarely proves a source. ----
export const CONF = ['Weak match', 'Possible', 'Good match'];
export function couldBe(x) {
  const out = [], add = (id, conf, title, test, rank = 0) => out.push({ id, conf, title, test, rank });
  const f = x.f, cad = x.cad && x.cad.type, steady = x.state === 'Steady', tone = f > 0, b = x.band, inR = (v, lo, hi) => v >= lo && v <= hi;
  if (tone && cad === 't3') add('smoke', inR(f, 2800, 3500) ? 2 : 1, 'Smoke alarm (three beeps, then a pause)', 'If a smoke alarm sounds, get everyone outside immediately. Stay outside and call 911. Do not rely on this phone to warn you.', 3);
  if (tone && cad === 't4') add('co', inR(f, 2800, 3500) ? 2 : 1, 'Carbon monoxide alarm (four beeps, then a pause)', 'If a carbon monoxide alarm sounds, get everyone outside immediately. Call 911 from outside and stay out until emergency services say you can return. Do not rely on this phone to warn you.', 3);
  if (tone && cad === 'chirp' && inR(f, 2000, 5000)) add('batt', 2, 'Alarm chirp every ' + Math.round(x.cad.period) + ' s', 'A single chirp every 30 to 60 seconds usually means a low battery or an alarm at end of life. Repeated beeping with a pause is an emergency pattern: get outside.', 2);
  if (tone && cad === 'beeps' && inR(f, 900, 1600)) add('reverse', 2, 'Vehicle reversing alarm', 'Does the sound move with a truck or machine?');
  const mains = tone && [50, 60, 100, 120].find(h => Math.abs(f - h) <= h * 0.015);
  if (mains) add('hum', x.harm >= 1 ? 2 : 1, 'Electrical hum', 'Transformers, power supplies and light ballasts can hum. It usually gets louder as you get closer.');
  else if ((tone && inR(f, 100, 500) && !cad) || (!tone && b && inR(b.c, 100, 500))) add('fan', 1, 'Fan, pump, ventilation system or idling engine', 'Listen for a few minutes. Does it cycle on and off?');
  if (tone && cad === 'pulsing' && inR(f, 3000, 5000)) add('cricket', 2, 'Crickets or katydids', 'Does it fit the season? They slow down as the air cools.');
  if (b && !tone && inR(b.c, 4000, 8000)) add('cicada', x.swell ? 2 : 1, 'Cicadas', 'In summer, near trees: does the buzz swell and fade?');
  if (tone && inR(f, 2000, 8000) && x.shifting && !out.length) add('bird', 1, 'Birds', 'Listen for changing chirps and look up into the trees.');
  const thin = tone && !steady ? cad === 'pulsing' || cad === 'beeps' || !cad : tone;
  if (thin && inR(f, 15000, 19500)) add('mosq', 1, 'High-pitched deterrent (“mosquito”) or pest repeller', 'Is it near a shop entrance, a garden or a parking lot?');
  if (steady && inR(f, 1000, 20000)) add('coil', 1, 'Coil whine', 'Chargers, power supplies and screens can whine. Does the pitch change as the device works harder?');
  if (steady && inR(f, 15580, 15770)) add('crt', 0, 'Tube television or monitor (CRT)', 'Switch the screen off and listen again.');
  if (tone && inR(f, 18000, 22000)) add('ultra', 0, 'Ultrasonic sensor, alarm or beacon', 'Follow its direction with Find direction.');
  if (!tone && !b && x.char === 'Broadband hiss') add('hiss', 1, 'Running water, a vent, steam or wind', 'If you suspect a gas leak, leave immediately. Do not use switches or phones inside. Call 911 from a safe distance outside.');
  return out.sort((p, q) => q.rank - p.rank || q.conf - p.conf).slice(0, 3);
}
