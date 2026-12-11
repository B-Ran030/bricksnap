import {
  DEFAULT_SETTINGS, normalizeSettings, BUILTIN_COLORS, parseColorsCsv, hexToRgb,
  collectionToCsv, csvToItems, addToCollection, mergeItems, collectionKey,
  parseBrickognize, StillnessDetector, heardStopWord, cropRect, frameDiff, stdev,
  estimateBrickColor, nearestColorsLab, LoudnessDetector, recolorPixels,
  parseBrickognizeColors, mapBrickognizeColors, changeItemColor,
  stopInterval, intervalStats, formatDuration,
} from './core.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, fb) { try { const v = localStorage.getItem(k); return v == null ? fb : JSON.parse(v); } catch { return fb; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};

/* ---------- state ---------- */
let settings = normalizeSettings(store.get('brs.settings', {}));
let collection = store.get('brs.collection', {});
import { REBRICKABLE_COLORS, COLORS_DATE } from './colors-data.js';
// Full Rebrickable colour list is built in. A colors.csv placed next to index.html (e.g. a newer download) takes priority.
let palette = REBRICKABLE_COLORS, paletteSource = `built-in Rebrickable list (${COLORS_DATE})`;
try { localStorage.removeItem('brs.colors'); } catch {} // older versions stored a manually imported list
// The camera estimate only guesses among common solid colours; rare ones (metallics, glitter, Modulex…) cause wrong guesses.
const camPalette = () => palette.filter((c) => !c.isTrans && (c.parts == null || c.parts >= 2000));
fetch('colors.csv', { cache: 'no-cache' }).then((r) => (r.ok ? r.text() : null)).then((t) => {
  const cols = t ? parseColorsCsv(t) : [];
  if (cols.length >= 100) { palette = cols; paletteSource = `Rebrickable colors.csv on your site (${cols.length} colours)`; }
}).catch(() => {});
let stream = null, facing = 'environment', busy = false, torchOn = false, wakeLock = null;
const detector = new StillnessDetector();
let prevGray = null, motionTimer = null;
let session = null; // current validation session

const saveSettings = () => store.set('brs.settings', settings);
// Fresh auto-snap state. In 'clear' mode the stillness timer starts right away; in 'motion' mode it waits for movement.
function resetDetector() { detector.reset(); prevGray = null; if (settings.rearmMode === 'clear') detector.arm(); }
/* sorting timer: start/stop from the camera or validation screen; counts time and every part added while running */
let intervals = store.get('brs.intervals', []);
let timer = store.get('brs.timer', null); // { id, start, parts } while running (survives a reload)
try { localStorage.removeItem('brs.velocity'); } catch {} // older automatic tracker
function toggleTimer() {
  if (timer) {
    const iv = stopInterval(timer, Date.now());
    timer = null; store.set('brs.timer', null);
    if (iv) { intervals.push(iv); store.set('brs.intervals', intervals); toast(`Timer stopped: ${iv.parts} parts in ${formatDuration(iv.end - iv.start)}`); }
    else toast('Timer stopped (too short to keep)');
  } else {
    timer = { id: String(Date.now()), start: Date.now(), parts: 0 }; store.set('brs.timer', timer); toast('Timer started');
  }
  renderTimer(); if ($('view-collection').classList.contains('active')) renderStats();
}
function timerAdd(n) { if (timer && n > 0) { timer.parts += n; store.set('brs.timer', timer); renderTimer(); } }
function renderTimer() {
  const label = timer ? `■ ${formatDuration(Date.now() - timer.start)} · ${timer.parts}` : '▶ Timer';
  for (const id of ['q-timer', 'v-timer']) {
    const b = $(id); if (!b) continue;
    b.textContent = label; b.classList.toggle('running', !!timer);
    b.setAttribute('aria-label', timer ? `Stop timer (${timer.parts} parts so far)` : 'Start timer');
  }
}
setInterval(renderTimer, 1000);
const saveCollection = () => { if (!store.set('brs.collection', collection)) toast('Storage is full or blocked: export your CSV now.'); };

/* ---------- small helpers ---------- */
let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
let audioCtx;
function beep(freq = 880, dur = 0.08) {
  if (!settings.haptics || sound.wanted) return;
  try { navigator.vibrate?.(30); } catch {}
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = freq; g.gain.value = 0.05; o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + dur);
  } catch {}
}
const inkFor = (hex) => { const [r, g, b] = hexToRgb(hex); return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#10161c' : '#ffffff'; };
const colorById = (id) => palette.find((c) => c.id === id) || REBRICKABLE_COLORS.find((c) => c.id === id) || BUILTIN_COLORS.find((c) => c.id === id);
const colorName = (id) => colorById(id)?.name || `Color ${id}`;

/* ---------- views ---------- */
function showView(name) {
  for (const v of document.querySelectorAll('.view')) v.classList.toggle('active', v.id === `view-${name}`);
  for (const t of document.querySelectorAll('.tab')) t.classList.toggle('active', t.dataset.view === name);
  if (name === 'collection') renderCollection();
  if (name !== 'camera') stopCamera(); else if (stream === null && cameraWanted) startCamera();
}
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showView(t.dataset.view)));

/* ---------- camera ---------- */
let cameraWanted = false;
const video = $('video'), stage = $('stage'), scanBox = $('scan-box');

