# Token Dials — spec (v1: color)

An overlay tweak panel that reads the design tokens (CSS custom properties) on
whatever page you're on, lets you reshape a whole color ramp with a few
plain-language dials, shows the change live on the page, and exports the diff
for an agent to implement.

## Principles
- **Real terms, short tips.** Labels use standard color terms (Hue, Chroma,
  lightness) — the user knows HSL/LCH. Every dial has a "?" tooltip explaining
  it in one plain sentence.
- **Short.** No label > 3 words. No tip > ~14 words.
- **Zero setup.** Works on any page that uses CSS variables. No config file.
- **Zero runtime deps.** Vanilla JS ES modules, bundled by esbuild to one IIFE
  file `dist/token-dials.js`. Panel lives in a closed-over Shadow DOM so the host
  page's CSS can't touch it and it can't touch the page.
- **Never writes source files.** It only sets inline custom properties on
  `<html>` and exports a diff.

## Layout
```
src/core/color.js   color math (ported from ~/oklch-ramp-playground/color.js)
src/core/ramp.js    ramp building (ported from ramp.js) + fitRamp()
src/scan/tokens.js  find, classify and group tokens on the page
src/scan/live.js    apply/revert overrides, persistence, export
src/ui/panel.js     the overlay (shadow DOM), mount()/unmount()
src/ui/styles.js    panel CSS as a string
src/index.js        entry: window.TokenDials = { open, close, toggle }
extension/          Chrome MV3 extension (loads dist/token-dials.js)
skill/              Claude Code skill: install panel in a project + apply an export
demo/index.html     test page using the portfolio token system
test/*.test.js      node:test tests (run: node --test test/)
```
Everything is ES modules (`export function ...`). Node 22 is available.

## Module contracts

### src/core/color.js
Port playground color.js as ES module exports, unchanged math:
`clamp, mod360, rgbToOklch, oklchToRgbRaw, gamutMap, maxChroma, rgbToHex,
hexToRgb, parseColor, contrast, luminance`. `parseColor(str)` → `{L,C,H}|null`;
must also accept `oklch()` with `%`, `rgb()/rgba()` with commas or spaces,
`hsl()`, `#rgb #rrggbb #rrggbbaa` (alpha ignored), and the
`color(srgb r g b)` form Chrome returns. Add
`toCss({L,C,H}, fmt='hex'|'oklch')` → string (`oklch(0.62 0.15 255.3)`, 3–4 decimals).

### src/core/ramp.js
Port playground ramp.js (`STOPS, buildRamp, lightnessTargets,
chromaMultipliers, locateStop`). Then add:

```js
// stops: arbitrary list like [50,100,...,950] (or 100..900, or 1..12) that the
// site actually uses. buildRamp must work for ANY count/labels, not just 11.
buildRamp({ name, stops, L, C, H, anchorIdx, lMax, lMin, preserve,
            chromaCurve, chromaPeak, hueShift, gamutFit }) -> { stops: [{stop, L,C,H, hex, css, clipped, isAnchor}] , anchorIdx }

// Reverse-engineer dial settings from an existing ramp so first touch of a dial
// barely moves anything. colors: [{stop, L, C, H}] in light→dark order.
fitRamp(colors) -> { params, error }   // params feed buildRamp; error = mean ΔE (OKLab distance)
```
fitRamp: anchor = stop with max chroma (ties → middle); H = anchor hue
(neutrals with C<0.02: use C-weighted mean hue); lMax/lMin = first/last L;
grid-search chromaCurve (0..1 step .05) × chromaPeak (0..1 step .1) × hueShift
(-30..30 step 2) minimizing ΔE; preserve=true; gamutFit=1.

