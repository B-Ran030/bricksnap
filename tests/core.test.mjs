import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSettings, DEFAULT_SETTINGS, parseCsv, collectionToCsv, csvToItems, addToCollection, mergeItems,
  parseBrickognize, StillnessDetector, heardStopWord, cropRect, frameDiff, stdev, nearestColors,
  BUILTIN_COLORS, hexToRgb, parseColorsCsv,
} from '../js/core.js';

test('settings are clamped and validated', () => {
  const s = normalizeSettings({ scanSizePct: 500, autoSnapSeconds: 0, validateRotation: 45, autoAddSeconds: 99, stopWords: [' Stop ', '', 'PAUSE'] });
  assert.equal(s.scanSizePct, 100);
  assert.equal(s.autoSnapSeconds, 0.5);
  assert.equal(s.validateRotation, 0);
  assert.equal(s.autoAddSeconds, 10);
  assert.deepEqual(s.stopWords, ['stop', 'pause']);
  assert.deepEqual(normalizeSettings().csvHeader, DEFAULT_SETTINGS.csvHeader);
});

test('CSV export then import round-trips', () => {
  let c = {};
  addToCollection(c, { part: '3023', colorId: 26, qty: 2, name: 'Plate 1 x 2' });
  addToCollection(c, { part: '3023', colorId: 26, qty: 3 });
  addToCollection(c, { part: '3001', colorId: 4, qty: 1 });
  const csv = collectionToCsv(c);
  assert.equal(csv.split('\r\n')[0], 'Part,Color,Quantity');
  const { items, skipped } = csvToItems(csv);
  assert.equal(skipped, 0);
  assert.deepEqual(items, [{ part: '3001', colorId: 4, qty: 1 }, { part: '3023', colorId: 26, qty: 5 }]);
});

test('CSV import tolerates header variants, quotes and bad rows', () => {
  const { items, skipped } = csvToItems('part_num,color_id,qty\n"3023",15,4\nbad,x,1\n,1,1\n3004,0,0\n');
  assert.deepEqual(items, [{ part: '3023', colorId: 15, qty: 4 }]);
  assert.equal(skipped, 3);
  assert.ok(csvToItems('a,b,c\n1,2,3').error);
});

