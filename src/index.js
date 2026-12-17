// Entry: window.TokenDials = { open, close, toggle, rescan }
// Safe to load twice. Saved tweaks are re-applied on load even when closed.

import { scanTokens } from './scan/tokens.js';
import { createSession } from './scan/live.js';
import { mount, unmount } from './ui/panel.js';

const OPEN_KEY = 'token-dials:open';

(function init() {
  if (typeof window === 'undefined') return;
  if (window.TokenDials && window.TokenDials.__tokenDials) return; // already loaded

  let model = null;
  let session = null;
  let isOpen = false;

  const setFlag = (v) => { try { localStorage.setItem(OPEN_KEY, v); } catch { /* ignore */ } };
  const getFlag = () => { try { return localStorage.getItem(OPEN_KEY); } catch { return null; } };

  function boot() {
    if (model) return;
    model = scanTokens(document);
    session = createSession(model);
    session.load(); // re-applies saved overrides
  }

  function show() {
    mount({ model, session, onRescan: rescan, onClose: close });
  }

  function open() {
    try { boot(); } catch (e) { console.error('[token-dials] scan failed', e); return; }
    if (isOpen) return;
    isOpen = true;
    setFlag('1');
    show();
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    setFlag('0');
    unmount();
  }

  function toggle() {
    if (isOpen) close();
    else open();
  }

  // Re-read the page's tokens (after HMR, theme switch, route change...).
  // Our inline overrides are lifted first so the scan sees the site's own values.
  function rescan({ ifChanged = false } = {}) {
    if (ifChanged && model && session && typeof session.withOriginals === 'function') {
      // Cheap check first: only remount when the token set actually changed.
      const next = session.withOriginals(() => scanTokens(document));
      if (signature(next) === signature(model)) return;
    }
    const wasOpen = isOpen;
    if (wasOpen) unmount();
    try {
      if (session && typeof session.withOriginals === 'function' && typeof session.setModel === 'function') {
        // Same session, fresh model: overrides and dial state carry over.
        model = session.withOriginals(() => scanTokens(document));
        session.setModel(model);
      } else {
        if (session) {
          try { session.save(); } catch { /* ignore */ }
          const style = document.documentElement.style;
          for (const name of Object.keys(session.overrides() || {})) style.removeProperty(name);
        }
        model = null;
        session = null;
        boot();
      }
    } catch (e) { console.error('[token-dials] scan failed', e); }
    if (wasOpen && model) show();
    else isOpen = false;
  }

  function signature(m) {
    let sig = '';
    for (const [name, t] of m.tokens) sig += name + ':' + t.raw + ';';
    return sig;
  }

  // Re-read tokens automatically when the page's CSS changes (HMR, route
  // change, theme stylesheet swap). Our own styles live in a shadow root, so
  // they never trigger this.
  let cssTimer = 0;
  const queueRescan = () => {
    clearTimeout(cssTimer);
    cssTimer = setTimeout(() => { if (model) rescan({ ifChanged: true }); }, 500);
  };
  const isCssNode = (n) => n && (n.nodeName === 'STYLE' || (n.nodeName === 'LINK' && /stylesheet/i.test(n.rel || '')));
  function watchCss() {
    const mo = new MutationObserver((records) => {
      for (const r of records) {
        const t = r.target.nodeType === 3 ? r.target.parentNode : r.target;
        if (isCssNode(t) || [...r.addedNodes, ...r.removedNodes].some(isCssNode)) {
          for (const n of r.addedNodes) if (n.nodeName === 'LINK') n.addEventListener('load', queueRescan, { once: true });
          queueRescan();
          return;
        }
      }
    });
    if (document.head) mo.observe(document.head, { childList: true, subtree: true, characterData: true });
    if (document.body) mo.observe(document.body, { childList: true }); // top-level <style>/<link> only
  }

  window.addEventListener('keydown', (e) => {
    if (e.altKey && !e.metaKey && !e.ctrlKey && e.code === 'KeyT') {
      e.preventDefault();
      e.stopPropagation();
      toggle();
    }
  }, true);

  window.TokenDials = { open, close, toggle, rescan, __tokenDials: true };

  function start() {
    try { boot(); } catch (e) { console.error('[token-dials] scan failed', e); }
    try { watchCss(); } catch { /* ignore */ }
    if (getFlag() === '1') open();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
