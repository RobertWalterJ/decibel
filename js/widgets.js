// Controls used on every screen: segmented keys, disclosure rows, sheets, faders, two-tap confirm and the frequency ruler.
import { $, NS, T, clamp, fitCanvas, load, reduced, save } from './util.js';
import { forgetPick } from './make.js';

// disclosure rows (More, Advanced). Each remembers whether it was left open.
const setDiscl = (btn, body, open) => { $(body).hidden = !open; $(btn).setAttribute('aria-expanded', String(open)); };
export const discl = (btn, body, key, cb) => {
  setDiscl(btn, body, load(key, false) === true);
  $(btn).onclick = () => { const open = $(body).hidden; setDiscl(btn, body, open); save(key, open); if (cb) cb(open); };
};

// ---- tab lists (the title toggles): the chosen tab, its place in the tab order, and the name of the panel it shows ----
export function markTabs(list, value) {
  list.querySelectorAll('[role="tab"]').forEach(b => {
    const on = b.dataset.v === value;
    b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
    const panel = on && $(b.getAttribute('aria-controls')); if (panel) panel.setAttribute('aria-labelledby', b.id);
  });
}

// ---- segmented keys ----
export function seg(id, value, set) {
  const ids = [].concat(id), els = ids.map($);
  const sync = v => els.forEach(el => el.getAttribute('role') === 'tablist' ? markTabs(el, v) : el.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', b.dataset.v === v)));
  sync(value);
  els.forEach(el => el.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; sync(b.dataset.v); set(b.dataset.v); }));
  return sync;
}

// ===================== Sheets =====================
const SHEETS = ['pick', 'fsheet', 'psheet', 'slsheet', 'setsheet', 'absheet', 'logfull'];
let sheetOpener = null;
// While a dialog is open everything behind it is inert. Focus moves in, stays in, and goes back where it came from.
const behind = on => document.querySelectorAll('body > header, body > main, body > nav').forEach(el => { el.inert = on; });
export const openSheet = (id, opener, focusEl) => {
  $(id).hidden = false; sheetOpener = opener || document.activeElement;
  const first = focusEl || $(id).querySelector('button:not(:disabled),input,select');
  if (first) first.focus();
  behind(true);
};
export function closeSheets() {
  const open = SHEETS.find(id => !$(id).hidden); if (!open) return;
  $(open).hidden = true; behind(false);
  const o = sheetOpener; sheetOpener = null;
  if (open === 'pick') forgetPick();
  // never leave focus on the page itself: if the opener has gone, the current tab takes it
  const back = o && o !== document.body && o.isConnected && o.getClientRects().length && !o.disabled ? o : document.querySelector('.tab[aria-current="page"]');
  if (back) back.focus({ preventScroll: true });
}

