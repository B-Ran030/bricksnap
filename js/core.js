// BrickSnap core logic: pure functions and classes with no DOM access, so they can be unit tested in Node.

export const DEFAULT_SETTINGS = {
  scanSizePct: 70,          // scan square as % of the shorter screen edge (25-100)
  validateRotation: 0,      // 0, 90, 180, 270 degrees (validation screen orientation)
  rotateCameraUi: false,    // apply the same rotation to the camera screen
  autoSnap: false,
  autoSnapSeconds: 2,       // seconds of stillness before auto snap (0.5-10)
  motionThreshold: 6,       // mean abs. difference (0-255 scale) above which we call it "moving"
  minContrast: 12,          // region must have at least this grayscale stdev, to avoid snapping empty paper
  autoAdd: false,
  autoAddSeconds: 3,        // countdown before auto add (1-10)
  autoAddMinScore: 0.6,     // never auto add below this match score (0-1)
  brickognizeColor: true,
  rearmMode: 'motion',      // auto-snap timer starts after: 'motion' (something moved) or 'clear' (validation screen closed)
  voiceAdd: false,          // when auto-add is off, saying a go word adds the part
  goWords: ['go', 'pass'],   // ask Brickognize for the colour (predict_color=true); fall back to the camera estimate
  soundStop: true,          // if speech recognition is unavailable, any sustained loud sound stops auto-add
  stopWords: ['stop', 'pause'],
  apiBase: 'https://api.brickognize.com', // can be pointed at your own proxy if the browser blocks it (CORS)
  csvHeader: ['Part', 'Color', 'Quantity'], // Rebrickable parts-list import header (verify on their import page)
  haptics: true,
};

export function clamp(n, lo, hi) {
  n = Number(n);
  if (!Number.isFinite(n)) return lo;
  return Math.min(hi, Math.max(lo, n));
}

export function normalizeSettings(raw) {
  const s = { ...DEFAULT_SETTINGS, ...(raw || {}) };
  s.scanSizePct = clamp(s.scanSizePct, 25, 100);
  s.validateRotation = [0, 90, 180, 270].includes(Number(s.validateRotation)) ? Number(s.validateRotation) : 0;
  s.autoSnapSeconds = clamp(s.autoSnapSeconds, 0.5, 10);
  s.motionThreshold = clamp(s.motionThreshold, 1, 40);
  s.minContrast = clamp(s.minContrast, 0, 60);
  s.autoAddSeconds = clamp(s.autoAddSeconds, 1, 10);
  s.autoAddMinScore = clamp(s.autoAddMinScore, 0, 1);
  s.soundStop = s.soundStop !== false;
  s.brickognizeColor = s.brickognizeColor !== false;
  s.rearmMode = s.rearmMode === 'clear' ? 'clear' : 'motion';
  s.voiceAdd = !!s.voiceAdd;
  s.goWords = Array.isArray(s.goWords) ? s.goWords.map((w) => String(w).trim().toLowerCase()).filter(Boolean) : DEFAULT_SETTINGS.goWords;
  s.stopWords = Array.isArray(s.stopWords)
    ? s.stopWords.map((w) => String(w).trim().toLowerCase()).filter(Boolean)
    : DEFAULT_SETTINGS.stopWords;
  if (!Array.isArray(s.csvHeader) || s.csvHeader.length !== 3) s.csvHeader = DEFAULT_SETTINGS.csvHeader;
  s.apiBase = String(s.apiBase || DEFAULT_SETTINGS.apiBase).replace(/\/+$/, '');
  return s;
}

/* ---------- Colors ---------- */

