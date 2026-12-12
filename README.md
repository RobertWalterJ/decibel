# Decibel Meter

A pocket instrument for sound, built as a monochrome hardware panel with one orange accent and a near-black display. It has four tabs, named by what you want to do: **MEASURE**, **TUNE**, **FIND** and **SOUND**.

Live: https://robertwalterj.github.io/decibel/

## Install on Android

1. Open the live URL in Chrome.
2. Tap Install in the banner at the top, or use the Chrome menu and choose Install app (Add to Home screen).
3. Allow the microphone the first time you tap LISTEN.

## How every tab works

Each tab reads the same way, top to bottom:

1. **A display** with a plain question at the top and one big answer.
2. **One big orange key.** LISTEN on MEASURE, TUNE and FIND (it turns into STOP LISTENING). PLAY on SOUND.
3. **Up to three mode keys.**
4. **Details** in plain words, with the technical term small beside it.

A short hint sits under each display and disappears after you have used that tab three times. The first time you open the app a welcome sheet explains the four tabs in one line each.

**LISTEN is shared.** One LISTEN key turns the one microphone on for MEASURE, TUNE and FIND. The top bar shows a single light and the word LISTENING or OFF. The gear key in the top bar opens Settings.

## MEASURE: how loud is it?

The dial shows the level from 20 to 120 dB with a damped needle, a peak tick and a coloured zone band. **Tap the dial to hold** the reading. Under the dial are AVG, MAX and MIN, with MORE for Peaks (L10), Background (L90) and Spike (dBpk), and RESET to clear the session.

- **LIVE:** the last minute as a trace, plus how long you could stay at this level before it risks your hearing (NIOSH, A-weighting only) and how much of the daily limit you have used.
- **TARGET:** pick a level and a give-or-take, then see in plain words how far off you are. A STEADY light comes on after 3 seconds on target. Presets set the weighting for speaker and cinema checks. One key opens SOUND with pink noise.
- **ANALYZE:** what you are hearing (steady or changing, rumble, hum, voices, hiss or a single tone), the strongest pitch, sound by pitch in octave bands (tap a bar to read what lives there), which of five shapes fits, a room rating (NC) and an echo test (clap once, read RT60).

## TUNE: what note is this?

The tuner reads the raw microphone signal (echo cancellation, noise suppression and automatic gain are off).

- **NOTE:** one note at high precision (McLeod pitch method, A0 to C8). A big note name, frequency to 0.01 Hz, cents error, a needle and a strobe. STABLE lights after a second under half a cent. Tap the display to hold the last stable note. With an instrument chosen in Settings, the nearest string is shown and you can tap one to pin it.
- **CHORD:** several notes at once, shown as chips with a chord name, a pitch-class strip and a keyboard.
- **PARTIALS (overtones):** a graph with frequency across the bottom (Hz, from 0 to about the 10th harmonic). Each detected part of the sound is a vertical line whose height is its level, with the first labelled Fundamental and the rest named by note where they land near one (for example E5). Dashed marks show where perfect whole-number harmonics would sit, so a line off its mark means the string is slightly stretched (normal on pianos). EXAGGERATE multiplies each line's drift from its mark by 10 so it is easy to see. NUMBERS shows the full table (measured, ideal, deviation in cents, level) and the stretch value B, hidden by default.
- **REFERENCE TONE:** plays the exact pitch of the current note (or pinned string) through the SOUND output.

## FIND: where is it coming from?

FIND estimates a direction by having you turn with the phone. It is approximate. It works best for high or tonal sounds; echoes indoors blur it. Sound from behind is about 8 dB quieter when the phone is held against your chest, which is what makes the turn work.

- **Setup checks** show motion, compass, stereo and camera, each with a light and a plain result. The card hides itself once the checks pass and can be reopened. The camera is only asked for when you first open CAMERA. With no motion sensor (a desktop, for example) you can drag across the plot to simulate a turn.
- **Listen for:** ALL, LOW (under 250 Hz), MID (250 Hz to 2 kHz), HIGH (over 2 kHz, the default) or TONE (locks onto the strongest pitch, plus or minus a third of an octave). Low sounds bend around you, so direction is vague for LOW.
- **RADAR:** hold the phone flat against your chest, screen facing you. Tap SCAN and turn slowly in a full circle. A polar plot fills in and the answer reads like "40° RIGHT" (from where you started), with a compass letter if the phone has a compass and a confidence of HIGH, MEDIUM or LOW. After a scan, the screen tells you how far to turn, and the phone buzzes once when you face the sound.
- **CAMERA:** the rear camera with a heat band and columns drawn where the sound is strongest. A crosshair lights up when you are aligned. Without a scan it builds up as you pan.
- **CLOSER:** hot and cold. Walk toward the sound and watch the change in dB against where you started (SET HERE resets it), a 20 second graph, and buzzes that speed up as it gets louder.
- On a phone with two real microphones, a LEFT and RIGHT strip also appears. It is left and right only.

