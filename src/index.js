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
  function rescan() {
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
    if (getFlag() === '1') open();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
