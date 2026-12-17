/* ------------------------------------------------------------------
   color.js — sRGB <-> OKLab/OKLCH <-> HSL, plus gamut mapping.
   Matrices from Björn Ottosson's OKLab reference implementation.
   No dependencies, no modules (works from file://).
------------------------------------------------------------------ */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mod360 = (h) => ((h % 360) + 360) % 360;

/* ---------- sRGB transfer ---------- */
function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function linearToSrgb(c) {
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/* ---------- linear sRGB <-> OKLab ---------- */
function linearSrgbToOklab(r, g, b) {
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(l), m_ = Math.cbrt(m), s_ = Math.cbrt(s);

  return {
    L: 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    a: 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
  };
}

function oklabToLinearSrgb(L, a, bb) {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * bb;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * bb;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * bb;

  const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;

  return {
    r: +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  };
}

/* ---------- OKLab <-> OKLCH ---------- */
function oklabToOklch(L, a, b) {
  const C = Math.sqrt(a * a + b * b);
  let H = C < 1e-7 ? 0 : mod360((Math.atan2(b, a) * 180) / Math.PI);
  return { L, C, H };
}
function oklchToOklab(L, C, H) {
  const rad = (H * Math.PI) / 180;
  return { L, a: C * Math.cos(rad), b: C * Math.sin(rad) };
}

/* ---------- sRGB (0..1) <-> OKLCH ---------- */
function rgbToOklch(r, g, b) {
  const lab = linearSrgbToOklab(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b));
  return oklabToOklch(lab.L, lab.a, lab.b);
}
function oklchToRgbRaw(L, C, H) {
  const lab = oklchToOklab(L, C, H);
  const lin = oklabToLinearSrgb(lab.L, lab.a, lab.b);
  return { r: linearToSrgb(lin.r), g: linearToSrgb(lin.g), b: linearToSrgb(lin.b) };
}

const GAMUT_EPS = 0.0005;
function inGamut(rgb) {
  return (
    rgb.r >= -GAMUT_EPS && rgb.r <= 1 + GAMUT_EPS &&
    rgb.g >= -GAMUT_EPS && rgb.g <= 1 + GAMUT_EPS &&
    rgb.b >= -GAMUT_EPS && rgb.b <= 1 + GAMUT_EPS
  );
}

/**
 * Gamut-map an OKLCH colour into sRGB by holding L and H and binary-searching
 * chroma down until the colour fits. Mirrors the CSS Color 4 approach.
 */
function gamutMap(L, C, H) {
  const Lc = clamp(L, 0, 1);
  if (Lc <= 0) return { L: 0, C: 0, H, rgb: { r: 0, g: 0, b: 0 }, clipped: C > 0 };
  if (Lc >= 1) return { L: 1, C: 0, H, rgb: { r: 1, g: 1, b: 1 }, clipped: C > 0 };

  let raw = oklchToRgbRaw(Lc, C, H);
  if (inGamut(raw)) {
    return { L: Lc, C, H, rgb: clampRgb(raw), clipped: false };
  }

  let lo = 0, hi = C;
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut(oklchToRgbRaw(Lc, mid, H))) lo = mid; else hi = mid;
  }
  return { L: Lc, C: lo, H, rgb: clampRgb(oklchToRgbRaw(Lc, lo, H)), clipped: true };
}

function clampRgb(rgb) {
  return { r: clamp(rgb.r, 0, 1), g: clamp(rgb.g, 0, 1), b: clamp(rgb.b, 0, 1) };
}

/** Largest in-gamut chroma for a given L/H — used by the chroma sliders. */
function maxChroma(L, H) {
  if (L <= 0 || L >= 1) return 0;
  let lo = 0, hi = 0.45;
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut(oklchToRgbRaw(L, mid, H))) lo = mid; else hi = mid;
  }
  return lo;
}

/* ---------- hex ---------- */
function rgbToHex(rgb) {
  const to = (v) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0');
  return `#${to(rgb.r)}${to(rgb.g)}${to(rgb.b)}`;
}
function hexToRgb(hex) {
  let h = String(hex).trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(h)) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  return {
    r: parseInt(h.slice(0, 2), 16) / 255,
    g: parseInt(h.slice(2, 4), 16) / 255,
    b: parseInt(h.slice(4, 6), 16) / 255,
  };
}

/* ---------- HSL ---------- */
function rgbToHsl(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0, s = 0;
  if (d > 1e-9) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return { h: mod360(h), s: s * 100, l: l * 100 };
}
function hslToRgb(h, s, l) {
  h = mod360(h) / 360; s = clamp(s, 0, 100) / 100; l = clamp(l, 0, 100) / 100;
  if (s === 0) return { r: l, g: l, b: l };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = (t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return { r: hue(h + 1 / 3), g: hue(h), b: hue(h - 1 / 3) };
}

/* ---------- parsing arbitrary user input ---------- */
function parseColor(input) {
  const s = String(input || '').trim();
  if (!s) return null;

  const hex = hexToRgb(s);
  if (hex) return rgbToOklch(hex.r, hex.g, hex.b);

  let m = s.match(/^oklch\(\s*([\d.]+%?)\s+([\d.]+%?)\s+([-\d.]+)(?:deg)?\s*(?:\/.*)?\)$/i);
  if (m) {
    const L = m[1].endsWith('%') ? parseFloat(m[1]) / 100 : parseFloat(m[1]);
    const C = m[2].endsWith('%') ? (parseFloat(m[2]) / 100) * 0.4 : parseFloat(m[2]);
    return { L: clamp(L, 0, 1), C: Math.max(0, C), H: mod360(parseFloat(m[3])) };
  }

  m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  if (m) return rgbToOklch(+m[1] / 255, +m[2] / 255, +m[3] / 255);

  m = s.match(/^hsla?\(\s*([-\d.]+)(?:deg)?[\s,]+([\d.]+)%?[\s,]+([\d.]+)%?/i);
  if (m) {
    const rgb = hslToRgb(+m[1], +m[2], +m[3]);
    return rgbToOklch(rgb.r, rgb.g, rgb.b);
  }

  // Fall back to the browser's own named-colour table.
  if (typeof document !== 'undefined') {
    const probe = document.createElement('span');
    probe.style.color = '';
    probe.style.color = s;
    if (probe.style.color) {
      document.body.appendChild(probe);
      const computed = getComputedStyle(probe).color;
      probe.remove();
      const mm = computed.match(/([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
      if (mm) return rgbToOklch(+mm[1] / 255, +mm[2] / 255, +mm[3] / 255);
    }
  }
  return null;
}

/** Relative luminance + WCAG contrast, for the a11y column. */
function luminance(rgb) {
  const l = (c) => srgbToLinear(c);
  return 0.2126 * l(rgb.r) + 0.7152 * l(rgb.g) + 0.0722 * l(rgb.b);
}
function contrast(rgbA, rgbB) {
  const a = luminance(rgbA), b = luminance(rgbB);
  const hi = Math.max(a, b), lo = Math.min(a, b);
  return (hi + 0.05) / (lo + 0.05);
}
