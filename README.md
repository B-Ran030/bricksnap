# BrickSnap

A camera-first LEGO part counter that runs in the browser and installs on an iPhone from Safari. No Mac, no Apple developer account, no build step.

Point at a loose brick, tap, confirm the part and colour, and it adds to your collection. Export the collection as a Rebrickable-importable CSV and save it to the Files app.

> Not affiliated with, sponsored by or endorsed by the LEGO Group. Part recognition is provided by the community Brickognize API; BrickSnap has no recognition model of its own.

## Features

- **Tap anywhere to snap**, with a one-handed layout and a pinned keypad.
- **Scan area size**: Settings slider (25-100%) or pinch on the camera view.
- **Validation screen orientation**: Portrait, Landscape (either edge) or Upside-down, independent of how you physically hold the phone. Optionally rotate the camera controls too.
- **Voice add** (when Auto-add is off): say one of your go words (default "go", "pass"; several allowed) to press Add. Needs the browser's word recognition; there is no loud-sound fallback for this, since a noise must never add a part.
- **Settings pauses automation**: while the Settings screen is open, auto-snap is idle and any auto-add countdown freezes (it resumes with the time it had left when you close Settings).
- **Auto-snap**: snaps when nothing moves in the scan area for X seconds (0.5-10 s, adjustable).
  - **When the timer starts** (choose one in Settings): *after something moves* (default: the same brick is never scanned twice), or *as soon as the validation screen closes* (swap the brick before the timer runs out, or it scans the same brick again).
  - Blank paper/tray is ignored (adjustable contrast threshold).
- **Auto-add**: on the validation screen a countdown (1-10 s) adds the top match, then returns to the camera, unless you say a stop word (you choose the words; several allowed, phrases work) or touch the screen.
  - It will never auto-add a match below your minimum score (default 60%), and never when no colour could be read.
  - **Microphone:** turning Auto-add on asks for microphone access. Settings > Auto-add has an **Enable microphone** button and a status line that tells you whether the microphone is allowed and whether word recognition exists in your browser.
  - **If word recognition isn't available** (it may not be in an iPhone home-screen app), the app falls back to stopping on any sustained loud sound or voice. This can be turned off in Settings.
- **Part picture in the detected colour**: the picture at the top left of the validation screen is recoloured to the colour you currently have selected, and updates when you pick another one.
- **Colour from Brickognize**: the app asks Brickognize for the colour too (`predict_color=true`) and preselects its top answer, showing its confidence on each colour button. Brickognize's colour names are matched to Rebrickable colour IDs by name; the full Rebrickable colour list (274 colours) is built in, and a few known BrickLink/Rebrickable naming differences are handled (e.g. BrickLink's Trans-Black is Rebrickable's Trans-Brown). Any name that still doesn't match is listed on screen. This can be turned off in Settings.
- **Camera colour estimate (fallback)**: used only when Brickognize returns no colour. It reads the brick against the plain background, corrects the white balance and exposure using the paper, and matches in the Lab colour space. The validation screen shows a **Camera saw** swatch so you can see what colour the camera actually measured. Single colour / Multi Tap entry and a full colour list let you correct it.
- **Collection** grouped by Category > Part > Colour with search and +/- editing.
  - **Change a colour:** tap a colour name (✎) to move all or some of that part to another colour; it merges with any you already have.
  - **Sorting timer:** start and stop it with the **▶ Timer** button on the camera or validation screen (or on the collection screen). While it runs it counts the time and every part you add. The collection screen shows the last interval's parts per minute and the overall rate across all intervals (total parts ÷ total timed minutes). Tap *Last interval* to scroll through every interval and delete outliers. A start/stop under 5 seconds with no parts isn't saved.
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
- **Colours:** Rebrickable's full colour list is built in (downloaded 2026-12-09). When Rebrickable adds colours, download a newer `colors.csv` from their downloads page, unzip it and replace the `colors.csv` in your repo: the app uses it automatically on every device (and falls back to the built-in copy if the file is missing).

## Known limits (please read)

- **Part picture colour:** recolouring needs to read the picture's pixels, which only works if the image host allows it. If not, the app falls back to a simple tint, which comes out lighter and less accurate. A white or very pale part picture can't be recoloured.

- **Not tested on a physical iPhone.** It was tested in desktop Chromium with a simulated camera and a mocked recognition API.
- **Voice stop words** use the browser's speech recognition. Support in iOS Safari and in the installed home-screen app, and whether it works while the camera is running, are the least certain parts. If it is missing, the loud-sound fallback is used instead (it cannot tell words apart, so any loud noise stops auto-add). The loudness fallback was tested with a synthetic microphone, not a real one.
- **Brickognize's colour field:** its API spec says colours come back in a `colors` field but doesn't show exactly where, so the app checks both likely places. If colours never show as "Brickognize" on the buttons, tap **{ }** on the validation screen and send me what it shows. Brickognize also marks these free endpoints as "legacy", so they may change.
- **Brickognize's response format** was written from the commonly seen shape (`items[]` with `id`, `name`, `score`, `category`, `img_url`), not verified against live responses. If a field is wrong, tap **{ }** on the validation screen to see the raw response.
- **The camera colour estimate** (only used when Brickognize gives no colour) is matched to the nearest colour in the list. It works best on plain white paper in even light. In simulated photos (a test I built, so optimistic) the right colour was the top pick in all cases versus 72% for the earlier method; real cameras, glossy plastic and mixed lighting will do worse. Pale or white bricks on white paper can't be told apart from the background, so the app asks you to pick. Dark colours (black, dark grey, dark blue/green) are the hardest to separate. Part numbers can also differ between Brickognize and Rebrickable for some parts.
- **CORS / usage terms:** the browser calls Brickognize directly. If your browser blocks it, point *Brickognize API base URL* in Settings at your own small proxy. Check Brickognize's terms for rate limits; the app spaces requests out.

## Developing

```
node --test tests/core.test.mjs     # unit tests
python3 -m http.server 8000         # then open http://localhost:8000
```
