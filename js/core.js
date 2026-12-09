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
  const iId = head.indexOf('id'), iName = head.indexOf('name'), iRgb = head.indexOf('rgb'), iTrans = head.indexOf('is_trans');
  if (iId < 0 || iName < 0 || iRgb < 0) return [];
  const out = [];
  for (const r of rows.slice(1)) {
    const id = Number(r[iId]);
    if (!Number.isFinite(id) || id < 0) continue;
    const hex = String(r[iRgb] || '').replace('#', '').trim();
    if (!/^[0-9a-fA-F]{6}$/.test(hex)) continue;
    out.push({ id, name: r[iName], hex: hex.toUpperCase(), isTrans: String(r[iTrans]).toLowerCase() === 't' || String(r[iTrans]).toLowerCase() === 'true' });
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
