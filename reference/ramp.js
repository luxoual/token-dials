/* ------------------------------------------------------------------
   ramp.js — ramp construction + semantic-hue derivation.
------------------------------------------------------------------ */

const STOPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const LAST = STOPS.length - 1; // 10

/**
 * Lightness targets for every stop.
 * The base scale is linear in OKLab L (which is what makes a ramp read as
 * evenly stepped). When `preserve` is on the curve is bent into two linear
 * segments so the anchored stop keeps the input colour's exact L.
 */
function lightnessTargets({ lMax, lMin, anchorIdx, anchorL, preserve }) {
  const out = [];
  for (let i = 0; i <= LAST; i++) out.push(lMax + (lMin - lMax) * (i / LAST));
  if (!preserve || anchorIdx == null) return out;

  const k = anchorIdx;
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
const BELL_SIGMA = 0.38;
function chromaMultipliers(peakT, curve) {
  return STOPS.map((_, i) => {
    const t = i / LAST;
    const bell = Math.exp(-Math.pow(t - peakT, 2) / (2 * BELL_SIGMA * BELL_SIGMA));
    return 1 + curve * (bell - 1);
  });
}

/** Which stop would a given lightness naturally land on? */
function locateStop(L, lMax, lMin) {
  const base = lightnessTargets({ lMax, lMin, preserve: false });
  let best = 0, bestD = Infinity;
  base.forEach((v, i) => {
    const d = Math.abs(v - L);
    if (d < bestD) { bestD = d; best = i; }
  });
  return { index: best, stop: STOPS[best], delta: L - base[best] };
}

/**
 * Build a full ramp.
 * cfg: { name, L, C, H, anchorIdx, lMax, lMin, preserve, chromaCurve,
 *        chromaPeak, hueShift }
 */
function buildRamp(cfg) {
  const {
    name = 'color', L, C, H,
    anchorIdx, lMax = 0.97, lMin = 0.07,
    preserve = true, chromaCurve = 0.55, chromaPeak = 0.5, hueShift = 0,
    gamutFit = 1,
  } = cfg;

  const k = clamp(anchorIdx ?? locateStop(L, lMax, lMin).index, 0, LAST);
  const Ls = lightnessTargets({ lMax, lMin, anchorIdx: k, anchorL: L, preserve });
  const mults = chromaMultipliers(chromaPeak, chromaCurve);
  const norm = mults[k] || 1;

  const stops = STOPS.map((stop, i) => {
    const t = i / LAST;
    const targetL = Ls[i];
    const targetH = mod360(H + hueShift * (t - k / LAST));
    const requestedC = Math.max(0, (C * mults[i]) / norm);
    let targetC = requestedC;
    // Optional safety margin: keep stops off the sRGB hull, where hue drifts.
    if (gamutFit < 1) targetC = Math.min(targetC, maxChroma(targetL, targetH) * gamutFit);
    const cappedByFit = targetC < requestedC - 1e-6;

    const mapped = gamutMap(targetL, targetC, targetH);
    const rgb = mapped.rgb;
    return {
      stop,
      token: `${name}-${stop}`,
      L: mapped.L,
      C: mapped.C,
      H: targetH,
      requestedC,
      clipped: mapped.clipped || cappedByFit,
      rgb,
      hex: rgbToHex(rgb),
      isAnchor: i === k,
      onWhite: contrast(rgb, { r: 1, g: 1, b: 1 }),
      onBlack: contrast(rgb, { r: 0, g: 0, b: 0 }),
    };
  });

  return { name, anchorIdx: k, anchorStop: STOPS[k], stops, config: { ...cfg, anchorIdx: k } };
}

/* ------------------------------------------------------------------
   Semantic ramps.

   Method: keep the base ramp's lightness curve and chroma *shape*, swap in
   the semantic hue, and re-scale chroma to a per-hue peak target.

   Peak chroma targets are hue-dependent because sRGB simply holds more
   chroma at some hues than others (yellow/green run out of gamut at mid
   lightness far sooner than red or blue). The dark-theme targets are
   ~25-30% lower: highly chromatic colours on a dark ground cause halation
   (the glow/vibration effect), which is why dark palettes across Material 3,
   Radix and the Apple/IBM dark guidance all desaturate rather than reuse the
   light-theme values. Dark theme also lifts the darkest end of the ramp,
   since a near-black step disappears against a near-black surface.
------------------------------------------------------------------ */
const SEMANTIC_PRESETS = {
  light: {
    lMax: 0.97, lMin: 0.07,
    hues: {
      red:    { hue: 27,  peakC: 0.205 },
      yellow: { hue: 95,  peakC: 0.170 },
      green:  { hue: 150, peakC: 0.165 },
      blue:   { hue: 255, peakC: 0.190 },
    },
  },
  dark: {
    lMax: 0.95, lMin: 0.14,
    hues: {
      red:    { hue: 25,  peakC: 0.150 },
      yellow: { hue: 92,  peakC: 0.125 },
      green:  { hue: 152, peakC: 0.120 },
      blue:   { hue: 258, peakC: 0.140 },
    },
  },
};

const SEMANTIC_ORDER = ['red', 'yellow', 'green', 'blue'];

/**
 * Derive the four semantic ramps from a base ramp config.
 * base: the single-colour ramp config (supplies L curve + chroma shape)
 * theme: 'light' | 'dark'
 * overrides: { red: {hue, peakC, on}, ... }
 */
function buildSemanticRamps(base, theme, overrides = {}, chromaScale = 1) {
  const preset = SEMANTIC_PRESETS[theme];
  const mults = chromaMultipliers(base.chromaPeak, base.chromaCurve);
  const peakMult = Math.max(...mults);

  return SEMANTIC_ORDER
    .filter((key) => overrides[key]?.on !== false)
    .map((key) => {
      const def = { ...preset.hues[key], ...(overrides[key] || {}) };
      const k = clamp(base.anchorIdx ?? 5, 0, LAST);

      // Solve for the anchor chroma C such that the ramp's tallest stop
      // lands exactly on the peak target: max(C * mult/mult[k]) === peakC.
      const anchorC = (def.peakC * chromaScale * mults[k]) / peakMult;

      const ramp = buildRamp({
        name: key,
        L: base.preserve ? base.L : lightnessTargets({
          lMax: preset.lMax, lMin: preset.lMin, preserve: false })[k],
        C: anchorC,
        H: def.hue,
        anchorIdx: k,
        lMax: preset.lMax,
        lMin: preset.lMin,
        preserve: false, // semantic ramps use the theme's canonical L scale
        chromaCurve: base.chromaCurve,
        chromaPeak: base.chromaPeak,
        hueShift: base.hueShift,
        gamutFit: base.gamutFit,
      });
      ramp.semanticKey = key;
      ramp.targetPeakC = def.peakC * chromaScale;
      return ramp;
    });
}