Feedback is by vibration only, so nothing you hear pollutes the microphone.

## SOUND: make a sound

One mixer. The meter keeps running while you play.

- **Display:** scope of the mixed output above, spectrum below. The big number is the frequency of the selected voice (tap to type one). **Tap the note badge** for a small menu: snap to the nearest note, or choose a note.
- **Voices:** pads 1 to 4 and N (noise: white, pink or brown). MORE VOICES shows 5 to 8, and opens by itself if one of those holds a voice. Tap a pad to select it, tap an empty pad to add a voice. The light shows state: orange sounding, solid grey armed, outline muted. Tap the light or long-press a pad to mute.
- **Voice controls:** wave keys (SINE, SQUARE, TRI, SAW) with drawn glyphs, a frequency ruler, and step keys (minus and plus one semitone, divide and multiply by 2).
  - **Ruler:** a tuning tape under a fixed orange hairline, log scale from 20 Hz to 20 kHz. Drag to scrub: slow drags move about 1 cent per pixel, fast drags up to a semitone per 10 pixels, and a flick keeps gliding. Pinch, or tap ZOOM, to switch between WIDE and NARROW (one octave with note names). Keyboard: arrow keys are 1 Hz below 1 kHz and 10 Hz above, Shift is a semitone, PageUp and PageDown an octave, Home and End the limits.
  - **Level fader:** double-tap the cap to reset to 50%. MUTE and CLEAR (two taps) sit beside it.
- **Master volume** (always 30% on launch), PRESETS (six built in, up to 6 of your own) and RESET (two taps).
- **ADAPTIVE:** under PLAY. One key opens a panel where the noise sets its own level from the microphone on the same phone. It uses noise only (tones are silent while it runs) and starts LISTEN for you, so the microphone is needed. It first runs a 3 second test that plays the noise at a known level and learns how loud the speaker sounds to the microphone. If the test fails (too quiet, too loud or no microphone) it says so and the noise stays at a fixed level. To avoid hearing itself it combines two background estimates and uses the lower one: the heard level minus the level the speaker is predicted to add, and the energy inside three narrow notches (near 1.2, 2.5 and 4.5 kHz) cut into the noise.
  - **MATCH ROOM** keeps the noise 0 to +15 dB above the room (default +6). **HOLD LEVEL** aims for a set level of 30 to 70 dB(A), shown as estimated.
  - **DAY** follows the room within a few seconds. **NIGHT** follows only the quiet background (the level the room stays above 90% of the time, over 2 minutes), ignores spikes such as a door or a cough, changes by about 2 dB per minute up and 1 dB per minute down, fades in over 30 seconds, uses pink noise by default (brown is offered) and dims the screen with the night theme.
  - **Safety:** LOUDEST ALLOWED defaults to 70 dB(A) and raising it past 70 needs a second tap. Master volume is also a limit. If the room is too loud to reach the target under those limits, it shows "Can't keep up, room too loud" instead of climbing. In the fixed-level fallback the noise gain is capped.
  - While it runs the display shows the room level, the noise level and the mode, with a 10 minute history line of both. Settings are saved.
- **SLEEP:** under PLAY. A sheet offers 15, 30, 45, 60 or 90 minutes, a custom number of minutes, or an UNTIL clock time (a time that has passed means tomorrow), plus OFF. The master volume fades smoothly to zero over the last 60 seconds (or the last 20% of a short timer), then everything stops. The fade is scheduled on the audio clock, with a normal timer as a backup, and the time left is recalculated when the app returns to the foreground. The display shows SLEEP with the time left, plus +15 and CANCEL. Playback also shows on the phone's lock screen with play and stop controls. The last duration is remembered.

Start quiet. High frequencies and square or saw waves can sound much louder than they read. Audio keeps playing when the app is in the background.

## Settings

The gear key opens one sheet.

- **Microphone:** weighting (A for ears, C for bass, Z for flat), response (fast or slow), calibration offset, Export session CSV, and one accuracy note.
- **Tuning:** A4 reference (415.0 to 466.0 Hz, with 432, 440, 442 and 443 shortcuts), transpose (C, B flat, E flat, F: names only) and instrument.
- **Display:** night vision (a red-shifted mode for the dark) and Show welcome again.

## Calibration

Phone microphones are not calibrated, so readings are estimates, typically within a few dB. Play a known level next to a real sound level meter and adjust the calibration offset in Settings until the two match. The offset is saved on the device.
