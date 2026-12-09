import {
  DEFAULT_SETTINGS, normalizeSettings, BUILTIN_COLORS, parseColorsCsv, hexToRgb, nearestColors,
  collectionToCsv, csvToItems, addToCollection, mergeItems, collectionKey,
  parseBrickognize, StillnessDetector, heardStopWord, cropRect, frameDiff, stdev,
} from './core.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, fb) { try { const v = localStorage.getItem(k); return v == null ? fb : JSON.parse(v); } catch { return fb; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};

/* ---------- state ---------- */
let settings = normalizeSettings(store.get('brs.settings', {}));
let collection = store.get('brs.collection', {});
let palette = store.get('brs.colors', null) || BUILTIN_COLORS;
let stream = null, facing = 'environment', busy = false, torchOn = false, wakeLock = null;
const detector = new StillnessDetector();
let prevGray = null, motionTimer = null;
let session = null; // current validation session

const saveSettings = () => store.set('brs.settings', settings);
const saveCollection = () => { if (!store.set('brs.collection', collection)) toast('Storage is full or blocked: export your CSV now.'); };

/* ---------- small helpers ---------- */
let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
let audioCtx;
function beep(freq = 880, dur = 0.08) {
  if (!settings.haptics) return;
  try { navigator.vibrate?.(30); } catch {}
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = freq; g.gain.value = 0.05; o.connect(g); g.connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + dur);
  } catch {}
}
const inkFor = (hex) => { const [r, g, b] = hexToRgb(hex); return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#10161c' : '#ffffff'; };
const colorById = (id) => palette.find((c) => c.id === id) || BUILTIN_COLORS.find((c) => c.id === id);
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
  if (document.hidden) { if (stream) { stopCamera(); } } else if (cameraWanted && $('view-camera').classList.contains('active') && !session) startCamera();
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
  const n = canvas.width, m = Math.round(n * 0.3), w = n - 2 * m;
  const d = canvas.getContext('2d').getImageData(m, m, w, w).data;
  const rs = [], gs = [], bs = [];
  for (let i = 0; i < d.length; i += 16) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    if (Math.min(r, g, b) > 215) continue; // white paper
    rs.push(r); gs.push(g); bs.push(b);
  }
  if (rs.length < 20) return null;
  const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
  return [med(rs), med(gs), med(bs)];
}

async function snap(source) {
  if (busy || session) return;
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
  speech.pending = null; speech.onHeard = null;
  if (settings.autoAdd) speech.start(); // start listening right away so a quick "stop" is not missed
  try {
    const wait = 600 - (Date.now() - lastRequestAt); // be gentle with the free community API
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastRequestAt = Date.now();
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
    const fd = new FormData(); fd.append('query_image', blob, 'snap.jpg');
    const res = await fetch(settings.apiBase + '/predict/parts/', { method: 'POST', body: fd });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    const cands = parseBrickognize(json);
    if (!cands.length) { toast('No match. Try a plainer background or closer view.'); speech.stop(); detector.reset(); return; }
    const rgb = sampleColor(canvas);
    openValidation(cands, rgb, json);
  } catch (e) {
    speech.stop(); detector.reset();
    toast(/Failed to fetch|NetworkError|Load failed/i.test(String(e)) ? 'Network or CORS error talking to Brickognize (see README: proxy)' : 'Recognition failed: ' + e.message, 4200);
  } finally { busy = false; setStatus(''); }
}

/* ---------- auto-snap motion loop ---------- */
const mc = document.createElement('canvas'); mc.width = mc.height = 32;
const mctx = mc.getContext('2d', { willReadFrequently: true });
function startMotionLoop() {
  clearInterval(motionTimer);
  motionTimer = setInterval(() => {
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
  rec: null, wanted: false, onHeard: null, pending: null,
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
        const w = heardStopWord(text, settings.stopWords);
        if (!w) return;
        if (this.onHeard) this.onHeard(w);
        else this.pending = w; // said while the photo was still being identified: applied when the validation screen opens
      };
      rec.onerror = (ev) => { if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') { this.wanted = false; toast('Microphone permission denied: auto-add will not hear stop words.', 4000); } };
      rec.onend = () => { if (this.wanted) setTimeout(() => this._spawn(), 150); };
      rec.start();
    } catch { /* already started or unsupported */ }
  },
  stop() { this.wanted = false; try { this.rec?.abort(); } catch {} this.rec = null; },
  async prime() { // call from a user gesture so the permission prompt can appear
    if (!SR) return;
    try { const m = await navigator.mediaDevices.getUserMedia({ audio: true }); m.getTracks().forEach((t) => t.stop()); } catch { toast('Microphone permission is needed for stop words.', 3500); }
  },
};

