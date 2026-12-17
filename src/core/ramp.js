/* ------------------------------------------------------------------
   ramp.js — ramp construction (ported from the OKLCH playground) +
   fitRamp(), which reverse-engineers dial settings from an existing ramp.

   Generalised: every function takes an optional `stops` array so ramps can
   have any number of steps with any labels (50..950, 100..900, 1..12, ...).
------------------------------------------------------------------ */
import {
  clamp, mod360, gamutMap, maxChroma, rgbToHex, contrast, oklchToOklab, parseColor,
} from './color.js';

export const STOPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];

const lastOf = (stops) => Math.max(0, (stops?.length ?? STOPS.length) - 1);
const tOf = (i, last) => (last > 0 ? i / last : 0.5);

/**
 * Lightness targets for every stop.
 * The base scale is linear in OKLab L (which is what makes a ramp read as
 * evenly stepped). When `preserve` is on the curve is bent into two linear
 * segments so the anchored stop keeps the input colour's exact L.
 */
export function lightnessTargets({ lMax, lMin, anchorIdx, anchorL, preserve, stops = STOPS }) {
  const LAST = lastOf(stops);
  const out = [];
  for (let i = 0; i <= LAST; i++) out.push(lMax + (lMin - lMax) * tOf(i, LAST));
  if (!preserve || anchorIdx == null) return out;

  const k = clamp(anchorIdx, 0, LAST);
  const La = clamp(anchorL, 0, 1);
  for (let i = 0; i <= LAST; i++) {
    if (i < k) out[i] = lMax + (La - lMax) * (i / k);
    else if (i > k) out[i] = La + (lMin - La) * ((i - k) / (LAST - k));
    else out[i] = La;
  }
  return out;
}

/**
 * Chroma shape across the ramp: a gaussian bell peaking at `peakT`, blended
 * toward flat by `curve` (0 = constant chroma, 1 = full bell).
 */
export const BELL_SIGMA = 0.38;
export function chromaMultipliers(peakT, curve, stops = STOPS) {
  const LAST = lastOf(stops);
  return stops.map((_, i) => {
    const t = tOf(i, LAST);
    const bell = Math.exp(-Math.pow(t - peakT, 2) / (2 * BELL_SIGMA * BELL_SIGMA));
    return 1 + curve * (bell - 1);
  });
}

/** Which stop would a given lightness naturally land on? */
export function locateStop(L, lMax, lMin, stops = STOPS) {
  const base = lightnessTargets({ lMax, lMin, preserve: false, stops });
  let best = 0, bestD = Infinity;
  base.forEach((v, i) => {
    const d = Math.abs(v - L);
    if (d < bestD) { bestD = d; best = i; }
  });
  return { index: best, stop: stops[best], delta: L - base[best] };
}

/**
 * Build a full ramp.
 * cfg: { name, stops, L, C, H, anchorIdx, lMax, lMin, preserve, chromaCurve,
 *        chromaPeak, hueShift, gamutFit }
 */
