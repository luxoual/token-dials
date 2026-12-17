import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scanTokens, affectedBy } from '../src/scan/tokens.js';
import { createSession, exportDiff } from '../src/scan/live.js';

/* ---------------- tiny CSSOM fake ---------------- */

function fakeStyle(decls = {}) {
  const map = new Map(Object.entries(decls));
  const s = {
    get length() { return map.size; },
    item: (i) => [...map.keys()][i],
    getPropertyValue: (n) => map.get(n) ?? '',
    getPropertyPriority: () => '',
    setProperty: (n, v) => { map.set(n, String(v)); },
    removeProperty: (n) => { const v = map.get(n) ?? ''; map.delete(n); return v; },
    _map: map,
  };
  return s;
}
const styleRule = (selectorText, decls, cssRules) => ({ selectorText, style: fakeStyle(decls), ...(cssRules ? { cssRules } : {}) });
const layer = (name, cssRules) => ({ name, cssRules });
const media = (mediaText, cssRules) => ({ media: { mediaText }, conditionText: mediaText, cssRules });
const supports = (conditionText, cssRules) => ({ conditionText, cssRules });
const importRule = (href, styleSheet) => ({ href, styleSheet });
const sheet = (cssRules, href = null) => ({ href, cssRules, ownerNode: null });
const crossOrigin = (href) => ({ href, get cssRules() { throw new Error('SecurityError'); } });

/**
 * Fake document. Computed style = cascade-lite: first global (:root/html/:host/body)
 * definition across the tree, overridden by <html style>, with var() substituted.
 */
function fakeDoc(sheets) {
  const rootStyle = fakeStyle();
  const declared = new Map();
  const walk = (rules) => {
    for (const r of rules || []) {
      let kids;
      try { kids = r.cssRules; } catch { continue; }
      if (r.styleSheet) { try { walk(r.styleSheet.cssRules); } catch {} continue; }
      if (r.selectorText && /(^|,\s*)(:root|html|:host|body)(\s*,|$)/.test(r.selectorText) && !r.media) {
        for (let i = 0; i < r.style.length; i++) {
          const n = r.style.item(i);
          if (!declared.has(n)) declared.set(n, r.style.getPropertyValue(n));
        }
      }
      if (kids && !(r.media && /dark/.test(r.media.mediaText))) walk(kids);
    }
  };
  for (const s of sheets) { try { walk(s.cssRules); } catch {} }
  const resolve = (name, depth = 0) => {
    if (depth > 20) return '';
    const raw = rootStyle._map.get(name) ?? declared.get(name);
    if (raw == null) return '';
    return raw.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]*))?\)/g, (_, n, fb) => resolve(n, depth + 1) || fb || '');
  };
  const documentElement = { style: rootStyle };
  return {
    styleSheets: sheets,
    documentElement,
    defaultView: { getComputedStyle: () => ({ getPropertyValue: (n) => resolve(n) }) },
  };
}

