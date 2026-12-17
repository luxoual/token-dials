import { LOCALHOST, isAlwaysOn, setAlwaysOn } from './shared.js';

const box = document.getElementById('always');
const msg = document.getElementById('msg');
box.checked = await isAlwaysOn();

box.addEventListener('change', async () => {
  msg.textContent = '';
  try {
    if (box.checked) {
      const granted = await chrome.permissions.request({ origins: LOCALHOST });
      if (!granted) { box.checked = false; return; }
      await setAlwaysOn(true);
    } else {
      await setAlwaysOn(false);
      await chrome.permissions.remove({ origins: LOCALHOST });
    }
  } catch (err) {
    msg.textContent = err.message;
    box.checked = await isAlwaysOn();
  }
});