export function buildRamp(cfg) {
  const {
    name = 'color', stops: stopLabels = STOPS, L, C, H,
    anchorIdx, lMax = 0.97, lMin = 0.07,
    preserve = true, chromaCurve = 0.55, chromaPeak = 0.5, hueShift = 0,
    gamutFit = 1,
  } = cfg;
  const LAST = lastOf(stopLabels);

  const k = clamp(anchorIdx ?? locateStop(L, lMax, lMin, stopLabels).index, 0, LAST);
  const Ls = lightnessTargets({ lMax, lMin, anchorIdx: k, anchorL: L, preserve, stops: stopLabels });
  const mults = chromaMultipliers(chromaPeak, chromaCurve, stopLabels);
  const norm = mults[k] || 1;

  const stops = stopLabels.map((stop, i) => {
    const t = tOf(i, LAST);
    const targetL = Ls[i];
    const targetH = mod360(H + hueShift * (t - tOf(k, LAST)));
    const requestedC = Math.max(0, (C * mults[i]) / norm);
    let targetC = requestedC;
    // Optional safety margin: keep stops off the sRGB hull, where hue drifts.
    if (gamutFit < 1) targetC = Math.min(targetC, maxChroma(targetL, targetH) * gamutFit);
    const cappedByFit = targetC < requestedC - 1e-6;

    const mapped = gamutMap(targetL, targetC, targetH);
    const rgb = mapped.rgb;
    const hex = rgbToHex(rgb);
    return {
      stop,
      token: `${name}-${stop}`,
      L: mapped.L,
      C: mapped.C,
      H: targetH,
      requestedC,
      clipped: mapped.clipped || cappedByFit,
      rgb,
      hex,
      css: hex,
      isAnchor: i === k,
      onWhite: contrast(rgb, { r: 1, g: 1, b: 1 }),
      onBlack: contrast(rgb, { r: 0, g: 0, b: 0 }),
    };
  });

  return {
    name, anchorIdx: k, anchorStop: stopLabels[k], stops,
    config: { ...cfg, stops: stopLabels, anchorIdx: k },
  };
}

/* ------------------------------------------------------------------
   fitRamp — reverse-engineer dial settings from an existing ramp so the
   first touch of a dial barely moves anything.

   colors: [{stop, L, C, H}] (or {stop, hex}/{stop, value}) light → dark.
   Returns { params, error } where error = mean ΔE (OKLab distance) between
   buildRamp(params) and the input.

   anchor = most vivid stop (ties → nearest the middle); preserve = true so
   the anchor is reproduced exactly. H = anchor hue (C-weighted mean hue for
   near-grays). lMax/lMin start at the first/last L. Then a grid search over
   chromaCurve × chromaPeak × hueShift (the spec grid), followed by a small
   coordinate-descent polish of chromaCurve / hueShift / lMax / lMin within
   their dial ranges (pass { polish:false } for the plain grid result).

   Speed: during the search we skip gamutMap and instead clip chroma against
   maxChroma(L, H), cached per (stop, hue). This is exactly what gamutMap does
   (hold L and H, reduce C), so search scores match the real output.
------------------------------------------------------------------ */
const GRAY_C = 0.02;

function normaliseInput(colors) {
  return colors.map((c, i) => {
    let lch = c;
    if (c == null || typeof c !== 'object' || !Number.isFinite(c.L)) {
      const src = typeof c === 'string' ? c : (c?.hex ?? c?.value ?? c?.css);
      lch = parseColor(src);
      if (!lch) throw new Error(`fitRamp: cannot parse colour at index ${i}`);
    }
    return { stop: c?.stop ?? i, L: lch.L, C: lch.C, H: lch.H || 0 };
  });
}

function weightedMeanHue(cols) {
  let x = 0, y = 0;
  for (const c of cols) {
    const r = (c.H * Math.PI) / 180;
    x += c.C * Math.cos(r);
    y += c.C * Math.sin(r);
  }
  if (Math.abs(x) < 1e-9 && Math.abs(y) < 1e-9) return 0;
  return mod360((Math.atan2(y, x) * 180) / Math.PI);
}