test('CSV export neutralizes spreadsheet formulas', () => {
  const csv = collectionToCsv({ x: { part: '=cmd()', colorId: 1, qty: 1 } });
  assert.match(csv, /'=cmd\(\)/);
});

test('parseCsv handles quoted commas, quotes and CRLF', () => {
  assert.deepEqual(parseCsv('a,"b,c","d""e"\r\n1,2,3\r\n'), [['a', 'b,c', 'd"e'], ['1', '2', '3']]);
});

test('merge vs replace', () => {
  const base = { '3023|1': { part: '3023', colorId: 1, qty: 2 } };
  assert.equal(mergeItems(base, [{ part: '3023', colorId: 1, qty: 3 }])['3023|1'].qty, 5);
  const rep = mergeItems(base, [{ part: '3001', colorId: 4, qty: 1 }], 'replace');
  assert.deepEqual(Object.keys(rep), ['3001|4']);
});

test('Brickognize parser handles expected and odd shapes', () => {
  const r = parseBrickognize({ items: [{ id: '3023', name: 'Plate 1 x 2', score: 0.79, category: 'Plates', img_url: 'u' }, { name: 'no id' }] });
  assert.equal(r.length, 1);
  assert.equal(r[0].part, '3023');
  assert.equal(r[0].score, 0.79);
  assert.deepEqual(parseBrickognize(null), []);
});

test('stillness: fires once after X seconds, needs motion to re-arm', () => {
  const d = new StillnessDetector({ stillSeconds: 2, motionThreshold: 6, minContrast: 12 });
  assert.equal(d.update(0, 30, 0), false);        // not armed: nothing moved yet
  assert.equal(d.update(20, 30, 100), false);     // motion arms
  assert.equal(d.update(1, 30, 200), false);      // stillness starts
  assert.equal(d.update(1, 30, 1900), false);     // 1.7 s
  assert.equal(d.update(1, 30, 2300), true);      // >= 2 s -> snap
  assert.equal(d.update(1, 30, 9000), false);     // no repeat without motion
  assert.equal(d.update(20, 30, 9100), false);    // motion re-arms
  assert.equal(d.update(1, 30, 9200), false);
  assert.equal(d.update(1, 30, 11300), true);
});

test('stillness: motion resets the timer and blank scenes never snap', () => {
  const d = new StillnessDetector({ stillSeconds: 1, motionThreshold: 6, minContrast: 12 });
  d.update(20, 30, 0);
  d.update(1, 30, 100);
  d.update(15, 30, 900);                          // moved again: timer reset
  assert.equal(d.update(1, 30, 1000), false);
  assert.equal(d.update(1, 30, 1900), false);
  assert.equal(d.update(1, 30, 2100), true);
  const blank = new StillnessDetector({ stillSeconds: 1, motionThreshold: 6, minContrast: 12 });
  blank.update(20, 3, 0);
  assert.equal(blank.update(1, 3, 5000), false);  // low contrast: empty paper
});

test('stop word detection: multiple words, phrases, punctuation, no partial matches', () => {
  const w = ['stop', 'pause', 'hold on'];
  assert.equal(heardStopWord('Okay, STOP!', w), 'stop');
  assert.equal(heardStopWord('please hold on a sec', w), 'hold on');
  assert.equal(heardStopWord('pause.', w), 'pause');
  assert.equal(heardStopWord('stopwatch bus stops', w), null);
  assert.equal(heardStopWord('', w), null);
});

test('cropRect maps the on-screen square to video pixels', () => {
  // 1280x720 video on a 390x844 portrait view (object-fit: cover): scale = 844/720
  const r = cropRect(1280, 720, 390, 844, 273);
  assert.ok(Math.abs(r.side - 273 / (844 / 720)) < 1e-6);
  assert.ok(Math.abs(r.sx - (1280 - r.side) / 2) < 1e-6);
  const big = cropRect(1280, 720, 390, 844, 99999);
  assert.equal(big.side, 720);
});

test('frameDiff and stdev', () => {
  assert.equal(frameDiff([0, 0, 0], [10, 10, 10]), 10);
  assert.equal(frameDiff([1], [1, 2]), 255);
  assert.equal(stdev([5, 5, 5]), 0);
  assert.ok(stdev([0, 255]) > 100);
});

test('nearest color picks Magenta for a magenta-ish sample and parses colors.csv', () => {
  assert.equal(nearestColors([150, 60, 125], BUILTIN_COLORS, 1)[0].name, 'Magenta');
  assert.equal(nearestColors(hexToRgb('FFFFFF'), BUILTIN_COLORS, 1)[0].id, 15);
  const cols = parseColorsCsv('id,name,rgb,is_trans,num_parts\n-1,Unknown,0033B2,f,0\n0,Black,05131D,f,1\n33,Trans-Dark Blue,0020A0,t,1\n');
  assert.equal(cols.length, 2);
  assert.equal(cols[1].isTrans, true);
});

import { estimateBrickColor, nearestColorsLab, rgbToLab, labDistance, LoudnessDetector } from '../js/core.js';

test('LoudnessDetector ignores its own beep and room noise, triggers on a real sound', () => {
  const d = new LoudnessDetector({ ignoreMs: 500, baselineMs: 400, ratio: 2.5, floor: 0.03, needed: 2 });
  let fired = false;
  for (let t = 0; t < 500; t += 50) fired ||= d.update(0.5, t);          // loud beep inside ignore window
  for (let t = 500; t < 900; t += 50) fired ||= d.update(0.01, t);       // quiet room baseline
  for (let t = 900; t < 1500; t += 50) fired ||= d.update(0.012, t);     // normal noise
  assert.equal(fired, false);
  assert.equal(d.update(0.2, 1500), false);                              // one spike is not enough
  assert.equal(d.update(0.2, 1550), true);                               // sustained -> stop
});

// ---- colour estimation on simulated photos: brick on white paper under different lighting ----
function renderBrick(hex, light, size = 96) {
  const [r0, g0, b0] = hexToRgb(hex); const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4, inBrick = x > size * 0.3 && x < size * 0.7 && y > size * 0.3 && y < size * 0.7;
    let c;
    if (inBrick) {
      const shade = 1.08 - 0.28 * ((y - size * 0.3) / (size * 0.4));              // lit top, darker bottom
      const hl = (Math.hypot(x - size * 0.42, y - size * 0.38) < 5) ? 55 : 0;     // specular spot
      c = [r0 * shade + hl, g0 * shade + hl, b0 * shade + hl];
    } else {
      const shadow = (y > size * 0.7 && x > size * 0.3 && x < size * 0.8) ? 0.82 : 1; // soft shadow on paper
      c = [245 * shadow, 245 * shadow, 245 * shadow];
    }
    for (let k = 0; k < 3; k++) data[i + k] = Math.max(0, Math.min(255, c[k] * light[k]));
    data[i + 3] = 255;
  }
  return data;
}
const LIGHTS = { neutral: [1, 1, 1], dim: [0.72, 0.72, 0.72], bright: [1.0, 1.0, 1.0].map((v) => v * 1.0), warm: [1.0, 0.93, 0.8], cool: [0.85, 0.95, 1.0] };
function oldGuess(data, size) { // the previous approach: median of the centre pixels, RGB distance
  const rs = [], gs = [], bs = []; const m = Math.round(size * 0.3);
  for (let y = m; y < size - m; y++) for (let x = m; x < size - m; x++) { const i = (y * size + x) * 4; if (Math.min(data[i], data[i + 1], data[i + 2]) > 215) continue; rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]); }
  const md = (a) => a.sort((p, q) => p - q)[a.length >> 1];
  return nearestColors([md(rs), md(gs), md(bs)], BUILTIN_COLORS, 3);
}

