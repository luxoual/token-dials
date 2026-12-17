// Toolbar click or Alt+Shift+T (_execute_action) -> inject the panel into the
// page's MAIN world once, then toggle it. activeTab grants access on click.
import { LOCALHOST, setAlwaysOn } from './shared.js';

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab?.id) return;
  const target = { tabId: tab.id };
  try {
    const [{ result: loaded } = {}] = await chrome.scripting.executeScript({
      target, world: 'MAIN', func: () => !!window.TokenDials,
    });
    if (!loaded) {
      await chrome.scripting.executeScript({ target, world: 'MAIN', files: ['token-dials.js'] });
    }
    await chrome.scripting.executeScript({
      target, world: 'MAIN', func: () => window.TokenDials?.toggle(),
    });
  } catch (err) {
    // chrome://, the Web Store, PDFs, file:// without "Allow access to file URLs"... no-op.
    console.debug('[token-dials] cannot run here:', tab.url, err?.message);
  }
});

// If the user revokes localhost access from Chrome's UI, drop the auto-load script.
chrome.permissions.onRemoved.addListener(async ({ origins = [] }) => {
  if (origins.some((o) => LOCALHOST.includes(o))) await setAlwaysOn(false).catch(() => {});
});
