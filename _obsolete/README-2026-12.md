# Decibel

A pocket instrument for sound, in black and white with black display blocks and one orange accent that only ever means "live". It has two tabs: **LISTEN** and **MAKE**.

Live: https://robertwalterj.github.io/decibel/

## Install on Android

1. Open the live URL in Chrome.
2. Tap Install in the banner at the top, or use the Chrome menu and choose Install app (Add to Home screen).
3. Allow the microphone the first time you tap LISTEN.

The app icon changed in this version. To see the new icon, uninstall the app and install it again.

## How every screen works

Each screen reads the same way, top to bottom: a segmented switch that picks the question, one display with one big answer, one big key, then the details.

- **LISTEN** has three questions: HOW LOUD, WHAT PITCH and WHERE FROM. One LISTEN key turns the one microphone on for all three, so you can switch questions without stopping. The top bar shows a single light and the word LISTENING (or PLAYING while MAKE is making sound, or OFF).
- **MAKE** has two choices: NOISE and TONE. One PLAY key, one volume, and STOP AFTER.
- The gear in the top bar opens Settings. Extra controls sit behind disclosure rows (Details, Mix, Shape, More, Advanced), which remember whether you left them open. A line under a display says what to do next, and goes once you have done it.

## LISTEN

### How loud

A dial from 20 to 120 dB(A) with a damped needle, a peak tick and a plain description of the level ("City traffic"). Tap the dial to hold the reading. Under it:

- **Last minute:** a trace, plus **Full dose** (how long a full daily dose would take at the average level of the last minute; NIOSH, 85 dB(A) for 8 hours, 3 dB exchange rate) and **Session** (how much of a daily dose has been recorded since reset). Both are estimates.
- **Details:** average, highest, lowest, loud moments (L10), background (L90) and the peak (the highest instant, unweighted), the listening time, RESET and **Test this room’s echo** (clap once, read the echo time, RT60).
- **What's in this sound:** sound by pitch in octave bands from 63 Hz to 16 kHz (tap a bar to read what lives in that range), the strongest pitch in hertz when one stands out (tap it to open WHAT PITCH), one plain sentence that describes the sound (steady, fluctuating or sharp, and rumble, hum, voices, hiss or a single tone), and which of five shapes fits.

The meter is fixed at A-weighting. A calibration offset is in Settings, and response (fast or slow) is under Advanced there. Time with the screen off is not measured, and is left out of the listening time and averages.

### What pitch

Two views on one switch: **FIND** (the default) and **TUNE**.

#### Find

For "what is that sound". Tap WHAT PITCH, then LISTEN.

- **One big answer:** the main pitch, whether it is steady, wavering, pulsing or comes and goes, and how far it stands above the background. When nothing stands out it says so, and describes the sound (broadband hiss, rumble, mixed, or a band of noise and its range).
- **Spectrum:** a log scale from 20 Hz to the phone's real ceiling (half the sample rate), with a faint max-hold trace and the peak marked. Above 16 kHz is shaded, because phone microphones hear less up there.
- **Waterfall:** the last 15 seconds on the same scale, newest on top. Each column shows the loudest of the frequencies it covers, so a thin high tone is not lost. Colours span a fixed -105 to -35 dB (relative). Tap either graph to select a pitch.
- **HOLD** freezes the screen. **CATCH** keeps the strongest peak since you tapped it, with the time, for sounds that come and go. **FIND DIRECTION** opens Where from, listening to that one pitch.
- **Possible sources:** up to three suggestions, each marked good match, possible or weak match, with a clue or what to do. They are simple rules on pitch, width, harmonics and on/off pattern (hum, fans, alarms, insects, birds, electronics, deterrents, hiss). A pitch alone rarely proves a source. Decibel is not a smoke or carbon monoxide alarm monitor.

Many phones capture little above 18 to 20 kHz, so no peak does not mean no source.

How it detects: unweighted FFTs of 8192 points (main), 32768 (pitch below 300 Hz) and 2048 (pulses and beeps). Power is averaged over about 0.7 s. A peak must stand 10 dB above the median around it, be narrow, and be present in 6 of the last 10 frames. The thresholds are named constants in `index.html`, set on test signals, so expect to tune them on real phones.

#### Tune