// A small built-in set of common Rebrickable color IDs (name, hex). Import Rebrickable's colors.csv in Settings for the full list.
export const BUILTIN_COLORS = [
  { id: 0, name: 'Black', hex: '05131D' }, { id: 1, name: 'Blue', hex: '0055BF' },
  { id: 2, name: 'Green', hex: '237841' }, { id: 3, name: 'Dark Turquoise', hex: '008F9B' },
  { id: 4, name: 'Red', hex: 'C91A09' }, { id: 5, name: 'Dark Pink', hex: 'C870A0' },
  { id: 6, name: 'Brown', hex: '583927' }, { id: 7, name: 'Light Gray', hex: '9BA19D' },
  { id: 8, name: 'Dark Gray', hex: '6D6E5C' }, { id: 9, name: 'Light Blue', hex: 'B4D2E3' },
  { id: 10, name: 'Bright Green', hex: '4B9F4A' }, { id: 11, name: 'Light Turquoise', hex: '55A5AF' },
  { id: 12, name: 'Salmon', hex: 'F2705E' }, { id: 13, name: 'Pink', hex: 'FC97AC' },
  { id: 14, name: 'Yellow', hex: 'F2CD37' }, { id: 15, name: 'White', hex: 'FFFFFF' },
  { id: 17, name: 'Light Green', hex: 'C2DAB8' }, { id: 18, name: 'Light Yellow', hex: 'FBE696' },
  { id: 19, name: 'Tan', hex: 'E4CD9E' }, { id: 20, name: 'Light Violet', hex: 'C9CAE2' },
  { id: 22, name: 'Purple', hex: '81007B' }, { id: 25, name: 'Orange', hex: 'FE8A18' },
  { id: 26, name: 'Magenta', hex: '923978' }, { id: 27, name: 'Lime', hex: 'BBE90B' },
  { id: 28, name: 'Dark Tan', hex: '958A73' }, { id: 29, name: 'Bright Pink', hex: 'E4ADC8' },
  { id: 70, name: 'Reddish Brown', hex: '582A12' }, { id: 71, name: 'Light Bluish Gray', hex: 'A0A5A9' },
  { id: 72, name: 'Dark Bluish Gray', hex: '6C6E68' }, { id: 272, name: 'Dark Blue', hex: '0A3463' },
  { id: 288, name: 'Dark Green', hex: '184632' }, { id: 308, name: 'Dark Brown', hex: '352100' },
  { id: 320, name: 'Dark Red', hex: '720E0F' },
  { id: 33, name: 'Trans-Dark Blue', hex: '0020A0', isTrans: true }, { id: 34, name: 'Trans-Green', hex: '84B68D', isTrans: true },
  { id: 36, name: 'Trans-Red', hex: 'C91A09', isTrans: true }, { id: 45, name: 'Trans-Dark Pink', hex: 'DF6695', isTrans: true },
  { id: 40, name: 'Trans-Brown', hex: '635F52', isTrans: true }, { id: 42, name: 'Trans-Neon Green', hex: 'F8F184', isTrans: true },
  { id: 46, name: 'Trans-Yellow', hex: 'F5CD2F', isTrans: true }, { id: 47, name: 'Trans-Clear', hex: 'FCFCFC', isTrans: true },
  { id: 182, name: 'Trans-Orange', hex: 'F08F1C', isTrans: true },
];

export function hexToRgb(hex) {
  const h = String(hex).replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function colorDistance(a, b) {
  // Weighted RGB distance ("redmean"), a cheap perceptual approximation.
  const rm = (a[0] + b[0]) / 2;
  const dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
  return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db);
}

export function nearestColors(rgb, palette, n = 3) {
  return palette
    .filter((c) => !c.isTrans)
    .map((c) => ({ ...c, dist: colorDistance(rgb, hexToRgb(c.hex)) }))
    .sort((a, b) => a.dist - b.dist)
    .slice(0, n);
}

// Parse Rebrickable colors.csv: id,name,rgb,is_trans,...
export function parseColorsCsv(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const iId = head.indexOf('id'), iName = head.indexOf('name'), iRgb = head.indexOf('rgb'), iTrans = head.indexOf('is_trans'), iParts = head.indexOf('num_parts');
  if (iId < 0 || iName < 0 || iRgb < 0) return [];
  const out = [];
  for (const r of rows.slice(1)) {
    const id = Number(r[iId]);
    if (!Number.isFinite(id) || id < 0) continue;
    const hex = String(r[iRgb] || '').replace('#', '').trim();
    if (!/^[0-9a-fA-F]{6}$/.test(hex)) continue;
    out.push({ id, name: r[iName], hex: hex.toUpperCase(), isTrans: String(r[iTrans]).toLowerCase() === 't' || String(r[iTrans]).toLowerCase() === 'true', parts: iParts >= 0 ? Number(r[iParts]) || 0 : undefined });
  }
  return out;
}

/* ---------- CSV ---------- */

