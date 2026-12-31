// Settings > Microphone: lists the audio inputs, saves the choice, restarts listening on a change and says what is in use.
import { $, setT, toast, useOffset } from './util.js';
import { MIC, cleanLabel, findMic, micInputs, micPick, onMic, setMicPick } from './mic.js';
import { listenBusy, listenStart, listenStop, listening } from './shell.js';
import { showCal } from './meter.js';
import { ad, adActive, adStop } from './adaptive.js';

let inputs = [], switching = false, listSeq = 0;

// Chrome on Android calls the phone's own microphone "Headset earpiece", so "headset" alone is not enough.
const bluetooth = l => /bluetooth|hands-?free|airpods/i.test(l);
const looksBluetooth = l => bluetooth(l) || /headset/i.test(l) && !/earpiece|wired|usb/i.test(l);
const kHz = hz => +(hz / 1000).toFixed(1) + ' kHz';

function sync() {
  const p = micPick(), sel = $('micsel'), on = !!MIC.ctx;
  const found = p && findMic(inputs, p);
  const opts = [['', 'Phone default'], ...inputs.map(d => [d.deviceId, d.label])];
  if (p && inputs.length && !found) opts.push([p.id, p.label + ' (not connected)']);
  sel.replaceChildren(...opts.map(([v, t]) => new Option(t, v)));
  sel.value = p && inputs.length ? (found ? found.deviceId : p.id) : '';
  $('micwait').hidden = !!inputs.length;

  const label = on ? cleanLabel(MIC.label) || 'Phone default' : '';
  const rate = on ? MIC.rate || MIC.ctx.sampleRate : 0;
  setT($('micuse'), !on ? 'Start listening to see the microphone in use.'
    : (MIC.missing ? MIC.missing + ' is not available. ' : '') + 'Using: ' + label + ', ' + kHz(rate));
  const picked = p && !MIC.missing ? p.label : '';
  $('miccall').hidden = !(looksBluetooth(label) || looksBluetooth(picked));
  // Some browsers report their own rate for a Bluetooth input, so a label that says Bluetooth counts whatever the rate.
  $('micnarrow').hidden = !(on && (rate <= 16000 || bluetooth(label) || !MIC.rate && looksBluetooth(label)));
  showCal();
}

async function refresh() {
  const mine = ++listSeq;
  let list = [];
  try { list = micInputs(await navigator.mediaDevices.enumerateDevices()); } catch {}
  if (mine !== listSeq) return;
  inputs = list; sync();
}

// Reopens the microphone until the one that is open matches the saved choice, however quickly the choice changes.
async function restart() {
  if (switching) return;
  switching = true;
  try {
    for (;;) {
      while (listenBusy) await new Promise(r => setTimeout(r, 50));
      const p = micPick();
      if (!listening || MIC.asked === (p ? p.label : '')) break;
      if (adActive()) { ad.ownsMic = false; adStop('Adaptive stopped because the microphone changed.'); } // it learnt the old microphone
      listenStop();
      await listenStart();
    }
  } finally { switching = false; }
}

function choose() {
  const id = $('micsel').value, d = inputs.find(d => d.deviceId === id);
  if (id && !d) return; // the "not connected" entry is the choice already saved
  setMicPick(d ? { id: d.deviceId, label: d.label } : null);
  if (!listening) useOffset(d ? d.label : 'default');
  sync();
  restart();
}

export function initMicPick() {
  $('micsel').addEventListener('change', choose);
  navigator.mediaDevices?.addEventListener?.('devicechange', refresh);
  let was = false;
  onMic(() => {
    const on = !!MIC.ctx;
    if (on && !was && MIC.missing) toast('Microphone not found. Using default.');
    was = on;
    sync(); refresh();
  });
  sync(); refresh();
}
