/* ------------------------------------------------------------------
   tokens.js — find, classify and group the CSS custom properties
   (design tokens) defined on the page.

   scanTokens(doc) -> TokenModel   (see SPEC.md)

   Rules are detected by duck typing (not instanceof) so this works on
   real CSSOM objects, on objects from other realms (iframes) and on the
   plain-object fakes used in tests.
------------------------------------------------------------------ */
import {
  parseColor, gamutMap, rgbToHex, hexToRgb, srgbToLinear, linearSrgbToOklab, oklabToOklch,
} from '../core/color.js';

/* ---------- selectors ---------- */

// Global selectors: a definition here is "the" value of the token.
const GLOBAL_SEL = /^(?::root|html|:host|body|:where\(:root\)|:where\(html\))$/i;
// Theme / mode selectors: definitions here are recorded as variants.
const THEME_SEL =
  /^(?::root|html|:host|body)?(?:(?:\.(?:dark|light|theme-[\w-]+)|\[data-(?:theme|mode|color-scheme|color-mode)[^\]]*\]|\[class~?=["']?(?:dark|light)["']?\]))+$|^:host-context\(.+\)$|^:host\((?:\.(?:dark|light)|\[data-[^\]]+\])\)$/i;

function splitSelectors(text) {
  // Split a selector list on top-level commas (ignore commas inside () / []).
  const out = [];
  let depth = 0, cur = '';
  for (const ch of String(text || '')) {
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** → 'global' | 'theme' | null */
function selectorKind(selectorText) {
  let theme = false;
  for (const part of splitSelectors(selectorText)) {
    const p = part.replace(/\s+/g, ' ');
    if (GLOBAL_SEL.test(p)) return 'global';
    if (THEME_SEL.test(p)) theme = true;
  }
  return theme ? 'theme' : null;
}

/* ---------- small helpers ---------- */

const VAR_RE = /var\(\s*(--[\w-]+)/g;
function extractRefs(raw) {
  const refs = [];
  let m;
  VAR_RE.lastIndex = 0;
  while ((m = VAR_RE.exec(raw))) if (!refs.includes(m[1])) refs.push(m[1]);
  return refs;
}

function basename(href) {
  if (/^data:/i.test(href)) return 'data: URL';
  if (/^blob:/i.test(href)) return 'blob: URL';
  try {
    const path = String(href).split(/[?#]/)[0];
    const name = path.slice(path.lastIndexOf('/') + 1);
    return name || href;
  } catch { return String(href); }
}

function sheetSource(sheet) {
  if (sheet && sheet.href) return basename(sheet.href);
  const node = sheet && sheet.ownerNode;
  // Vite (and similar dev servers) inject CSS files as <style data-vite-dev-id="/abs/path/globals.css">
  const devId = node && node.getAttribute && (node.getAttribute('data-vite-dev-id') || node.getAttribute('data-href'));
  if (devId) return basename(devId);
  return 'inline <style>';
}

const COMPONENT_WORD =
  /(?:^--|-)(?:button|btn|card|input|nav|navbar|badge|control|chip|tabs?|modal|dialog|menu|tooltip|toast|alert|field|select|checkbox|radio|switch|toggle|avatar|sidebar|popover|dropdown)(?:-|$)/i;

// Values that are never a concrete, editable color.
const NOT_COLOR_KW = /^(?:transparent|currentcolor|inherit|initial|unset|revert|revert-layer|none|auto)$/i;
const DIRECT_PARSE = /^(?:#[0-9a-f]{3,8}|(?:rgba?|hsla?|oklch|oklab)\(.*\)|color\(\s*srgb\s.*\))$/i;
const PROBE_FN = /^(?:color-mix|light-dark|lab|lch|hwb|color|oklch|oklab|rgba?|hsla?)\(/i;

/** Alpha 0..1 from a color string, or 1 if none/unknown. */
function alphaOf(s) {
  let m = s.match(/^#(?:[0-9a-f]{3}([0-9a-f])|[0-9a-f]{6}([0-9a-f]{2}))$/i);
  if (m) return parseInt(m[1] ? m[1] + m[1] : m[2], 16) / 255;
  m = s.match(/\/\s*([\d.]+)(%?)\s*\)$/);
  if (m) return m[2] ? +m[1] / 100 : +m[1];
  m = s.match(/^(?:rgba|hsla)\([^,]+,[^,]+,[^,]+,\s*([\d.]+)(%?)\s*\)$/i);
  if (m) return m[2] ? +m[1] / 100 : +m[1];
  return 1;
}

function toHex(lch, alpha) {
  const g = gamutMap(lch.L, lch.C, lch.H || 0);
  let hex = rgbToHex(g.rgb);
  if (alpha < 1) hex += Math.round(Math.max(0, alpha) * 255).toString(16).padStart(2, '0');
  return hex;
}

/**
 * Normalise a resolved custom-property value to a color.
 * → { hex, lch, alpha } | null
 */
function normaliseColor(value, probe) {
  const s = String(value || '').trim();
  if (!s || NOT_COLOR_KW.test(s) || /currentcolor/i.test(s) || /var\(/i.test(s)) return null;

  // Fast path: hex literal — keep it byte-exact (no round trip drift).
  const hx = s.match(/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hx) {
    const rgb = hexToRgb(s);
    const lch = parseColor(s);
    const alpha = alphaOf(s);
    if (alpha === 0) return null;
    let hex = rgbToHex(rgb);
    if (alpha < 1) hex += Math.round(alpha * 255).toString(16).padStart(2, '0');
    return { hex, lch, alpha };
  }

  if (DIRECT_PARSE.test(s)) {
    const lch = parseColor(s);
    if (lch) {
      const alpha = alphaOf(s);
      if (alpha === 0) return null;
      return { hex: toHex(lch, alpha), lch, alpha };
    }
  }

  // color-mix(), light-dark(), lab(), display-p3, named colors… → let the browser resolve.
  if (probe && (PROBE_FN.test(s) || /^[a-z]+$/i.test(s))) {
    const computed = probe(s);
    if (computed && !/currentcolor/i.test(computed)) {
      const alpha = alphaOf(computed);
      if (alpha === 0) return null;
      const lch = parseColor(computed) || parseP3(computed) || parseLab(computed);
      if (lch) return { hex: toHex(lch, alpha), lch, alpha };
    }
  }
  return null;
}

/** color(display-p3 r g b) → {L,C,H} (wide-gamut; gamut-mapped later for hex). */
function parseP3(s) {
  const m = String(s).match(/^color\(\s*display-p3\s+([-\d.e]+)\s+([-\d.e]+)\s+([-\d.e]+)/i);
  if (!m) return null;
  const lin = (v) => Math.sign(v) * srgbToLinear(Math.abs(v));
  const [r, g, b] = [lin(+m[1]), lin(+m[2]), lin(+m[3])];
  const lab = linearSrgbToOklab(
    1.2249401 * r - 0.2249404 * g,
    -0.0420569 * r + 1.0420571 * g,
    -0.0196376 * r - 0.0786361 * g + 1.0982735 * b,
  );
  return oklabToOklch(lab.L, lab.a, lab.b);
}

/** lab(L a b) / lch(L C H) (CIE, D50) → {L,C,H} in OKLCH. */
function parseLab(s) {
  let m = String(s).match(/^(lab|lch)\(\s*([-\d.e]+)%?\s+([-\d.e]+)\s+([-\d.e]+)(?:deg)?/i);
  if (!m) return null;
  let [L, x, y] = [+m[2], +m[3], +m[4]];
  if (/lch/i.test(m[1])) { const h = (y * Math.PI) / 180; [x, y] = [x * Math.cos(h), x * Math.sin(h)]; }
  // Lab → XYZ (D50)
  const fy = (L + 16) / 116, fx = fy + x / 500, fz = fy - y / 200;
  const e = 216 / 24389, k = 24389 / 27;
  const inv = (f) => (f ** 3 > e ? f ** 3 : (116 * f - 16) / k);
  const X = inv(fx) * 0.3457 / 0.3585, Y = L > k * e ? fy ** 3 : L / k, Z = inv(fz) * (1 - 0.3457 - 0.3585) / 0.3585;
  // XYZ D50 → linear sRGB (Bradford-adapted to D65)
  const r = 3.1341359569958707 * X - 1.6173863321612538 * Y - 0.4906619460083532 * Z;
  const g = -0.978795502912089 * X + 1.916254567259524 * Y + 0.03344273116131949 * Z;
  const b = 0.07195537988411677 * X - 0.2289768264158322 * Y + 1.405386058324125 * Z;
  const lab = linearSrgbToOklab(r, g, b);
  return oklabToOklch(lab.L, lab.a, lab.b);
}

/** Make a probe that asks the browser to compute an arbitrary color string. */
function makeProbe(doc, view) {
  const CSSapi = view && view.CSS;
  if (!CSSapi || !CSSapi.supports || !doc.createElement) return null;
  let el = null;
  const cache = new Map();
  const fn = (value) => {
    if (cache.has(value)) return cache.get(value);
    let out = null;
    try {
      if (CSSapi.supports('color', value)) {
        if (!el) {
          el = doc.createElement('span');
          el.setAttribute('aria-hidden', 'true');
          el.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;color:#000';
          doc.documentElement.appendChild(el);
        }
        el.style.color = value;
        out = view.getComputedStyle(el).color;
      }
    } catch { out = null; }
    cache.set(value, out);
    return out;
  };
  fn.dispose = () => { if (el) el.remove(); el = null; };
  return fn;
}

/* ---------- stylesheet walk ---------- */

const MAX_DEPTH = 32;

function isDarkMedia(rule) {
  const t = (rule.media && rule.media.mediaText) || rule.conditionText || '';
  return /prefers-color-scheme\s*:\s*dark/i.test(t);
}

function walkRules(rules, ctx, defs, depth) {
  if (!rules || depth > MAX_DEPTH) return;
  const len = rules.length;
  for (let i = 0; i < len; i++) {
    const rule = rules[i] || (rules.item && rules.item(i));
    if (!rule) continue;

    // @import → its own sheet
    if (rule.styleSheet && rule.href !== undefined) {
      walkSheet(rule.styleSheet, ctx, defs, depth + 1);
      continue;
    }

    // Style rule (may also contain nested rules)
    if (typeof rule.selectorText === 'string' && rule.style) {
      const kind = selectorKind(rule.selectorText);
      if (kind) collectDecls(rule, kind === 'theme' || ctx.conditional, ctx, defs);
      // Nested rules: only nested theme selectors like `&.dark` / `.dark &` matter; we
      // don't expand `&`, so nested rules are only collected if they are absolute.
      if (rule.cssRules && rule.cssRules.length) walkRules(safeRules(rule), ctx, defs, depth + 1);
      continue;
    }

    // Grouping rules: @layer {…}, @media, @supports, @container, @scope, @document…
    let kids;
    try { kids = rule.cssRules; } catch { kids = null; }
    if (kids && kids.length) {
      const nextCtx = isDarkMedia(rule)
        ? { ...ctx, conditional: true, media: (rule.media && rule.media.mediaText) || rule.conditionText }
        : ctx;
      walkRules(kids, nextCtx, defs, depth + 1);
    }
  }
}

function safeRules(obj) {
  try { return obj.cssRules; } catch { return null; }
}

function walkSheet(sheet, parentCtx, defs, depth) {
  if (!sheet || depth > MAX_DEPTH) return;
  if (parentCtx.seen.has(sheet)) return;
  parentCtx.seen.add(sheet);
  if (sheet.disabled) return;
  const rules = safeRules(sheet); // throws SecurityError on cross-origin sheets
  if (!rules) return;
  const ctx = { ...parentCtx, source: sheetSource(sheet), href: sheet.href || null };
  walkRules(rules, ctx, defs, depth);
}

function collectDecls(rule, conditional, ctx, defs) {
  const style = rule.style;
  const n = style.length || 0;
  let selector = rule.selectorText.replace(/\s+/g, ' ').trim();
  if (ctx.media) selector = `@media ${ctx.media} { ${selector} }`;
  for (let i = 0; i < n; i++) {
    const name = style.item ? style.item(i) : style[i];
    if (!name || name.charCodeAt(0) !== 45 || name.charCodeAt(1) !== 45) continue; // '--'
    const raw = String(style.getPropertyValue(name)).trim();
    defs.push({ name, raw, selector, source: ctx.source, href: ctx.href, conditional });
  }
}

/* ---------- ramps ---------- */

const STOP_RE = /^(--.*?)(\d{1,4})$/;

function rampName(prefix) {
  let n = prefix.replace(/^--/, '').replace(/^colou?rs?-/i, '').replace(/[-_]+$/, '');
  return n || prefix.replace(/^--/, '').replace(/[-_]+$/, '') || prefix;
}

function groupRamps(tokens) {
  const groups = new Map();
  for (const t of tokens.values()) {
    if (t.tier !== 'primitive' || !t.isColor) continue;
    const m = t.name.match(STOP_RE);
    if (!m) continue;
    const stop = parseInt(m[2], 10);
    if (stop > 1000) continue;
    const prefix = m[1];
    if (!groups.has(prefix)) groups.set(prefix, []);
    groups.get(prefix).push({ stop, token: t });
  }
  const ramps = [];
  const usedNames = new Set();
  for (const [prefix, items] of groups) {
    // de-dupe stops (e.g. --x-05 and --x-5)
    const byStop = new Map();
    for (const it of items) if (!byStop.has(it.stop)) byStop.set(it.stop, it);
    if (byStop.size < 3) continue;
    const sorted = [...byStop.values()].sort((a, b) => a.stop - b.stop);
    let name = rampName(prefix);
    if (usedNames.has(name)) name = prefix.replace(/^--/, '').replace(/[-_]+$/, '');
    usedNames.add(name);
    const colors = sorted.map(({ stop, token }) => ({ stop, name: token.name, hex: token.resolved, ...token.lch }));
    const usedBy = new Set();
    for (const { token } of sorted) for (const u of token.usedBy) usedBy.add(u);
    for (const { token } of sorted) token.ramp = name;
    ramps.push({
      name,
      prefix,
      stops: sorted.map((s) => s.stop),
      tokens: sorted.map((s) => s.token.name),
      colors,                                                   // [{stop,name,hex,L,C,H}] in stop order
      lightToDark: colors[0].L >= colors[colors.length - 1].L,  // false for inverted (dark-first) scales
      usedBy: [...usedBy],                                      // direct users outside the ramp
      source: sorted[0].token.source,
    });
  }
  return ramps;
}

/* ---------- main ---------- */

/**
 * Scan the page for CSS custom properties.
 * @param {Document} doc
 * @returns TokenModel
 */
export function scanTokens(doc = globalThis.document) {
  const t0 = now();
  const view = doc.defaultView || globalThis;
  const defs = [];
  const ctx = { seen: new Set(), conditional: false, media: null, source: null, href: null };

  const sheets = doc.styleSheets || [];
  for (let i = 0; i < sheets.length; i++) walkSheet(sheets[i] || sheets.item(i), ctx, defs, 0);
  // Constructable stylesheets (adoptedStyleSheets) — used by some frameworks.
  const adopted = doc.adoptedStyleSheets || [];
  for (const s of adopted) walkSheet(s, ctx, defs, 0);

  // Inline vars on <html style="…">
  const root = doc.documentElement;
  const inline = root && root.style;
  if (inline && inline.length) {
    for (let i = 0; i < inline.length; i++) {
      const name = inline.item ? inline.item(i) : inline[i];
      if (!name || !name.startsWith('--')) continue;
      defs.push({
        name, raw: String(inline.getPropertyValue(name)).trim(),
        selector: 'html[style]', source: 'inline style on <html>', href: null, conditional: false, inline: true,
      });
    }
  }

  // Merge defs → tokens. Primary = first non-conditional def; others → variants.
  const tokens = new Map();
  for (const d of defs) {
    let t = tokens.get(d.name);
    if (!t) {
      t = {
        name: d.name, raw: d.raw, refs: [], tier: 'primitive', isColor: false,
        resolved: '', usedBy: [], source: d.source, selector: d.selector,
        variants: [], _cond: d.conditional, _href: d.href,
      };
      tokens.set(d.name, t);
      continue;
    }
    if (t._cond && !d.conditional) {
      // a base definition beats an earlier theme-only one
      t.variants.push({ selector: t.selector, raw: t.raw, source: t.source });
      Object.assign(t, { raw: d.raw, source: d.source, selector: d.selector, _cond: false, _href: d.href });
    } else {
      // later theme defs, or <html style> (wins the cascade, but the sheet is the source of truth)
      t.variants.push({ selector: d.selector, raw: d.raw, source: d.source });
    }
  }

  // Refs / usedBy
  for (const t of tokens.values()) t.refs = extractRefs(t.raw);
  for (const t of tokens.values()) {
    for (const r of t.refs) {
      const target = tokens.get(r);
      if (target && target !== t && !target.usedBy.includes(t.name)) target.usedBy.push(t.name);
    }
  }

  // Resolve values
  let cs = null;
  try { cs = root && view.getComputedStyle ? view.getComputedStyle(root) : null; } catch { cs = null; }
  const probe = makeProbe(doc, view);
  for (const t of tokens.values()) {
    let v = cs ? String(cs.getPropertyValue(t.name) || '').trim() : '';
    if (!v && !t.refs.length) v = t.raw; // e.g. defined only under a theme selector not active
    const c = normaliseColor(v, probe);
    t.isColor = !!c;
    t.resolved = c ? c.hex : v;
    t.lch = c ? c.lch : null;
    if (c && c.alpha < 1) t.alpha = c.alpha;
  }
  if (probe) probe.dispose();

  // Tiers
  const tierOf = (t, stack) => {
    if (t._tier) return t._tier;
    if (!t.refs.length) return (t._tier = 'primitive');
    if (stack.has(t.name)) return 'semantic'; // cycle guard
    stack.add(t.name);
    let tier = COMPONENT_WORD.test(t.name) ? 'component' : 'semantic';
    if (tier === 'semantic') {
      for (const r of t.refs) {
        const target = tokens.get(r);
        if (!target || target === t) continue;
        const tt = tierOf(target, stack);
        if (tt === 'semantic' || tt === 'component') { tier = 'component'; break; }
      }
    }
    stack.delete(t.name);
    return (t._tier = tier);
  };
  for (const t of tokens.values()) t.tier = tierOf(t, new Set());
  for (const t of tokens.values()) { delete t._tier; delete t._cond; t.sourceUrl = t._href; delete t._href; }

  const ramps = groupRamps(tokens);
  const ms = now() - t0;

  return {
    tokens,
    ramps,
    ms,
    colorTokens() { return [...tokens.values()].filter((t) => t.isColor); },
    get(name) { return tokens.get(name); },
    ramp(name) { return ramps.find((r) => r.name === name); },
  };
}

/**
 * Every token that (transitively) depends on any of `names`, excluding `names`.
 * → [{ name, tier, via }] in discovery order.
 */
export function affectedBy(model, names) {
  const start = new Set(names);
  const out = [];
  const seen = new Set(names);
  const queue = [...names].map((n) => ({ n, via: n }));
  while (queue.length) {
    const { n, via } = queue.shift();
    const t = model.tokens.get(n);
    if (!t) continue;
    for (const u of t.usedBy) {
      if (seen.has(u)) continue;
      seen.add(u);
      const ut = model.tokens.get(u);
      out.push({ name: u, tier: ut ? ut.tier : 'semantic', via: start.has(n) ? n : via });
      queue.push({ n: u, via: start.has(n) ? n : via });
    }
  }
  return out;
}

function now() {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}