export function parseCsv(text) {
  const rows = [];
  let row = [], cur = '', inQ = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQ) {
      if (ch === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
      else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else cur += ch;
  }
  row.push(cur);
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

function csvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; // neutralize spreadsheet formulas
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

// Collection shape: { "<part>|<colorId>": { part, colorId, qty, name?, category?, img? } }
export function collectionKey(part, colorId) { return `${part}|${colorId}`; }

export function collectionToCsv(collection, header = DEFAULT_SETTINGS.csvHeader) {
  const lines = [header.map(csvCell).join(',')];
  const items = Object.values(collection).filter((i) => i.qty > 0)
    .sort((a, b) => String(a.part).localeCompare(String(b.part), undefined, { numeric: true }) || a.colorId - b.colorId);
  for (const i of items) lines.push([csvCell(i.part), csvCell(i.colorId), csvCell(i.qty)].join(','));
  return lines.join('\r\n') + '\r\n';
}

// Reads a Rebrickable-style parts CSV (Part,Color,Quantity). Column names are matched case-insensitively.
// Returns { items: [{part,colorId,qty}], skipped: n }
export function csvToItems(text) {
  const rows = parseCsv(text);
  if (!rows.length) return { items: [], skipped: 0 };
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const find = (...names) => head.findIndex((h) => names.includes(h));
  const iPart = find('part', 'part_num', 'partnum', 'part number');
  const iColor = find('color', 'color_id', 'colorid', 'colour');
  const iQty = find('quantity', 'qty', 'count');
  if (iPart < 0 || iColor < 0 || iQty < 0) return { items: [], skipped: rows.length - 1, error: 'Header must contain Part, Color and Quantity columns' };
  const items = []; let skipped = 0;
  for (const r of rows.slice(1)) {
    const part = String(r[iPart] ?? '').trim();
    const colorId = Number(r[iColor]);
    const qty = Number(r[iQty]);
    if (!part || !Number.isInteger(colorId) || !Number.isInteger(qty) || qty < 1) { skipped++; continue; }
    items.push({ part, colorId, qty });
  }
  return { items, skipped };
}

export function addToCollection(collection, { part, colorId, qty, name, category, img }) {
  const key = collectionKey(part, colorId);
  const cur = collection[key] || { part, colorId, qty: 0 };
  cur.qty += qty;
  if (name) cur.name = name;
  if (category) cur.category = category;
  if (img) cur.img = img;
  collection[key] = cur;
  return collection;
}

export function mergeItems(collection, items, mode = 'merge') {
  const next = mode === 'replace' ? {} : { ...collection };
  for (const it of items) {
    const key = collectionKey(it.part, it.colorId);
    const known = collection[key];
    addToCollection(next, { ...it, name: known?.name, category: known?.category, img: known?.img });
  }
  return next;
}

/* ---------- Brickognize ---------- */

// Defensive parser: the schema was written from the public API's commonly seen shape ({items:[{id,name,score,category,img_url,external_sites}]}).
// Check the "Raw response" viewer in the app if fields differ.
export function parseBrickognize(json) {
  const list = Array.isArray(json?.items) ? json.items : Array.isArray(json?.candidates) ? json.candidates : [];
  return list.map((it) => ({
    part: String(it.id ?? it.part_num ?? it.partNumber ?? ''),
    name: String(it.name ?? ''),
    score: Number(it.score ?? it.confidence ?? 0),
    category: String(it.category ?? it.type ?? ''),
    img: it.img_url ?? it.image ?? '',
    links: Array.isArray(it.external_sites) ? it.external_sites : [],
  })).filter((c) => c.part);
}

/* ---------- Stillness detector (auto snap) ---------- */

export class StillnessDetector {
  constructor(opts = {}) {
    this.stillSeconds = opts.stillSeconds ?? 2;
    this.motionThreshold = opts.motionThreshold ?? 6;
    this.minContrast = opts.minContrast ?? 12;
    this.reset();
  }
  reset() { this.armed = false; this.stillSince = null; }
  arm() { this.armed = true; this.stillSince = null; } // start the stillness timer without waiting for motion
  // diff: mean absolute frame difference; contrast: grayscale stdev of the scan region.
  // Returns true exactly once per "place piece, hold still" gesture. It then needs motion again before re-arming,
  // so the same brick is never scanned repeatedly.
  update(diff, contrast, now) {
    if (diff > this.motionThreshold) { this.armed = true; this.stillSince = null; return false; }
    if (!this.armed) return false;
    if (contrast < this.minContrast) { this.stillSince = null; return false; } // empty paper/tray: wait
    if (this.stillSince == null) this.stillSince = now;
    if (now - this.stillSince >= this.stillSeconds * 1000) { this.armed = false; this.stillSince = null; return true; }
    return false;
  }
}

/* ---------- Stop words ---------- */

export function normalizeSpeech(t) {
  return String(t).toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, ' ').replace(/\s+/g, ' ').trim();
}

