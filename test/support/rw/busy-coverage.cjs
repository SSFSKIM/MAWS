/* global require, document, requestAnimationFrame */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Electron's sandboxed frame preload exposes require, not module or ESM.
const { ipcRenderer } = require('electron');
ipcRenderer.send('busy-coverage', 'armed');
function check() {
  if (document.querySelector('[data-region="sidebar"]')?.innerText.includes('Nothing needs you right now.')) {
    ipcRenderer.send('busy-coverage', 'clear');
  } else requestAnimationFrame(check);
}
requestAnimationFrame(check);
