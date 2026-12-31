# Architecture

A map of the code. Decibel is static files: one page, a few stylesheets, native ES modules, one AudioWorklet and a service worker. There is no build step.

This describes the planned split of the single `index.html` into `css/` and `js/`.

## Files

| File | What it holds |
|---|---|
| `index.html` | Markup |
| `css/base.css`, `components.css`, `screens.css`, `overlays.css` | Fonts and colour tokens; controls; the screens; sheets and tab bar. Loaded in that order |
| `js/main.js` | Boot: starts each module in order, install prompt, service worker |
| `js/util.js` | Storage, DOM and canvas helpers, note names, calibration offset |
| `js/widgets.js` | Segmented controls, disclosure rows, sheets, faders, toast, frequency ruler |
| `js/shell.js` | Tabs, the shared listening state, status, theme and night vision |
| `js/mic.js` | The one shared microphone stream and AudioContext |
| `js/meter.js` | A-weighting, How loud: dial, statistics, dose, CSV |
| `js/bands.js` | Octave bands, strongest pitch, sound description |
| `js/echo.js` | Echo time (RT60) from a clap |
| `js/dsp.js` | FFT, pitch detection, partials, chords, spectral peaks |
| `js/tuner.js` | What pitch, TUNE |
| `js/find.js`, `find-rules.js` | What pitch, FIND: spectrum and waterfall; pulse patterns and "possible sources" rules |
| `js/direction.js` | Where from |
| `js/generator.js` | Noise and tone engine and its audio graph |
| `js/make.js` | The MAKE screen |
| `js/adaptive.js` | Adaptive noise |
| `js/timer.js` | Stop after timer and lock screen controls |
| `js/capture-worklet.js` | AudioWorklet that hands microphone samples to the echo test and tuner |