export function heardStopWord(transcript, stopWords) {
  const text = ' ' + normalizeSpeech(transcript) + ' ';
  for (const w of stopWords) {
    const n = normalizeSpeech(w);
    if (n && text.includes(' ' + n + ' ')) return w;
  }
  return null;
}

/* ---------- Image helpers (pure math) ---------- */

// Square crop (in source video pixels) for a scan square drawn on a view that shows the video with object-fit: cover.
export function cropRect(videoW, videoH, viewW, viewH, sizePx) {
  const scale = Math.max(viewW / videoW, viewH / videoH);
  const side = Math.min(videoW, videoH, sizePx / scale);
  return { sx: (videoW - side) / 2, sy: (videoH - side) / 2, side };
}

export function frameDiff(a, b) {
  if (!a || !b || a.length !== b.length || !a.length) return 255;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

export function stdev(arr) {
  if (!arr.length) return 0;
  let m = 0; for (const v of arr) m += v; m /= arr.length;
  let s = 0; for (const v of arr) s += (v - m) * (v - m);
  return Math.sqrt(s / arr.length);
}

/* ---------- Colour estimation (CIE Lab, background-aware, white-balanced) ---------- */

export function rgbToLab([r, g, b]) {
  const f = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  const R = f(r), G = f(g), B = f(b);
  const X = (R * 0.4124564 + G * 0.3575761 + B * 0.1804375) / 0.95047;
  const Y = R * 0.2126729 + G * 0.7151522 + B * 0.072175;
  const Z = (R * 0.0193339 + G * 0.119192 + B * 0.9503041) / 1.08883;
  const h = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = h(X), fy = h(Y), fz = h(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function labDistance(a, b, wL = 1) {
  return Math.hypot((a[0] - b[0]) * wL, a[1] - b[1], a[2] - b[2]);
}

const labCache = new WeakMap();
function paletteLab(c) {
  let l = labCache.get(c);
  if (!l) { l = rgbToLab(hexToRgb(c.hex)); labCache.set(c, l); }
  return l;
}

// Lightness is down-weighted because phone exposure and shadows change it far more than hue/chroma.
export function nearestColorsLab(rgb, palette, n = 3, wL = 0.55) {
  const lab = rgbToLab(rgb);
  return palette.filter((c) => !c.isTrans)
    .map((c) => ({ ...c, dist: labDistance(lab, paletteLab(c), wL) }))
    .sort((a, b) => a.dist - b.dist).slice(0, n);
}

const median = (a) => { const s = Float64Array.from(a).sort(); return s[s.length >> 1]; };

// data: RGBA bytes of a square crop of the scan area. Assumes the brick sits roughly in the middle on a plain,
// lighter background (white paper is ideal). Returns { rgb, weak } or null for an unusable image.
export function estimateBrickColor(data, w, h) {
  if (!data || !data.length) return null;
  const ring = Math.max(2, Math.round(Math.min(w, h) * 0.06));
  const bgR = [], bgG = [], bgB = [];
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    if (x < ring || y < ring || x >= w - ring || y >= h - ring) { const i = (y * w + x) * 4; bgR.push(data[i]); bgG.push(data[i + 1]); bgB.push(data[i + 2]); }
  }
  if (bgR.length < 8) return null;
  const bg = [median(bgR), median(bgG), median(bgB)];
  // White balance from the paper: only when the border looks like a bright, fairly neutral surface.
  let gains = [1, 1, 1];
  if (Math.min(...bg) > 110 && Math.max(...bg) - Math.min(...bg) < 80) {
    // per-channel gain: removes colour cast AND brings under-exposed paper back to a standard bright level
    gains = bg.map((v) => Math.min(2.2, Math.max(0.7, 235 / Math.max(v, 1))));
  }
  const wb = (r, g, b) => [Math.min(255, r * gains[0]), Math.min(255, g * gains[1]), Math.min(255, b * gains[2])];
  const bgLab = rgbToLab(wb(...bg));
  const x0 = Math.round(w * 0.2), x1 = Math.round(w * 0.8), y0 = Math.round(h * 0.2), y1 = Math.round(h * 0.8);
  const px = []; let total = 0;
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
    total++;
    const i = (y * w + x) * 4, rgb = wb(data[i], data[i + 1], data[i + 2]), lab = rgbToLab(rgb);
    if (labDistance(lab, bgLab) < 14) continue;                       // looks like background / soft shadow on it
    if (lab[0] > 94 && Math.hypot(lab[1], lab[2]) < 8) continue;      // specular glare
    px.push({ rgb, lab });
  }
  if (px.length < Math.max(12, total * 0.04)) return { rgb: wb(...bg).map(Math.round), weak: true }; // white brick on white paper, or nothing there
  // two-cluster split on lightness/colour, then keep the bigger cluster (drops shadow side + highlights)
  let lo = px[0], hi = px[0];
  for (const p of px) { if (p.lab[0] < lo.lab[0]) lo = p; if (p.lab[0] > hi.lab[0]) hi = p; }
  let c0 = lo.lab.slice(), c1 = hi.lab.slice(), a = [], b2 = [];
  for (let it = 0; it < 5; it++) {
    a = []; b2 = [];
    for (const p of px) (labDistance(p.lab, c0) <= labDistance(p.lab, c1) ? a : b2).push(p);
    const mean = (arr, fb) => arr.length ? [0, 1, 2].map((k) => arr.reduce((s, p) => s + p.lab[k], 0) / arr.length) : fb;
    c0 = mean(a, c0); c1 = mean(b2, c1);
  }
  const keep = a.length >= b2.length ? a : b2;
  const rgb = [0, 1, 2].map((k) => Math.round(median(keep.map((p) => p.rgb[k]))));
  return { rgb, weak: false };
}

/* ---------- Loudness detector (stop-on-sound fallback when speech recognition is unavailable) ---------- */

export class LoudnessDetector {
  constructor(o = {}) {
    this.ignoreMs = o.ignoreMs ?? 500;     // ignore the app's own beep and the first moments
    this.baselineMs = o.baselineMs ?? 400; // measure room noise
    this.ratio = o.ratio ?? 2.5;
    this.floor = o.floor ?? 0.03;
    this.needed = o.needed ?? 2;           // consecutive loud samples
    this.reset();
  }
  reset() { this.t0 = null; this.sum = 0; this.n = 0; this.run = 0; }
  update(rms, now) {
    if (this.t0 == null) this.t0 = now;
    const t = now - this.t0;
    if (t < this.ignoreMs) return false;
    if (t < this.ignoreMs + this.baselineMs) { this.sum += rms; this.n++; return false; }
    const base = this.n ? this.sum / this.n : 0, thr = Math.max(this.floor, base * this.ratio);
    this.run = rms > thr ? this.run + 1 : 0;
    return this.run >= this.needed;
  }
}

/* ---------- Part image recolouring ---------- */

// Recolours a part picture (RGBA bytes, usually on a white background) to `target` [r,g,b], keeping its shading.
// Mutates `data`; returns how many pixels were treated as part (0 = nothing recoloured, e.g. a white part on white).
export function recolorPixels(data, target) {
  const total = data.length / 4;
  const pass = (whiteCut) => {
    let n = 0, sum = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (data[i + 3] < 16 || (r > whiteCut && g > whiteCut && b > whiteCut)) continue;
      sum += 0.299 * r + 0.587 * g + 0.114 * b; n++;
    }
    return { n, avg: n ? sum / n : 0 };
  };
  let cut = 238, st = pass(cut);
  if (st.n < total * 0.02) { cut = 252; st = pass(cut); }   // pale part: only treat near-pure white as background
  if (st.n < total * 0.02 || st.avg < 1) return 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (data[i + 3] < 16 || (r > cut && g > cut && b > cut)) continue;
    const k = (0.299 * r + 0.587 * g + 0.114 * b) / st.avg;        // shading relative to the part's average
    for (let c = 0; c < 3; c++) {
      const t = target[c];
      data[i + c] = Math.round(k <= 1 ? t * k : t + (255 - t) * Math.min(1, (k - 1) * 0.9));
    }
  }
  return st.n;
}

