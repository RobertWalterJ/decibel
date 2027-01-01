# Architecture

A map of the code. Decibel is static files: one page, a few stylesheets, native ES modules, one AudioWorklet and a service worker. There is no build step.

## Files

| File | What it holds |
|---|---|
| `index.html` | Markup, a few lines that apply the saved theme before the first paint, and the links to the stylesheets and modules |
| `css/base.css`, `components.css`, `screens.css`, `overlays.css` | Fonts, colour tokens and frame sizes; header, banners, title row, face, chips, pill and other controls; the four screens and their detail panels; dialogs, toast, tab bar and the short, landscape and wide layouts. Loaded in that order, which matters |
| `js/log.js` | The Log: snapshots of a reading, notes, delete with undo, CSV export |
| `js/main.js` | Entry point: starts each module in order, first screen, install prompt, service worker, test hooks |
| `js/util.js` | Saved settings, DOM and canvas helpers, note names, calibration offset. Imports nothing |
| `js/widgets.js` | Segmented keys, disclosure rows, dialogs, faders, two-tap confirm, frequency ruler |
| `js/mic.js` | The one shared microphone stream and AudioContext, which input device it opens, and the worklet's address |
| `js/micpick.js` | Settings, Microphone: the input list, restart on change, what is in use, headset notes |
| `js/shell.js` | Tab bar, the shared listening state and docked pill, header microphone status, banners, announcements, theme and night vision |
| `js/sheet.js` | The detail sheet under each screen (drag, spring, tabs, focus, the landscape side panel), arrow keys for all tab lists, info popovers |
| `js/meter.js` | A-weighting, Level: dial, statistics, dose, CSV |
| `js/bands.js` | Octave bands, strongest pitch, sound description |
| `js/echo.js` | Echo time (RT60) from a clap |
| `js/generator.js` | Noise and tone engine and its audio graph |
| `js/make.js` | The Sound screen |
| `js/adaptive.js` | Adaptive noise |
| `js/timer.js` | Stop after timer and lock screen controls |
| `js/dsp.js` | FFT, pitch detection, partials, chords, spectral peaks |
| `js/tuner.js` | Pitch, Tune |
| `js/direction.js` | Direction |
| `js/find.js` | Pitch, Find: spectrum, waterfall, Track peak, suggestion cards, safety banner |
| `js/find-rules.js` | On/off pulse patterns, steadiness and the "could be" rules |
| `js/capture-worklet.js` | AudioWorklet that hands microphone samples to the echo test and tuner |
| `sw.js` | Offline cache |

## Screens

One page, five tabs at the bottom: **Level**, **Pitch** (Find and Tune), **Direction**, **Sound** (Noise and Tone) and **Log**. Each of the first four screens is a title row, one black "face" with the live reading, a row of chips, and a sheet holding the detail panels. Level, Pitch and Direction share the docked Listen pill; the header chip reports the microphone on every screen and stops it when tapped. In landscape on a phone the tab bar becomes a left rail, the pill moves into the header and the sheet becomes a panel that is always open on the right.

### The Log

`log.js` owns the screen and the `decibel:log` key. A snapshot button on the Level and Pitch faces asks the module that owns the reading for it (`levelSnap`, `pfSnap`, `tunerSnap`), each giving the words on the face, a thumbnail as up to 48 numbers from 0 to 255 and, for the level, the microphone's calibration key. Direction has no snapshot. The stored form is `{ v: 1, items: [{ id, t, kind, value, sub, note, mic, spark, mark }] }`, newest first, at most 200. It is read fresh before every change. A full log refuses the new snapshot and asks what to do; a value that cannot be read is never overwritten; entries that make no sense are kept and not shown.

### Motion

Screens slide in on a tab change (`.enter`, added by `setTab`), one underline slides along each tab list (`indicator` in `sheet.js` sets `--ix` and `--is`), the level numeral counts across jumps of 2 dB or more (`showNum` in `meter.js`), and the sheet has its spring. All of it moves only transform and opacity, and none of it runs under reduced motion.

### The sheets

Each `.more` block in `index.html` becomes a sheet: `sheet.js` adds the handle and one tab for each child that has `data-title`, and moves the panels into a scrolling body that ends above the docked key. Code calls it a "drawer", because `widgets.js` and the CSS already use "sheet" for dialogs. Resting positions are CSS (`--peek` in `base.css`), so only a drag or the spring writes a transform. While a sheet is open the screen behind it is `inert`; a dialog makes the header, page and tab bar inert. A canvas in a hidden panel has no size, so opening a sheet or changing tab calls `redraw()` in `shell.js`, and Overtones is analysed only while its panel shows (`setPartsOn` in `tuner.js`). To bring a panel into view from elsewhere, call `showPanel(element)`.

Stacking order, low to high: drawer scrim 22, drawer 23, docked pill 25, tab bar 30, night dimmer 35 (an open Sound sheet is lifted to 36 and its key to 37), popover 38, dialogs 40, toast 50.

Inside the code the screens keep their older names: `tab` is `meter`, `freq`, `tuner`, `find` (Direction, not Pitch Find), `gen` or `log`. Canvases size themselves from the box around them, so give that box its size in CSS and let the module follow.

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
                                            +- both channels -> two analysers (Direction, stereo)
MIC.src -> A-weighting (3 biquads and a gain) -> analyser        Level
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
| `findMode`, `findBand`, `findCompass` | Direction |
| `sheet` | The tab last used in each sheet |
| `log` | The snapshots |
| `disc_admore`, `disc_adv` | Which disclosure rows were left open. Older `disc_tune`, `disc_loud`, `disc_mix` and `disc_shape` values are left alone and no longer read |
| `installDismissed` | When the install banner was closed |

Old saved values are still read and tidied (`shell.js`, `generator.js`, `main.js`). Keep that working when changing a key.

## Offline and updates

`sw.js` precaches every file the app needs in a cache named `decibel-vN`.

- Requests are network first, revalidating with the server. After 3 seconds on a slow connection the cached copy is used, and the network reply still refreshes the cache.
- If a page itself came from the cache, its styles and scripts come from the cache too, so one load does not mix two versions.
- The manifest is never cached. Activating a new version deletes only older `decibel-` caches.
- A new version installs and takes control at once. If the open page was already running an older version, `js/main.js` shows "New version ready." with a Reload button instead of reloading in the middle of a measurement. An app left open in the background checks for an update when it returns to the front, at most every 30 minutes.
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
