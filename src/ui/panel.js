// The overlay. Lives in a shadow root on <html> so page CSS can't reach it.
// mount({ model, session, onRescan?, onClose? }) / unmount()

import { parseColor, toCss, hexToRgb, contrast, mod360 } from '../core/color.js';
import { buildRamp, fitRamp, DIALS, STOPS } from '../core/ramp.js';
import { exportDiff } from '../scan/live.js';
import { CSS } from './styles.js';

const UI_KEY = 'token-dials:ui';
const PANEL_W = 340;
const WHITE = { r: 1, g: 1, b: 1 };
const BLACK = { r: 0, g: 0, b: 0 };
const AA = 4.5;

let current = null;

export function mount(opts) {
  if (current) unmount();
  current = createPanel(opts);
  return current;
}

export function unmount() {
  if (!current) return;
  current.destroy();
  current = null;
}

// ------------------------------------------------------------------ helpers

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

// "*chroma*" → <em>chroma</em>, without innerHTML.
function richText(str) {
  const frag = document.createDocumentFragment();
  String(str).split('*').forEach((part, i) => {
    if (!part) return;
    frag.append(i % 2 ? h('em', { text: part }) : document.createTextNode(part));
  });
  return frag;
}

const hexCache = new Map();
function toHex(value) {
  if (!value) return null;
  const key = String(value).trim();
  if (hexCache.has(key)) return hexCache.get(key);
  let out = null;
  try {
    const c = parseColor(key);
    if (c) out = toCss(c, 'hex');
  } catch { /* unparseable */ }
  if (hexCache.size > 2000) hexCache.clear();
  hexCache.set(key, out);
  return out;
}

function fmtRanges(labels, passIdx) {
  if (!passIdx.length) return 'none';
  const groups = [];
  let start = passIdx[0], prev = passIdx[0];
  for (let k = 1; k <= passIdx.length; k++) {
    const i = passIdx[k];
    if (i === prev + 1) { prev = i; continue; }
    groups.push(start === prev ? `${labels[start]}` : `${labels[start]}–${labels[prev]}`);
    start = prev = i;
  }
  return groups.join(', ');
}

function loadUi() {
  try { return JSON.parse(localStorage.getItem(UI_KEY)) || {}; } catch { return {}; }
}
function saveUi(ui) {
  try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch { /* private mode */ }
}

function isEditable(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const t = (el.type || 'text').toLowerCase();
    return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color'].includes(t);
  }
  return false;
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:-1000px;left:-1000px;opacity:0;';
  (document.body || document.documentElement).append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

// "L 0.72 C 0.124 H 160" readout for swatch tooltips.
function lchText(hex) {
  const c = parseColor(hex || '');
  return c ? `L ${c.L.toFixed(2)} C ${c.C.toFixed(3)} H ${Math.round(c.H)}` : '';
}

// Per-dial value formatting. Plain numbers people can read at a glance.
function fmtDial(key, v, ctx) {
  switch (key) {
    case 'H': return `${Math.round(mod360(v))}°`;
    case 'C': return v.toFixed(3).replace(/^0/, '');
    case 'lMax':
    case 'lMin': return `${Math.round(v * 100)}%`;
    case 'chromaCurve': return `${Math.round(v * 100)}%`;
    case 'chromaPeak': return String(ctx.stops[v] ?? v);
    case 'hueShift': return `${v > 0 ? '+' : ''}${Math.round(v)}°`;
    default: return String(v);
  }
}

// ------------------------------------------------------------------ panel

