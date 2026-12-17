// Panel CSS, injected into the shadow root. Palette and feel dogfood the
// OKLCH ramp playground: tinted-neutral darks (hue ~263), monospace,
// hairline rules, 10px radius.

export const CSS = /* css */ `
:host {
  all: initial;
  --bg: #0a0a0b;
  --panel: #0d0e10;
  --field: #121417;
  --btn: #15181c;
  --active: #1a1d22;
  --btn-hover: #1d2128;
  --scroll: #22252b;
  --track: #272b33;
  --faint: #585d66;
  --muted: #7c818b;
  --fg-dim: #b4b9c2;
  --fg: #f2f4f8;
  --accent: #a0bbf0;
  --accent-dim: #637aa8;
  --accent-hi: #b5cbf5;
  --on-accent: #0e141f;
  --line: rgba(255, 255, 255, 0.09);
  --line-mid: rgba(255, 255, 255, 0.18);
  --line-strong: rgba(255, 255, 255, 0.62);
  --danger: #ef7a7a;
  --ok: #7fd6a4;
  --radius: 10px;
  --mono: ui-monospace, "SF Mono", SFMono-Regular, "JetBrains Mono", Menlo, Consolas, monospace;
}

* { box-sizing: border-box; }
[hidden] { display: none !important; }

.shell {
  position: fixed;
  z-index: 2147483646;
  font-family: var(--mono);
  font-size: 12px;
  line-height: 1.45;
  color: var(--fg);
  -webkit-font-smoothing: antialiased;
  color-scheme: dark;
  text-align: left;
  letter-spacing: normal;
}

/* ---------------------------------- panel -------------------------------- */
.panel {
  width: 340px;
  display: flex;
  flex-direction: column;
  background: var(--panel);
  border: 1px solid var(--line-mid);
  border-radius: 14px;
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.55), 0 2px 8px rgba(0, 0, 0, 0.4);
  overflow: hidden;
}
.shell.is-collapsed .panel { display: none; }
.shell:not(.is-collapsed) .pill { display: none; }

.head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 8px 9px 12px;
  border-bottom: 1px solid var(--line);
  cursor: grab;
  user-select: none;
  touch-action: none;
}
.head.is-dragging, .pill.is-dragging { cursor: grabbing; }
.mark {
  flex: 0 0 auto;
  width: 12px; height: 12px; border-radius: 4px;
  background: linear-gradient(140deg, var(--accent), var(--accent-dim), var(--field));
  box-shadow: 0 0 0 1px var(--line-mid);
}
.title {
  flex: 1 1 auto;
  margin: 0;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  white-space: nowrap;
}
.comparing {
  font-size: 10px;
  color: var(--on-accent);
  background: var(--accent);
  border-radius: 6px;
  padding: 1px 6px;
  letter-spacing: 0.03em;
}
.icon-btn {
  appearance: none;
  width: 24px; height: 24px;
  display: inline-grid; place-items: center;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 7px;
  color: var(--muted);
  font: inherit;
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
  padding: 0;
}
.icon-btn:hover:not(:disabled) { background: var(--btn-hover); color: var(--fg); }
.icon-btn:disabled { opacity: .35; cursor: default; }
.head-sep { width: 1px; height: 14px; background: var(--line-mid); margin: 0 2px; }

/* ---------------------------------- tabs --------------------------------- */
.tabs {
  display: flex;
  gap: 2px;
  padding: 6px 8px 0;
  border-bottom: 1px solid var(--line);
}
.tab {
  appearance: none;
  background: transparent;
  border: 0;
  border-bottom: 2px solid transparent;
  color: var(--muted);
  font: inherit;
  padding: 5px 8px 7px;
  cursor: pointer;
  display: inline-flex; align-items: center; gap: 6px;
}
.tab:hover { color: var(--fg-dim); }
.tab[aria-selected="true"] { color: var(--fg); border-bottom-color: var(--accent); }
.badge {
  min-width: 16px;
  padding: 0 5px;
  border-radius: 8px;
  background: var(--accent);
  color: var(--on-accent);
  font-size: 10px;
  font-weight: 600;
  line-height: 16px;
  text-align: center;
}

.body {
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 8px;
}
.body::-webkit-scrollbar { width: 8px; }
.body::-webkit-scrollbar-thumb { background: var(--scroll); border-radius: 8px; }

/* ---------------------------------- ramps -------------------------------- */
.ramp {
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--bg);
  margin-bottom: 6px;
}
.ramp.is-open { border-color: var(--line-mid); }
.ramp-row {
  appearance: none;
  width: 100%;
  display: grid;
  grid-template-columns: 84px minmax(0, 1fr) 12px;
  align-items: center;
  gap: 8px;
  background: transparent;
  border: 0;
  border-radius: var(--radius);
  color: var(--fg-dim);
  font: inherit;
  padding: 7px 8px;
  cursor: pointer;
  text-align: left;
}
.ramp-row:hover { color: var(--fg); background: var(--field); }
.ramp-name {
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--accent);
}
.ramp-name .dot {
  display: inline-block; width: 5px; height: 5px; border-radius: 50%;
  background: var(--ok); margin-left: 5px; vertical-align: middle;
}
.chev { color: var(--faint); transition: transform 0.12s; }
.ramp.is-open .chev { transform: rotate(90deg); }
.mini {
  display: flex;
  height: 14px;
  border-radius: 4px;
  overflow: hidden;
  box-shadow: inset 0 0 0 1px var(--line);
}
.mini span { flex: 1; }

.ramp-body { padding: 4px 10px 10px; }
.ramp:not(.is-open) .ramp-body { display: none; }

.strip {
  display: flex;
  gap: 2px;
  margin: 2px 0 6px;
}
.sw {
  appearance: none;
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  height: 44px;
  border: 0;
  border-radius: 5px;
  padding: 0 0 3px;
  font: inherit;
  font-size: 9px;
  cursor: pointer;
  display: flex; align-items: flex-end; justify-content: center;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.06);
}
.sw:first-child { border-top-left-radius: 8px; border-bottom-left-radius: 8px; }
.sw:last-child { border-top-right-radius: 8px; border-bottom-right-radius: 8px; }
.sw:hover { transform: translateY(-1px); }
.sw.is-pinned {
  box-shadow: 0 0 0 2px var(--panel), 0 0 0 3.5px var(--accent);
  z-index: 1;
}
.sw .clip {
  position: absolute; top: 2px; right: 3px;
  font-size: 8px; line-height: 1;
}

.pin {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 8px 0 4px;
}
.picker { position: relative; flex: 0 0 auto; width: 28px; height: 28px; cursor: pointer; }
.picker input {
  position: absolute; inset: 0; width: 100%; height: 100%;
  opacity: 0; cursor: pointer; border: 0; padding: 0;
}
.picker-face {
  display: block; width: 28px; height: 28px; border-radius: 8px;
  box-shadow: inset 0 0 0 1px var(--line-mid);
}
.picker:focus-within .picker-face { box-shadow: 0 0 0 2px var(--accent); }
.pin-label { flex: 0 0 auto; color: var(--muted); font-size: 11px; white-space: nowrap; }
.pin-label b { color: var(--fg); font-weight: 600; }

.text-input {
  flex: 1 1 auto;
  min-width: 0;
  background: var(--field);
  border: 1px solid var(--line-mid);
  border-radius: 8px;
  color: var(--fg);
  font: inherit;
  padding: 5px 8px;
  outline: none;
}
.text-input:focus { border-color: var(--accent-dim); }
.text-input.is-error { border-color: var(--danger); }

.hint {
  margin: 4px 0 0;
  font-size: 11px;
  color: var(--faint);
}
.hint.warn { color: var(--fg-dim); }
.line {
  display: flex; align-items: center; gap: 6px;
  margin: 4px 0 0;
  font-size: 11px;
  color: var(--muted);
}
.line .v { color: var(--fg-dim); }

/* ---------------------------------- dials -------------------------------- */
.dials {
  margin: 10px 0 4px;
  padding-top: 8px;
  border-top: 1px solid var(--line);
}
.dial { margin: 0 0 6px; }
.dial-row {
  display: grid;
  grid-template-columns: 106px 16px minmax(0, 1fr) 44px;
  align-items: center;
  gap: 6px;
  min-height: 22px;
}
.dial-row label {
  font-size: 11px;
  color: var(--fg-dim);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dial-val {
  font-size: 11px;
  color: var(--fg);
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.q {
  appearance: none;
  width: 16px; height: 16px;
  border-radius: 50%;
  border: 1px solid var(--line-mid);
  background: transparent;
  color: var(--faint);
  font: inherit;
  font-size: 9px;
  line-height: 1;
  padding: 0;
  cursor: pointer;
  display: inline-grid; place-items: center;
}
.q:hover, .q[aria-expanded="true"] { color: var(--fg); border-color: var(--accent-dim); }
.tip {
  margin: 3px 0 4px;
  padding: 5px 8px;
  border-left: 2px solid var(--accent-dim);
  background: var(--field);
  border-radius: 0 6px 6px 0;
  font-size: 11px;
  color: var(--fg-dim);
}
.tip em { color: var(--accent); font-style: normal; }

input[type="range"] {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 4px;
  margin: 0;
  border-radius: 4px;
  background: var(--track);
  outline: none;
  cursor: pointer;
}
input[type="range"].has-grad { height: 8px; box-shadow: inset 0 0 0 1px var(--line); }
input[type="range"]::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 13px; height: 13px;
  border-radius: 50%;
  background: var(--fg);
  border: 0;
  box-shadow: 0 0 0 2px var(--panel), 0 1px 3px rgba(0, 0, 0, 0.6);
  cursor: grab;
}
input[type="range"]::-moz-range-thumb {
  width: 13px; height: 13px; border-radius: 50%;
  background: var(--fg); border: 0;
  box-shadow: 0 0 0 2px var(--panel);
}
input[type="range"]:focus-visible::-webkit-slider-thumb {
  box-shadow: 0 0 0 2px var(--panel), 0 0 0 4px var(--accent);
}

/* -------------------------------- buttons -------------------------------- */
.btn-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.btn {
  appearance: none;
  background: var(--btn);
  border: 1px solid var(--line-mid);
  border-radius: 8px;
  color: var(--fg-dim);
  font: inherit;
  font-size: 11px;
  padding: 6px 10px;
  cursor: pointer;
  user-select: none;
}
.btn:hover { background: var(--btn-hover); color: var(--fg); }
.btn.is-held { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
.btn-primary { background: var(--accent); color: var(--on-accent); border-color: var(--accent); font-weight: 600; }
.btn-primary:hover { background: var(--accent-hi); color: var(--on-accent); }
.btn-danger:hover { color: var(--danger); border-color: rgba(239, 122, 122, 0.5); }
.btn.grow { flex: 1 1 auto; }
.link {
  appearance: none; background: none; border: 0; padding: 0;
  font: inherit; font-size: 11px; color: var(--muted); cursor: pointer;
  text-decoration: underline; text-decoration-color: var(--line-mid); text-underline-offset: 2px;
}
.link:hover { color: var(--fg); }
.used-list {
  margin: 4px 0 0; padding: 0; list-style: none;
  font-size: 10.5px; color: var(--fg-dim);
  max-height: 120px; overflow-y: auto;
}
.used-list li { padding: 1px 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* -------------------------------- changes -------------------------------- */
.changes { list-style: none; margin: 0; padding: 0; }
.chg {
  display: grid;
  grid-template-columns: 16px 10px 16px minmax(0, 1fr) 22px;
  align-items: center;
  gap: 6px;
  padding: 4px 2px;
  border-bottom: 1px solid var(--line);
}
.chip { width: 16px; height: 16px; border-radius: 4px; box-shadow: inset 0 0 0 1px var(--line-mid); }
.arrow { color: var(--faint); font-size: 10px; text-align: center; }
.chg-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--fg-dim); font-size: 11px; }
.chg .icon-btn { width: 20px; height: 20px; font-size: 13px; }
.export { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--line); }
.export .btn-row { margin-top: 6px; }

.empty { padding: 18px 8px 20px; text-align: center; }
.empty p { margin: 0; color: var(--fg-dim); }
.empty p + p { margin-top: 4px; color: var(--faint); font-size: 11px; }

/* --------------------------------- pill ---------------------------------- */
.pill {
  appearance: none;
  display: inline-flex; align-items: center; gap: 8px;
  background: var(--panel);
  border: 1px solid var(--line-mid);
  border-radius: 999px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
  color: var(--fg);
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  padding: 7px 12px 7px 10px;
  cursor: pointer;
  touch-action: none;
  user-select: none;
}
.pill:hover { background: var(--btn); }

/* --------------------------------- focus --------------------------------- */
button:focus { outline: none; }
button:focus-visible, .text-input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.sw:focus-visible { outline: 2px solid var(--fg); outline-offset: 1px; z-index: 2; }

@media (prefers-reduced-motion: reduce) {
  .chev, .sw { transition: none; }
  .sw:hover { transform: none; }
}

.sw.is-ghost { outline: 1px dashed var(--line-strong); outline-offset: -3px; }
`;