The tuner reads the raw microphone signal (echo cancellation, noise suppression and automatic gain are off). It shows the note, a needle, the exact frequency to 0.01 Hz and the cents error. STABLE lights after a second under half a cent. Tap the display to hold the last stable note. With an instrument chosen in Settings, the nearest string is shown and you can tap one to pin it.

- **Details** holds everything below the display.
- **Several notes** is one switch. It estimates several notes at once (for example a C-E-G chord reads C MAJOR) and shows them as chips. Tap a chip to see its overtones. The Details row says when this is on.
- **Overtones:** the graph (frequency across the bottom, one vertical line per detected part of the sound, dashed marks where perfect whole-number harmonics would sit; EXAGGERATE multiplies each line's drift by 10, NUMBERS shows the table and the stretch value B), and **Play this note**, which plays the exact pitch of the current note through the MAKE output.
- Instrument is in Settings. Tuning reference (A4) and instrument key are under Advanced there.

### Where from

An estimate of direction, made by turning with the phone. It is approximate, and works best for high or tonal sounds. The direction is estimated from changes in level as you turn; reflections can shift it. Without a motion sensor the turn is dragged on the plot and labelled Simulated turn.

- **Radar:** hold the phone flat against your chest, tap LISTEN, then SCAN (the same key, with a small Stop beside it) and turn slowly in a full circle. The plot is a polar instrument:
  - Rings are relative level: 0, -6, -12 and -18 dB from the peak. A 360 degree tick ring has minor ticks every 5 degrees and major ticks every 30, with FRONT, RIGHT, BEHIND and LEFT (or N, E, S and W when the phone has a compass and the Compass directions switch is on).
  - Samples go into 72 bins of 5 degrees, averaged in linear power. Gaps of 15 degrees or less are filled by circular interpolation. Larger gaps are shown as hatched, unscanned sectors. The result is smoothed with a circular Gaussian (sigma 7.5 degrees) and drawn as one closed curve with a light fill. An arc outside the rings shows which bearings were scanned.
  - At least 300 degrees must be covered before there is a result. Until then the screen says "Keep turning, 210° of 360° scanned".
  - The bearing is the power-weighted circular mean of the top lobe (bins within 3 dB of the peak), not the single loudest bin. The orange wedge is the half-width of the lobe at -3 dB. The headline is the bearing relative to where the phone points now ("33° LEFT"), with the confidence, the width (±18°) and the coverage under it. The small triangle on the outer ring is where the phone points now, so "Turn 33° left" is visible as an angle.
  - Confidence is HIGH when the peak stands 6 dB or more above the median and the lobe is 60 degrees wide or less, MEDIUM at 3 dB or more, otherwise LOW, which says "No clear direction. The sound may be all around you or reflecting." A second lobe within 3 dB of the peak and more than 90 degrees away is flagged as "Two possible directions" and drawn too.
  - The phone buzzes once when you face the sound. With no motion sensor (a desktop, for example) you can drag across the plot to simulate a turn.
- **Compare levels:** move slowly and watch the change in dB against where you started (SET START LEVEL resets it), a 20 second graph, and buzzes that speed up as it gets louder.
- **Pitch** chooses what to listen for: LOW (under 250 Hz), MID (250 Hz to 2 kHz) or HIGH (over 2 kHz, the default and best for direction). A fourth choice, the locked frequency (for example 15.6 kHz), appears after FIND DIRECTION: it follows that pitch plus or minus 1% (at least 30 Hz) with the noise beside it taken away. On a phone with two real microphones, a left and right strip also appears.
- A setup card appears only when something needs attention, such as motion permission.

Feedback is by vibration only, so nothing you hear pollutes the microphone.

## MAKE

One mixer. The meter keeps running while you play.

- **Noise:** WHITE, PINK or BROWN as one-tap pure colours, and one Volume. **Mix** opens three faders that blend them (open by itself when the saved sound is a blend). **Shape** opens Low tone, High tone, Width and Swell, and says Custom when any is not at its default. **Adaptive noise** is a switch: the noise sets its own level from the microphone on the same phone. It starts LISTEN for you, so the microphone is needed, and stops it again when adaptive stops. It first runs a 3 second test that plays the noise at a known level and learns how loud the speaker sounds to the microphone. While it is on, the screen shows the Room and Noise readouts and the level slider; **More** holds Day or Night, the mode and the maximum level. If the test fails (too quiet or too loud) it says it could not measure the room, plays at a steady level and hides the readouts and sliders. Without a microphone it says so and stops. To avoid hearing itself it combines two background estimates and uses the lower one: the heard level minus the level the speaker is predicted to add, and the energy inside three narrow notches (near 1.2, 2.5 and 4.5 kHz) cut into the noise. Changing the blend or shape scales what it learned, without a new test. If the room estimate rises in step with the noise itself (the phone volume was turned up, say), it eases the noise down briefly and measures the speaker again.
  - **Follow the room** keeps the noise 0 to +25 dB above the room (default +6). **Steady level** aims for a set level of 30 to 70 dB(A), shown as estimated.
  - **Day** follows the room within a few seconds. **Night** follows only the quiet background (the level the room stays above 90% of the time, over 2 minutes), ignores spikes such as a door or a cough, changes by about 2 dB per minute up and 1 dB per minute down, fades in over 30 seconds and dims the screen with the night theme (the adaptive controls stay undimmed). It uses pink noise by default (brown is offered).
  - **Safety:** LOUDEST ALLOWED defaults to 80 dB(A) and raising it past 80 needs a second tap. Volume is also a limit. If the room is too loud to reach the target under those limits, it shows "Can't keep up, room too loud" instead of climbing. In the steady-level fallback the noise gain is capped.
- **Tone:** a big frequency (tap to type one), the note (tap it to pick a note, or snap to the nearest), a frequency ruler, octave keys (divide and multiply by 2), and four wave shapes. **Add a tone** layers up to four, shown as chips with a mute and a remove key each. PRESETS holds six built in and up to six of your own, and RESET.
  - **Ruler:** a tuning tape under a fixed orange hairline, log scale from 20 Hz to 20 kHz. Drag to scrub: slow drags move about 1 cent per pixel, fast drags up to a semitone per 10 pixels, and a flick keeps gliding. Pinch, or tap ZOOM, to switch between wide and narrow (one octave with note names). Keyboard: arrow keys are 1 Hz below 1 kHz and 10 Hz above, Shift is a semitone, PageUp and PageDown an octave, Home and End the limits.
- **Volume** is saved, and is 30% the first time.
- **Stop after:** OFF, 15, 30, 60 or 90 minutes, or MORE for a custom number of minutes or a clock time (a time that has passed means tomorrow). It applies to everything MAKE plays, including the tuner's reference note. The volume fades smoothly to zero over the last 60 seconds (or the last 20% of a short timer), then everything stops. The fade is scheduled on the audio clock, with a normal timer as a backup, and the time left is recalculated when the app returns to the foreground. While it runs the screen shows the time left, plus +15 and CANCEL. Playback also shows on the phone's lock screen with play and stop controls.

Start quiet. High frequencies and square or saw waves can sound much louder than they read. Audio keeps playing when the app is in the background.

## Settings

The gear key opens one sheet.

- **Look:** theme (Auto, Light or Dark) and night vision (a red-on-black mode for the dark).
- **Microphone:** calibration offset, Export session readings (CSV), and one accuracy note.
- **Tuner:** instrument.
- **Advanced:** meter response (fast or slow), tuning reference (A4, 415.0 to 466.0 Hz, with 432, 440, 442 and 443 shortcuts) and instrument key (C, B flat, E flat, F: names only).

## Calibration

Phone microphones are not calibrated, so readings are estimates, typically within a few dB. Play a known level next to a real sound level meter and adjust the calibration offset in Settings until the two match. The offset is saved on the device.

## For developers

Everything is in `index.html` (no build step), with `sw.js`, `manifest.webmanifest`, the icons and `fonts/` (Doto, Space Grotesk and Space Mono, all OFL, copied from the Bloom app and precached by the service worker). Storage keys all start with `decibel:` and the service worker cache is `decibel-v18`, as the shared-origin rules in `CLAUDE.md` require. Test hooks: `window.__decibel` (RT60, bands, adaptive noise and sleep timer), `window.__tuner` (tuner state) and `window.__find` (run a synthetic scan through the radar analysis), `window.__pitch` (FIND state), plus `window.__decibelGenRms`.

## Credits

- The waterfall uses the magma colour map by Nathaniel Smith and Stefan van der Walt ([BIDS colormap](https://bids.github.io/colormap/), CC0).
