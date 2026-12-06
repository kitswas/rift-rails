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