// ---- ruler: one touch-native scrubber, used for frequency (log) and meter target (linear dB) ----
const RL = [], RH = 62;
export function makeRuler(o) {
  const cv = o.cv, log = o.mode === 'log';
  const toU = v => log ? Math.log2(v) : v, fromU = u => log ? Math.pow(2, u) : u;
  const uMin = toU(o.min), uMax = toU(o.max);
  const r = { zoom: 0, u: uMin, active: false };
  let drag = null, pinch = null, raf = 0, gl = null, glRaf = 0;
  const ptrs = new Map();
  const off = () => !!(o.off && o.off());
  const span = () => log ? (r.zoom ? 1 : Math.log2(o.max / o.min)) : o.span;
  const q = u => o.quant ? Math.round(u / o.quant) * o.quant : u;
  const gain = v => o.fine + (o.fast - o.fine) * clamp((v - 0.2) / 1.8, 0, 1); // units per px: slow = fine, fast = ten times that
  const sched = () => { if (!raf) raf = requestAnimationFrame(draw); };
  const apply = u => { r.u = clamp(u, uMin, uMax); o.commit(fromU(q(r.u))); sched(); };
  function draw() {
    raf = 0;
    const w = cv.clientWidth; if (!w) return;
    const g = fitCanvas(cv, w, RH);
    g.font = '500 10px ' + T.mono; g.textBaseline = 'alphabetic'; g.lineWidth = 1;
    if (off()) { g.fillStyle = T.dim; g.textAlign = 'center'; g.fillText(o.offText || '', w / 2, RH / 2 + 3); return; }
    const sp = span(), ppu = w / sp, uc = q(r.u), X = u => w / 2 + (u - uc) * ppu;
    const tick = (x, len, col) => { const xx = Math.round(x) + .5; g.strokeStyle = col; g.beginPath(); g.moveTo(xx, 0); g.lineTo(xx, len); g.stroke(); };
    const lab = (t, x, strong) => { g.fillStyle = strong ? T.ink : T.dim; g.textAlign = 'center'; g.fillText(t, x, 54); };
    // outside the range: hatch
    g.strokeStyle = T.line;
    [[0, Math.min(w, X(uMin))], [Math.max(0, X(uMax)), w]].forEach(([a, b]) => {
      if (b <= a) return; g.save(); g.beginPath(); g.rect(a, 0, b - a, RH); g.clip(); g.beginPath();
      for (let x = a - RH; x < b; x += 6) { g.moveTo(x, RH); g.lineTo(x + RH, 0); } g.stroke(); g.restore();
    });
    if (log) {
      const l440 = Math.log2(440);
      if (ppu / 12 >= 20) { // narrow: semitone ticks, note names, 10 cent ticks
        const m0 = Math.floor(69 + 12 * (uc - sp / 2 - l440)) - 1, m1 = Math.ceil(69 + 12 * (uc + sp / 2 - l440)) + 1;
        for (let m = m0; m <= m1; m++) {
          const pc = ((m % 12) + 12) % 12;
          if (ppu / 1200 * 10 >= 2.2) for (let j = 1; j < 10; j++) { const uu = l440 + (m - 69 + j / 10) / 12; if (uu >= uMin && uu <= uMax) tick(X(uu), j === 5 ? 9 : 5, T.line); }
          const u = l440 + (m - 69) / 12; if (u < uMin - 1e-9 || u > uMax + 1e-9) continue;
          const x = X(u); tick(x, pc === 0 ? 30 : NS[pc].length === 1 ? 22 : 15, pc === 0 ? T.ink : T.dim);
          lab(NS[pc] + (Math.floor(m / 12) - 1), x, pc === 0);
        }
      } else { // wide: log ticks 1 to 9 per decade, labelled majors
        const MAJ = { 20: '20', 50: '50', 100: '100', 200: '200', 500: '500', 1000: '1k', 2000: '2k', 5000: '5k', 10000: '10k', 20000: '20k' };
        for (let e = 1; e <= 4; e++) for (let k = 1; k <= 9; k++) {
          const f = k * Math.pow(10, e); if (f < o.min || f > o.max) continue;
          const x = X(Math.log2(f)), t = MAJ[f]; if (x < -20 || x > w + 20) continue;
          tick(x, t ? 30 : 14, t ? T.ink : T.dim); if (t) lab(t, x, false);
        }
      }
    } else { // linear: 0.5 minor, 1 mid, 5 major, labelled every 10
      const tk = o.tick || { u: 0.5, maj: 10, mid: 2, lab: 20 }, iu = 1 / tk.u;
      for (let k = Math.ceil((uc - sp / 2) * iu); k <= Math.floor((uc + sp / 2) * iu); k++) {
        const v = Math.round(k * tk.u * 1000) / 1000; if (v < o.min - 1e-9 || v > o.max + 1e-9) continue;
        const x = X(v), five = k % tk.maj === 0; tick(x, five ? 30 : k % tk.mid === 0 ? 16 : 8, five ? T.ink : T.dim);
        if (k % tk.lab === 0) lab(String(v), x, false);
      }
    }
    const cx = Math.round(w / 2) + .5; // fixed centre hairline
    g.strokeStyle = T.accent; g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, RH); g.stroke();
    g.fillStyle = T.accent; g.beginPath(); g.moveTo(cx - 4, 0); g.lineTo(cx + 4, 0); g.lineTo(cx, 5); g.closePath(); g.fill();
  }
  r.draw = () => { if (!raf) raf = requestAnimationFrame(draw); };
  r.sync = () => {
    const dis = off(), v = o.get();
    if (!r.active && !dis) r.u = clamp(toU(v), uMin, uMax);
    cv.setAttribute('aria-disabled', String(dis)); cv.tabIndex = dis ? -1 : 0;
    cv.setAttribute('aria-valuemin', o.min); cv.setAttribute('aria-valuemax', o.max);
    cv.setAttribute('aria-valuenow', +v.toFixed(2)); cv.setAttribute('aria-valuetext', o.vtext(v));
    sched();
  };
  r.setZoom = z => { r.zoom = z; if (o.onZoom) o.onZoom(z); sched(); };
  function finish() { stopGlide(); r.active = false; r.u = clamp(toU(o.get()), uMin, uMax); sched(); }
  function stopGlide() { if (glRaf) { cancelAnimationFrame(glRaf); glRaf = 0; } gl = null; }
  function glideStep(now) {
    glRaf = 0; if (!gl) return;
    const dt = Math.min(40, now - gl.t); gl.t = now; gl.v *= Math.exp(-dt / 220);
    const nu = r.u + gl.v * dt;
    if (nu <= uMin || nu >= uMax || Math.abs(gl.v) < o.fine * 0.03) { apply(nu); finish(); return; }
    apply(nu); glRaf = requestAnimationFrame(glideStep);
  }
  cv.addEventListener('pointerdown', e => {
    if (off()) return; cv.focus({ preventScroll: true }); stopGlide();
    try { cv.setPointerCapture(e.pointerId); } catch {}
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); r.active = true; e.preventDefault();
    if (ptrs.size === 2 && o.zoom) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; drag = null; }
    else if (ptrs.size === 1) drag = { id: e.pointerId, x: e.clientX, t: e.timeStamp, ve: -1, dir: 0, moved: e.timeStamp };
  });
  cv.addEventListener('pointermove', e => {
    const p = ptrs.get(e.pointerId); if (!p) return; p.x = e.clientX; p.y = e.clientY;
    if (pinch) {
      if (ptrs.size < 2) return; const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y) || 1, k = d / pinch.d;
      if (k > 1.3 && !r.zoom) { r.setZoom(1); pinch.d = d; } else if (k < 0.77 && r.zoom) { r.setZoom(0); pinch.d = d; }
      return;
    }
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x; if (!dx) return;
    const dt = Math.max(4, e.timeStamp - drag.t), vi = Math.abs(dx) / dt;
    drag.ve = drag.ve < 0 ? vi : 0.6 * drag.ve + 0.4 * vi; drag.x = e.clientX; drag.t = e.timeStamp; drag.moved = e.timeStamp; drag.dir = dx > 0 ? 1 : -1;
    apply(r.u - dx * gain(drag.ve)); // the tape follows the finger: dragging right lowers the value under the hairline
  });
  const up = e => {
    if (!ptrs.delete(e.pointerId)) return;
    if (pinch) { if (ptrs.size < 2) pinch = null; if (!ptrs.size) finish(); return; }
    const d = drag; if (d && d.id === e.pointerId) drag = null;
    if (ptrs.size) return;
    if (d && e.type === 'pointerup' && !reduced.matches && d.ve > 0.3 && e.timeStamp - d.moved < 60) {
      gl = { v: -d.dir * d.ve * gain(d.ve), t: performance.now() }; glRaf = requestAnimationFrame(glideStep);
    } else finish();
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => {
    if (off()) return; e.preventDefault(); stopGlide();
    const n = clamp(e.deltaY / 100, -3, 3); // about 10 fine steps per notch
    r.u = clamp(toU(o.get()), uMin, uMax); apply(r.u - n * 10 * o.fine);
  }, { passive: false });
  cv.addEventListener('keydown', e => {
    if (off()) return; const v = o.key(e, o.get()); if (v === null || v === undefined) return;
    e.preventDefault(); stopGlide(); o.commit(v);
  });
  if (window.ResizeObserver) new ResizeObserver(sched).observe(cv);
  RL.push(r); return r;
}
export const syncRulers = () => { RL.forEach(r => r.sync()); };
export function drawRulers() { RL.forEach(r => r.draw()); }