async function startCamera() {
  cameraWanted = true;
  if (stream) return;
  if (!navigator.mediaDevices?.getUserMedia) { setStatus('Camera not available here. Use the photo button.'); return; }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    video.srcObject = stream; await video.play().catch(() => {});
    $('cam-hint').hidden = true; setStatus('');
    const caps = stream.getVideoTracks()[0]?.getCapabilities?.() || {};
    $('btn-torch').hidden = !caps.torch;
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch {}
    resetDetector();
    startMotionLoop();
  } catch (e) {
    stream = null; cameraWanted = false;
    setStatus(e && e.name === 'NotAllowedError' ? 'Camera permission denied. Allow it in Settings, or use the photo button.' : 'Could not start the camera.');
  }
}
function stopCamera() {
  clearInterval(motionTimer); motionTimer = null;
  if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  video.srcObject = null; torchOn = false;
  try { wakeLock?.release(); } catch {} wakeLock = null;
  if (cameraWanted && $('view-camera').classList.contains('active')) $('cam-hint').hidden = false;
}
function setStatus(msg) { const s = $('cam-status'); s.textContent = msg; s.hidden = !msg; }

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { listener.stop(); mic.release(); if (stream) { stopCamera(); } } else if (cameraWanted && $('view-camera').classList.contains('active') && !session) startCamera();
});

$('btn-flip').addEventListener('click', async (e) => { e.stopPropagation(); facing = facing === 'environment' ? 'user' : 'environment'; stopCamera(); await startCamera(); });
$('btn-torch').addEventListener('click', async (e) => {
  e.stopPropagation(); const track = stream?.getVideoTracks()[0]; if (!track) return;
  try { torchOn = !torchOn; await track.applyConstraints({ advanced: [{ torch: torchOn }] }); } catch { torchOn = false; toast('Torch not supported'); }
});

/* scan area size: slider or pinch */
function applyScanSize() {
  const r = stage.getBoundingClientRect();
  const px = Math.round((settings.scanSizePct / 100) * Math.min(r.width, r.height));
  scanBox.style.setProperty('--size', px + 'px');
}
window.addEventListener('resize', applyScanSize);
function applyRotations() {
  $('validate').className = 'validate rot-' + settings.validateRotation;
  stage.classList.remove('ui-rot-90', 'ui-rot-180', 'ui-rot-270');
  if (settings.rotateCameraUi && settings.validateRotation) stage.classList.add('ui-rot-' + settings.validateRotation);
}

let pinch = null, pinched = false;
stage.addEventListener('touchstart', (e) => {
  if (e.touches.length === 2) { pinch = { d: dist(e.touches), pct: settings.scanSizePct }; pinched = true; }
}, { passive: true });
stage.addEventListener('touchmove', (e) => {
  if (pinch && e.touches.length === 2) {
    e.preventDefault();
    settings.scanSizePct = Math.min(100, Math.max(25, Math.round(pinch.pct * (dist(e.touches) / pinch.d))));
    applyScanSize();
  }
}, { passive: false });
stage.addEventListener('touchend', (e) => {
  if (pinch && e.touches.length < 2) { pinch = null; saveSettings(); setTimeout(() => { pinched = false; }, 400); }
});
const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

/* tap anywhere to snap (or to start the camera) */
stage.addEventListener('click', (e) => {
  if (e.target.closest('.cam-tools, .quick')) return;
  if (pinched) return;
  if (!stream) { startCamera(); return; }
  snap('tap');
});

/* ---------- capture ---------- */
function captureCrop() {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return null;
  const r = stage.getBoundingClientRect();
  const sizePx = (settings.scanSizePct / 100) * Math.min(r.width, r.height);
  const { sx, sy, side } = cropRect(vw, vh, r.width, r.height, sizePx);
  const out = Math.min(640, Math.round(side));
  const c = document.createElement('canvas'); c.width = c.height = out;
  c.getContext('2d').drawImage(video, sx, sy, side, side, 0, 0, out, out);
  return c;
}

function sampleColor(canvas) {
  // Background-aware, white-balanced estimate (see core.js). Returns { rgb, weak } or null.
  const n = 96, c = document.createElement('canvas'); c.width = c.height = n;
  const cx = c.getContext('2d', { willReadFrequently: true }); cx.drawImage(canvas, 0, 0, n, n);
  return estimateBrickColor(cx.getImageData(0, 0, n, n).data, n, n);
}

async function snap(source) {
  if (busy || session || dlg.open) return;
  const canvas = captureCrop();
  if (!canvas) { toast('Camera not ready yet'); return; }
  await processCanvas(canvas, source);
}

$('file-photo').addEventListener('change', async (e) => {
  const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
  try {
    const bmp = await createImageBitmap(f);
    const side = Math.min(bmp.width, bmp.height), out = Math.min(640, side);
    const c = document.createElement('canvas'); c.width = c.height = out;
    c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, out, out);
    await processCanvas(c, 'photo');
  } catch { toast('Could not read that image'); }
});

let lastRequestAt = 0;
async function processCanvas(canvas, source) {
  busy = true; beep(660, 0.05);
  setStatus('Identifying…');
  listener.clearPending(); listener.setHandler(null);
  if (settings.autoAdd) listener.start(); // start listening right away so a quick "stop" is not missed
  try {
    const wait = 600 - (Date.now() - lastRequestAt); // be gentle with the free community API
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastRequestAt = Date.now();
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
    const fd = new FormData(); fd.append('query_image', blob, 'snap.jpg');
    const q = settings.brickognizeColor ? '?predict_color=true&top_k_colors=5' : '';
    const res = await fetch(settings.apiBase + '/predict/parts/' + q, { method: 'POST', body: fd });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    const cands = parseBrickognize(json);
    if (!cands.length) { toast('No match. Try a plainer background or closer view.'); listener.stop(); resetDetector(); return; }
    openValidation(cands, sampleColor(canvas), json, mapBrickognizeColors(parseBrickognizeColors(json), palette));
  } catch (e) {
    listener.stop(); resetDetector();
    toast(/Failed to fetch|NetworkError|Load failed/i.test(String(e)) ? 'Network or CORS error talking to Brickognize (see README: proxy)' : 'Recognition failed: ' + e.message, 4200);
  } finally { busy = false; setStatus(''); }
}

