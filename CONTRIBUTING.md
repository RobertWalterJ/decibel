# Contributing to Decibel

Thanks for helping. Decibel is a small, self-contained web app, and the aim is to keep it that way.

## Run it

Microphones only work in a secure context, so serve the folder over `localhost` (opening `index.html` from disk will not work):

```
python3 -m http.server 8000
```

Then open http://localhost:8000/.

To try it on a phone, use your browser's remote debugging with port forwarding (the phone then sees `localhost`), or any HTTPS host.

While developing, remember that the service worker caches files. It asks the network first, but if something looks stale, use DevTools, Application, Service workers, and tick "Update on reload".

## Test it

```
npm install --save-dev playwright
npx playwright install chromium
npm test
```

The tests start their own server, make their own test sounds and feed them to Chromium as the microphone. They also check that the app starts with the server switched off, which catches a file missing from the service worker's list.

Pull requests should keep the tests passing. If you change behaviour, change or add a test in the same pull request. Tests cannot hear a real room or speaker, so say in the pull request what you tried on a real phone, and which one.

Adding `?test` to the address exposes the hooks the tests use (see `ARCHITECTURE.md`). They do not exist without it.

## Code style

- Plain JavaScript, HTML and CSS. No framework, no bundler, no build step. What is in the repository is what runs.
- Small modules with explicit imports and exports, and no runtime dependencies.
- Follow the style around you. Comments explain why, not what.
- Start each new file with a one or two line comment saying what it does.
- Add each new file the app needs to the list in `sw.js`, and check that `.github/workflows/pages.yml` publishes its folder.
- Keep light, dark and night vision all working, at 400 px wide.

## Words on screen

- Plain and precise. Say what the app measured, not more than that.
- Canadian spelling (colour, centre, licence as a noun).
- No em dashes.
- Safety copy never overclaims. Decibel is not a certified meter, not a hearing test and not a smoke or carbon monoxide alarm monitor. Alarm advice comes first with what to do (get out, call 911), and a match is always a suggestion.

## The app identity rules

Decibel is installed from a web address that it shares with other apps. The browser treats storage, caches and installed apps as belonging to that whole address, so each app has to stay in its own lane:

- The manifest `id` and `scope` are `/decibel/`, and `start_url` stays inside it. Changing the id or scope makes the browser treat it as a different app, and people would have to reinstall.
- Every saved setting's name starts with `decibel:`.
- Every cache is named `decibel-vN`.
- When a new service worker takes over, it deletes only caches that start with `decibel-`.
- Never use the global `caches.match()`; open this app's cache and match inside it.
- The manifest is never served from the cache first.
- Never suggest that someone clears site data for the whole address: it would reset other apps too.

## Bumping the cache

The first line of `sw.js` names the cache, for example `const OWN = 'decibel-v21';`. Raise the number by one whenever a published file changes (page, styles, scripts, fonts or icons), and add a line to `CHANGELOG.md`.

## Deployment

A push to `main` publishes to GitHub Pages. Changes that only touch documentation and tests do not start a deployment. Keep GitHub Actions use low: batch changes into one push and test locally first.

## Licence

By contributing you agree that your work is released under the MIT licence.
