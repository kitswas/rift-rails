# PWA and save portability

The web build can be installed as an app when it is served from a top-level
HTTPS origin, such as `https://rift-rails.vercel.app/`. The itch.io build runs
inside an HTML5 iframe, where a manifest cannot make the page installable: the
install target is the top-level document, which belongs to itch.io.

## Install paths

- Chrome/Edge desktop or Android: browser install control, or the app menu.
- iOS/iPadOS Safari: Share, then Add to Home Screen. There is no install
  prompt. `public/icons/apple-touch-icon-180.png` supplies the home-screen icon.
- Firefox does not install web apps from the web.

The manifest is `public/manifest.webmanifest`, linked from `index.html`. It
declares a stable `id`, a relative `start_url` and `scope`, standalone display,
and 192/512/maskable icons. Vercel serves the file as
`application/manifest+json`.

## Offline is partial

There is no service worker. The app shell can be cached by the browser, but
Sonic Pi engine and samples are fetched from jsDelivr at runtime, and plugin
zips are re-fetched and hash-verified on every load. Offline play would need
those assets same-origin (or deliberately cached) first. Do not claim full
offline support in install UI.

## Save data is per origin

Saves live in `localStorage`. An install on a different origin starts with an
empty archive. Use Export Save / Import Save in the Settings panel to move a
voyage between origins. Browser origin migration does not transfer storage.

## Regenerating icons

`public/favicon.svg` is the source. Render it on an opaque `#07090e` square and
screenshot at each size:

- `icon-192.png`, `icon-512.png`, `apple-touch-icon-180.png`: artwork at 90% of
  the canvas.
- `maskable-512.png`: artwork at 70%, keeping important art inside the safe
  circle (radius 40% of the icon width).

Temporary `icon.html` used for the screenshot:

```html
<!doctype html>
<style>
  html,
  body {
    margin: 0;
    height: 100%;
    background: #07090e;
    display: grid;
    place-items: center;
  }
  img {
    width: 90vmin;
  }
</style>
<img src="favicon.svg" alt="" />
```

Use `70vmin` for the maskable icon. Using the installed Playwright browser:

```sh
npx playwright screenshot --viewport-size="192,192" icon.html public/icons/icon-192.png
```

Repeat with the matching viewport for 512, 512 maskable and 180. Delete
`icon.html` afterwards.

## Decisions

Citations give the date (IST) each decision was recorded in session.

- **Autosave on jump arrival, deliberately.** The save system landed in
  `fa4f29a` (2026-08-18) including the saved `sectorBag`; `4370584` restricted
  autosave to jump arrival to "prevent lost encounter states and drained
  energy on reload". Mission acceptance also saves (`src/game/voyage.ts`), but
  other mid-realm progress (actions, forge, purchases after the last save
  point) is replayed from that save point if the tab closes; that loss is the
  accepted consequence. The jump-storage Settings wording was
  maintainer-dictated (2026-12-08); the copy does not spell out
  the mid-realm loss. Status: user-explicit copy, settled in the save
  system's first week (`4370584`).
- **Saved sector bag is filtered, not reshuffled.** `fddb650` deepened the
  save codec: `sectorBag` restores filtered to still-registered nodes, and
  plugins mount before load so their nodes survive. Reshuffling on load was
  an agent-council option never put to the maintainer. Status: agent-accepted
  in council, never user-ruled; OPEN if revisiting designer-iteration pain.
- **Unfinished tutorials do not resume.** A tutorial voyage is completed in
  one sitting. While the mentor is active, `beforeunload` asks before leaving
  and `overscroll-behavior-y: none` blocks pull-to-refresh; the archive carries
  a `tutorialInProgress` marker, so reloading it offers Continue as normal,
  Restart tutorial, or Cancel (2026-12-11). Status: user-ruled.
- **Existing saves may be purged.** "Feel free to purge existing saves for
  now" (2026-12-06). Status: user-explicit.
- **Wreck keeps the archive until acknowledged.** A terminal save reopens the
  wreck screen on reload instead of clearing storage (`3769117`). Status:
  agent-accepted. The Settings copy now matches: the archive is cleared when
  a New Voyage starts (copy fixed 2026-12-10).
- **Export/import instead of origin migration.** Same-site detection never
  moves `localStorage`, so cross-origin save portability is explicit
  export/import (2026-12-06). Status: agent-accepted.
- **No service worker.** Minimal PWA on a top-level origin; full offline
  support waits until audio and plugin assets are same-origin or deliberately
  cached (`ff68bc5`). Status: agent-accepted.