/* ---------- auto-snap motion loop ---------- */
const mc = document.createElement('canvas'); mc.width = mc.height = 32;
const mctx = mc.getContext('2d', { willReadFrequently: true });
function startMotionLoop() {
  clearInterval(motionTimer);
  motionTimer = setInterval(() => {
    if (dlg.open) { prevGray = null; detector.reset(); scanBox.classList.remove('armed'); return; } // Settings is up: auto-snap paused
    if (!stream || session || busy || !video.videoWidth) { prevGray = null; return; }
    if (!settings.autoSnap) { scanBox.classList.remove('armed'); return; }
    const r = stage.getBoundingClientRect();
    const sizePx = (settings.scanSizePct / 100) * Math.min(r.width, r.height);
    const { sx, sy, side } = cropRect(video.videoWidth, video.videoHeight, r.width, r.height, sizePx);
    mctx.drawImage(video, sx, sy, side, side, 0, 0, 32, 32);
    const px = mctx.getImageData(0, 0, 32, 32).data, gray = new Array(1024);
    for (let i = 0; i < 1024; i++) gray[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    const diff = prevGray ? frameDiff(prevGray, gray) : 0; prevGray = gray;
    detector.stillSeconds = settings.autoSnapSeconds; detector.motionThreshold = settings.motionThreshold; detector.minContrast = settings.minContrast;
    const fire = detector.update(diff, stdev(gray), performance.now());
    scanBox.classList.toggle('armed', detector.armed);
    if (fire) snap('auto');
  }, 150);
}

/* ---------- speech (stop words) ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const speech = {
  rec: null, wanted: false, onHeard: null, pending: null, words: null, // words: null = stop words
  supported: !!SR,
  start() {
    if (!SR || this.wanted) return;
    this.wanted = true; this._spawn();
  },
  _spawn() {
    if (!this.wanted) return;
    try {
      const rec = new SR(); this.rec = rec;
      rec.continuous = true; rec.interimResults = true; rec.lang = navigator.language || 'en-US';
      rec.onresult = (ev) => {
        let text = ''; for (let i = ev.resultIndex; i < ev.results.length; i++) text += ' ' + ev.results[i][0].transcript;
        const w = heardStopWord(text, this.words || settings.stopWords);
        if (!w) return;
        if (this.onHeard) this.onHeard(w);
        else this.pending = w; // said while the photo was still being identified: applied when the validation screen opens
      };
      rec.onerror = (ev) => { if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') { this.wanted = false; toast('Microphone permission denied: auto-add will not hear stop words.', 4000); } };
      rec.onend = () => { if (this.wanted) setTimeout(() => this._spawn(), 150); };
      rec.start();
    } catch { /* already started or unsupported */ }
  },
  stop() { this.wanted = false; try { this.rec?.abort(); } catch {} this.rec = null; }
};

/* ---------- microphone permission + loud-sound fallback ---------- */
const mic = {
  stream: null, state: 'not asked yet',
  async request({ keep = false } = {}) {
    if (this.stream) return true;
    if (!navigator.mediaDevices?.getUserMedia) { this.state = 'not supported here'; return false; }
    try {
      const st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      this.state = 'allowed';
      if (keep) this.stream = st; else st.getTracks().forEach((t) => t.stop());
      return true;
    } catch (e) { this.state = e && e.name === 'NotAllowedError' ? 'blocked' : 'unavailable (' + (e && e.name || 'error') + ')'; return false; }
  },
  release() { if (this.stream) { this.stream.getTracks().forEach((t) => t.stop()); this.stream = null; } },
};

// Used only when this browser has no speech recognition: any sustained loud sound or voice counts as "stop".
const sound = {
  wanted: false, onHeard: null, pending: null, timer: null, an: null, src: null, buf: null, det: new LoudnessDetector(),
  async start() {
    if (this.wanted) return; this.wanted = true; this.det.reset();
    if (!(await mic.request({ keep: true })) || !this.wanted) { this.wanted = false; return; }
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      await audioCtx.resume().catch(() => {});
      this.src = audioCtx.createMediaStreamSource(mic.stream); this.an = audioCtx.createAnalyser(); this.an.fftSize = 1024;
      this.src.connect(this.an); this.buf = new Float32Array(this.an.fftSize);
      this.timer = setInterval(() => {
        this.an.getFloatTimeDomainData(this.buf);
        let sum = 0; for (let i = 0; i < this.buf.length; i++) sum += this.buf[i] * this.buf[i];
        if (this.det.update(Math.sqrt(sum / this.buf.length), performance.now())) {
          this.det.reset();
          if (this.onHeard) this.onHeard(null); else this.pending = 'sound';
        }
      }, 60);
    } catch { this.wanted = false; }
  },
  stop() { this.wanted = false; clearInterval(this.timer); this.timer = null; try { this.src?.disconnect(); } catch {} this.src = null; },
};

const listener = {
  get active() { return SR ? speech : (settings.soundStop ? sound : null); },
  start() { this.active?.start(); },
  stop() { speech.stop(); sound.stop(); },
  setHandler(f) { speech.onHeard = f; sound.onHeard = f; },
  takePending() { const p = speech.pending || sound.pending; speech.pending = sound.pending = null; return p; },
  clearPending() { speech.pending = sound.pending = null; },
};
const heardMsg = (w) => (w ? `Heard “${w}”: auto-add stopped` : 'Heard a sound: auto-add stopped');

// Must be called from a tap so the browser is allowed to show its permission prompt.
async function enableMic(showToast = true) {
  const ok = await mic.request({ keep: false });
  updateMicStatus();
  if (showToast) toast(ok ? 'Microphone ready' : 'Microphone ' + mic.state + '. See Settings > Auto-add.', 3800);
  return ok;
}
async function updateMicStatus() {
  let perm = '';
  try { const r = await navigator.permissions?.query({ name: 'microphone' }); if (r) perm = r.state; } catch {}
  const bits = [`Microphone: ${perm || mic.state}`, `Word recognition: ${SR ? 'available' : 'NOT available in this browser/app'}`];
  if (!SR) bits.push(settings.soundStop ? 'Fallback active: any loud sound or voice stops auto-add.' : 'Fallback off: you can only cancel by touching the screen.');
  if (perm === 'denied' || mic.state === 'blocked') bits.push('Blocked: allow the microphone for this site in your phone’s Safari settings, then reload.');
  const el = $('mic-status'); if (el) el.textContent = bits.join(' · ');
}

