import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseColor, toCss, rgbToOklch, oklchToRgbRaw, rgbToHex, hexToRgb, gamutMap,
  maxChroma, contrast, luminance, clamp, mod360, deltaE,
} from '../src/core/color.js';

const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} ${a} vs ${b}`);

test('hex -> oklch -> hex round-trips', () => {
  const hexes = ['#000000', '#ffffff', '#376fc0', '#fee9e6', '#0a0b0e', '#98bafc', '#b74441', '#00ff00', '#ff00ff', '#808080'];
  for (const hex of hexes) {
    const lch = parseColor(hex);
    assert.equal(toCss(lch), hex);
    const rgb = oklchToRgbRaw(lch.L, lch.C, lch.H);
    assert.equal(rgbToHex(rgb), hex);
  }
});

test('oklch -> hex -> oklch is close for in-gamut colours', () => {
  for (const [L, C, H] of [[0.62, 0.15, 255], [0.8, 0.05, 30], [0.4, 0.1, 140], [0.95, 0.02, 90]]) {
    const back = parseColor(toCss({ L, C, H }));
    assert.ok(deltaE({ L, C, H }, back) < 0.005, `${L} ${C} ${H}`);
  }
});

test('known values', () => {
  const w = parseColor('#ffffff');
  near(w.L, 1, 1e-4); near(w.C, 0, 1e-4);
  const k = parseColor('#000');
  near(k.L, 0, 1e-6);
  near(contrast(hexToRgb('#000'), hexToRgb('#fff')), 21, 1e-9);
  near(luminance(hexToRgb('#fff')), 1, 1e-9);
  assert.equal(clamp(5, 0, 1), 1);
  assert.equal(mod360(-30), 330);
});

test('parseColor accepts the common CSS forms', () => {
  const ref = parseColor('#376fc0');
  const same = [
    '#376FC0', '#376fc0ff', '#376fc080',
    'rgb(55, 111, 192)', 'rgb(55 111 192)', 'rgba(55,111,192,0.5)', 'rgb(55 111 192 / 50%)',
    'color(srgb 0.21569 0.43529 0.75294)', 'color(srgb 0.21569 0.43529 0.75294 / 0.4)',
    toCss(ref, 'oklch'),
  ];
  for (const s of same) assert.ok(deltaE(parseColor(s), ref) < 0.002, s);

  // short hex
  assert.ok(deltaE(parseColor('#36c'), parseColor('#3366cc')) < 1e-9);
  assert.ok(deltaE(parseColor('#36cf'), parseColor('#3366cc')) < 1e-9);

  // oklch with % and deg
  const o = parseColor('oklch(62% 0.15 255.3deg)');
  near(o.L, 0.62, 1e-9); near(o.C, 0.15, 1e-9); near(o.H, 255.3, 1e-9);
  const p = parseColor('oklch(50% 50% 120 / 0.5)');
  near(p.L, 0.5, 1e-9); near(p.C, 0.2, 1e-9);

  // hsl, comma and space
  const red = parseColor('#ff0000');
  assert.ok(deltaE(parseColor('hsl(0, 100%, 50%)'), red) < 1e-6);
  assert.ok(deltaE(parseColor('hsl(0deg 100% 50%)'), red) < 1e-6);
  assert.ok(deltaE(parseColor('hsla(360, 100%, 50%, .3)'), red) < 1e-6);

  // rejects junk (and doesn't mistake numbers for hex)
  for (const s of ['', null, undefined, 'nope', '100', '12px', 'var(--x)', '#12', '#12345']) {
    assert.equal(parseColor(s), null, String(s));
  }
});

test('named colours: no crash without a DOM', () => {
  assert.equal(typeof document, 'undefined');
  assert.equal(parseColor('rebeccapurple'), null);
});

test('toCss formats', () => {
  assert.equal(toCss({ L: 0.62, C: 0.15, H: 255.3 }, 'oklch'), 'oklch(0.62 0.15 255.3)');
  assert.equal(toCss({ L: 0.123456, C: 0.054321, H: 12.345 }, 'oklch'), 'oklch(0.1235 0.0543 12.3)');
  assert.match(toCss({ L: 0.62, C: 0.15, H: 255.3 }), /^#[0-9a-f]{6}$/);
  // out-of-gamut is gamut-mapped for hex
  assert.match(toCss({ L: 0.7, C: 0.4, H: 145 }), /^#[0-9a-f]{6}$/);
});

test('gamutMap / maxChroma agree', () => {
  const L = 0.7, H = 145;
  const mc = maxChroma(L, H);
  const g = gamutMap(L, 0.4, H);
  assert.ok(g.clipped);
  near(g.C, mc, 1e-6);
  assert.equal(gamutMap(L, mc * 0.5, H).clipped, false);
  // rgbToOklch sanity
  const lch = rgbToOklch(1, 1, 1);
  near(lch.L, 1, 1e-4);
});
