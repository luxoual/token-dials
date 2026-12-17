import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fitRamp, buildRamp, STOPS } from '../src/core/ramp.js';
import { parseColor } from '../src/core/color.js';

const css = fs.readFileSync(new URL('./fixture-portfolio.css', import.meta.url), 'utf8');
const ramp = (name) => [...css.matchAll(new RegExp(`--color-${name}-(\\d+):\\s*(#[0-9a-f]{6})`, 'gi'))]
  .map((m) => ({ stop: +m[1], hex: m[2], ...parseColor(m[2]) }));

for (const name of ['neutral', 'blue', 'red']) {
  test(`partial ${name} ramp completes onto the full scale`, () => {
    const full = ramp(name);
    // What Tailwind v4 might emit: a subset of steps.
    const keep = [100, 200, 300, 500, 700, 800, 900];
    const part = full.filter((c) => keep.includes(c.stop));
    const { params, error } = fitRamp(part, { scale: STOPS });
    assert.deepEqual(params.stops, STOPS);
    const built = buildRamp(params).stops;
    assert.equal(built.length, 11);
    // Present steps stay close; missing ones land near the real values.
    let missErr = 0;
    for (const c of full) {
      const b = built[STOPS.indexOf(c.stop)];
      if (!keep.includes(c.stop)) missErr += Math.hypot(b.L - c.L, b.C - c.C);
    }
    console.log(name, 'present ΔE', error.toFixed(4), 'missing avg', (missErr / 4).toFixed(4));
    assert.ok(error < 0.02);
    assert.ok(missErr / 4 < 0.06);
  });
}