export function fitRamp(colors, { polish = true, scale } = {}) {
  const input = normaliseInput(colors);
  const n = input.length;
  if (!n) throw new Error('fitRamp: no colours');
  const observed = input.map((c) => c.stop);
  const LAST = n - 1;
  // `scale`: the full step list this ramp belongs to (e.g. STOPS) when only some
  // steps are present on the page (Tailwind v4 drops unused vars). Positions
  // are then measured on the full scale and params describe the whole ramp.
  let stops = observed;
  if (Array.isArray(scale) && scale.length > n && observed.every((s) => scale.includes(s))) stops = scale.slice();
  const pos = observed.map((s) => stops.indexOf(s));
  const FL = stops.length - 1;
  const target = input.map((c) => oklchToOklab(c.L, c.C, c.H));

  // Anchor: most vivid stop, ties (within a hair) → nearest the middle.
  let k = 0;
  for (let i = 1; i < n; i++) {
    const d = input[i].C - input[k].C;
    if (d > 1e-4 || (Math.abs(d) <= 1e-4 && Math.abs(i - LAST / 2) < Math.abs(k - LAST / 2))) k = i;
  }
  const anchor = input[k];
  const H = anchor.C < GRAY_C ? weightedMeanHue(input) : anchor.H;
  const L = anchor.L;
  const C = anchor.C;
  const kf = pos[k];
  const tk = tOf(kf, FL);

  // Cache of per-stop maxChroma keyed by L-target and hue (rounded).
  const mcCache = new Map();
  const maxC = (Lt, Ht) => {
    if (Lt <= 0 || Lt >= 1) return 0;
    const key = `${Lt.toFixed(5)}|${Ht.toFixed(3)}`;
    let v = mcCache.get(key);
    if (v === undefined) { v = maxChroma(Lt, Ht); mcCache.set(key, v); }
    return v;
  };

  // Fast error for a candidate (no gamutMap / hex / contrast).
  const errorOf = (p) => {
    const Ls = lightnessTargets({ lMax: p.lMax, lMin: p.lMin, anchorIdx: kf, anchorL: L, preserve: true, stops });
    const mults = chromaMultipliers(p.chromaPeak, p.chromaCurve, stops);
    const norm = mults[kf] || 1;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const j = pos[i];
      const Lt = clamp(Ls[j], 0, 1);
      const Ht = mod360(H + p.hueShift * (tOf(j, FL) - tk));
      let Ct = Math.max(0, (C * mults[j]) / norm);
      const mc = maxC(Lt, Ht);
      if (Ct > mc) Ct = mc;
      const rad = (Ht * Math.PI) / 180;
      const dL = Lt - target[i].L;
      const da = Ct * Math.cos(rad) - target[i].a;
      const db = Ct * Math.sin(rad) - target[i].b;
      sum += Math.sqrt(dL * dL + da * da + db * db);
    }
    return sum / n;
  };

  // Endpoints: read them off the ramp when present, otherwise extrapolate a
  // straight line through the steps we do have.
  let lineL = null;
  if (pos[0] !== 0 || pos[LAST] !== FL) {
    let st = 0, sl = 0, stt = 0, stl = 0;
    for (let i = 0; i < n; i++) { const t = tOf(pos[i], FL); st += t; sl += input[i].L; stt += t * t; stl += t * input[i].L; }
    const den = n * stt - st * st;
    const m = den ? (n * stl - st * sl) / den : 0, b0 = (sl - m * st) / n;
    lineL = (t) => b0 + m * t;
  }
  const base = {
    lMax: pos[0] === 0 ? input[0].L : lineL(0),
    lMin: pos[LAST] === FL ? input[LAST].L : lineL(1),
  };
  const slackMax = pos[0] === 0 ? 0.01 : 0.05;
  const slackMin = pos[LAST] === FL ? 0.01 : 0.05;
  // lMax/lMin must stay inside their dial ranges.
  base.lMax = clamp(base.lMax, 0.5, 1);
  base.lMin = clamp(base.lMin, 0, 0.5);

  // 1) Spec grid search.
  let best = null, bestE = Infinity;
  for (let ci = 0; ci <= 20; ci++) {
    const chromaCurve = ci * 0.05;
    for (let pi = 0; pi <= 10; pi++) {
      const chromaPeak = pi / 10;
      // With a flat curve, peak position is irrelevant: evaluate once.
      if (ci === 0 && pi > 0) continue;
      for (let hs = -30; hs <= 30; hs += 2) {
        const p = { ...base, chromaCurve, chromaPeak, hueShift: hs };
        const e = errorOf(p);
        if (e < bestE) { bestE = e; best = p; }
      }
    }
  }

  // 2) Coordinate-descent polish (continuous; keeps dial ranges).
  const ranges = {
    chromaCurve: [0, 1, 0.025],
    hueShift: [-60, 60, 1],
    // Endpoints are what people see first: only let them drift ±0.01 off the
    // real lightest/darkest step, and never all the way to pure white/black.
    lMax: [Math.max(0.5, base.lMax - slackMax), Math.min(0.995, base.lMax + slackMax), 0.005],
    lMin: [Math.max(0.005, base.lMin - slackMin), Math.min(0.5, base.lMin + slackMin), 0.005],
  };
  for (let round = 0; polish && round < 6; round++) {
    let improved = false;
    for (const key of Object.keys(ranges)) {
      const [lo, hi, step0] = ranges[key];
      for (let step = step0; step >= step0 / 16; step /= 2) {
        for (const dir of [-1, 1]) {
          for (;;) {
            const v = clamp(best[key] + dir * step, lo, hi);
            if (v === best[key]) break;
            const p = { ...best, [key]: v };
            const e = errorOf(p);
            if (e < bestE - 1e-9) { bestE = e; best = p; improved = true; } else break;
          }
        }
      }
    }
    // Peak is a 0.1-step dial: re-check neighbours.
    for (const d of [-0.1, 0.1]) {
      const v = Math.round(clamp(best.chromaPeak + d, 0, 1) * 10) / 10;
      const p = { ...best, chromaPeak: v };
      const e = errorOf(p);
      if (e < bestE - 1e-9) { bestE = e; best = p; improved = true; }
    }
    if (!improved) break;
  }

  const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
  const params = {
    stops: stops.slice(),
    L, C, H,
    anchorIdx: kf,
    lMax: round(best.lMax, 4),
    lMin: round(best.lMin, 4),
    preserve: true,
    chromaCurve: round(best.chromaCurve, 4),
    chromaPeak: best.chromaPeak,
    hueShift: round(best.hueShift, 2),
    gamutFit: 1,
  };

  // Report the true error of the final params through the real pipeline.
  const built = buildRamp(params).stops;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const b = built[pos[i]]; const a = oklchToOklab(b.L, b.C, b.H);
    sum += Math.hypot(a.L - target[i].L, a.a - target[i].a, a.b - target[i].b);
  }
  return { params, error: sum / n };
}