test('colour estimation beats the old method under lighting changes (simulated photos)', () => {
  let oldTop1 = 0, newTop1 = 0, oldTop3 = 0, newTop3 = 0, n = 0; const misses = [];
  const palette = BUILTIN_COLORS.filter((c) => c.id !== 15 && !c.isTrans); // white brick on white paper is a special case, tested below
  for (const col of palette) for (const [ln, light] of Object.entries(LIGHTS)) {
    const data = renderBrick(col.hex, light); n++;
    const o = oldGuess(data, 96).map((c) => c.id);
    const est = estimateBrickColor(data, 96, 96);
    const nw = nearestColorsLab(est.rgb, BUILTIN_COLORS, 3).map((c) => c.id);
    if (o[0] === col.id) oldTop1++; if (o.includes(col.id)) oldTop3++;
    if (nw[0] === col.id) newTop1++; if (nw.includes(col.id)) newTop3++; else misses.push(`${col.name}/${ln}->${nw.join(',')}`);
  }
  console.log(`# colour accuracy over ${n} simulated photos: old top1 ${(100 * oldTop1 / n).toFixed(0)}% top3 ${(100 * oldTop3 / n).toFixed(0)}% | new top1 ${(100 * newTop1 / n).toFixed(0)}% top3 ${(100 * newTop3 / n).toFixed(0)}%`);
  console.log('# new top-3 misses: ' + misses.join(' | '));
  assert.ok(newTop1 > oldTop1, 'new top-1 should beat old');
  assert.ok(newTop3 >= oldTop3, 'new top-3 should not be worse');
  assert.ok(newTop3 / n >= 0.9, `new top-3 accuracy ${newTop3 / n}`);
});

test('white brick on white paper yields a weak White/neutral guess, not a random colour', () => {
  const est = estimateBrickColor(renderBrick('FFFFFF', LIGHTS.neutral), 96, 96);
  const top = nearestColorsLab(est.rgb, BUILTIN_COLORS, 3).map((c) => c.id);
  assert.ok(est.weak || top.includes(15), JSON.stringify({ est, top }));
  assert.ok(top.includes(15) || top.includes(71) || top.includes(7), 'expected a white/grey family guess ' + top);
});

test('fresh settings enable the loud-sound fallback by default and keep an explicit off', () => {
  assert.equal(normalizeSettings().soundStop, true);
  assert.equal(normalizeSettings({}).soundStop, true);
  assert.equal(normalizeSettings({ soundStop: false }).soundStop, false);
});

