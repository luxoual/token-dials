/* ------------------------------------------------------------------
   live.js — apply / revert token overrides on the page, persist them,
   and export the diff (CSS, JSON, or a ready-to-paste agent prompt).

   Overrides are inline custom properties on <html>. Stylesheets are
   never touched, so reverting is always exact.
------------------------------------------------------------------ */
import { parseColor, toCss } from '../core/color.js';
import { affectedBy } from './tokens.js';

const norm = (v) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

function defaultKey() {
  try { return 'token-dials:' + globalThis.location.host; } catch { return 'token-dials:local'; }
}
function defaultStorage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

/**
 * @param {TokenModel} model
 * @param {{storageKey?:string, doc?:Document, storage?:Storage, autosave?:boolean}} opts
 */
export function createSession(model, opts = {}) {
  const doc = opts.doc || globalThis.document;
  const storage = opts.storage !== undefined ? opts.storage : defaultStorage();
  const storageKey = opts.storageKey || defaultKey();
  const autosave = opts.autosave !== false;
  const style = doc.documentElement.style;

  const overrides = new Map();     // name -> css value (what we set)
  const pageInline = new Map();    // name -> {value, priority} the page itself had inline before us
  const rampParams = new Map();    // rampName -> dial params (owned by the UI)
  const listeners = new Set();
  let held = false;                // "compare" mode: originals temporarily showing
  let saveTimer = null;

  const apply = (name, value) => style.setProperty(name, value);
  const unapply = (name) => {
    const prev = pageInline.get(name);
    if (prev) style.setProperty(name, prev.value, prev.priority);
    else style.removeProperty(name);
  };
  const remember = (name) => {
    if (pageInline.has(name) || overrides.has(name)) return;
    const v = style.getPropertyValue(name);
    if (v) pageInline.set(name, { value: v, priority: style.getPropertyPriority ? style.getPropertyPriority(name) : '' });
  };

  function original(name) {
    const t = model && model.tokens && model.tokens.get(name);
    if (t) return t.resolved || t.raw || '';
    const p = pageInline.get(name);
    return p ? p.value.trim() : '';
  }

  function emit() {
    for (const fn of listeners) { try { fn(session); } catch (e) { console.error('[token-dials]', e); } }
    if (autosave && storage) {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => session.save(), 150);
      if (saveTimer && saveTimer.unref) saveTimer.unref();
    }
  }

  function setOne(name, value) {
    value = String(value).trim();
    const orig = original(name);
    if (orig && (norm(orig) === norm(value) || sameColor(orig, value))) {
      if (!overrides.has(name)) return false;
      overrides.delete(name);
      if (!held) unapply(name);
      return true;
    }
    if (overrides.get(name) === value) return false;
    remember(name);
    overrides.set(name, value);
    if (!held) apply(name, value);
    return true;
  }

  const session = {
    storageKey,
    rampParams,

    set(name, value) { if (setOne(name, value)) emit(); },

    setMany(obj) {
      let changed = false;
      for (const [k, v] of Object.entries(obj || {})) changed = setOne(k, v) || changed;
      if (changed) emit();
    },

    /** Remove one override, or all of them (and all ramp params) when called with no name. */
    reset(name) {
      if (name === undefined) {
        if (!overrides.size && !rampParams.size) return;
        for (const n of overrides.keys()) if (!held) unapply(n);
        overrides.clear();
        rampParams.clear();
      } else {
        if (!overrides.has(name)) return;
        overrides.delete(name);
        if (!held) unapply(name);
      }
      emit();
    },

    /** Reset every token of a ramp, plus its stored dial params. */
    resetRamp(ramp) {
      let changed = rampParams.delete(ramp.name);
      for (const n of ramp.tokens) if (overrides.has(n)) { overrides.delete(n); if (!held) unapply(n); changed = true; }
      if (changed) emit();
    },

    setRampParams(rampName, params) {
      rampParams.set(rampName, params);
      emit();
    },

    overrides() { return Object.fromEntries(overrides); },
    has(name) { return overrides.has(name); },
    get size() { return overrides.size; },
    original,
    /** Current effective value: override if any, else original. */
    value(name) { return overrides.has(name) ? overrides.get(name) : original(name); },

    /** Compare: true → show originals (overrides kept in memory), false → re-apply. */
    hold(on) {
      on = !!on;
      if (on === held) return;
      held = on;
      for (const [n, v] of overrides) on ? unapply(n) : apply(n, v);
    },
    get held() { return held; },

    /** Run fn with overrides temporarily removed (e.g. to re-scan originals). */
    withOriginals(fn) {
      const was = held;
      session.hold(true);
      try { return fn(); } finally { session.hold(was); }
    },

    /** Swap in a fresh model (after a re-scan); keeps overrides. */
    setModel(m) { model = m; },

    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },

    save() {
      clearTimeout(saveTimer);
      if (!storage) return;
      try {
        if (!overrides.size && !rampParams.size) storage.removeItem(storageKey);
        else storage.setItem(storageKey, JSON.stringify({
          v: 1,
          overrides: Object.fromEntries(overrides),
          rampParams: Object.fromEntries(rampParams),
        }));
      } catch { /* quota / privacy mode */ }
    },

    load() {
      if (!storage) return session;
      let data = null;
      try { data = JSON.parse(storage.getItem(storageKey) || 'null'); } catch { data = null; }
      if (!data || typeof data !== 'object') return session;
      rampParams.clear();
      for (const [k, v] of Object.entries(data.rampParams || {})) rampParams.set(k, v);
      const known = (n) => !model || !model.tokens || !model.tokens.size || model.tokens.has(n);
      for (const [k, v] of Object.entries(data.overrides || {})) if (known(k) && typeof v === 'string') setOne(k, v);
      for (const fn of listeners) { try { fn(session); } catch (e) { console.error('[token-dials]', e); } }
      return session;
    },

    /** Remove every override from the page and stop (does not clear storage). */
    dispose() {
      for (const n of overrides.keys()) unapply(n);
      clearTimeout(saveTimer);
      listeners.clear();
    },
  };
  return session;
}

