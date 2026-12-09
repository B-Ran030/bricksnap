# BrickSnap

A camera-first LEGO part counter that runs in the browser and installs on an iPhone from Safari. No Mac, no Apple developer account, no build step.

Point at a loose brick, tap, confirm the part and colour, and it adds to your collection. Export the collection as a Rebrickable-importable CSV and save it to the Files app.

> Not affiliated with, sponsored by or endorsed by the LEGO Group. Part recognition is provided by the community Brickognize API; BrickSnap has no recognition model of its own.

## Features

- **Tap anywhere to snap**, with a one-handed layout and a pinned keypad.
- **Scan area size**: Settings slider (25-100%) or pinch on the camera view.
- **Validation screen orientation**: Portrait, Landscape (either edge) or Upside-down, independent of how you physically hold the phone. Optionally rotate the camera controls too.
- **Auto-snap**: snaps when nothing moves in the scan area for X seconds (0.5-10 s, adjustable).
  - After a snap, something must move before it arms again, so the same brick is never scanned twice.
  - Blank paper/tray is ignored (adjustable contrast threshold).
- **Auto-add**: on the validation screen a countdown (1-10 s) adds the top match, then returns to the camera, unless you say a stop word (you choose the words; several allowed, phrases work) or touch the screen.
  - It will never auto-add a match below your minimum score (default 60%).
- **Single colour / Multi Tap** colour entry, plus a full colour list.
- **Collection** grouped by Category > Part > Colour with search and +/- editing.
- **Rebrickable CSV** export (`Part,Color,Quantity`) via the iPhone share sheet (choose *Save to Files*), and CSV import.
- Works offline after first load (scanning itself needs a connection).

## Files

```
index.html  styles.css  manifest.webmanifest  sw.js
js/core.js   pure logic (CSV, colours, stillness detector, stop words) - unit tested
js/app.js    camera, UI, storage
icons/       app icons
tests/       node --test tests/core.test.mjs
```

## Host it free on GitHub Pages

You need a free GitHub account. No Git or command line required.

1. **Create a repository.** On github.com click **+ > New repository**. Name it `bricksnap`. Set it to **Public** (GitHub Pages on a free account requires a public repository). Tick **Add a README** so the repo is not empty, then **Create repository**.
2. **Upload the app.** Unzip `BrickSnap.zip` on your computer. In the repo click **Add file > Upload files**, then drag in the *contents* of the folder (so `index.html` ends up at the top level of the repo, not inside an extra folder). Include the `js` and `icons` folders. Click **Commit changes**.
3. **Turn on Pages.** Open the repo's **Settings > Pages**. Under **Build and deployment**, set **Source** to **Deploy from a branch**, choose branch **main** and folder **/ (root)**, then **Save**.
4. **Wait a minute or two,** then reload the Pages screen. It shows your address: `https://YOUR-USERNAME.github.io/bricksnap/`.
5. **Open that address in Safari on your iPhone.** Allow camera access when asked.
6. **Install it:** Share button > **Add to Home Screen** > **Add**. It now opens full-screen like an app.

GitHub Pages is HTTPS, which the browser requires for the camera and microphone.

### Updating later

Edit or re-upload files the same way. Phones keep an offline copy, so also bump `VERSION` in `sw.js` (for example `'v1'` to `'v2'`) in the same commit, or the phone may keep showing the old version until the cache refreshes.

### Privacy note

Because the repo is public, never put keys or personal data in it. BrickSnap stores your collection and settings only in your phone's browser storage; the only network calls are the cropped photo sent to Brickognize for recognition, and your own CSV exports.

## Using it on the iPhone

- **First use of auto-add:** turning it on asks for microphone access. For voice stop words, iOS may also need *Settings > Siri & Search* (Dictation) enabled.
- **Saving to Files:** Main Collection > **Export CSV** > in the share sheet choose **Save to Files**. In Rebrickable, import it under your Parts Lists. **Check the CSV header** against Rebrickable's import page; it is editable in Settings.
- **Import:** Main Collection > **Import CSV** > pick the file from Files.
- **Back up regularly.** Browser storage can be cleared by iOS or by you.
- **Better recognition:** put the brick on plain white paper with even light.
- **Colours:** a small built-in colour list is included. For every Rebrickable colour, download `colors.csv` from Rebrickable's downloads page and load it in Settings.

## Known limits (please read)

- **Not tested on a physical iPhone.** It was tested in desktop Chromium with a simulated camera and a mocked recognition API.
- **Voice stop words** use the browser's speech recognition. Support in iOS Safari and in the installed home-screen app, and whether it works while the camera is running, are the least certain parts. If they fail, auto-add still works and you can cancel by touching the screen.
- **Brickognize's response format** was written from the commonly seen shape (`items[]` with `id`, `name`, `score`, `category`, `img_url`), not verified against live responses. If a field is wrong, tap **{ }** on the validation screen to see the raw response.
- **Brickognize does not supply colour here**; colour is estimated from the photo and matched to the nearest Rebrickable colour. Confirm it, especially for similar shades. Part numbers can also differ between Brickognize and Rebrickable for some parts.
- **CORS / usage terms:** the browser calls Brickognize directly. If your browser blocks it, point *Brickognize API base URL* in Settings at your own small proxy. Check Brickognize's terms for rate limits; the app spaces requests out.

## Developing

```
node --test tests/core.test.mjs     # unit tests
python3 -m http.server 8000         # then open http://localhost:8000
```
