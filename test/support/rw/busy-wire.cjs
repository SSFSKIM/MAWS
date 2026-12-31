// The production session (so Sign out actually signs out) doesn't have the
// development session's directMap. Apply that same map below the dials. Other
// test endpoints on the fake interface, like the agent's, are relay-only.
/* global module */
const { URL } = module.require('node:url');
const { Socket } = module.require('node:net');
const { directMap } = module.require(module.require('node:process').env.RW_BUSY_MAP + '/session.json');
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  const opts = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (opts?.host === '100.101.102.105') {
    const mapped = directMap['ws://' + opts.host + ':' + opts.port];
    opts.host = '127.0.0.1';
    opts.port = mapped ? Number(new URL(mapped).port) : 1;
  }
  return connect.apply(this, args);
};
module.require('./watch-main.cjs');

// The page handle arrives after the first frame. A false all-clear at
// launch matters even if the roster corrected it before the first check.
const { app, ipcMain } = module.require('electron');
const state = globalThis.__busyClear = { armed: false, clear: false };
ipcMain.on('busy-coverage', (_, key) => {
  if (key === 'armed' || key === 'clear') state[key] = true;
});
app.on('session-created', session => session.registerPreloadScript({
  type: 'frame', id: 'busy-coverage', filePath: module.require('node:path').join(module.path, 'busy-coverage.cjs'),
}));