import { recolorPixels } from '../js/core.js';
function partImage(gray, size = 20) {
  const d = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 5; y < 15; y++) for (let x = 5; x < 15; x++) {
    const shade = gray * (1.15 - 0.3 * ((y - 5) / 10)), i = (y * size + x) * 4;
    d[i] = d[i + 1] = d[i + 2] = shade; d[i + 3] = 255;
  }
  return d;
}
test('recolorPixels tints the part, keeps shading and leaves the white background alone', () => {
  const d = partImage(120), target = hexToRgb('923978');
  const n = recolorPixels(d, target);
  assert.equal(n, 100);
  const px = (x, y) => [d[(y * 20 + x) * 4], d[(y * 20 + x) * 4 + 1], d[(y * 20 + x) * 4 + 2]];
  assert.deepEqual(px(1, 1), [255, 255, 255]);                         // background untouched
  const mid = px(10, 10), top = px(10, 5), bottom = px(10, 14);
  // hue is now the target's (red and blue well above green), not grey
  assert.ok(mid[0] > mid[1] + 40 && mid[2] > mid[1] + 20, 'mid ' + mid);
  assert.ok(top[0] > bottom[0] && top[1] > bottom[1], 'top lit brighter than bottom');
  assert.ok(Math.abs(mid[0] - target[0]) < 35 && Math.abs(mid[2] - target[2]) < 35, `mid ${mid} vs target ${target}`);
});
test('recolorPixels handles a part drawn in another colour and a pale/white part', () => {
  const red = new Uint8ClampedArray(20 * 20 * 4).fill(255);
  for (let y = 5; y < 15; y++) for (let x = 5; x < 15; x++) { const i = (y * 20 + x) * 4; red[i] = 200; red[i + 1] = 30; red[i + 2] = 30; red[i + 3] = 255; }
  recolorPixels(red, hexToRgb('0055BF'));
  assert.ok(red[(10 * 20 + 10) * 4 + 2] > red[(10 * 20 + 10) * 4], 'source red part became blue');
  const white = new Uint8ClampedArray(20 * 20 * 4).fill(255);
  assert.equal(recolorPixels(white, [200, 0, 0]), 0);                  // nothing to recolour
  const pale = partImage(245); for (let i = 0; i < pale.length; i += 4) if (pale[i] > 250) { pale[i] = pale[i + 1] = pale[i + 2] = 255; }
  assert.ok(recolorPixels(pale, [200, 0, 0]) >= 0);
});

import { parseBrickognizeColors, mapBrickognizeColors, normColorName } from '../js/core.js';
test('Brickognize colours: parsed from top level or first item, sorted by score', () => {
  const top = parseBrickognizeColors({ items: [], colors: [{ id: '71', name: 'Magenta', score: 0.3 }, { id: '5', name: 'Red', score: 0.6 }] });
  assert.deepEqual(top.map((c) => c.name), ['Red', 'Magenta']);
  assert.equal(parseBrickognizeColors({ items: [{ colors: [{ id: '1', name: 'White', score: 0.9 }] }] })[0].name, 'White');
  assert.deepEqual(parseBrickognizeColors({ items: [] }), []);
  assert.deepEqual(parseBrickognizeColors(null), []);
});
test('Brickognize colours map to Rebrickable ids by name, incl. grey/gray and trans, unknown kept aside', () => {
  const { matched, unmatched } = mapBrickognizeColors([
    { name: 'Magenta', score: 0.8 }, { name: 'Trans-Dark Pink', score: 0.5 }, { name: 'Light Bluish Grey', score: 0.2 },
    { name: 'Satin Trans-Purple', score: 0.1 },
  ], BUILTIN_COLORS);
  assert.deepEqual(matched.map((c) => c.id), [26, 45, 71]);
  assert.equal(matched[0].score, 0.8);
  assert.deepEqual(unmatched.map((c) => c.name), ['Satin Trans-Purple']);
  assert.equal(normColorName('Light Bluish Grey'), normColorName('Light Bluish Gray'));
});

test('re-arm "clear" mode: arm() starts the timer without motion, still needs a non-blank scene', () => {
  const d = new StillnessDetector({ stillSeconds: 1, motionThreshold: 6, minContrast: 12 });
  d.arm();
  assert.equal(d.update(0, 30, 0), false);
  assert.equal(d.update(0, 30, 1100), true);       // fires with no motion at all
  assert.equal(d.update(0, 30, 5000), false);      // and only once
  d.arm(); d.update(0, 30, 6000);
  d.update(20, 30, 6500);                          // moving resets the timer
  assert.equal(d.update(0, 30, 7000), false);
  assert.equal(d.update(0, 30, 8100), true);
  const blank = new StillnessDetector({ stillSeconds: 1, minContrast: 12 }); blank.arm();
  assert.equal(blank.update(0, 3, 5000), false);   // empty paper never snaps
});
test('settings: re-arm mode and go words are validated', () => {
  assert.equal(normalizeSettings().rearmMode, 'motion');
  assert.equal(normalizeSettings({ rearmMode: 'clear' }).rearmMode, 'clear');
  assert.equal(normalizeSettings({ rearmMode: 'weird' }).rearmMode, 'motion');
  assert.deepEqual(normalizeSettings({ goWords: [' Go ', '', 'PASS', 'next one'] }).goWords, ['go', 'pass', 'next one']);
  assert.equal(normalizeSettings().voiceAdd, false);
});