/* ---------- validation screen ---------- */
const PAD = ['1','2','3','4','5','6','7','8','9','C','0','⌫'];
$('v-pad').innerHTML = PAD.map((k) => `<button type="button" data-k="${k}" class="${k === 'C' ? 'clr' : ''}">${k}</button>`).join('');

function openValidation(cands, rgb, rawJson) {
  const guess = rgb ? nearestColors(rgb, palette, 3) : [];
  session = {
    cands, idx: 0, rgb, guess, selColor: guess[0]?.id ?? null, count: 1, typed: false, multi: false,
    tallies: {}, countdownEnd: 0, rafId: 0, cancelled: false, raw: rawJson, extra: [],
  };
  $('v-raw').hidden = true; $('v-raw').textContent = JSON.stringify(rawJson, null, 2).slice(0, 6000);
  $('validate').hidden = false; applyRotations();
  renderValidation();
  if (settings.autoAdd) startCountdown(); else speech.stop();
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
  $('v-img').src = c.img || ''; $('v-img').hidden = !c.img;
  $('v-part').textContent = '#' + c.part; $('v-cat').textContent = c.category || 'Part';
  $('v-score').textContent = Math.round(c.score * 100) + '% match';
  $('v-name').textContent = c.name || ('Part ' + c.part);
  const have = s.selColor != null ? haveQty(c.part, s.selColor) : 0;
  $('v-have').textContent = have ? `You already have ${have} in ${colorName(s.selColor)}` : '';

  $('v-alts').innerHTML = s.cands.slice(0, 5).map((a, i) => `<button type="button" class="alt ${i === s.idx ? 'on' : ''}" data-i="${i}">#${esc(a.part)} · ${Math.round(a.score * 100)}%</button>`).join('');

  const ids = [...new Set([...s.guess.map((g) => g.id), ...s.extra])];
  if (!ids.length) { ids.push(15, 4, 1, 14); }
  $('v-colors').innerHTML = ids.map((id) => {
    const col = colorById(id); if (!col) return '';
    const isSel = s.multi ? !!s.tallies[id] : id === s.selColor;
    const detected = s.guess.some((g) => g.id === id) ? '<small>★ detected</small>' : '';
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

$('validate').addEventListener('pointerdown', (e) => { if (session && !e.target.closest('#v-cancel')) pauseCountdown('Auto-add paused (you touched the screen)'); });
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
  saveCollection(); beep(auto ? 990 : 780, 0.09);
  closeValidation(`Added ${total} × #${c.part}${auto ? ' (auto)' : ''}`);
}

function closeValidation(msg) {
  if (!session) return;
  cancelAnimationFrame(session.rafId); speech.stop(); speech.onHeard = null;
  session = null; $('validate').hidden = true; $('v-countdown').hidden = true;
  detector.reset(); prevGray = null;
  if (msg) toast(msg, 1600);
  if (cameraWanted && !stream) startCamera();
}

/* auto-add countdown + stop words */
function startCountdown() {
  const s = session, c = curCand();
  const cd = $('v-countdown'); cd.hidden = false; cd.classList.remove('paused');
  if (c.score < settings.autoAddMinScore) { pauseCountdown(`Match ${Math.round(c.score * 100)}% is below your ${Math.round(settings.autoAddMinScore * 100)}% auto-add limit`); return; }
  if (s.selColor == null && !s.multi) { pauseCountdown('No colour detected: pick one'); return; }
  speech.onHeard = (w) => pauseCountdown(`Heard “${w}”: auto-add stopped`);
  if (speech.pending) { const w = speech.pending; speech.pending = null; pauseCountdown(`Heard “${w}”: auto-add stopped`); return; }
  speech.start();
  s.countdownEnd = performance.now() + settings.autoAddSeconds * 1000;
  const tick = () => {
    if (!session || session !== s || s.cancelled) return;
    const left = s.countdownEnd - performance.now();
    $('v-countdown-bar').style.transform = `scaleX(${Math.max(0, left) / (settings.autoAddSeconds * 1000)})`;
    $('v-countdown-text').textContent = SR ? `Adding in ${Math.ceil(Math.max(0, left) / 1000)}… say “${settings.stopWords[0] || 'stop'}” or tap to cancel` : `Adding in ${Math.ceil(Math.max(0, left) / 1000)}… tap to cancel`;
    if (left <= 0) { commitValidation(true); return; }
    s.rafId = requestAnimationFrame(tick);
  };
  tick();
}
function pauseCountdown(msg) {
  if (!session) return;
  session.cancelled = true; cancelAnimationFrame(session.rafId); speech.stop();
  const cd = $('v-countdown');
  if (settings.autoAdd || !cd.hidden) { cd.hidden = false; cd.classList.add('paused'); $('v-countdown-bar').style.transform = 'scaleX(1)'; $('v-countdown-text').textContent = msg; }
}

/* ---------- collection ---------- */
function renderCollection() {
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
      rows.sort((a, b) => a.colorId - b.colorId).map((r) => { const col = colorById(r.colorId); return `<div class="crow"><span class="swatch" style="background:${col ? '#' + col.hex : '#555'}"></span><span class="cn">${esc(colorName(r.colorId))}</span><button data-act="dec" data-k="${esc(collectionKey(r.part, r.colorId))}">−</button><span class="q">${r.qty}</span><button data-act="inc" data-k="${esc(collectionKey(r.part, r.colorId))}">+</button><button data-act="del" data-k="${esc(collectionKey(r.part, r.colorId))}">🗑</button></div>`; }).join('') + '</div></div>';
  }).join('') + '</div>').join('');
}
$('search').addEventListener('input', renderCollection);
$('collection-list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); if (!b) return; const k = b.dataset.k, it = collection[k]; if (!it) return;
  if (b.dataset.act === 'inc') it.qty++;
  else if (b.dataset.act === 'dec') it.qty = Math.max(0, it.qty - 1);
  else if (b.dataset.act === 'del') { if (!confirm(`Delete ${colorName(it.colorId)} #${it.part}?`)) return; }
  if (b.dataset.act === 'del' || it.qty === 0) delete collection[k];
  saveCollection(); renderCollection();
});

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
  $('speech-support').textContent = SR ? 'Voice stop words use your browser’s speech recognition. The first use asks for microphone access.' : 'This browser has no speech recognition: auto-add still works, but you can only cancel by tapping.';
  $('colors-info').textContent = palette === BUILTIN_COLORS ? `Using ${BUILTIN_COLORS.length} built-in common colours.` : `Using ${palette.length} imported colours.`;
}
for (const [i, o] of bind) $(i).addEventListener('input', () => { $(o).textContent = $(i).value; if (i === 's-scan') { settings.scanSizePct = Number($(i).value); applyScanSize(); } });
$('s-minscore').addEventListener('input', () => { $('o-minscore').textContent = $('s-minscore').value; });
$('s-autoadd').addEventListener('change', (e) => { if (e.target.checked) speech.prime(); });
$('s-colorsfile').addEventListener('change', async (e) => {
  const f = e.target.files?.[0]; if (!f) return;
  const cols = parseColorsCsv(await f.text());
  if (cols.length < 10) { toast('That does not look like Rebrickable colors.csv', 3500); return; }
  palette = cols; store.set('brs.colors', cols); fillSettings(); toast(`Loaded ${cols.length} colours`);
});
$('btn-settings').addEventListener('click', () => { fillSettings(); dlg.showModal(); });
$('settings-form').addEventListener('submit', (e) => {
  if (e.submitter?.id !== 'btn-save') return;
  const header = $('s-csvheader').value.split(',').map((h) => h.trim()).filter(Boolean);
  settings = normalizeSettings({
    ...settings,
    scanSizePct: $('s-scan').value, autoSnapSeconds: $('s-snapsec').value, motionThreshold: $('s-motion').value, minContrast: $('s-contrast').value,
    autoAddSeconds: $('s-addsec').value, autoAddMinScore: Number($('s-minscore').value) / 100, validateRotation: $('s-rot').value,
    rotateCameraUi: $('s-rotcam').checked, autoSnap: $('s-autosnap').checked, autoAdd: $('s-autoadd').checked,
    stopWords: $('s-stopwords').value.split(','), apiBase: $('s-apibase').value.trim(), csvHeader: header, haptics: $('s-haptics').checked,
  });
  saveSettings(); syncQuick(); applyScanSize(); applyRotations(); toast('Settings saved', 1400);
});
dlg.addEventListener('close', () => { settings = normalizeSettings(store.get('brs.settings', {})); applyScanSize(); });
$('btn-clear').addEventListener('click', () => {
  if (!Object.keys(collection).length) { toast('Collection is already empty'); return; }
  if (confirm('Delete your whole collection? Export a CSV first if you want a backup.')) { collection = {}; saveCollection(); renderCollection(); toast('Collection cleared'); }
});

/* quick toggles on camera screen */
function syncQuick() { $('q-autosnap').checked = settings.autoSnap; $('q-autoadd').checked = settings.autoAdd; }
$('q-autosnap').addEventListener('change', (e) => { settings.autoSnap = e.target.checked; detector.reset(); prevGray = null; saveSettings(); });
$('q-autoadd').addEventListener('change', (e) => { settings.autoAdd = e.target.checked; saveSettings(); if (e.target.checked) speech.prime(); });

/* ---------- boot ---------- */
syncQuick(); applyScanSize(); applyRotations(); renderCollection();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