/* ---------- validation screen ---------- */
const PAD = ['1','2','3','4','5','6','7','8','9','C','0','⌫'];
$('v-pad').innerHTML = PAD.map((k) => `<button type="button" data-k="${k}" class="${k === 'C' ? 'clr' : ''}">${k}</button>`).join('');

function openValidation(cands, est, rawJson, bc = { matched: [], unmatched: [] }) {
  // Brickognize's colours come first and decide the default; the camera estimate is only a fallback.
  const bk = bc.matched;
  const cam = est ? nearestColorsLab(est.rgb, camPalette(), bk.length ? 2 : 4) : [];
  const guess = [...bk.map((c) => ({ ...c, src: 'bk' })), ...cam.filter((c) => !bk.some((b) => b.id === c.id)).map((c) => ({ ...c, src: 'cam' }))];
  const selColor = bk.length ? bk[0].id : (est && !est.weak ? (cam[0]?.id ?? null) : null);
  session = {
    cands, idx: 0, est, guess, bk, bkUnmatched: bc.unmatched, selColor, count: 1, typed: false, multi: false,
    tallies: {}, countdownEnd: 0, rafId: 0, cancelled: false, raw: rawJson, extra: [],
  };
  $('v-raw').hidden = true; $('v-raw').textContent = JSON.stringify(rawJson, null, 2).slice(0, 6000);
  $('validate').hidden = false; applyRotations();
  renderValidation();
  if (settings.autoAdd) startCountdown(); else if (settings.voiceAdd) startGoListening(); else listener.stop();
}


/* part picture shown in the colour the app thinks the part is */
const partSrc = new Map(); // url -> Promise<{data,w,h} | null>  (null = picture can't be read pixel by pixel)
function loadPartSource(url) {
  if (!partSrc.has(url)) partSrc.set(url, new Promise((resolve) => {
    const im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = () => {
      try {
        const k = Math.min(1, 160 / Math.max(im.naturalWidth, im.naturalHeight)), w = Math.max(1, Math.round(im.naturalWidth * k)), h = Math.max(1, Math.round(im.naturalHeight * k));
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const cx = c.getContext('2d', { willReadFrequently: true }); cx.drawImage(im, 0, 0, w, h);
        resolve({ data: cx.getImageData(0, 0, w, h).data, w, h });
      } catch { resolve(null); } // tainted canvas
    };
    im.onerror = () => resolve(null); // the image host does not allow cross-origin reads
    im.src = url;
  }));
  return partSrc.get(url);
}
let paintToken = 0;
async function paintPart(url, hex) {
  const token = ++paintToken, wrap = $('v-imgwrap'), cv = $('v-canvas'), im = $('v-img');
  wrap.hidden = !url; if (!url) return;
  const src = await loadPartSource(url);
  if (token !== paintToken) return; // a newer colour/candidate was chosen meanwhile
  if (src && hex) {
    const img = new ImageData(new Uint8ClampedArray(src.data), src.w, src.h);
    recolorPixels(img.data, hexToRgb(hex)); // leaves a white-on-white picture unchanged
    cv.width = src.w; cv.height = src.h; cv.getContext('2d').putImageData(img, 0, 0);
    cv.hidden = false; im.hidden = true; wrap.classList.remove('blend'); return;
  }
  // Fallback (image host blocks pixel access): show the picture and let CSS tint it with a colour blend.
  cv.hidden = true; if (im.getAttribute('src') !== url) im.src = url; im.hidden = false;
  wrap.classList.add('blend'); wrap.style.setProperty('--tint', hex ? '#' + hex : 'transparent');
}

function curCand() { return session.cands[session.idx]; }
function haveQty(part, colorId) { return collection[collectionKey(part, colorId)]?.qty || 0; }

