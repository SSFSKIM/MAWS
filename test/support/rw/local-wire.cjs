// Loaded before client startup. Retain byte counters, never frames or socket contents.
/* global module */
const process=module.require('node:process');
if (process.versions.electron) module.require('./watch-main.cjs');
const { Socket } = process.getBuiltinModule('node:net');
const connect = Socket.prototype.connect;
const sockets = new Set();
let closed = 0;
let seen = false;
Socket.prototype.connect = function (...args) {
  const opt = Array.isArray(args[0]) ? args[0][0] : args[0];
  const path = typeof opt === 'string' ? opt : opt?.path;
  if (path?.endsWith('/machine.sock') && !sockets.has(this)) {
    seen = true;
    sockets.add(this);
    this.once('close', () => {
      closed += this.bytesRead + this.bytesWritten;
      sockets.delete(this);
    });
  }
  return connect.apply(this, args);
};
globalThis.__rwWire = () => {
  if (!seen) throw new Error('no local carrier observed');
  let total = closed;
  for (const socket of sockets) total += socket.bytesRead + socket.bytesWritten;
  return total;
};

// Private offline-restore control, written only for the invalidated launch.
const file = process.env.MAWS_USER_DATA && process.getBuiltinModule('node:path').join(process.env.MAWS_USER_DATA,'rw-access.cjs');
if (file && process.getBuiltinModule('node:fs').existsSync(file)) {
  const { app, ipcMain } = module.require('electron');
  const state = globalThis.__rwAccess = {armed:false,exposed:false};
  ipcMain.on('rw-access',(_,kind) => {
    if (kind==='armed' || kind==='exposed') state[kind]=true;
  });
  app.on('session-created',ses=>ses.registerPreloadScript({type:'frame',id:'rw-access',filePath:file}));
}
