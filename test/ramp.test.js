import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseColor, deltaE } from '../src/core/color.js';
import {
  STOPS, DIALS, buildRamp, fitRamp, lightnessTargets, chromaMultipliers, locateStop,
} from '../src/core/ramp.js';

const fixture = fs.readFileSync(fileURLToPath(new URL('./fixture-portfolio.css', import.meta.url)), 'utf8');
function portfolioRamp(name) {
  const re = new RegExp(`--color-${name}-(\\d+):\\s*(#[0-9a-f]{6})\\b`, 'gi');
  return [...fixture.matchAll(re)]
    .map((m) => ({ stop: +m[1], hex: m[2].toLowerCase(), ...parseColor(m[2]) }))
    .sort((a, b) => a.stop - b.stop);
}

test('buildRamp: default 11 stops', () => {
  const r = buildRamp({ name: 'blue', L: 0.6, C: 0.15, H: 255 });
  assert.equal(r.stops.length, 11);
  assert.deepEqual(r.stops.map((s) => s.stop), STOPS);
  const a = r.stops[r.anchorIdx];
  assert.ok(a.isAnchor);
  assert.equal(r.stops.filter((s) => s.isAnchor).length, 1);
  for (const s of r.stops) {
    assert.match(s.hex, /^#[0-9a-f]{6}$/);
    assert.equal(s.css, s.hex);
    for (const k of ['L', 'C', 'H', 'requestedC', 'onWhite', 'onBlack']) assert.equal(typeof s[k], 'number', k);
    assert.equal(typeof s.clipped, 'boolean');
  }
  // anchor keeps exact L; lightness decreases monotonically
  assert.ok(Math.abs(a.L - 0.6) < 1e-9);
  for (let i = 1; i < 11; i++) assert.ok(r.stops[i].L < r.stops[i - 1].L);
  near(r.stops[0].L, 0.97); near(r.stops[10].L, 0.07);
});

test('buildRamp: 9 stops (100..900) and 12 stops (1..12)', () => {
  const nine = [100, 200, 300, 400, 500, 600, 700, 800, 900];
  const r = buildRamp({ name: 'x', stops: nine, L: 0.55, C: 0.14, H: 25, anchorIdx: 4, lMax: 0.95, lMin: 0.15 });
  assert.equal(r.stops.length, 9);
  assert.deepEqual(r.stops.map((s) => s.stop), nine);
  assert.equal(r.anchorStop, 500);
  near(r.stops[0].L, 0.95); near(r.stops[8].L, 0.15); near(r.stops[4].L, 0.55);
  for (let i = 1; i < 9; i++) assert.ok(r.stops[i].L < r.stops[i - 1].L);
  // with a symmetric bell centred on the anchor, the anchor is the most vivid
  const r2 = buildRamp({ stops: nine, L: 0.55, C: 0.1, H: 25, anchorIdx: 4, chromaPeak: 0.5, chromaCurve: 1, preserve: false, lMax: 0.95, lMin: 0.15 });
  const Cs = r2.stops.map((s) => s.requestedC);
  assert.equal(Cs.indexOf(Math.max(...Cs)), 4);
  near(Cs[0], Cs[8], 1e-12);

  const twelve = Array.from({ length: 12 }, (_, i) => i + 1);
  const r3 = buildRamp({ stops: twelve, L: 0.6, C: 0.1, H: 140 });
  assert.equal(r3.stops.length, 12);
  assert.ok(twelve.includes(r3.anchorStop));
  assert.equal(locateStop(0.97, 0.97, 0.07, twelve).index, 0);
  assert.equal(locateStop(0.07, 0.97, 0.07, twelve).index, 11);
  assert.equal(lightnessTargets({ lMax: 1, lMin: 0, stops: twelve }).length, 12);
  assert.equal(chromaMultipliers(0.5, 1, twelve).length, 12);
});

test('buildRamp: tiny ramps do not produce NaN', () => {
  for (const stops of [[500], [100, 900], [1, 2, 3]]) {
    const r = buildRamp({ stops, L: 0.5, C: 0.1, H: 200 });
    for (const s of r.stops) assert.ok(Number.isFinite(s.L) && /^#[0-9a-f]{6}$/.test(s.hex), JSON.stringify(stops));
  }
});

test('buildRamp: clipped flag for out-of-gamut requests', () => {
  const r = buildRamp({ L: 0.6, C: 0.37, H: 145 });
  assert.ok(r.stops.some((s) => s.clipped));
  for (const s of r.stops.filter((s) => s.clipped)) assert.ok(s.C < s.requestedC);
});

test('DIALS shape', () => {
  assert.deepEqual(DIALS.map((d) => d.key), ['H', 'C', 'lMax', 'lMin', 'chromaPeak', 'chromaCurve', 'hueShift']);
  for (const d of DIALS) {
    assert.ok(d.label.split(' ').length <= 3, d.label);
    assert.ok(d.min < d.max && d.step > 0);
  }
});

for (const name of ['blue', 'neutral', 'red']) {
  test(`fitRamp reproduces portfolio ${name}`, () => {
    const cols = portfolioRamp(name);
    assert.equal(cols.length, 11);

    fitRamp(cols); // warm-up (JIT)
    const t0 = performance.now();
    const { params, error } = fitRamp(cols);
    const ms = performance.now() - t0;
    const t1 = performance.now();
    const grid = fitRamp(cols, { polish: false });
    const gridMs = performance.now() - t1;

    const built = buildRamp(params).stops;
    const dEs = built.map((s, i) => deltaE(s, cols[i]));
    const mean = dEs.reduce((a, b) => a + b, 0) / dEs.length;
    const max = Math.max(...dEs);
    const hexMatches = built.filter((s, i) => s.hex === cols[i].hex).length;

    console.log(`  ${name.padEnd(8)} meanΔE=${error.toFixed(4)} maxΔE=${max.toFixed(4)} ` +
      `(grid only ${grid.error.toFixed(4)}) exact-hex ${hexMatches}/11 ` +
      `fit ${ms.toFixed(1)}ms (grid-only ${gridMs.toFixed(1)}ms) ` +
      `params ${JSON.stringify({ ...params, stops: undefined, L: +params.L.toFixed(4), C: +params.C.toFixed(4), H: +params.H.toFixed(2) })}`);

    assert.deepEqual(params.stops, STOPS);
    assert.equal(params.preserve, true);
    assert.equal(params.gamutFit, 1);
    assert.ok(!('name' in params));
    near(error, mean, 1e-9);
    assert.ok(error < 0.03, `mean ΔE ${error}`);
    assert.ok(max < 0.03, `max ΔE ${max}`);
    assert.ok(grid.error < 0.03, `grid ΔE ${grid.error}`);
    assert.ok(error <= grid.error + 1e-9);
    // anchor is reproduced exactly
    assert.equal(built[params.anchorIdx].hex, cols[params.anchorIdx].hex);
    // stays within dial ranges
    for (const d of DIALS) assert.ok(params[d.key] >= d.min && params[d.key] <= d.max, d.key);
    assert.ok(ms < 150, `fit took ${ms}ms`);
  });
}

test('fitRamp on a 9-stop ramp built by buildRamp recovers it', () => {
  const nine = [100, 200, 300, 400, 500, 600, 700, 800, 900];
  const src = buildRamp({ stops: nine, L: 0.6, C: 0.12, H: 150, anchorIdx: 4, lMax: 0.95, lMin: 0.15, chromaCurve: 0.6, chromaPeak: 0.5, hueShift: 10 });
  const { params, error } = fitRamp(src.stops.map((s) => ({ stop: s.stop, L: s.L, C: s.C, H: s.H })));
  assert.deepEqual(params.stops, nine);
  assert.ok(error < 0.003, `ΔE ${error}`);
});

test('fitRamp handles a pure gray ramp', () => {
  const hexes = ['#fafafa', '#e5e5e5', '#d4d4d4', '#a3a3a3', '#737373', '#525252', '#404040', '#262626', '#171717'];
  const { params, error } = fitRamp(hexes.map((hex, i) => ({ stop: (i + 1) * 100, hex })));
  assert.ok(Number.isFinite(params.H));
  assert.ok(error < 0.03, `ΔE ${error}`);
});

function near(a, b, eps = 1e-6) { assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`); }
