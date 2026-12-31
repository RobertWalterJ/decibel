# Credits

Decibel's own code, icons and text are MIT licensed (see `LICENSE`). The items below come from others.

## Fonts

Self-hosted in `fonts/`, under the SIL Open Font License 1.1 (full text in `fonts/OFL.txt`). Copyright lines are taken from the metadata inside each font file.

| Font | Used for | Copyright |
|---|---|---|
| Doto | The large numbers | Copyright 2024 The Doto Project Authors (https://github.com/oliverlalan/Doto) |
| Space Grotesk | Text and controls | Copyright 2020 The Space Grotesk Project Authors (https://github.com/floriankarsten/space-grotesk) |
| Space Mono | Labels and readouts | Copyright 2016 The Space Mono Project Authors (https://github.com/googlefonts/spacemono) |

## Colour map

The waterfall in FIND uses the **magma** colour map by Nathaniel Smith and Stefan van der Walt, from the [BIDS colormap](https://bids.github.io/colormap/) project, released under CC0. It is stored as a table of 256 colours.

## Methods and references

These are published methods and standards, implemented here from their descriptions. No third-party code library is used by the app.

- **Pink noise:** the filter coefficients published by Paul Kellet on the music-dsp list.
- **Pitch detection:** the McLeod pitch method (Philip McLeod and Geoff Wyvill, "A smarter way to find pitch", 2005).
- **A-weighting:** the response defined in IEC 61672.
- **Noise dose:** the NIOSH recommended exposure limit, 85 dB(A) over 8 hours with a 3 dB exchange rate and an 80 dB(A) threshold.
- **Echo time:** Schroeder backward integration.
- **Left and right estimate:** generalised cross-correlation with phase transform (GCC-PHAT).
- **Piano-like overtone stretch:** the stiff-string formula f_n = n f0 sqrt(1 + B n^2).

## Development only

The tests use [Playwright](https://playwright.dev/) (Apache 2.0). It is not part of the app and is not published with it.
