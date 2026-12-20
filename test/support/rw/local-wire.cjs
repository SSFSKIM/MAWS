// Loaded before client startup. Retain byte counters, never frames or socket contents.
const { Socket } = require('node:net');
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