// ---- faders: one control type for the voice level and the master ----
export function bindFader(inp, def) {
  let down = null, lastTap = 0;
  inp.addEventListener('pointerdown', e => { down = { x: e.clientX, t: e.timeStamp }; });
  inp.addEventListener('pointerup', e => {
    if (!down) return; const d = down; down = null;
    if (Math.abs(e.clientX - d.x) > 6 || e.timeStamp - d.t > 350) { lastTap = 0; return; }
    const rc = inp.getBoundingClientRect(), p = (inp.value - inp.min) / (inp.max - inp.min), cap = rc.left + 8 + (rc.width - 16) * p;
    if (Math.abs(e.clientX - cap) > 24) { lastTap = 0; return; }
    if (e.timeStamp - lastTap < 340) { lastTap = 0; inp.value = def; inp.dispatchEvent(new Event('input', { bubbles: true })); } else lastTap = e.timeStamp;
  });
  inp.addEventListener('pointercancel', () => { down = null; });
}

// ---- two-tap confirm ----
let armT = 0, armed = null;
export function disarm() {
  clearTimeout(armT); if (!armed) return; const a = armed; armed = null;
  a.btn.classList.remove('armed'); a.btn.textContent = a.label;
  if (a.was === null) a.btn.removeAttribute('aria-label'); else a.btn.setAttribute('aria-label', a.was);
  if (a.undo) a.undo();
}
export function twoTap(btn, label, confirm, action, aria, undo) {
  if (armed && armed.btn === btn) { disarm(); action(); return; }
  disarm(); armed = { btn, label, was: btn.getAttribute('aria-label'), undo }; btn.classList.add('armed'); btn.textContent = confirm;
  btn.setAttribute('aria-label', 'Tap again to confirm: ' + (aria || label));
  armT = setTimeout(disarm, 3000);
}

export function initWidgets() {
  SHEETS.forEach(id => $(id).addEventListener('click', e => { if (e.target === $(id)) closeSheets(); }));
  ['pickx', 'fshx', 'psx', 'slx', 'setx', 'abx', 'lfx'].forEach(id => $(id).onclick = () => closeSheets());
  document.addEventListener('keydown', e => {
    const open = SHEETS.find(id => !$(id).hidden); if (!open) return;
    if (e.key === 'Escape') { e.preventDefault(); closeSheets(); }
    else if (e.key === 'Tab') {
      const f = [...$(open).querySelectorAll('button:not(:disabled),input,select,[tabindex="0"]')].filter(x => x.getClientRects().length), i = f.indexOf(document.activeElement);
      if (!f.length) return;
      if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
    }
  });
}