function renderValidation() {
  const s = session, c = curCand();
  const sel = s.selColor != null ? colorById(s.selColor) : null;
  const vhead = $('v-head');
  vhead.style.setProperty('--vcolor', sel ? '#' + sel.hex : '');
  vhead.style.color = sel ? inkFor(sel.hex) : '';
  $('v-add').style.setProperty('--vcolor', sel ? '#' + sel.hex : '');
  $('v-add').style.color = sel ? inkFor(sel.hex) : '';
  paintPart(c.img, sel ? sel.hex : null);
  $('v-part').textContent = '#' + c.part; $('v-cat').textContent = c.category || 'Part';
  $('v-score').textContent = Math.round(c.score * 100) + '% match';
  $('v-name').textContent = c.name || ('Part ' + c.part);
  const have = s.selColor != null ? haveQty(c.part, s.selColor) : 0;
  $('v-have').textContent = have ? `You already have ${have} in ${colorName(s.selColor)}` : '';
  const smp = $('v-sample');
  const camSw = s.est ? `<span class="swatch big" style="background:rgb(${s.est.rgb.join(',')})"></span>` : '';
  const unk = s.bkUnmatched.length ? ` · Brickognize also said ${s.bkUnmatched.map((u) => esc(u.name)).join(', ')} (no matching Rebrickable colour name: pick it from More colours)` : '';
  if (s.bk.length) smp.innerHTML = `Colour from Brickognize${camSw ? ` · ${camSw} camera saw` : ''}${unk}`;
  else if (s.est) smp.innerHTML = `${camSw} No Brickognize colour: camera estimate${s.est.weak ? ' (weak: pale or white brick, please pick the colour)' : ''}${unk}`;
  else smp.innerHTML = 'No colour detected: please pick the colour' + unk;

  $('v-alts').innerHTML = s.cands.slice(0, 5).map((a, i) => `<button type="button" class="alt ${i === s.idx ? 'on' : ''}" data-i="${i}">#${esc(a.part)} · ${Math.round(a.score * 100)}%</button>`).join('');

  const ids = [...new Set([...s.guess.map((g) => g.id), ...s.extra])];
  if (!ids.length) { ids.push(15, 4, 1, 14); }
  $('v-colors').innerHTML = ids.map((id) => {
    const col = colorById(id); if (!col) return '';
    const isSel = s.multi ? !!s.tallies[id] : id === s.selColor;
    const g = s.guess.find((x) => x.id === id);
    const detected = !g ? '' : g.src === 'bk' ? `<small>★ Brickognize ${Math.round(g.score * 100)}%</small>` : '<small>camera</small>';
    return `<button type="button" class="color ${isSel ? 'sel' : ''}" data-c="${id}" style="background:#${col.hex};--ink:${inkFor(col.hex)}">${esc(col.name)}${detected}${s.multi && s.tallies[id] ? `<span class="tally">${s.tallies[id]}</span>` : ''}</button>`;
  }).join('');

  const opts = palette.filter((c) => !ids.includes(c.id)).sort((a, b) => a.name.localeCompare(b.name));
  $('v-more-colors').innerHTML = '<option value="">More colours…</option>' + opts.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');

  $('mode-single').classList.toggle('on', !s.multi); $('mode-multi').classList.toggle('on', s.multi);
  $('v-count').textContent = s.count;
  const total = s.multi ? Object.values(s.tallies).reduce((a, b) => a + b, 0) : s.count;
  $('v-add').textContent = `Add ${total} to Main Collection →`;
  $('v-add').disabled = total < 1 || (!s.multi && s.selColor == null);
}
const esc = (t) => String(t).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

$('validate').addEventListener('pointerdown', (e) => { if (session && !e.target.closest('#v-cancel, #v-timer')) pauseCountdown('Auto-add paused (you touched the screen)'); });
$('v-alts').addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (!b) return; session.idx = +b.dataset.i; renderValidation(); });
$('v-colors').addEventListener('click', (e) => {
  const b = e.target.closest('[data-c]'); if (!b) return; const id = +b.dataset.c;
  if (session.multi) session.tallies[id] = (session.tallies[id] || 0) + Math.max(1, session.typed ? session.count : 1);
  else session.selColor = id;
  renderValidation();
});
$('v-more-colors').addEventListener('change', (e) => {
  const id = Number(e.target.value); if (!Number.isFinite(id) || e.target.value === '') return;
  session.extra.push(id); if (!session.multi) session.selColor = id; renderValidation();
});
$('mode-single').addEventListener('click', () => { session.multi = false; renderValidation(); });
$('mode-multi').addEventListener('click', () => { session.multi = true; renderValidation(); });
$('v-plus').addEventListener('click', () => { session.count = Math.min(9999, session.count + 1); session.typed = false; renderValidation(); });
$('v-minus').addEventListener('click', () => { session.count = Math.max(1, session.count - 1); session.typed = false; renderValidation(); });
$('v-pad').addEventListener('click', (e) => {
  const k = e.target.closest('[data-k]')?.dataset.k; if (!k) return;
  const s = session;
  if (k === 'C') { s.count = 1; s.typed = false; }
  else if (k === '⌫') { const t = String(s.count).slice(0, -1); s.count = Number(t) || 1; s.typed = !!t; }
  else { const t = (s.typed ? String(s.count) : '') + k; s.count = Math.min(9999, Math.max(1, Number(t))); s.typed = true; }
  renderValidation();
});
$('v-raw-btn').addEventListener('click', () => { $('v-raw').hidden = !$('v-raw').hidden; });
$('v-cancel').addEventListener('click', () => closeValidation('Discarded'));
$('v-add').addEventListener('click', () => commitValidation(false));

function commitValidation(auto) {
  const s = session, c = curCand(); if (!s) return;
  const entries = s.multi ? Object.entries(s.tallies).map(([id, q]) => [Number(id), q]) : [[s.selColor, s.count]];
  let total = 0;
  for (const [colorId, qty] of entries) {
    if (colorId == null || qty < 1) continue;
    addToCollection(collection, { part: c.part, colorId, qty, name: c.name, category: c.category, img: c.img }); total += qty;
  }
  if (!total) return;
  saveCollection(); timerAdd(total);
  closeValidation(`Added ${total} × #${c.part}${auto ? ' (auto)' : ''}`);
  beep(auto ? 990 : 780, 0.09);
}

function closeValidation(msg) {
  if (!session) return;
  cancelAnimationFrame(session.rafId); listener.stop(); listener.setHandler(null);
  session = null; $('validate').hidden = true; $('v-countdown').hidden = true; $('v-go').hidden = true; speech.words = null;
  resetDetector();
  if (msg) toast(msg, 1600);
  if (cameraWanted && !stream) startCamera();
}