### Dial set (maps plain words → buildRamp params). Export from ramp.js:
```js
export const DIALS = [
 { key:'H',          label:'Color',          min:0,   max:360, step:1,    tip:'Where it sits on the color wheel. Called *hue*.' },
 { key:'C',          label:'Vividness',      min:0,   max:0.37,step:0.001,tip:'Gray at 0, intense at max. Called *chroma*.' },
 { key:'lMax',       label:'Lightest step',  min:0.5, max:1,   step:0.005,tip:'How close the top step gets to white.' },
 { key:'lMin',       label:'Darkest step',   min:0,   max:0.5, step:0.005,tip:'How close the bottom step gets to black.' },
 { key:'chromaPeak', label:'Most vivid at',  min:0,   max:1,   step:0.1,  tip:'Which step is the most colorful.' , format:'stop' },
 { key:'chromaCurve',label:'Fade at ends',   min:0,   max:1,   step:0.01, tip:'0 keeps every step equally vivid. 1 fades the ends toward gray.' },
 { key:'hueShift',   label:'Hue drift',      min:-60, max:60,  step:1,    tip:'Turns the color slightly from light to dark. Warm darks feel richer.' },
];
```
(`gamutFit` is not a dial: fixed at 1; anything clipped gets a small ▲ "too vivid for screens, toned down" hint.)