/* ---------- Brickognize colours ---------- */

// Brickognize returns colour candidates ({id, name, score}) when called with ?predict_color=true. Its spec says they come
// in a `colors` field but does not place it, so look at the top level and on the first item.
export function parseBrickognizeColors(json) {
  const raw = Array.isArray(json?.colors) ? json.colors
    : Array.isArray(json?.items?.[0]?.colors) ? json.items[0].colors : [];
  return raw.map((c) => ({ bid: String(c.id ?? ''), name: String(c.name ?? '').trim(), score: Number(c.score ?? 0) }))
    .filter((c) => c.name).sort((a, b) => b.score - a.score);
}

export function normColorName(n) {
  return String(n).toLowerCase().replace(/grey/g, 'gray').replace(/colou?r/g, '').replace(/[^a-z0-9]/g, '');
}

// Brickognize colour ids are not Rebrickable ids, so match by name (BrickLink and Rebrickable names mostly agree).
// Returns { matched: [{...paletteColor, score, bname}], unmatched: [{name, score}] }
// BrickLink names that differ from Rebrickable's for the same colour. Trans-Black matters most: Rebrickable also has a
// newer, different colour called "Trans-Black", so a plain name match would silently pick the wrong one.
export const BRICKLINK_TO_REBRICKABLE_NAMES = {
  'trans-black': 'Trans-Brown',
  'medium dark flesh': 'Medium Nougat',
  'light flesh': 'Light Nougat',
};
export function mapBrickognizeColors(bcols, palette) {
  const byName = new Map(palette.map((c) => [normColorName(c.name), c]));
  bcols = bcols.map((b) => ({ ...b, name: BRICKLINK_TO_REBRICKABLE_NAMES[b.name.trim().toLowerCase()] || b.name, bname: b.name }));
  const matched = [], unmatched = [], seen = new Set();
  for (const b of bcols) {
    const hit = byName.get(normColorName(b.name));
    if (hit) { if (!seen.has(hit.id)) { seen.add(hit.id); matched.push({ ...hit, score: b.score, bname: b.bname }); } }
    else unmatched.push({ name: b.bname, score: b.score });
  }
  return { matched, unmatched };
}

