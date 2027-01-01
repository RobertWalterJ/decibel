# Decibel

A free pocket instrument for sound. It tells you how loud it is, what pitch it is and where it is coming from, and it makes noise and tones. It runs in the browser and installs like an app, with no account and no ads.

**Open it:** https://robertwalterj.github.io/decibel/

To install on Android, open that address in Chrome and choose Install app (or Add to Home screen) from the menu, or tap Install when the banner appears. Allow the microphone the first time you tap Listen. It is designed for Chrome on Android; other browsers may work but are not tested.

## What it does

Five tabs along the bottom. One **Listen** button turns the microphone on for the first three, and the header always says when it is on (tap that to stop it from any screen). The details for each of the first four screens are in a sheet at the bottom: drag it up or tap one of its tabs, and swipe it down to close it.

- **Level:** a dial from 20 to 120 dB(A) with a plain description. Tap the dial or **Hold** to keep a reading. **Full dose** estimates how long a full daily noise dose would take at the last minute's level, and **Session** how much has been recorded since reset. The sheet has the average, highest, lowest, L10, L90 and peak, the last minute, octave bands from 63 Hz to 16 kHz and an echo time test (clap once).
- **Pitch, Find:** the main pitch, a spectrum and a 15 second waterfall. **Track peak** keeps the strongest peak for sounds that come and go. Up to three suggestions say what might be making it (a hum, a fan, an alarm pattern, insects, electronics). They are simple rules, not identification. A match that sounds like an alarm is also shown across the top of the screen.
- **Pitch, Tune:** note, cents and frequency, with settings for guitar, bass, ukulele, violin, viola and cello, a tuning reference from 415 to 466 Hz, several notes at once, and an overtone graph.
- **Direction:** hold the phone to your chest and turn in a full circle to get an estimated direction (Radar), or move around and watch the level change (**Compare**).
- **Sound, Noise:** white, pink or brown, or a blend, shaped with low tone, high tone, width and swell. **Adaptive noise** listens to the room and sets the level, starting no quieter than the noise you were already playing and holding it to the **Maximum level** you choose (80 dB(A) by default). That level is an estimate, not a measurement at your ear.
- **Sound, Tone:** up to four tones from 20 Hz to 20 kHz in sine, square, triangle or sawtooth.
- **Timer:** fades the sound out and stops.
- **Log and snapshots:** tap the camera on Level or Pitch to keep a reading, with its time, the microphone used and a small trace or spectrum. Add a note, delete (with Undo) and export the lot as CSV. It holds 200; when it is full it says so and asks, and nothing is removed for you.

Start quiet. High tones and square or sawtooth waves can sound much louder than you expect.

### Microphone

**Settings, Microphone** chooses the input: the phone default, or a Bluetooth, wired or USB microphone that the browser lists. The names appear once you have allowed the microphone. Each microphone keeps its own calibration offset. Changing the microphone restarts listening, stops adaptive noise and, because readings from two microphones do not belong in one average, starts a new session.

## Privacy

All processing happens on your device. No audio leaves the phone, and none is recorded. There is no analytics, no tracking and no account. Settings, and the snapshots and notes in the Log, are saved only in the browser on your phone, and a file is created only when you tap Export. Clearing the site's data in the browser removes them, so export what you want to keep. The app's files come from GitHub Pages, which, like any web host, sees the requests for them.

## Limits

Please read this before trusting a number.

- **Phone microphones are not calibrated.** Levels are estimates. To get closer, play a steady sound next to a real sound level meter and set **Calibration offset** in Settings until the two agree. Do this for each microphone you use.
- **Bluetooth headset microphones are poor for measuring.** They usually send phone-call quality sound, cut off around 4 to 8 kHz, so loudness reads lower and high pitches do not show. On Android, using one usually puts the headset in call mode, which also lowers playback quality. Which inputs are listed, and what they are called, depends on the phone and browser.
- **Phones hear the middle best.** Readings are weak below about 100 Hz and above 16 to 20 kHz. Hearing no peak does not mean there is no sound.
- **Directions and echo times are rough.** Walls reflect sound.
- **It is a planning aid, not a certified meter.** Do not use it for legal, workplace compliance or medical decisions.
- **It is not a smoke or carbon monoxide alarm monitor.** If an alarm sounds, get everyone outside and call 911.

## Run it locally

Microphones need a secure context, and `localhost` counts. From this folder, any static server will do:

```
python3 -m http.server 8000
```

Then open http://localhost:8000/.

## Test

```
npm install --save-dev playwright
npx playwright install chromium
npm test
```

## Project layout

| Path | What it is |
|---|---|
| `index.html`, `css/`, `js/` | The app. No build step |
| `sw.js`, `manifest.webmanifest`, icons | Offline use and installing |
| `fonts/` | Self-hosted fonts and their licence |
| `tests/run.js` | Smoke and behaviour tests |
| `.github/workflows/pages.yml` | Publishes the site files to GitHub Pages |
| `_obsolete/` | Superseded files, kept and not published |

`ARCHITECTURE.md` is a map of the code, `CONTRIBUTING.md` says how to help, and `CHANGELOG.md` lists what changed.

## Licence

MIT, see `LICENSE`. The fonts are under the SIL Open Font License. Other credits are in `CREDITS.md`.
