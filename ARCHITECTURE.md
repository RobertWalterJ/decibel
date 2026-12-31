# Architecture

A map of the code. Decibel is static files: one page, a few stylesheets, native ES modules, one AudioWorklet and a service worker. There is no build step.

## Files

| File | What it holds |
|---|---|
| `index.html` | Markup, a few lines that apply the saved theme before the first paint, and the links to the stylesheets and modules |
| `css/base.css`, `components.css`, `screens.css`, `overlays.css` | Fonts and colour tokens; controls; the screens; sheets and tab bar. Loaded in that order, which matters |
| `js/main.js` | Entry point: starts each module in order, first screen, install prompt, service worker, test hooks |
| `js/util.js` | Saved settings, DOM and canvas helpers, note names, calibration offset. Imports nothing |
| `js/widgets.js` | Segmented keys, disclosure rows, sheets, faders, two-tap confirm, frequency ruler |
| `js/mic.js` | The one shared microphone stream and AudioContext, which input device it opens, and the worklet's address |
| `js/micpick.js` | Settings, Microphone: the input list, restart on change, what is in use, headset notes |
| `js/shell.js` | Tabs, the shared listening state, status line, announcements, theme and night vision |
| `js/meter.js` | A-weighting, How loud: dial, statistics, dose, CSV |
| `js/bands.js` | Octave bands, strongest pitch, sound description |
| `js/echo.js` | Echo time (RT60) from a clap |
| `js/generator.js` | Noise and tone engine and its audio graph |
| `js/make.js` | The MAKE screen |
| `js/adaptive.js` | Adaptive noise |
| `js/timer.js` | Stop after timer and lock screen controls |
| `js/dsp.js` | FFT, pitch detection, partials, chords, spectral peaks |
| `js/tuner.js` | What pitch, TUNE |
| `js/direction.js` | Where from |
| `js/find.js` | What pitch, FIND: spectrum, waterfall, Track peak, suggestion cards |
| `js/find-rules.js` | On/off pulse patterns, steadiness and the "could be" rules |
| `js/capture-worklet.js` | AudioWorklet that hands microphone samples to the echo test and tuner |
| `sw.js` | Offline cache |

## How the modules fit together

Native ES modules, loaded by `<script type="module" src="js/main.js">`. Each file lists what it uses in its imports.

- Each module has one `init...()` function that binds its controls and listeners. `main.js` calls them in a fixed order, then draws the first screen. Keep that order: listeners on the same element or window run in the order they were added.
- Many modules import each other (the shell starts the meter, the meter reports back to the shell). That is fine for functions called later, but **do not use an import from another module at the top level of a file**, only inside functions. `util.js` is the exception, because it imports nothing.
- A module cannot assign to another module's variable. The owner exports a small setter instead (for example `setSheetOpener`, `setRefTone`, `bandsForget`).
- Modules need a server: opening `index.html` from disk does not work.

## Audio graph

There is one AudioContext for the microphone (`mic.js`) and one for output (`generator.js`).

Input. `openStream` in `mic.js` is the only call to `getUserMedia`. It asks for the saved device (`exact` only when one was picked, matched by id and then by label) and falls back to the phone default if that fails. The microphone is opened with echo cancellation, noise suppression and automatic gain off, asking for two channels:

```
getUserMedia -> source -> channel splitter -+- channel 0 -> MIC.src
                                            +- both channels -> two analysers (Where from, stereo)
MIC.src -> A-weighting (3 biquads and a gain) -> analyser        How loud
MIC.src -> analysers, unweighted                                 octave bands, raw peak
MIC.src -> capture worklet (dbl-cap) -> muted gain -> output     Echo test
MIC.src -> capture worklet (dbl-tun) -> muted gain -> output     Tune (an analyser if worklets fail)
MIC.src -> analysers of 8192, 32768 and 2048 samples             Find
MIC.src -> A-weighted and raw analysers                          Adaptive noise
```

The muted gain keeps the worklet running without playing the microphone back.

Output:

```
noise buffers -> one gain per colour -> width -> low tone -> high tone -> swell -> level
              -> (straight, or through three notch filters) -> adaptive gain -> boost -+
tone oscillators, reference tone ------------------------------------------------------+-> mix
mix -> master (Volume and timer fade) -> limiter -> speaker and analyser
```

## State and storage

State lives in the module that owns it, mostly as one object: `MIC` (mic), `S` and friends (meter), `G` (generator: the saved sound), `ad` (adaptive), `sl` (timer), `tn` (tuner), `fd` (direction), `PF` (find). `shell.js` owns `tab` and `listening`.

Saved settings are in `localStorage`, every key starting `decibel:`, through `load` and `save` in `util.js`:

| Keys | For |
|---|---|
| `tab`, `lsub`, `pmode` | Which screen was open |
| `theme`, `night` | Look (also read by the small script in `index.html`) |
| `response` | Meter response |
| `mic` | The chosen input, `{ id, label }`, or `null` for the phone default |
| `offsets` | Calibration offset for each microphone, keyed by `default` or the device label. An older single `offset` becomes `default` |
| `gen`, `presets`, `adaptive`, `sleep` | The sound, saved presets, adaptive noise, timer |
| `a4`, `transpose`, `instrument`, `tunerMode` | Tuner |
| `findMode`, `findBand`, `findCompass` | Where from |
| `disc_tune`, `disc_loud`, `disc_mix`, `disc_shape`, `disc_admore`, `disc_adv` | Which disclosure rows were left open |
| `installDismissed` | When the install banner was closed |

Old saved values are still read and tidied (`shell.js`, `generator.js`, `main.js`). Keep that working when changing a key.

## Offline and updates

`sw.js` precaches every file the app needs in a cache named `decibel-vN`.

- Requests are network first, revalidating with the server. After 3 seconds on a slow connection the cached copy is used, and the network reply still refreshes the cache.
- If a page itself came from the cache, its styles and scripts come from the cache too, so one load does not mix two versions.
- The manifest is never cached. Activating a new version deletes only older `decibel-` caches.
- A new version installs and takes control at once. If the open page was already running an older version, `js/main.js` shows "New version ready. Tap to reload." instead of reloading in the middle of a measurement. An app left open in the background checks for an update when it returns to the front, at most every 30 minutes.
- A new file must be added to `SHELL` in `sw.js`, and its folder to `.github/workflows/pages.yml`.

## Test hooks

With `?test` in the address (and only then): `window.__decibel` (echo analysis, band levels, adaptive noise, timer, microphone, noise renderer, player state), `window.__tuner`, `window.__find`, `window.__pitch` and `window.__decibelGenRms`. `tests/run.js` uses them.

## Where to start

| To change | Look at |
|---|---|
| Words or layout | `index.html`, then `css/`. Text that changes while running is set in the module for that screen |
| The level reading | `meter.js` |
| A "could be" rule | `couldBe` in `find-rules.js` |
| Tuner instruments | `tuner.js` (`INSTR`), and the Settings keys in `index.html` |
| Built-in presets | `make.js` |
| Noise sound or loudness limits | `generator.js`, `adaptive.js`, `FIXCAP` and `NBOOST` in `util.js` |
| Colours | The tokens at the top of `css/base.css` (light, dark, night) |