/** Parse the simple, flat custom-property blocks out of a CSS file into fake rules. */
function declsFrom(cssBlock) {
  const out = {};
  for (const m of cssBlock.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

/* ---------------- fixtures ---------------- */

const portfolioCss = readFileSync(new URL('./fixture-portfolio.css', import.meta.url), 'utf8');
const themeBlock = portfolioCss.match(/@theme\s*{([\s\S]*?)\n}/)[1].replace(/\/\*[\s\S]*?\*\//g, '');

function portfolioDoc(extra = []) {
  // Tailwind v4 emits @theme as: @layer theme { :root, :host { ... } }
  const tw = sheet([
    { nameList: ['theme', 'base', 'components', 'utilities'] }, // @layer statement (no cssRules)
    layer('theme', [styleRule(':root, :host', declsFrom(themeBlock))]),
    layer('base', [styleRule('[data-size="sm"]', { '--control-h': 'var(--spacing-control-sm)' })]),
    layer('components', [
      styleRule('.button--primary', { '--background-color': 'var(--background-color-primary)' }, [
        styleRule('&:hover', { '--background-color': 'var(--background-color-primary-hover)' }),
      ]),
    ]),
  ], 'http://localhost:3000/_next/static/css/app/globals.css?v=123');
  return fakeDoc([tw, ...extra]);
}

/* ---------------- tests ---------------- */

test('scans Tailwind v4 @layer theme { :root, :host } and builds ramps', () => {
  const model = scanTokens(portfolioDoc());
  const names = model.ramps.map((r) => r.name);
  assert.deepEqual(names, ['neutral', 'red', 'yellow', 'green', 'blue']);
  const blue = model.ramp('blue');
  assert.equal(blue.prefix, '--color-blue-');
  assert.deepEqual(blue.stops, [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]);
  assert.equal(blue.tokens[5], '--color-blue-500');
  assert.equal(blue.colors[5].hex, '#376fc0');
  assert.ok(blue.colors[5].L > 0 && blue.colors[5].C > 0);
  assert.equal(blue.lightToDark, true);
  assert.equal(blue.source, 'globals.css');
  const t = model.get('--color-blue-500');
  assert.equal(t.selector, ':root, :host');
  assert.equal(t.source, 'globals.css');
  assert.equal(t.resolved, '#376fc0');
});

test('tiers: primitive / semantic / component', () => {
  const model = scanTokens(portfolioDoc([
    sheet([styleRule(':root', {
      '--button-bg': 'var(--background-color-primary)',
      '--card-border': 'var(--color-neutral-700)',           // component by name
      '--brand': 'var(--color-brand-black)',                 // refs a semantic → component
    })]),
  ]));
  assert.equal(model.get('--color-red-500').tier, 'primitive');
  assert.equal(model.get('--background-color-primary').tier, 'semantic');
  assert.equal(model.get('--color-pal-dark-blue').tier, 'semantic');
  assert.equal(model.get('--button-bg').tier, 'component');
  assert.equal(model.get('--card-border').tier, 'component');
  assert.equal(model.get('--brand').tier, 'component');
  // resolved through var() chains
  assert.equal(model.get('--button-bg').resolved, '#c4d8fd');
  assert.equal(model.get('--button-bg').isColor, true);
});

test('refs and usedBy', () => {
  const model = scanTokens(portfolioDoc());
  assert.deepEqual(model.get('--background-color-primary').refs, ['--color-neutral-100']);
  const used = model.get('--color-neutral-100').usedBy;
  for (const n of ['--text-color-default', '--background-color-primary', '--color-brand-light-blue']) assert.ok(used.includes(n), n);
  assert.ok(model.ramp('neutral').usedBy.includes('--background-color-page'));
  const aff = affectedBy(model, ['--color-red-500']).map((a) => a.name);
  assert.deepEqual(aff, ['--background-color-danger-emphasis', '--border-color-danger-hover']);
});

test('non-colors, transparent, currentColor and color-mix are not colors', () => {
  const model = scanTokens(portfolioDoc());
  assert.equal(model.get('--width-500').isColor, false);
  assert.equal(model.get('--background-color-ghost').isColor, false);         // transparent
  assert.equal(model.get('--background-color-ghost-hover').isColor, false);   // color-mix(currentColor…)
  assert.equal(model.get('--opacity-disabled').isColor, false);
  assert.ok(!model.colorTokens().some((t) => t.name === '--width-500'));
  // the self-referencing font token must not hang
  assert.equal(model.get('--font-markl').tier, 'semantic');
  // non-color numbered tokens never form a ramp
  assert.ok(!model.ramps.some((r) => r.name.startsWith('width')));
});

test('media, supports, @import, nesting, cross-origin, theme variants', () => {
  const imported = sheet([styleRule('html', { '--gray-1': '#fcfcfc', '--gray-2': '#f9f9f9', '--gray-3': '#f0f0f0', '--gray-12': 'rgb(32, 32, 32)' })], 'https://x.test/radix/gray.css');
  const doc = fakeDoc([
    crossOrigin('https://fonts.example.com/css'),
    sheet([
      importRule('radix/gray.css', imported),
      supports('(color: oklch(0 0 0))', [styleRule(':root', { '--brand-100': 'oklch(0.95 0.03 250)', '--brand-200': 'oklch(85% 0.08 250)', '--brand-300': 'oklch(0.7 0.14 250)' })]),
      media('(min-width: 1px)', [styleRule('body', { '--accent': 'var(--brand-300)' })]),
      media('(prefers-color-scheme: dark)', [styleRule(':root', { '--accent': 'var(--brand-100)' })]),
      styleRule('.dark', { '--gray-1': '#111111' }),
      styleRule('[data-theme="dark"]', { '--only-dark': '#222222' }),
      styleRule('.not-global', { '--ignored': '#ff0000' }),
    ]),
  ]);
  const model = scanTokens(doc);
  const gray = model.ramp('gray');
  assert.deepEqual(gray.stops, [1, 2, 3, 12]);
  assert.equal(gray.source, 'gray.css');
  assert.equal(model.get('--gray-12').resolved, '#202020');
  assert.equal(model.get('--gray-1').variants[0].selector, '.dark');
  assert.equal(model.get('--gray-1').resolved, '#fcfcfc');
  assert.deepEqual(model.ramp('brand').stops, [100, 200, 300]);
  assert.match(model.get('--brand-200').resolved, /^#[0-9a-f]{6}$/);
  const accent = model.get('--accent');
  assert.equal(accent.selector, 'body');
  assert.match(accent.variants[0].selector, /prefers-color-scheme: dark/);
  assert.equal(model.get('--only-dark').selector, '[data-theme="dark"]');
  assert.equal(model.get('--only-dark').resolved, '#222222');
  assert.equal(model.get('--ignored'), undefined);
  assert.equal(model.get('--brand-200').source, 'inline <style>');
});

test('ramp grouping: sorts stops, needs ≥3 colors, accepts 0..1000', () => {
  const doc = fakeDoc([sheet([styleRule(':root', {
    '--c-1000': '#000000', '--c-0': '#ffffff', '--c-500': '#888888',
    '--two-1': '#111111', '--two-2': '#222222',
    '--big-2000': '#111111', '--big-3000': '#222222', '--big-4000': '#333333',
  })])]);
  const model = scanTokens(doc);
  assert.deepEqual(model.ramps.map((r) => r.name), ['c']);
  assert.deepEqual(model.ramp('c').stops, [0, 500, 1000]);
});

test('performance: ~500 vars scan quickly', () => {
  const decls = {};
  for (let r = 0; r < 20; r++) for (let s = 1; s <= 12; s++) decls[`--r${r}-${s}`] = `#${((r * 12 + s) * 50000).toString(16).padStart(6, '0').slice(0, 6)}`;
  for (let i = 0; i < 260; i++) decls[`--sem-${i}`] = `var(--r${i % 20}-${(i % 12) + 1})`;
  const doc = fakeDoc([sheet([layer('theme', [styleRule(':root, :host', decls)])])]);
  const t0 = performance.now();
  const model = scanTokens(doc);
  const ms = performance.now() - t0;
  assert.equal(model.tokens.size, 500);
  assert.equal(model.ramps.length, 20);
  assert.ok(ms < 100, `took ${ms}ms`);
});

/* ---------------- live session ---------------- */

function memStorage() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m };
}

test('session: set / reset / hold / persistence', () => {
  const doc = portfolioDoc();
  const model = scanTokens(doc);
  const storage = memStorage();
  const s = createSession(model, { doc, storage, storageKey: 'k', autosave: false });
  let calls = 0;
  const off = s.onChange(() => calls++);

  s.set('--color-blue-500', '#4a7fd0');
  assert.equal(doc.documentElement.style.getPropertyValue('--color-blue-500'), '#4a7fd0');
  assert.deepEqual(s.overrides(), { '--color-blue-500': '#4a7fd0' });
  assert.equal(s.original('--color-blue-500'), '#376fc0');
  // live ripple through semantic tokens
  s.set('--color-neutral-100', '#ffffff');
  assert.equal(doc.defaultView.getComputedStyle().getPropertyValue('--background-color-primary'), '#ffffff');

  // setting back to the original value removes the override
  s.set('--color-neutral-100', '#C4D8FD');
  assert.equal(doc.documentElement.style.getPropertyValue('--color-neutral-100'), '');
  assert.deepEqual(Object.keys(s.overrides()), ['--color-blue-500']);

  s.hold(true);
  assert.equal(doc.documentElement.style.getPropertyValue('--color-blue-500'), '');
  s.hold(false);
  assert.equal(doc.documentElement.style.getPropertyValue('--color-blue-500'), '#4a7fd0');

  s.setRampParams('blue', { H: 255, C: 0.15 });
  s.save();
  const saved = JSON.parse(storage.getItem('k'));
  assert.deepEqual(saved.overrides, { '--color-blue-500': '#4a7fd0' });
  assert.deepEqual(saved.rampParams.blue, { H: 255, C: 0.15 });

  // fresh page load
  const doc2 = portfolioDoc();
  const s2 = createSession(scanTokens(doc2), { doc: doc2, storage, storageKey: 'k', autosave: false }).load();
  assert.equal(doc2.documentElement.style.getPropertyValue('--color-blue-500'), '#4a7fd0');
  assert.deepEqual(s2.rampParams.get('blue'), { H: 255, C: 0.15 });

  s.reset();
  assert.deepEqual(s.overrides(), {});
  assert.equal(doc.documentElement.style.getPropertyValue('--color-blue-500'), '');
  s.save();
  assert.equal(storage.getItem('k'), null);
  off();
  assert.ok(calls >= 4);
});

test('session restores a pre-existing inline value on reset', () => {
  const doc = portfolioDoc();
  doc.documentElement.style.setProperty('--color-red-500', '#aa0000');
  const model = scanTokens(doc);
  assert.equal(model.get('--color-red-500').source, 'globals.css'); // sheet stays source of truth
  const s = createSession(model, { doc, storage: null, autosave: false });
  s.set('--color-red-500', '#00ff00');
  s.reset('--color-red-500');
  assert.equal(doc.documentElement.style.getPropertyValue('--color-red-500'), '#aa0000');
});

/* ---------------- export ---------------- */

test('exportDiff css / json / agent', () => {
  const doc = portfolioDoc();
  const model = scanTokens(doc);
  const s = createSession(model, { doc, storage: null, autosave: false });
  s.setMany({ '--color-red-500': '#c04a44', '--color-red-600': '#a03232' });

  const css = exportDiff(s, model, 'css');
  assert.match(css, /^:root \{\n/);
  assert.match(css, /--color-red-500: #c04a44;\s+\/\* was #b74441 \*\//);
  assert.match(css, /--color-red-600: #a03232;/);

  const json = JSON.parse(exportDiff(s, model, 'json'));
  assert.deepEqual(json['--color-red-500'], { from: '#b74441', to: '#c04a44', source: 'globals.css', selector: ':root, :host' });

  const ok = JSON.parse(exportDiff(s, model, 'json', { color: 'oklch' }));
  assert.match(ok['--color-red-500'].to, /^oklch\(0\.\d+ 0\.\d+ \d+(\.\d)?\)$/);
  assert.match(ok['--color-red-500'].from, /^oklch\(/);

  const md = exportDiff(s, model, 'agent', { url: 'http://localhost:3000/' });
  if (process.env.SHOW_EXPORT) console.log(md + '\n\n' + css);
  assert.match(md, /^# Update design tokens/);
  assert.match(md, /these 2 design tokens/);
  assert.match(md, /\| `--color-red-500` \| `#b74441` \| `#c04a44` \| globals.css/);
  assert.match(md, /Updates automatically/);
  assert.match(md, /`--background-color-danger-emphasis` \(semantic\) → `--color-red-500`/);
  assert.match(md, /Keep the format the file already uses/);
  assert.match(md, /Ramps reshaped: \*\*red\*\* \(2\/11 steps\)/);
});

test('exportDiff auto format keeps oklch for oklch-authored tokens', () => {
  const doc = fakeDoc([sheet([styleRule(':root', { '--p-1': 'oklch(0.9 0.05 250)', '--p-2': 'oklch(0.6 0.15 250)', '--p-3': 'oklch(0.3 0.1 250)' })])]);
  const model = scanTokens(doc);
  const s = createSession(model, { doc, storage: null, autosave: false });
  s.set('--p-2', '#3366cc');
  const json = JSON.parse(exportDiff(s, model, 'json'));
  assert.equal(json['--p-2'].from, 'oklch(0.6 0.15 250)');
  assert.match(json['--p-2'].to, /^oklch\(/);
  assert.equal(exportDiff(createSession(model, { doc, storage: null }), model, 'agent'), 'No token changes to apply.');
});