### src/scan/tokens.js
```js
scanTokens(doc = document) -> TokenModel
TokenModel = {
  tokens: Map<name, Token>,
  ramps:  Ramp[],          // grouped primitive color ramps
  colorTokens(): Token[],
}
Token = {
  name: '--color-blue-500',
  raw: '#376fc0' | 'var(--color-neutral-100)' | 'color-mix(...)',
  refs: ['--color-neutral-100'],     // var() references in raw
  tier: 'primitive' | 'semantic' | 'component',
  isColor: boolean,                   // resolved value parses as a color
  resolved: '#376fc0',                // getComputedStyle value, normalised to hex
  usedBy: ['--background-color-primary', ...],  // reverse refs
  source: 'globals.css' | 'inline <style>' | url,  // stylesheet it came from
  selector: ':root',
}
Ramp = { name:'blue', prefix:'--color-blue-', stops:[50,...,950], tokens:['--color-blue-50',...] }
```
- Walk `document.styleSheets` recursively (CSSStyleRule, CSSLayerBlockRule,
  CSSMediaRule, CSSSupportsRule, @import'ed sheets). Wrap each `cssRules` access
  in try/catch (cross-origin). Collect declarations starting with `--` on
  selectors matching `:root`, `html`, `:host`, `[data-theme...]`, `.dark`,
  `body`. Keep the first `:root`/`html` definition as primary; record others
  under `token.variants` (`{selector, raw}`) for later theme support.
- Also read `document.documentElement.style` inline vars.
- tier: literal color → `primitive`; refs a primitive → `semantic`; refs a
  semantic (or name contains a component-ish word like button|card|input|nav|
  badge|control) → `component`.
- Ramps: group primitives by regex `^(--.*?)(\d{1,3})$` where the trailing
  number is a scale step (e.g. `--color-blue-500`, `--n-50`, `--gray-12`); a
  group needs ≥3 color stops; sort by step number; name = prefix without
  `--`, `color-` and trailing `-`.
- Ignore non-color tokens in v1 (but keep them in the map, isColor:false).
- Tailwind v4 note: `@theme` vars are emitted under `@layer theme { :root, :host {...} }`.
  If the page uses `@theme inline`, utilities inline values; we still work for
  anything reading the var — fine.

### src/scan/live.js
```js
createSession(model, { storageKey = 'token-dials:' + location.host }) -> Session
Session = {
  set(name, cssValue),        // documentElement.style.setProperty
  setMany(obj),
  reset(name?),               // remove override(s)
  overrides(): {name: value}, // current diff vs original
  original(name): string,
  onChange(fn) -> unsubscribe,
  save(), load(),             // localStorage, includes per-ramp dial params
  rampParams: Map<rampName, params>,  // UI stores dial state here
}
exportDiff(session, model, format) -> string
  format 'css'   -> ":root {\n  --color-blue-500: #4a7fd0; /* was #376fc0 */\n}"
  format 'json'  -> { "--color-blue-500": { "from": "#376fc0", "to": "#4a7fd0", "source": "globals.css" } }
  format 'agent' -> markdown prompt: one-sentence instruction, table of
                    token / old / new / file, note which semantic tokens are
                    affected (usedBy), and "only change these values; keep
                    format (hex vs oklch) consistent with the file".
```
Values are written as hex by default (matches how most files store them);
option to emit oklch.

### src/ui/panel.js  — the overlay
- `mount({ model, session })`, `unmount()`. Host element
  `<token-dials-root>` appended to `<html>` (not body), `position:fixed`,
  `z-index: 2147483646`, shadow root mode `open`.
- Panel: 340px wide, right side, draggable by header, collapsible to a pill.
  Remember position/collapsed in localStorage. Shortcut: `Alt+T` toggles.
  Header: undo, redo, reset all, collapse, close. ⌘Z/⇧⌘Z undo/redo (a
  slider drag = one step). Tokens re-scan automatically when page CSS changes.
- Views (simple tabs at top): **Ramps** (default) · **Changes** (diff + export).
  (Later: Semantic map, Type, Space.)
- **Ramps view**: list of ramps, each a compact row: name + strip of swatches.
  Click a row to expand:
  - Swatch strip (big). Each swatch shows stop label; tiny ▲ if clipped.
    Click a swatch → it becomes the anchor ("pinned") and a color picker +
    hex field appears for it; editing that one color regenerates the whole
    ramp around it (preserve=true at that stop). This is the core interaction.
  - Dials from DIALS: label, slider, value. A small "?" toggles the tip line.
    Dragging a dial updates the page live (rAF-throttled).
  - Before/after: hold the "Compare" button (or press `\`) → temporarily
    reverts to original values while held.
  - "Reset" for the ramp.
  - Contrast hint: under the strip, one line: which steps are readable on
    white / on black (e.g. "Text-safe on white: 600–950"). Tip: "Readable
    means 4.5:1 contrast, the web standard (WCAG AA)."
  - "Used by" line: count + names of semantic tokens that point at this ramp
    (from usedBy), collapsed by default.
- **Changes view**: list of changed tokens (old swatch → new swatch, name),
  per-token revert ×, buttons: **Copy for agent** (agent format), **Copy CSS**,
  **Copy JSON**, **Reset all**. Copy → button text flips to "Copied" for 1.2s.
- Empty state if no ramps found: "No color tokens found on this page." + tip
  about CSS variables.
- Visual style: dogfood the playground palette (dark, tinted neutral, hue ~263,
  monospace, hairlines, 10px radius). Palette:
  ```
  --bg #0a0a0b  --panel #0d0e10  --field #121417  --btn #15181c
  --btn-hover #1d2128  --track #272b33  --faint #585d66  --muted #7c818b
  --fg-dim #b4b9c2  --fg #f2f4f8  --accent #a0bbf0  --accent-dim #637aa8
  --on-accent #0e141f  --line rgba(255,255,255,.09)  --line-mid rgba(255,255,255,.18)
  --danger #ef7a7a  --ok #7fd6a4
  font: ui-monospace,"SF Mono",Menlo,monospace 12px
  ```
  Panel gets a subtle backdrop shadow and 1px --line-mid border. Must stay
  legible over any page.

### src/index.js
Idempotent: `window.TokenDials.toggle()`; first open runs `scanTokens`,
`createSession().load()` (re-applies saved overrides), mounts panel.
Auto-opens if `localStorage['token-dials:open']==='1'`.
Re-scan button in header (for HMR).

### Build
`package.json` script `build`: `esbuild src/index.js --bundle --format=iife
--outfile=dist/token-dials.js` and copy to `extension/token-dials.js`.
`npm test` → `node --test test/`.