/* auto-add countdown + stop words */
function startCountdown() {
  const s = session, c = curCand();
  const cd = $('v-countdown'); cd.hidden = false; cd.classList.remove('paused');
  if (c.score < settings.autoAddMinScore) { pauseCountdown(`Match ${Math.round(c.score * 100)}% is below your ${Math.round(settings.autoAddMinScore * 100)}% auto-add limit`); return; }
  if (s.selColor == null && !s.multi) { pauseCountdown('No colour detected: pick one'); return; }
  listener.setHandler((w) => pauseCountdown(heardMsg(w)));
  const pend = listener.takePending();
  if (pend) { pauseCountdown(heardMsg(pend === 'sound' ? null : pend)); return; }
  listener.start();
  s.countdownEnd = performance.now() + settings.autoAddSeconds * 1000;
  let lastTick = performance.now();
  const tick = () => {
    if (!session || session !== s || s.cancelled) return;
    const nowT = performance.now();
    if (dlg.open) { // Settings is up: freeze the countdown and give the time back when it closes
      s.countdownEnd += nowT - lastTick; lastTick = nowT;
      $('v-countdown-text').textContent = 'Auto-add paused while Settings is open';
      s.rafId = requestAnimationFrame(tick); return;
    }
    lastTick = nowT;
    const left = s.countdownEnd - nowT;
    $('v-countdown-bar').style.transform = `scaleX(${Math.max(0, left) / (settings.autoAddSeconds * 1000)})`;
    $('v-countdown-text').textContent = SR ? `Adding in ${Math.ceil(Math.max(0, left) / 1000)}… say “${settings.stopWords[0] || 'stop'}” or tap to cancel` : settings.soundStop ? `Adding in ${Math.ceil(Math.max(0, left) / 1000)}… make a sound or tap to cancel` : `Adding in ${Math.ceil(Math.max(0, left) / 1000)}… tap to cancel`;
    if (left <= 0) { commitValidation(true); return; }
    s.rafId = requestAnimationFrame(tick);
  };
  tick();
}
/* voice add (auto-add off): saying a go word presses the Add button */
function startGoListening() {
  const hint = $('v-go'); hint.hidden = false; hint.classList.remove('warn');
  if (!SR) { hint.textContent = 'Voice add needs word recognition, which this browser/app does not have: tap Add instead.'; hint.classList.add('warn'); return; }
  const words = settings.goWords.length ? settings.goWords : ['go'];
  hint.textContent = `Say “${words.join('” or “')}” to add, or tap the button`;
  listener.stop(); speech.pending = null; speech.words = words;
  speech.onHeard = (w) => {
    if (!session || dlg.open) return; // ignore while Settings is open
    const s = session;
    const total = s.multi ? Object.values(s.tallies).reduce((a, b) => a + b, 0) : (s.selColor == null ? 0 : s.count);
    if (!total) { hint.textContent = `Heard “${w}”, but pick a colour first`; hint.classList.add('warn'); return; }
    commitValidation(false);
  };
  speech.start();
}

function pauseCountdown(msg) {
  if (!session || !settings.autoAdd) return; // only the auto-add countdown can be paused
  session.cancelled = true; cancelAnimationFrame(session.rafId); listener.stop();
  const cd = $('v-countdown');
  if (settings.autoAdd || !cd.hidden) { cd.hidden = false; cd.classList.add('paused'); $('v-countdown-bar').style.transform = 'scaleX(1)'; $('v-countdown-text').textContent = msg; }
}

/* ---------- collection ---------- */
function renderStats() {
  const st = intervalStats(intervals, timer, Date.now());
  const f = (x) => (x == null ? '–' : x >= 10 ? Math.round(x) : x.toFixed(1));
  const last = st.last;
  $('velocity').innerHTML = `<div class="vel-head"><span>Sorting timer</span><button id="stats-toggle" class="linkbtn">${timer ? 'Stop' : 'Start'}</button></div>
    ${timer ? `<div class="vel-run">Running: ${formatDuration(st.running.ms)} · ${timer.parts} parts · ${f(st.running.rate)}/min</div>` : ''}
    <div class="vel-grid">
      <button id="last-interval" class="vel-cell" ${last ? '' : 'disabled'} aria-label="Show all intervals">Last interval<b>${last ? f(last.rate) : '–'}</b><small>${last ? `${last.parts} parts · ${formatDuration(last.ms)}` : 'none yet'}${last ? ' ›' : ''}</small></button>
      <div class="vel-cell">All intervals<b>${f(st.global.rate)}</b><small>${st.global.parts} parts · ${formatDuration(st.global.ms)} · ${st.count} run${st.count === 1 ? '' : 's'}</small></div>
    </div><small class="vel-note">Parts per minute. Start and stop the timer from the camera or validation screen.</small>`;
}
function renderIntervals() {
  const st = intervalStats(intervals, null, Date.now());
  const f = (x) => (x == null ? '–' : x >= 10 ? Math.round(x) : x.toFixed(1));
  $('iv-summary').textContent = st.count ? `${st.count} intervals · ${st.global.parts} parts · ${formatDuration(st.global.ms)} · ${f(st.global.rate)}/min overall` : 'No intervals saved.';
  $('iv-list').innerHTML = st.list.map((i) => {
    const d = new Date(i.start);
    return `<div class="iv-row"><div class="iv-main"><b>${f(i.rate ?? (i.parts / (i.end - i.start)) * 60000)}/min</b><span>${i.parts} parts · ${formatDuration(i.end - i.start)}</span><small>${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</small></div><button class="iv-del" data-id="${esc(i.id)}" aria-label="Delete this interval">🗑</button></div>`;
  }).join('');
}
function renderCollection() {
  renderStats();
  const q = $('search').value.trim().toLowerCase();
  const items = Object.values(collection).filter((i) => i.qty > 0);
  const parts = new Set(items.map((i) => i.part)), cats = new Set(items.map((i) => i.category || 'Uncategorised')), cols = new Set(items.map((i) => i.colorId));
  $('totals').innerHTML = [['Total parts', items.reduce((a, i) => a + i.qty, 0)], ['Bricks', parts.size], ['Categories', cats.size], ['Colours', cols.size]].map(([l, v]) => `<div>${l}<b>${v}</b></div>`).join('');
  const match = (i) => !q || `${i.part} ${i.name || ''} ${i.category || ''} ${colorName(i.colorId)}`.toLowerCase().includes(q);
  const byCat = {};
  for (const i of items.filter(match)) { const c = i.category || 'Uncategorised'; ((byCat[c] ||= {})[i.part] ||= []).push(i); }
  const cn = Object.keys(byCat).sort();
  if (!cn.length) { $('collection-list').innerHTML = `<div class="empty">${items.length ? 'Nothing matches your search.' : 'Your collection is empty. Scan a part, or import a Rebrickable CSV.'}</div>`; return; }
  $('collection-list').innerHTML = cn.map((cat) => `<div class="cat"><h3>${esc(cat)}</h3>` + Object.entries(byCat[cat]).map(([part, rows]) => {
    const f = rows[0];
    return `<div class="part"><div class="part-top">${f.img ? `<img src="${esc(f.img)}" alt="" loading="lazy">` : ''}<div><div class="nm">${esc(f.name || 'Part ' + part)}</div><div class="pn">#${esc(part)}</div></div></div><div class="rows">` +
      rows.sort((a, b) => a.colorId - b.colorId).map((r) => { const col = colorById(r.colorId); return `<div class="crow"><span class="swatch" style="background:${col ? '#' + col.hex : '#555'}"></span><button class="cn cbtn" data-act="color" data-k="${esc(collectionKey(r.part, r.colorId))}" aria-label="Change colour">${esc(colorName(r.colorId))} <span aria-hidden="true">✎</span></button><button data-act="dec" data-k="${esc(collectionKey(r.part, r.colorId))}">−</button><span class="q">${r.qty}</span><button data-act="inc" data-k="${esc(collectionKey(r.part, r.colorId))}">+</button><button data-act="del" data-k="${esc(collectionKey(r.part, r.colorId))}">🗑</button></div>`; }).join('') + '</div></div>';
  }).join('') + '</div>').join('');
}
$('search').addEventListener('input', renderCollection);
$('collection-list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return; const k = b.dataset.k, it = collection[k]; if (!it) return;
  if (b.dataset.act === 'color') { openColorChange(k); return; }
  if (b.dataset.act === 'inc') it.qty++;
  else if (b.dataset.act === 'dec') it.qty = Math.max(0, it.qty - 1);
  else if (b.dataset.act === 'del') { if (!confirm(`Delete ${colorName(it.colorId)} #${it.part}?`)) return; }
  if (b.dataset.act === 'del' || it.qty === 0) delete collection[k];
  saveCollection(); renderCollection();
});