function sameColor(a, b) {
  const A = parseColor(a), B = parseColor(b);
  if (!A || !B) return false;
  return toCss(A, 'hex') === toCss(B, 'hex');
}

/* ---------------- export ---------------- */

/** Format a value for output. fmt: 'auto' (match how the token is written), 'hex', 'oklch'. */
function fmtValue(value, fmt, token) {
  const s = String(value ?? '').trim();
  const lch = parseColor(s);
  if (!lch) return s; // var(...), keywords etc. pass through
  let f = fmt;
  if (f === 'auto') f = token && /^\s*oklch\(/i.test(token.raw || '') ? 'oklch' : 'hex';
  return toCss(lch, f);
}

/** The "was" value as written in the source when it's a literal, else the resolved value. */
function wasValue(token, sessionOriginal, fmt) {
  if (token && token.raw && !token.refs.length && fmt === 'auto') return token.raw;
  return fmtValue(sessionOriginal, fmt, token);
}

function collectChanges(session, model, fmt) {
  const ov = session.overrides();
  const order = new Map();
  if (model && model.tokens) [...model.tokens.keys()].forEach((k, i) => order.set(k, i));
  return Object.keys(ov)
    .sort((a, b) => {
      // Group by ramp (prefix), keep page order between groups, step order within.
      const key = (n) => {
        const m = n.match(/^(.*?)(\d+)$/);
        if (!m) return [order.get(n) ?? 1e9, 0];
        let first = order.get(n) ?? 1e9;
        for (const [k, i] of order) if (i < first && k.startsWith(m[1]) && /^\d+$/.test(k.slice(m[1].length))) first = i;
        return [first, +m[2]];
      };
      const ka = key(a), kb = key(b);
      return ka[0] - kb[0] || ka[1] - kb[1] || a.localeCompare(b);
    })
    .map((name) => {
      const token = model && model.tokens ? model.tokens.get(name) : null;
      // A ramp step the page never loaded (purged by Tailwind etc.): borrow the
      // file from its siblings so the agent knows where it lives.
      let sibling = null;
      if (!token && model && model.tokens && /\d+$/.test(name)) {
        const prefix = name.replace(/\d+$/, '');
        for (const [k, t] of model.tokens) if (k.startsWith(prefix) && /^\d+$/.test(k.slice(prefix.length))) { sibling = t; break; }
      }
      return {
        name,
        token,
        notOnPage: !token,
        from: token ? wasValue(token, session.original(name), fmt) : 'not on page',
        to: fmtValue(ov[name], fmt, token || sibling),
        source: token ? token.source : sibling ? sibling.source : 'unknown',
        selector: token ? token.selector : ':root',
      };
    });
}

/**
 * @param {Session} session
 * @param {TokenModel} model
 * @param {'agent'|'css'|'json'} format
 * @param {{color?: 'auto'|'hex'|'oklch', url?: string}} opts
 *   color: 'auto' (default) writes hex, or oklch() for tokens already written in oklch.
 */
export function exportDiff(session, model, format = 'agent', opts = {}) {
  const fmt = opts.color || 'auto';
  const changes = collectChanges(session, model, fmt);

  if (format === 'json') {
    const out = {};
    for (const c of changes) out[c.name] = { from: c.from, to: c.to, source: c.source, selector: c.selector };
    return JSON.stringify(out, null, 2);
  }

  if (format === 'css') {
    if (!changes.length) return ':root {\n}';
    const w = Math.max(...changes.map((c) => c.name.length + c.to.length));
    const lines = changes.map((c) => {
      const decl = `${c.name}: ${c.to};`;
      return `  ${decl.padEnd(w + 3)} /* was ${c.from} */`;
    });
    return `:root {\n${lines.join('\n')}\n}`;
  }

  return agentPrompt(changes, session, model, opts);
}

function agentPrompt(changes, session, model, opts) {
  if (!changes.length) return 'No token changes to apply.';
  const n = changes.length;
  const files = [...new Set(changes.map((c) => c.source))];
  const fileList = files.map((f) => '`' + f + '`').join(', ');
  const url = opts.url || (() => { try { return globalThis.location.href; } catch { return ''; } })();

  const out = [];
  out.push('# Update design tokens');
  out.push('');
  out.push(
    `Change the value of ${n === 1 ? 'this design token' : `these ${n} design tokens`} where ${n === 1 ? 'it is' : 'they are'} defined ` +
    `(found in ${fileList}). Edit only these values — nothing else.`,
  );
  if (url) out.push('', `Tuned live on: ${url}`);
  out.push('');
  out.push('| Token | Current | New | Defined in |');
  out.push('| --- | --- | --- | --- |');
  for (const c of changes) {
    const where = c.selector && c.selector !== ':root' ? `${c.source} (\`${c.selector}\`)` : c.source;
    out.push(`| \`${c.name}\` | \`${c.from}\` | \`${c.to}\` | ${where} |`);
  }

  // Ramps touched
  const ramps = model && model.ramps ? model.ramps.filter((r) => r.tokens.some((t) => session.has(t))) : [];
  if (ramps.length) {
    out.push('');
    out.push('Ramps reshaped: ' + ramps.map((r) => {
      const all = new Set(r.tokens);
      if (r.prefix) for (const n of Object.keys(session.overrides())) if (n.startsWith(r.prefix) && /^\d+$/.test(n.slice(r.prefix.length))) all.add(n);
      const k = [...all].filter((t) => session.has(t)).length;
      return `**${r.name}** (${k}/${all.size} steps)`;
    }).join(', ') + '.');
  }

  // Affected downstream tokens
  if (model && model.tokens) {
    const affected = affectedBy(model, changes.map((c) => c.name)).filter((a) => !session.has(a.name));
    if (affected.length) {
      out.push('');
      out.push('## Updates automatically (do not edit)');
      out.push('These tokens point at the ones above, so they pick up the change on their own:');
      const MAX = 24;
      for (const a of affected.slice(0, MAX)) {
        const t = model.tokens.get(a.name);
        const ref = t && t.refs.length ? ` → \`${t.refs.join('`, `')}\`` : '';
        out.push(`- \`${a.name}\` (${a.tier})${ref}`);
      }
      if (affected.length > MAX) out.push(`- …and ${affected.length - MAX} more`);
    }
  }

  const multiDef = changes.filter((c) => c.token && c.token.variants && c.token.variants.length);

  out.push('');
  out.push('## Rules');
  out.push('- Find each definition by searching for the token name followed by a colon (e.g. `' + changes[0].name + ':`). In Tailwind v4 projects it is usually inside `@theme { … }`.');
  out.push('- Replace only the value. Keep the format the file already uses: if it writes colors as `oklch()`, convert the new value to `oklch()`; if hex, keep hex.');
  out.push('- Do not rename, add, or remove tokens. Do not edit semantic or component tokens, or hard-coded colors elsewhere.');
  if (multiDef.length) {
    out.push('- Some tokens also have theme-specific definitions (' +
      multiDef.map((c) => '`' + c.name + '`').slice(0, 5).join(', ') +
      '). Change only the base definition listed in the table, unless told otherwise.');
  }
  if (files.some((f) => /inline|^unknown$/.test(f) || /\.(?:css)$/.test(f) === false)) {
    if (changes.some((c) => c.notOnPage)) out.push('- Rows marked "not on page" are ramp steps the page never loaded (unused, so the build dropped them). They still exist in the source next to their siblings: update them too so the ramp stays consistent. If one truly does not exist, skip it and say so.');
    out.push('- "Defined in" names the stylesheet the browser loaded; if that is a build output (or an inline `<style>`), edit the source file that declares the token instead.');
  }
  out.push('- When done, reply with the file(s) and line(s) you changed.');
  return out.join('\n');
}
