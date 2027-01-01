# Changelog

Newest first. The version is the service worker cache number in `sw.js`.

## v27 (2027-01-01)

- Adaptive noise no longer starts quieter than the noise you were already playing. It raises **Above the room** for that session to match, without changing your saved choice.
- **Above the room** now starts at 10 dB (was 6) and goes up to 50 dB.

## v24 to v26 (2027-01-01)

The redesign.

- New layout: five tabs (Level, Pitch, Direction, Sound, Log), one black instrument face per screen and a docked Listen button. The details are in a sheet under each screen: drag it up or tap a tab, and swipe down, tap outside or press Escape to close it. Each screen remembers its last tab.
- New Log: a snapshot button on Level and Pitch keeps the reading, the time, the microphone and a small trace. Add notes, delete with Undo, export as CSV. Up to 200, kept on the phone only.
- The header always shows when the microphone is on, and tapping it stops listening from any screen.
- An alarm-like match is shown across the top of the Pitch screen, not only in the list of possible sources.
- Screens and tab underlines slide, unless your phone asks for reduced motion.
- Keyboard and screen reader use: proper tabs with arrow keys, focus held in an open sheet or dialog and handed back afterwards, octave bars that say their level, information buttons that explain each reading.
- Adaptive has its own switch in its panel. Landscape phones have a side-by-side layout, and the app keeps clear of the status and gesture bars.
- The header theme button is gone: theme and night vision are in Settings.

## v23 (2026-12-31)

- Choose the microphone in Settings. Each one keeps its own calibration offset, and changing it starts a new session.
- Notes about Bluetooth headset microphones, and the Find graphs stop at the input's real bandwidth where the browser reports it.
- The top of the Find spectrum is now labelled as soon as listening starts.

## v21 (2026-12-31)

- The single page is split into stylesheets in `css/` and ES modules in `js/`, with the AudioWorklet in its own file. No change to what the app does or how it looks.
- The offline cache revalidates with the server and does not mix old and new files in one load.
- MIT licence, font licence, credits and contributor documentation.
- Playwright test suite (`npm test`).

## v20 (2026-12-31)

- Session dose ignores levels under 80 dB(A).
- Clearer status when the room could not be measured.

## v19 (2026-12-31)

- Plainer labels, emergency-first alarm cards, Full dose and Session.
- The proposed maximum level is shown before it is raised; dragged turns are labelled as simulated; durations no longer read "1 h 60 m"; button labels come back after a two-tap confirm; octave band hum notes corrected.

## v18 (2026-12-30)

- Noise on one screen, plainer words, fewer niche features. Curly quotes.
- Fixed a Where from band change keeping the old scan.
- The status shows PLAYING while noise plays; the tuner shows the plain note when far from every string.

## v17 (2026-12-30)

- FIND: what pitch a sound is and what might be making it, with a spectrum, a waterfall, Track peak (then called Catch) and suggestion cards.
- Where from can follow one locked pitch.

## v16 (2026-12-30)

- A-weighting matches IEC 61672.
- Fixes to adaptive noise, listening, offline behaviour and deployment (only the site files are published). Added the 16 kHz band and the strongest-pitch line.

## v15 (2026-12-14)

- Noise is louder and smoother, can be blended and shaped. Loudest allowed (now Maximum level) 40 to 90 dB(A), default 80.

## v14 (2026-12-12)

- Black, white and orange. Icons recoloured.

## v13 (2026-12-12)

- Restructured into Listen and Make, restyled, radar rebuilt. Self-hosted fonts.

## v10 to v12 (2026-12-12)

- Tuner with note and chord detection, direction finding, adaptive noise, sleep timer and overtone graph.

## v2 to v9 (2026-11-25)

- First versions: the sound level meter, the noise and tone generator, touch controls, the dial and octave bands.