/* change a collection entry's colour */
let ccKey = null, ccPick = null;
function openColorChange(key) {
  const it = collection[key]; if (!it) return;
  ccKey = key; ccPick = null;
  $('cc-title').textContent = `${it.name || 'Part ' + it.part} (#${it.part})`;
  $('cc-from').innerHTML = `<span class="swatch" style="background:#${colorById(it.colorId)?.hex || '555'}"></span> ${esc(colorName(it.colorId))} · you have ${it.qty}`;
  $('cc-qty').value = it.qty; $('cc-qty').max = it.qty; $('cc-search').value = '';
  renderCcList(); $('cc-dialog').showModal();
}
function renderCcList() {
  const it = collection[ccKey]; if (!it) return;
  const q = $('cc-search').value.trim().toLowerCase();
  const cols = palette.filter((c) => c.id !== it.colorId && (!q || c.name.toLowerCase().includes(q)))
    .sort((a, b) => (b.parts || 0) - (a.parts || 0)).slice(0, q ? 300 : 60);
  $('cc-list').innerHTML = cols.map((c) => `<button type="button" class="cc-opt ${c.id === ccPick ? 'sel' : ''}" data-c="${c.id}"><span class="swatch" style="background:#${c.hex}"></span>${esc(c.name)}${collection[collectionKey(it.part, c.id)] ? ` <small>(have ${collection[collectionKey(it.part, c.id)].qty})</small>` : ''}</button>`).join('')
    + (q ? '' : '<small class="cc-more">Most common colours shown. Type to search all.</small>');
  const n = Math.max(1, Math.min(it.qty, Number($('cc-qty').value) || it.qty));
  $('cc-ok').disabled = ccPick == null;
  $('cc-ok').textContent = ccPick == null ? 'Pick a colour' : `Move ${n} to ${colorName(ccPick)}`;
}
$('cc-search').addEventListener('input', renderCcList);
$('cc-qty').addEventListener('input', renderCcList);
$('cc-list').addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (!b) return; ccPick = Number(b.dataset.c); renderCcList(); });
$('cc-ok').addEventListener('click', () => {
  const it = collection[ccKey]; if (!it || ccPick == null) return;
  const n = Math.max(1, Math.min(it.qty, Math.floor(Number($('cc-qty').value)) || it.qty));
  const from = colorName(it.colorId);
  collection = changeItemColor(collection, ccKey, ccPick, n); saveCollection();
  $('cc-dialog').close(); renderCollection(); toast(`Moved ${n} from ${from} to ${colorName(ccPick)}`);
});
$('cc-cancel').addEventListener('click', () => $('cc-dialog').close());
$('velocity').addEventListener('click', (e) => {
  if (e.target.closest('#stats-toggle')) { toggleTimer(); return; }
  if (e.target.closest('#last-interval') && intervals.length) { renderIntervals(); $('iv-dialog').showModal(); }
});
$('iv-list').addEventListener('click', (e) => {
  const b = e.target.closest('.iv-del'); if (!b) return;
  const iv = intervals.find((i) => String(i.id) === b.dataset.id); if (!iv) return;
  if (!confirm(`Delete this interval (${iv.parts} parts in ${formatDuration(iv.end - iv.start)})? Your collection is not affected.`)) return;
  intervals = intervals.filter((i) => i !== iv); store.set('brs.intervals', intervals);
  renderIntervals(); renderStats(); if (!intervals.length) $('iv-dialog').close();
});
$('iv-close').addEventListener('click', () => $('iv-dialog').close());
$('q-timer').addEventListener('click', (e) => { e.stopPropagation(); toggleTimer(); });
$('v-timer').addEventListener('click', () => toggleTimer());
setInterval(() => { if (timer && $('view-collection').classList.contains('active')) renderStats(); }, 1000);