import { REBRICKABLE_COLORS } from '../js/colors-data.js';
test('bundled Rebrickable list: complete, valid, and BrickLink name aliases resolve to the right ids', () => {
  assert.ok(REBRICKABLE_COLORS.length > 250);
  assert.ok(REBRICKABLE_COLORS.every((c) => Number.isInteger(c.id) && c.id >= 0 && /^[0-9A-F]{6}$/.test(c.hex) && c.name));
  assert.equal(new Set(REBRICKABLE_COLORS.map((c) => c.id)).size, REBRICKABLE_COLORS.length);
  const ids = (names) => mapBrickognizeColors(names.map((name) => ({ name, score: 0.5 })), REBRICKABLE_COLORS).matched.map((c) => c.id);
  assert.deepEqual(ids(['Trans-Black']), [40]);                 // BrickLink Trans-Black = Rebrickable 40 Trans-Brown, not 1095
  assert.deepEqual(ids(['Magenta', 'Trans-Dark Pink', 'Light Bluish Grey']), [26, 45, 71]);
  assert.equal(ids(['Medium Dark Flesh'])[0], REBRICKABLE_COLORS.find((c) => c.name === 'Medium Nougat').id);
  for (const c of BUILTIN_COLORS) {                              // the short fallback list agrees with Rebrickable
    const r = REBRICKABLE_COLORS.find((x) => x.id === c.id);
    assert.ok(r && r.name === c.name && r.hex === c.hex, `built-in ${c.id} ${c.name}`);
  }
});

import { changeItemColor, stopInterval, intervalStats, formatDuration, perMinute } from '../js/core.js';
test('timer intervals: stop, accidental taps dropped, last + global rate', () => {
  assert.equal(stopInterval(null, 5), null);
  assert.equal(stopInterval({ start: 0, parts: 0 }, 3000), null);                 // accidental start/stop
  assert.deepEqual(stopInterval({ id: 'a', start: 0, parts: 2 }, 3000), { id: 'a', start: 0, end: 3000, parts: 2 });  // short but has parts: kept
  const ivs = [
    { id: '1', start: 0, end: 10 * 60000, parts: 100 },                             // 10/min for 10 min
    { id: '2', start: 20 * 60000, end: 22 * 60000, parts: 60 },                     // 30/min for 2 min (newest)
  ];
  const s = intervalStats(ivs, null, 0);
  assert.equal(s.last.id, '2'); assert.equal(s.last.rate, 30);
  assert.equal(s.global.parts, 160); assert.equal(s.global.ms, 12 * 60000);
  assert.ok(Math.abs(s.global.rate - 160 / 12) < 1e-9);                            // weighted by time, not mean of rates (20)
  assert.deepEqual(s.list.map((i) => i.id), ['2', '1']);
  const r = intervalStats(ivs, { start: 100000, parts: 5 }, 160000);
  assert.equal(r.running.ms, 60000); assert.equal(r.running.rate, 5);
  assert.equal(intervalStats([], null, 0).global.rate, null);
  assert.equal(formatDuration(65000), '1:05'); assert.equal(formatDuration(3723000), '1:02:03'); assert.equal(perMinute(3, 0), null);
});
test('changeItemColor moves all or some, merges, keeps details', () => {
  const c = { '3023|4': { part: '3023', colorId: 4, qty: 5, name: 'Plate 1 x 2', category: 'Plates' }, '3023|15': { part: '3023', colorId: 15, qty: 2 } };
  let n = changeItemColor(c, '3023|4', 15);
  assert.equal(n['3023|4'], undefined); assert.equal(n['3023|15'].qty, 7); assert.equal(n['3023|15'].name, 'Plate 1 x 2');
  assert.equal(c['3023|4'].qty, 5, 'original untouched');
  n = changeItemColor(c, '3023|4', 26, 2);
  assert.equal(n['3023|4'].qty, 3); assert.equal(n['3023|26'].qty, 2); assert.equal(n['3023|26'].category, 'Plates');
  assert.equal(changeItemColor(c, '3023|4', 4), c);
  assert.equal(changeItemColor(c, 'nope', 1), c);
  assert.equal(changeItemColor(c, '3023|4', 26, 99)['3023|26'].qty, 5);  // capped at what you have
});
