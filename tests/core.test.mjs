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