/* export / import (Rebrickable parts-list CSV) */
$('btn-export').addEventListener('click', async () => {
  if (!Object.keys(collection).length) { toast('Nothing to export yet'); return; }
  const csv = collectionToCsv(collection, settings.csvHeader);
  const name = `BrickSnap-parts-${new Date().toISOString().slice(0, 10)}.csv`;
  const file = new File([csv], name, { type: 'text/csv' });
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; } // iOS share sheet: choose "Save to Files"
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000); toast('CSV downloaded');
});
$('btn-import').addEventListener('click', () => $('file-import').click());
$('file-import').addEventListener('change', async (e) => {
  const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
  const { items, skipped, error } = csvToItems(await f.text());
  if (error) { toast(error, 4000); return; }
  if (!items.length) { toast('No valid rows found in that file', 3500); return; }
  const total = items.reduce((a, i) => a + i.qty, 0);
  if (!confirm(`Import ${items.length} rows (${total} parts)${skipped ? `, skipping ${skipped} bad rows` : ''}?\n\nOK = merge into your collection\nCancel = do nothing`)) return;
  collection = mergeItems(collection, items, 'merge'); saveCollection(); renderCollection(); toast(`Imported ${items.length} rows`);
});

/* ---------- settings ---------- */
const dlg = $('settings');
const bind = [
  ['s-scan', 'o-scan', 'scanSizePct'], ['s-snapsec', 'o-snapsec', 'autoSnapSeconds'], ['s-motion', 'o-motion', 'motionThreshold'],
  ['s-contrast', 'o-contrast', 'minContrast'], ['s-addsec', 'o-addsec', 'autoAddSeconds'],
];
function fillSettings() {
  for (const [i, o, k] of bind) { $(i).value = settings[k]; $(o).textContent = settings[k]; }
  $('s-minscore').value = Math.round(settings.autoAddMinScore * 100); $('o-minscore').textContent = Math.round(settings.autoAddMinScore * 100);
  $('s-rot').value = String(settings.validateRotation); $('s-rotcam').checked = settings.rotateCameraUi;
  $('s-autosnap').checked = settings.autoSnap; $('s-autoadd').checked = settings.autoAdd;
  $('s-stopwords').value = settings.stopWords.join(', ');
  $('s-apibase').value = settings.apiBase; $('s-csvheader').value = settings.csvHeader.join(', '); $('s-haptics').checked = settings.haptics;
  $('s-soundstop').checked = settings.soundStop; $('s-bkcolor').checked = settings.brickognizeColor; document.querySelector(`input[name=s-rearm][value=${settings.rearmMode}]`).checked = true; $('s-voiceadd').checked = settings.voiceAdd; $('s-gowords').value = settings.goWords.join(', '); $('voiceadd-status').textContent = SR ? '' : 'Word recognition is not available in this browser/app, so voice add will not work here.'; updateMicStatus();
  $('colors-info').textContent = `Using ${palette.length} colours: ${paletteSource}.`;
}
for (const [i, o] of bind) $(i).addEventListener('input', () => { $(o).textContent = $(i).value; if (i === 's-scan') { settings.scanSizePct = Number($(i).value); applyScanSize(); } });
$('s-minscore').addEventListener('input', () => { $('o-minscore').textContent = $('s-minscore').value; });
$('s-autoadd').addEventListener('change', (e) => { if (e.target.checked) enableMic(); });
$('btn-mic').addEventListener('click', () => enableMic());
$('s-voiceadd').addEventListener('change', (e) => { if (e.target.checked) enableMic(); });

$('btn-settings').addEventListener('click', () => { fillSettings(); dlg.showModal(); });
$('settings-form').addEventListener('submit', (e) => {
  if (e.submitter?.id !== 'btn-save') return;
  const header = $('s-csvheader').value.split(',').map((h) => h.trim()).filter(Boolean);
  settings = normalizeSettings({
    ...settings,
    scanSizePct: $('s-scan').value, autoSnapSeconds: $('s-snapsec').value, motionThreshold: $('s-motion').value, minContrast: $('s-contrast').value,
    autoAddSeconds: $('s-addsec').value, autoAddMinScore: Number($('s-minscore').value) / 100, validateRotation: $('s-rot').value,
    rotateCameraUi: $('s-rotcam').checked, autoSnap: $('s-autosnap').checked, autoAdd: $('s-autoadd').checked, soundStop: $('s-soundstop').checked, brickognizeColor: $('s-bkcolor').checked, rearmMode: document.querySelector('input[name=s-rearm]:checked')?.value, voiceAdd: $('s-voiceadd').checked, goWords: $('s-gowords').value.split(','),
    stopWords: $('s-stopwords').value.split(','), apiBase: $('s-apibase').value.trim(), csvHeader: header, haptics: $('s-haptics').checked,
  });
  saveSettings(); syncQuick(); applyScanSize(); applyRotations(); toast('Settings saved', 1400);
});
dlg.addEventListener('close', () => { settings = normalizeSettings(store.get('brs.settings', {})); applyScanSize(); resetDetector(); });
$('btn-clear').addEventListener('click', () => {
  if (!Object.keys(collection).length) { toast('Collection is already empty'); return; }
  if (confirm('Delete your whole collection? Export a CSV first if you want a backup.')) { collection = {}; saveCollection(); renderCollection(); toast('Collection cleared'); }
});

/* quick toggles on camera screen */
function syncQuick() { $('q-autosnap').checked = settings.autoSnap; $('q-autoadd').checked = settings.autoAdd; }
$('q-autosnap').addEventListener('change', (e) => { settings.autoSnap = e.target.checked; saveSettings(); resetDetector(); });
$('q-autoadd').addEventListener('change', (e) => { settings.autoAdd = e.target.checked; saveSettings(); if (e.target.checked) enableMic(); });

/* ---------- boot ---------- */
syncQuick(); applyScanSize(); applyRotations(); renderCollection(); renderTimer();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
