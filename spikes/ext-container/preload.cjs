// A MessagePort main hands this page (the WebContentsView bridge) goes on to the page's own world.
const { ipcRenderer } = require('electron');
ipcRenderer.on('port', (event, tag) => window.postMessage({ mawsPort: tag }, '*', event.ports));