/* ------------------------------------------------------------------
   Dials: plain-language controls mapped to buildRamp params.
------------------------------------------------------------------ */
export const DIALS = [
  { key: 'H',           label: 'Hue',            min: 0,   max: 360,  step: 1,     tip: 'Angle on the color wheel. Red ≈ 25°, green ≈ 145°, blue ≈ 260°.' },
  { key: 'C',           label: 'Chroma',         min: 0,   max: 0.37, step: 0.001, tip: 'How colorful. 0 is gray. Like saturation, but even across hues.' },
  { key: 'lMax',        label: 'Max lightness',  min: 0.5, max: 1,    step: 0.005, tip: 'OKLCH L of the lightest step. 100% is white.' },
  { key: 'lMin',        label: 'Min lightness',  min: 0,   max: 0.5,  step: 0.005, tip: 'OKLCH L of the darkest step. 0% is black.' },
  { key: 'chromaPeak',  label: 'Chroma peak',    min: 0,   max: 1,    step: 0.1,   tip: 'The step with the most chroma. The rest taper away from it.', format: 'stop' },
  { key: 'chromaCurve', label: 'Chroma falloff', min: 0,   max: 1,    step: 0.01,  tip: '0 keeps chroma flat across steps. 1 fades the ends toward gray.' },
  { key: 'hueShift',    label: 'Hue shift',      min: -60, max: 60,   step: 1,     tip: 'Rotates hue from light to dark. Warmer darks often feel richer.' },
];
