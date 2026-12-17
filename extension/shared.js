// Shared between background.js and options.js.
export const LOCALHOST = ['http://localhost/*', 'http://127.0.0.1/*'];
export const SCRIPT_ID = 'token-dials-localhost';

export async function isAlwaysOn() {
  const found = await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] });
  return found.length > 0;
}

export async function setAlwaysOn(on) {
  if (await isAlwaysOn()) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
  if (!on) return;
  await chrome.scripting.registerContentScripts([{
    id: SCRIPT_ID,
    matches: LOCALHOST,
    js: ['token-dials.js'],
    world: 'MAIN',          // read the page's styles and use the page's localStorage
    runAt: 'document_idle',
    persistAcrossSessions: true,
  }]);
}