/* ---------- Sorting timer (intervals) ---------- */

// An interval is one start-to-stop run of the timer: { id, start, end, parts }. Times are ms timestamps.
export const MIN_KEEP_MS = 5000; // a start/stop under 5 s with no parts is treated as an accidental tap

export function stopInterval(running, now) {
  if (!running) return null;
  const end = Math.max(now, running.start);
  if (end - running.start < MIN_KEEP_MS && !running.parts) return null;
  return { id: running.id ?? String(running.start), start: running.start, end, parts: running.parts || 0 };
}

export const perMinute = (parts, ms) => (ms > 0 ? (parts / ms) * 60000 : null);

// Global rate = all parts / all timed minutes, across every saved interval (not an average of rates,
// so a long session counts for more than a short one).
export function intervalStats(intervals, running, now) {
  const list = [...(intervals || [])].filter((i) => i && i.end > i.start).sort((a, b) => b.start - a.start);
  let parts = 0, ms = 0;
  for (const i of list) { parts += i.parts; ms += i.end - i.start; }
  const last = list[0] || null;
  return {
    list, count: list.length,
    global: { parts, ms, rate: perMinute(parts, ms) },
    last: last && { ...last, ms: last.end - last.start, rate: perMinute(last.parts, last.end - last.start) },
    running: running && { ...running, ms: Math.max(0, now - running.start), rate: perMinute(running.parts || 0, Math.max(0, now - running.start)) },
  };
}

export function formatDuration(ms) {
  const t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

/* ---------- Change a collection entry's colour ---------- */

// Moves `qty` (default all) of part|fromColor to toColorId, merging with an existing entry. Returns a new collection.
export function changeItemColor(collection, key, toColorId, qty) {
  const it = collection[key];
  if (!it || !Number.isInteger(toColorId) || toColorId === it.colorId) return collection;
  const n = Math.max(1, Math.min(it.qty, Number.isInteger(qty) ? qty : it.qty));
  const next = { ...collection };
  const rest = it.qty - n;
  if (rest > 0) next[key] = { ...it, qty: rest }; else delete next[key];
  const toKey = collectionKey(it.part, toColorId);
  const dest = next[toKey] ? { ...next[toKey] } : { part: it.part, colorId: toColorId, qty: 0 };
  dest.qty += n;
  for (const f of ['name', 'category', 'img']) if (!dest[f] && it[f]) dest[f] = it[f];
  next[toKey] = dest;
  return next;
}
