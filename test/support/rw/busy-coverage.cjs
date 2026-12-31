/* global require, document, requestAnimationFrame */
const { ipcRenderer } = require('electron');
ipcRenderer.send('busy-coverage', 'armed');
function check() {
  if (document.querySelector('[data-region="sidebar"]')?.innerText.includes('Nothing needs you right now.')) {
    ipcRenderer.send('busy-coverage', 'clear');
  } else requestAnimationFrame(check);
}
requestAnimationFrame(check);
