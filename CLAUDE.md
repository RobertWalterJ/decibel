# Decibel

Notes for AI assistants working in this repository, on behalf of any contributor. Read `CONTRIBUTING.md` (how to run, test, write code and write copy) and `ARCHITECTURE.md` (where things are) before changing anything.

## PWA identity rules (shared origin)

This app is served from an origin that it shares with other apps, so browser storage and install records are shared.

- Manifest `id` is unique and never the origin root: it is `/decibel/`. `scope` and `start_url` stay in this app's own folder, with no `#fragment`.
- Every cache, localStorage key and IndexedDB name carries this app's prefix: `decibel:` for storage keys, `decibel-vN` for caches.
- The service worker `activate` step deletes only caches with this app's prefix (beware overlapping prefixes). Never call global `caches.match()`; use `caches.open(OWN).then(c => c.match(req))`.
- Never serve `manifest.webmanifest` cache-first. Bump the cache name when the shell changes.
- Never edit a generated folder by hand: fix the source and rebuild.
- Changing the id or scope makes the browser treat this as a new app, so people would have to uninstall and reinstall. Say so before doing it.
- If the browser says "already installed" when it is not, add an in-page Install button (`beforeinstallprompt`) before anything drastic. Never suggest clearing site data for the whole origin without warning, because it resets every app's saved data.

## GitHub Actions minutes

Use as few Actions minutes as the work requires.

- Batch changes into one push. Never push again just to re-run CI; test locally first.
- Workflows run only when needed: main or manual dispatch, not every branch; skip changes that cannot affect the site (`paths-ignore`).
- No trial-and-error on CI. If a workflow change must be tried, run it once, deliberately, and say what it costs.
- Scheduled jobs: the longest interval that still does the job.

## Also

- Do not delete files. Move superseded ones into `_obsolete/`, which is never published.
- Run `npm test` before proposing a change.
- No em dashes. Canadian spelling.