function createPanel({ model, session, onRescan, onClose }) {
  const ui = { right: 16, top: 16, collapsed: false, tab: 'ramps', open: null, ...loadUi() };
  const cleanups = [];
  const listen = (target, type, fn, opts) => {
    target.addEventListener(type, fn, opts);
    cleanups.push(() => target.removeEventListener(type, fn, opts));
  };

  // ---- host + shadow
  const host = document.createElement('token-dials-root');
  host.style.cssText =
    'position:fixed;top:0;left:0;width:0;height:0;z-index:2147483646;';
  const root = host.attachShadow({ mode: 'open' });
  root.append(h('style', { text: CSS }));

  const shell = h('div', { class: 'shell' });
  root.append(shell);
  document.documentElement.append(host);

  // Keep page key handlers out of the panel.
  for (const type of ['keydown', 'keyup', 'keypress']) {
    listen(root, type, (e) => {
      if (type !== 'keypress' && e.key === '\\' && !e.altKey && !e.metaKey && !e.ctrlKey && !isEditable(e.composedPath()[0])) {
        e.preventDefault();
        if (type === 'keydown' && !e.repeat) compareOn();
        if (type === 'keyup') compareOff();
      }
      e.stopPropagation();
    });
  }

  // Hold `\` while focus is on the page too.
  listen(window, 'keydown', (e) => {
    if (e.key !== '\\' || e.repeat || e.altKey || e.metaKey || e.ctrlKey) return;
    if (isEditable(e.target)) return;
    e.preventDefault();
    compareOn();
  });
  listen(window, 'keyup', (e) => { if (e.key === '\\') compareOff(); });
  listen(window, 'blur', () => compareOff());
  listen(window, 'resize', () => placeShell());

  // ---- persistence of dial state
  let saveTimer = 0;
  const scheduleSave = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { try { session.save(); } catch (e) { console.warn('[token-dials] save failed', e); } }, 350);
  };
  const flushSave = () => {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = 0;
    try { session.save(); } catch { /* ignore */ }
  };

  // ---- current values
  let ovCache = null;
  const overrides = () => (ovCache ||= (session.overrides() || {}));
  const tokenOf = (name) => model.tokens.get(name);
  const currentValue = (name) => {
    const ov = overrides();
    if (name in ov) return ov[name];
    const t = tokenOf(name);
    return t ? (t.resolved || t.raw) : '';
  };
  const originalValue = (name) => {
    const t = tokenOf(name);
    let o = null;
    try { o = session.original(name); } catch { /* ignore */ }
    return toHex(t?.resolved) || toHex(o) || o || t?.raw || '';
  };

  // ---- compare (hold to see the original)
  let comparing = false;
  let compareSaved = null;
  const compareBadge = h('span', { class: 'comparing', text: 'Original', hidden: true });
  // Prefer the session's own hold(); fall back to lifting inline props.
  function compareOn() {
    if (comparing) return;
    comparing = true;
    if (typeof session.hold === 'function') session.hold(true);
    else {
      compareSaved = Object.keys(session.overrides() || {});
      for (const name of compareSaved) document.documentElement.style.removeProperty(name);
    }
    compareBadge.hidden = false;
    for (const b of root.querySelectorAll('[data-compare]')) b.classList.add('is-held');
  }
  function compareOff() {
    if (!comparing) return;
    comparing = false;
    if (typeof session.hold === 'function') session.hold(false);
    else {
      const style = document.documentElement.style;
      for (const [name, v] of Object.entries(session.overrides() || {})) style.setProperty(name, v);
      compareSaved = null;
    }
    compareBadge.hidden = true;
    for (const b of root.querySelectorAll('[data-compare]')) b.classList.remove('is-held');
  }

  // ---- header
  const btnUndo = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Undo', title: 'Undo (⌘Z)', text: '↶' });
  const btnRedo = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Redo', title: 'Redo (⇧⌘Z)', text: '↷' });
  const btnReset = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Reset all', title: 'Reset all to the page’s original colors', text: '⟲' });
  const btnCollapse = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Collapse', title: 'Collapse (Alt+T hides)', text: '–' });
  const btnClose = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', title: 'Close', text: '×' });
  const head = h('div', { class: 'head' },
    h('span', { class: 'mark', 'aria-hidden': 'true' }),
    h('h2', { class: 'title', text: 'Token Dials' }),
    compareBadge,
    btnUndo, btnRedo, btnReset, h('span', { class: 'head-sep', 'aria-hidden': 'true' }), btnCollapse, btnClose,
  );
  btnUndo.addEventListener('click', () => undo());
  btnRedo.addEventListener('click', () => redo());
  btnReset.addEventListener('click', () => resetAllChanges());
  btnCollapse.addEventListener('click', () => setCollapsed(true));
  btnClose.addEventListener('click', () => { flushSave(); onClose ? onClose() : unmount(); });

  // ---- tabs
  const tabRamps = h('button', { class: 'tab', type: 'button', role: 'tab', text: 'Ramps' });
  const changesBadge = h('span', { class: 'badge', hidden: true });
  const tabChanges = h('button', { class: 'tab', type: 'button', role: 'tab' }, 'Changes', changesBadge);
  const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Views' }, tabRamps, tabChanges);
  const body = h('div', { class: 'body', role: 'tabpanel' });
  tabRamps.addEventListener('click', () => setTab('ramps'));
  tabChanges.addEventListener('click', () => setTab('changes'));
  tabs.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const next = ui.tab === 'ramps' ? 'changes' : 'ramps';
    setTab(next);
    (next === 'ramps' ? tabRamps : tabChanges).focus();
  });

  const panel = h('section', { class: 'panel', 'aria-label': 'Token Dials' }, head, tabs, body);

  // ---- pill
  const pillBadge = h('span', { class: 'badge', hidden: true });
  const pill = h('button', { class: 'pill', type: 'button', title: 'Open Token Dials', 'aria-label': 'Open Token Dials' },
    h('span', { class: 'mark', 'aria-hidden': 'true' }), 'Token Dials', pillBadge);
  shell.append(panel, pill);

  // ---- position + drag
  function placeShell() {
    const w = ui.collapsed ? (pill.offsetWidth || 140) : PANEL_W;
    const maxRight = Math.max(0, window.innerWidth - w - 4);
    const maxTop = Math.max(0, window.innerHeight - 40);
    ui.right = Math.min(Math.max(0, ui.right), maxRight);
    ui.top = Math.min(Math.max(0, ui.top), maxTop);
    shell.style.right = `${ui.right}px`;
    shell.style.top = `${ui.top}px`;
    body.style.maxHeight = `${Math.max(160, window.innerHeight - ui.top - 110)}px`;
  }

  function makeDraggable(handle, { onClick } = {}) {
    let start = null;
    let moved = false;
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (handle === head && e.target.closest('button')) return;
      start = { x: e.clientX, y: e.clientY, right: ui.right, top: ui.top };
      moved = false;
      handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener('pointermove', (e) => {
      if (!start) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      moved = true;
      handle.classList.add('is-dragging');
      ui.right = start.right - dx;
      ui.top = start.top + dy;
      placeShell();
    });
    const end = (e) => {
      if (!start) return;
      start = null;
      handle.classList.remove('is-dragging');
      try { handle.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
      if (moved) saveUi(ui);
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    if (onClick) {
      handle.addEventListener('click', (e) => {
        if (moved) { moved = false; e.preventDefault(); return; }
        onClick(e);
      });
    }
  }
  makeDraggable(head);
  makeDraggable(pill, { onClick: () => setCollapsed(false) });

  function setCollapsed(v) {
    ui.collapsed = v;
    shell.classList.toggle('is-collapsed', v);
    saveUi(ui);
    placeShell();
    (v ? pill : btnCollapse).focus({ preventScroll: true });
  }

  function setTab(tab) {
    ui.tab = tab;
    tabRamps.setAttribute('aria-selected', String(tab === 'ramps'));
    tabChanges.setAttribute('aria-selected', String(tab === 'changes'));
    tabRamps.tabIndex = tab === 'ramps' ? 0 : -1;
    tabChanges.tabIndex = tab === 'changes' ? 0 : -1;
    saveUi(ui);
    renderBody();
  }

  // ------------------------------------------------------------ ramps view

  const ramps = (model.ramps || []).map((ramp) => ({
    ramp,
    params: null,     // buildRamp input
    built: null,      // last buildRamp output
    touched: false,   // has this ramp written overrides?
    el: null,
    refs: null,
  }));
  // Tailwind v4 (and other purgers) only ship the vars a page uses, so a ramp
  // can arrive with gaps (e.g. 100,200,300,500,700). If its steps fit the
  // standard 50–950 scale, treat it as the full ramp: the missing steps are
  // generated, previewed, and exported with the rest so the source stays whole.
  for (const st of ramps) {
    const r = st.ramp;
    if (!r.prefix || r.stops.length >= STOPS.length || r.stops.length < 3) continue;
    if (!r.stops.every((x) => STOPS.includes(x))) continue;
    if (!r.tokens.every((t, i) => t === r.prefix + r.stops[i])) continue;
    st.ramp = { ...r, stops: STOPS.slice(), tokens: STOPS.map((x) => r.prefix + x), present: new Set(r.tokens) };
  }
  const isGhost = (st, t) => !!(st.ramp.present && !st.ramp.present.has(t));
  const rampByToken = new Map();
  for (const st of ramps) for (const t of st.ramp.tokens) rampByToken.set(t, st);

  function rampColors(st) {
    let fill = null;
    return st.ramp.tokens.map((t, i) => {
      const v = toHex(currentValue(t));
      if (v) return v;
      if (isGhost(st, t)) {
        if (!fill) { try { fill = buildRamp(ensureParams(st)).stops; } catch { fill = []; } }
        return fill[i]?.hex || '#000000';
      }
      return '#000000';
    });
  }

  function ensureParams(st) {
    if (st.params) return st.params;
    const { ramp } = st;
    const saved = session.rampParams && session.rampParams.get(ramp.name);
    if (saved) {
      st.params = { ...saved, name: ramp.name, stops: ramp.stops };
      st.touched = true;
      return st.params;
    }
    const colors = [];
    ramp.tokens.forEach((t, i) => {
      const c = parseColor(currentValue(t) || '');
      if (c) colors.push({ stop: ramp.stops[i], L: c.L, C: c.C, H: c.H });
    });
    let params = {};
    const scale = ramp.present ? ramp.stops : undefined;
    try { params = (fitRamp(colors, { scale }) || {}).params || {}; } catch (e) { console.warn('[token-dials] fitRamp failed', e); }
    // fitRamp indexes into `colors`; map back to the ramp's own stop list.
    let anchorIdx = params.anchorIdx ?? Math.floor(ramp.stops.length / 2);
    if (!ramp.present && colors.length !== ramp.stops.length && colors[anchorIdx]) {
      anchorIdx = Math.max(0, ramp.stops.indexOf(colors[anchorIdx].stop));
    }
    const a = colors[anchorIdx] || { L: 0.6, C: 0.1, H: 250 };
    st.params = {
      L: a.L, C: a.C, H: a.H,
      lMax: 0.97, lMin: 0.07, chromaCurve: 0.5, chromaPeak: 0.5, hueShift: 0,
      preserve: true, gamutFit: 1,
      ...params,
      anchorIdx,
      name: ramp.name,
      stops: ramp.stops,
    };
    st.touched = false;
    return st.params;
  }

  // rAF-throttled apply of every dirty ramp.
  const dirty = new Set();
  let raf = 0;
  function schedule(st) {
    dirty.add(st);
    if (raf) return;
    // rAF for smooth drags; the timeout covers throttled/background tabs.
    const id = requestAnimationFrame(flush);
    const to = setTimeout(flush, 64);
    raf = { id, to };
  }
  function flush() {
    if (raf) { cancelAnimationFrame(raf.id); clearTimeout(raf.to); }
    raf = 0;
    if (!dirty.size) return;
    const all = {};
    for (const st of dirty) {
      let built;
      try { built = buildRamp(st.params); } catch (e) { console.warn('[token-dials] buildRamp failed', e); continue; }
      st.built = built;
      st.touched = true;
      st.ramp.tokens.forEach((t, i) => {
        const s = built.stops[i];
        if (s && s.hex) all[t] = s.hex;
      });
      if (session.rampParams) {
        const { name, stops, ...rest } = st.params;
        session.rampParams.set(st.ramp.name, { ...rest });
      }
    }
    const touchedNow = [...dirty];
    dirty.clear();
    session.setMany(all); // onChange repaints
    if (comparing && typeof session.hold !== 'function') {
      // Fallback compare: keep showing the original while held.
      for (const name of Object.keys(all)) document.documentElement.style.removeProperty(name);
    }
    for (const st of touchedNow) syncRampControls(st);
    scheduleSave();
  }

  function resetRamp(st) {
    if (typeof session.resetRamp === 'function') session.resetRamp(st.ramp);
    else for (const t of st.ramp.tokens) session.reset(t);
    clearRampState(st);
    scheduleSave();
    ovCache = null;
    if (st.el) rebuildRampBody(st);
  }
  function clearRampState(st) {
    if (session.rampParams) session.rampParams.delete(st.ramp.name);
    st.params = null;
    st.built = null;
    st.touched = false;
  }

  function pinStop(st, i) {
    const p = ensureParams(st);
    if (p.anchorIdx === i) {
      st.refs?.hexInput.focus();
      return;
    }
    const c = parseColor(currentValue(st.ramp.tokens[i]) || '');
    const n = st.ramp.stops.length;
    const prevK = p.anchorIdx ?? 0;
    // Hue at the new anchor, following the current drift — for grays the
    // parsed hue is noise, so carry the ramp's hue instead.
    const driftH = mod360(p.H + (p.hueShift || 0) * ((i - prevK) / Math.max(1, n - 1)));
    p.anchorIdx = i;
    p.preserve = true;
    if (c) {
      p.L = c.L;
      p.C = c.C;
      p.H = c.C < 0.02 ? driftH : c.H;
    }
    // Pinning alone doesn't change the page; the next edit does.
    syncRampControls(st);
    st.refs?.hexInput.focus();
  }

  function setPinnedColor(st, value) {
    const c = parseColor(value || '');
    if (!c) return false;
    const p = ensureParams(st);
    p.L = c.L;
    p.C = c.C;
    if (c.C >= 0.005) p.H = c.H;
    schedule(st);
    return true;
  }

  function renderRampsView() {
    if (!ramps.length) {
      const colorCount = typeof model.colorTokens === 'function' ? model.colorTokens().length : 0;
      body.append(colorCount
        ? h('div', { class: 'empty' },
            h('p', { text: 'No color ramps found.' }),
            h('p', { text: `Found ${colorCount} colors, but none in numbered steps like blue-500.` }))
        : h('div', { class: 'empty' },
            h('p', { text: 'No color tokens found here.' }),
            h('p', { text: 'This works on sites that use CSS variables.' })));
      return;
    }
    for (const st of ramps) body.append(renderRamp(st));
  }

  function renderRamp(st) {
    const { ramp } = st;
    const isOpen = ui.open === ramp.name;
    const mini = h('span', { class: 'mini', 'aria-hidden': 'true' }, ramp.tokens.map(() => h('span')));
    const dot = h('span', { class: 'dot', title: 'Changed', hidden: true });
    const row = h('button', {
      class: 'ramp-row', type: 'button', 'aria-expanded': String(isOpen),
      title: ramp.prefix ? `${ramp.prefix}*` : ramp.name,
    },
      h('span', { class: 'ramp-name' }, ramp.name, dot),
      mini,
      h('span', { class: 'chev', 'aria-hidden': 'true', text: '›' }),
    );
    const bodyEl = h('div', { class: 'ramp-body' });
    const el = h('div', { class: `ramp${isOpen ? ' is-open' : ''}` }, row, bodyEl);
    st.el = el;
    st.mini = mini;
    st.dot = dot;
    st.bodyEl = bodyEl;
    st.refs = null;

    row.addEventListener('click', () => {
      const opening = ui.open !== ramp.name;
      for (const other of ramps) {
        if (other.el && other !== st && other.el.classList.contains('is-open')) {
          other.el.classList.remove('is-open');
          other.el.querySelector('.ramp-row').setAttribute('aria-expanded', 'false');
          other.bodyEl.replaceChildren();
          other.refs = null;
        }
      }
      ui.open = opening ? ramp.name : null;
      saveUi(ui);
      el.classList.toggle('is-open', opening);
      row.setAttribute('aria-expanded', String(opening));
      if (opening) rebuildRampBody(st);
      else { bodyEl.replaceChildren(); st.refs = null; }
    });

    if (isOpen) rebuildRampBody(st);
    paintRamp(st);
    return el;
  }

  function rebuildRampBody(st) {
    const { ramp } = st;
    const p = ensureParams(st);
    const n = ramp.stops.length;
    const bodyEl = st.bodyEl;
    bodyEl.replaceChildren();

    // Big strip
    const swatches = ramp.tokens.map((t, i) => {
      const b = h('button', {
        class: 'sw', type: 'button',
        'aria-label': `Pin step ${ramp.stops[i]}`,
        onclick: () => pinStop(st, i),
      }, h('span', { class: 'lbl', text: String(ramp.stops[i]) }));
      return b;
    });
    const strip = h('div', { class: 'strip', role: 'group', 'aria-label': `${ramp.name} steps` }, swatches);
    strip.addEventListener('keydown', (e) => {
      const idx = swatches.indexOf(root.activeElement);
      if (idx < 0) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        swatches[Math.min(n - 1, Math.max(0, idx + (e.key === 'ArrowRight' ? 1 : -1)))].focus();
      }
    });

    const clipHint = h('p', { class: 'hint warn', hidden: true, text: '▲ Too vivid for screens, toned down.' });

    // Pinned color editor
    const pickerFace = h('span', { class: 'picker-face' });
    const colorInput = h('input', { type: 'color', 'aria-label': 'Pick pinned color' });
    const hexInput = h('input', { class: 'text-input', type: 'text', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Pinned color' });
    const pinLabel = h('span', { class: 'pin-label' });
    const pinRow = h('div', { class: 'pin' },
      h('label', { class: 'picker', title: 'Pick a color' }, pickerFace, colorInput),
      hexInput, pinLabel);
    colorInput.addEventListener('input', () => {
      hexInput.value = colorInput.value;
      hexInput.classList.remove('is-error');
      setPinnedColor(st, colorInput.value);
    });
    hexInput.addEventListener('input', () => {
      const ok = setPinnedColor(st, hexInput.value);
      hexInput.classList.toggle('is-error', !ok && hexInput.value.trim() !== '');
    });
    hexInput.addEventListener('blur', () => { hexInput.classList.remove('is-error'); syncRampControls(st); });
    hexInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') hexInput.blur(); });
    const pinHint = h('p', { class: 'hint', text: 'Click a step to pin it. The rest follow.' });

    // Contrast + used-by lines
    const contrastVal = h('span', { class: 'v' });
    const contrastTip = h('div', { class: 'tip', hidden: true }, richText('Readable means 4.5:1 contrast, the web standard (*WCAG AA*).'));
    const contrastQ = qButton(contrastTip);
    const contrastVal2 = h('span', { class: 'v' });
    const contrastLine = h('div', { class: 'line' }, contrastVal, contrastQ);
    const contrastLine2 = h('div', { class: 'line' }, contrastVal2);

    // Ramp.usedBy (direct users outside the ramp) when the scanner provides it.
    const used = new Set(ramp.usedBy || []);
    if (!ramp.usedBy) {
      const own = new Set(ramp.tokens);
      for (const t of ramp.tokens) for (const u of (tokenOf(t)?.usedBy || [])) if (!own.has(u)) used.add(u);
    }
    let usedEl = null;
    if (used.size) {
      const list = h('ul', { class: 'used-list', hidden: true },
        [...used].sort().map((u) => h('li', { text: u, title: u })));
      const toggle = h('button', { class: 'link', type: 'button', 'aria-expanded': 'false',
        text: `Used by ${used.size} token${used.size === 1 ? '' : 's'}` });
      toggle.addEventListener('click', () => {
        list.hidden = !list.hidden;
        toggle.setAttribute('aria-expanded', String(!list.hidden));
      });
      usedEl = h('div', { class: 'line', style: 'display:block' }, toggle, list);
    }

    // Dials
    const dialRefs = {};
    const dialsEl = h('div', { class: 'dials' });
    for (const d of DIALS) {
      const isStop = d.format === 'stop' || d.key === 'chromaPeak';
      const range = h('input', {
        type: 'range',
        min: String(isStop ? 0 : d.min),
        max: String(isStop ? n - 1 : d.max),
        step: String(isStop ? 1 : d.step),
        id: `td-${ramp.name}-${d.key}`,
      });
      const val = h('output', { class: 'dial-val', for: range.id });
      const tip = h('div', { class: 'tip', hidden: true }, richText(d.tip || ''));
      const label = h('label', { for: range.id, text: d.label });
      range.setAttribute('aria-label', d.label);
      range.addEventListener('input', () => {
        const pp = ensureParams(st);
        const v = parseFloat(range.value);
        pp[d.key] = isStop ? v / Math.max(1, n - 1) : v;
        val.textContent = fmtDial(d.key, v, { stops: ramp.stops });
        schedule(st);
      });
      dialsEl.append(h('div', { class: 'dial' },
        h('div', { class: 'dial-row' }, label, qButton(tip, d.label), range, val),
        tip));
      dialRefs[d.key] = { range, val, isStop };
    }

    // Actions
    const compareBtn = h('button', { class: 'btn grow', type: 'button', 'data-compare': '', title: 'Or hold \\ anywhere', text: 'Hold to compare' });
    const onDown = (e) => { e.preventDefault(); compareOn(); };
    compareBtn.addEventListener('pointerdown', onDown);
    compareBtn.addEventListener('pointerup', compareOff);
    compareBtn.addEventListener('pointerleave', compareOff);
    compareBtn.addEventListener('pointercancel', compareOff);
    compareBtn.addEventListener('keydown', (e) => {
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); compareOn(); }
    });
    compareBtn.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') compareOff(); });
    compareBtn.addEventListener('blur', compareOff);
    const resetBtn = h('button', { class: 'btn btn-danger', type: 'button', text: 'Reset', title: `Put ${ramp.name} back` });
    resetBtn.addEventListener('click', () => resetRamp(st));

    bodyEl.append(
      strip,
      clipHint,
      pinRow,
      pinHint,
      dialsEl,
      contrastLine, contrastLine2, contrastTip,
      usedEl,
      h('div', { class: 'btn-row' }, compareBtn, resetBtn),
    );

    st.refs = { swatches, clipHint, pickerFace, colorInput, hexInput, pinLabel, contrastVal, contrastVal2, dialRefs };
    syncRampControls(st);
    paintRamp(st);
  }

  function qButton(tipEl, what) {
    const b = h('button', { class: 'q', type: 'button', text: '?', 'aria-expanded': 'false',
      'aria-label': what ? `What is ${what}?` : 'More info' });
    b.addEventListener('click', () => {
      tipEl.hidden = !tipEl.hidden;
      b.setAttribute('aria-expanded', String(!tipEl.hidden));
    });
    return b;
  }

  // Dial positions, pinned color, track gradients — from params.
  function syncRampControls(st) {
    const r = st.refs;
    if (!r || !st.params) return;
    const p = st.params;
    const { stops } = st.ramp;
    const n = stops.length;
    for (const [key, ref] of Object.entries(r.dialRefs)) {
      const raw = p[key];
      if (raw == null) continue;
      const v = ref.isStop ? Math.round(raw * Math.max(1, n - 1)) : raw;
      if (root.activeElement !== ref.range || !ref.range.matches(':active')) ref.range.value = String(v);
      ref.val.textContent = fmtDial(key, ref.isStop ? Number(ref.range.value) : v, { stops });
    }

    // Informative tracks.
    const L = Math.min(0.85, Math.max(0.45, p.L ?? 0.6)).toFixed(3);
    const Cv = Math.max(p.C ?? 0, 0.1).toFixed(3);
    const H = (p.H ?? 0).toFixed(1);
    const setTrack = (key, bg) => {
      const ref = r.dialRefs[key];
      if (!ref) return;
      ref.range.style.background = bg;
      ref.range.classList.add('has-grad');
    };
    const hueStops = [];
    for (let a = 0; a <= 360; a += 30) hueStops.push(`oklch(${L} ${Cv} ${a})`);
    setTrack('H', `linear-gradient(to right, ${hueStops.join(', ')})`);
    setTrack('C', `linear-gradient(to right, oklch(${L} 0 ${H}), oklch(${L} 0.37 ${H}))`);
    setTrack('lMax', `linear-gradient(to right, oklch(0.5 ${(p.C * 0.4 || 0).toFixed(3)} ${H}), oklch(1 0 ${H}))`);
    setTrack('lMin', `linear-gradient(to right, oklch(0 0 ${H}), oklch(0.5 ${(p.C * 0.4 || 0).toFixed(3)} ${H}))`);
    const shiftStops = [];
    for (let s = -60; s <= 60; s += 20) shiftStops.push(`oklch(${L} ${Cv} ${mod360((p.H ?? 0) + s).toFixed(1)})`);
    setTrack('hueShift', `linear-gradient(to right, ${shiftStops.join(', ')})`);

    // Pinned color
    const k = p.anchorIdx ?? 0;
    let pinnedHex = null;
    if (st.built && st.built.stops[k]) pinnedHex = st.built.stops[k].hex;
    if (!pinnedHex) pinnedHex = toHex(currentValue(st.ramp.tokens[k]));
    if (!pinnedHex) { try { pinnedHex = toCss({ L: p.L, C: p.C, H: p.H }, 'hex'); } catch { pinnedHex = '#000000'; } }
    r.pickerFace.style.background = pinnedHex;
    if (/^#[0-9a-f]{6}$/i.test(pinnedHex)) r.colorInput.value = pinnedHex;
    if (root.activeElement !== r.hexInput) {
      r.hexInput.value = pinnedHex;
      r.hexInput.classList.remove('is-error');
    }
    r.pinLabel.replaceChildren('Pinned ', h('b', { text: String(stops[k]) }));
    r.swatches.forEach((s, i) => {
      s.classList.toggle('is-pinned', i === k);
      s.setAttribute('aria-pressed', String(i === k));
    });
  }

  // Swatch colors, contrast, clip markers — from live values.
  function paintRamp(st) {
    const colors = rampColors(st);
    const ov = overrides();
    if (st.mini) [...st.mini.children].forEach((s, i) => { s.style.background = colors[i]; });
    if (st.dot) st.dot.hidden = !st.ramp.tokens.some((t) => t in ov);
    const r = st.refs;
    if (!r) return;
    const labels = st.ramp.stops;
    const onWhite = [], onBlack = [];
    let anyClip = false;
    colors.forEach((hex, i) => {
      const sw = r.swatches[i];
      const rgb = hexToRgb(hex) || BLACK;
      const cw = contrast(rgb, WHITE);
      const cb = contrast(rgb, BLACK);
      if (cw >= AA) onWhite.push(i);
      if (cb >= AA) onBlack.push(i);
      sw.style.background = hex;
      sw.style.color = cw > cb ? '#fff' : '#000';
      const clipped = !!(st.built && st.touched && st.built.stops[i]?.clipped && st.ramp.tokens[i] in ov);
      anyClip ||= clipped;
      let mark = sw.querySelector('.clip');
      if (clipped && !mark) sw.append(mark = h('span', { class: 'clip', 'aria-hidden': 'true', text: '▲' }));
      else if (!clipped && mark) mark.remove();
      const tok = st.ramp.tokens[i];
      const ghost = isGhost(st, tok);
      sw.classList.toggle('is-ghost', ghost);
      sw.title = `${tok}\n${hex}  ${lchText(hex)}${clipped ? '\n▲ toned down to fit screens' : ''}${ghost ? '\nNot used on this page. Filled in to match.' : ''}`;
    });
    r.clipHint.hidden = !anyClip;
    r.contrastVal.textContent = `Text-safe on white: ${fmtRanges(labels, onWhite)}`;
    r.contrastVal2.textContent = `Text-safe on black: ${fmtRanges(labels, onBlack)}`;
  }

  // ------------------------------------------------------------ changes view

  function renderChangesView() {
    const ov = overrides();
    const names = Object.keys(ov);
    if (!names.length) {
      body.append(h('div', { class: 'empty' },
        h('p', { text: 'No changes yet.' }),
        h('p', { text: 'Move a dial and it shows up here.' })));
    } else {
      const list = h('ul', { class: 'changes' });
      for (const name of names) {
        const from = originalValue(name);
        const to = toHex(ov[name]) || ov[name];
        const x = h('button', { class: 'icon-btn', type: 'button', text: '×',
          'aria-label': `Undo ${name}`, title: 'Undo this one' });
        x.addEventListener('click', () => {
          session.reset(name);
          const st = rampByToken.get(name);
          ovCache = null;
          if (st && !st.ramp.tokens.some((t) => t in overrides())) clearRampState(st);
          scheduleSave();
        });
        list.append(h('li', { class: 'chg', title: `${name}\n${from} → ${to}` },
          h('span', { class: 'chip', style: `background:${from}` }),
          h('span', { class: 'arrow', 'aria-hidden': 'true', text: '→' }),
          h('span', { class: 'chip', style: `background:${to}` }),
          h('span', { class: 'chg-name', text: name }),
          x));
      }
      body.append(list);
    }

    const exportBtn = (text, fmt, cls) => {
      const b = h('button', { class: `btn ${cls || ''}`, type: 'button', text, disabled: !names.length });
      b.addEventListener('click', async () => {
        let out = '';
        try { out = exportDiff(session, model, fmt); } catch (e) { console.warn('[token-dials] export failed', e); }
        if (typeof out !== 'string') out = JSON.stringify(out, null, 2);
        const ok = out ? await copyText(out) : false;
        b.textContent = ok ? 'Copied' : 'Copy failed';
        setTimeout(() => { b.textContent = text; }, 1200);
      });
      return b;
    };
    const resetAll = h('button', { class: 'btn btn-danger', type: 'button', text: 'Reset all', disabled: !names.length });
    resetAll.addEventListener('click', () => resetAllChanges());

    body.append(h('div', { class: 'export' },
      h('p', { class: 'hint', text: names.length ? 'Hand these to an agent to make them real.' : 'Nothing to export yet.' }),
      h('div', { class: 'btn-row' },
        exportBtn('Copy for agent', 'agent', 'btn-primary grow'),
        exportBtn('Copy CSS', 'css'),
        exportBtn('Copy JSON', 'json')),
      h('div', { class: 'btn-row' }, resetAll)));
  }

  // ------------------------------------------------------------ render

  function renderBody() {
    ovCache = null;
    const scroll = body.scrollTop;
    body.replaceChildren();
    for (const st of ramps) { st.el = null; st.refs = null; st.mini = null; st.dot = null; }
    if (ui.tab === 'changes') renderChangesView();
    else renderRampsView();
    body.scrollTop = scroll;
    updateBadges();
  }

  function updateBadges() {
    const count = Object.keys(overrides()).length;
    for (const b of [changesBadge, pillBadge]) {
      b.hidden = !count;
      b.textContent = String(count);
    }
  }

  // Synchronous on purpose: we're usually already inside the rAF flush,
  // and painting is cheap (background swaps on ~11 swatches per ramp).
  function onSessionChange() {
    ovCache = null;
    if (!restoring) noteEdit();
    if (ui.tab === 'changes') {
      const focusedLabel = root.activeElement?.getAttribute?.('aria-label');
      renderBody();
      if (focusedLabel) {
        const again = [...root.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === focusedLabel);
        (again || tabChanges).focus({ preventScroll: true });
      }
    } else {
      for (const st of ramps) paintRamp(st);
      updateBadges();
    }
  }
  // ------------------------------------------------------------ history
  // Snapshots of {overrides, dial params}. A burst of edits (one slider drag)
  // becomes a single step once things go quiet for HISTORY_IDLE ms. Lives on
  // the session so it survives closing/reopening the panel.
  const HISTORY_IDLE = 350;
  const hist = (session.__history ||= { undo: [], redo: [], stable: null, idle: 0 });
  const snap = () => ({
    ov: { ...(session.overrides() || {}) },
    params: session.rampParams ? JSON.parse(JSON.stringify(Object.fromEntries(session.rampParams))) : {},
  });
  const sameSnap = (a, b) => JSON.stringify(a.ov) === JSON.stringify(b.ov) && JSON.stringify(a.params) === JSON.stringify(b.params);
  if (!hist.stable) hist.stable = snap();
  let restoring = false;

  function noteEdit() {
    clearTimeout(hist.idle);
    hist.idle = setTimeout(commitHistory, HISTORY_IDLE);
    syncHistoryButtons(true);
  }
  function commitHistory() {
    clearTimeout(hist.idle);
    hist.idle = 0;
    const cur = snap();
    if (!sameSnap(cur, hist.stable)) {
      hist.undo.push(hist.stable);
      if (hist.undo.length > 200) hist.undo.shift();
      hist.redo.length = 0;
      hist.stable = cur;
    }
    syncHistoryButtons();
  }
  function restore(state) {
    restoring = true;
    try {
      if (raf) { cancelAnimationFrame(raf.id); clearTimeout(raf.to); raf = 0; dirty.clear(); }
      session.reset();
      if (session.rampParams) {
        session.rampParams.clear();
        for (const [k, v] of Object.entries(state.params)) session.rampParams.set(k, { ...v });
      }
      if (Object.keys(state.ov).length) session.setMany(state.ov);
      for (const st of ramps) { st.params = null; st.built = null; st.touched = false; }
    } finally { restoring = false; }
    ovCache = null;
    scheduleSave();
    renderBody();
    syncHistoryButtons();
  }
  function undo() {
    if (hist.idle) commitHistory();
    if (!hist.undo.length) return false;
    hist.redo.push(hist.stable);
    hist.stable = hist.undo.pop();
    restore(hist.stable);
    return true;
  }
  function redo() {
    if (hist.idle) commitHistory();
    if (!hist.redo.length) return false;
    hist.undo.push(hist.stable);
    hist.stable = hist.redo.pop();
    restore(hist.stable);
    return true;
  }
  function resetAllChanges() {
    if (raf) { cancelAnimationFrame(raf.id); clearTimeout(raf.to); raf = 0; dirty.clear(); }
    session.reset();
    for (const st of ramps) clearRampState(st);
    if (session.rampParams) session.rampParams.clear();
    ovCache = null;
    scheduleSave();
    renderBody();
    commitHistory(); // one undoable step
  }
  function syncHistoryButtons(pending = false) {
    btnUndo.disabled = !(hist.undo.length || pending || hist.idle);
    btnRedo.disabled = !hist.redo.length || pending;
    btnReset.disabled = !Object.keys(session.overrides() || {}).length && !pending;
  }

  // ⌘Z / ⇧⌘Z / Ctrl+Y — inside the panel, or on the page when focus isn't in a field.
  const historyKey = (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (!mod || e.altKey) return false;
    const k = e.key.toLowerCase();
    if (k === 'z') return e.shiftKey ? 'redo' : 'undo';
    if (k === 'y' && e.ctrlKey && !e.metaKey) return 'redo';
    return false;
  };
  const onHistoryKey = (e) => {
    const action = historyKey(e);
    if (!action) return;
    const target = e.composedPath()[0];
    if (isEditable(target) && !(target.type === 'range' || target.type === 'color')) return; // native text undo
    const can = action === 'undo' ? (hist.undo.length || hist.idle) : hist.redo.length;
    if (!can) return;
    e.preventDefault();
    e.stopPropagation();
    action === 'undo' ? undo() : redo();
  };
  listen(window, 'keydown', onHistoryKey, true);

  syncHistoryButtons();
  const unsub = session.onChange(onSessionChange);
  if (typeof unsub === 'function') cleanups.push(unsub);

  // ---- initial
  shell.classList.toggle('is-collapsed', !!ui.collapsed);
  if (ui.tab !== 'changes') ui.tab = 'ramps';
  setTab(ui.tab);
  placeShell();
  requestAnimationFrame(placeShell); // pill width known after layout

  return {
    host,
    root,
    expand: () => setCollapsed(false),
    collapse: () => setCollapsed(true),
    destroy() {
      compareOff();
      flushSave();
      if (raf) { cancelAnimationFrame(raf.id); clearTimeout(raf.to); raf = 0; }
      for (const fn of cleanups.splice(0)) { try { fn(); } catch { /* ignore */ } }
      host.remove();
    },
  };
}
