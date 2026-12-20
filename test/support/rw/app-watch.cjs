// mawsd preload: count the engine owner's actual session acquisitions on its
// JSON-line transport. Observe only the armed synthetic session. Hold requests
// for earlier pages, not the shared socket or responses for the latest page.
const { appendFileSync, existsSync, readFileSync } = require('node:fs');
const { Socket } = require('node:net');
const { join } = require('node:path');
module.exports = root => {
  const original = Socket.prototype.write;
  const armed = join(root, 'rw-app-watch');
  const output = join(root, 'rw-app-reads');
  appendFileSync(output, '');
  Socket.prototype.write = function (line, ...args) {
    if (typeof line === 'string' && line.startsWith('{') && line.slice(0,256).includes('"session.events"') && existsSync(armed)) {
      let request;
      try { request = JSON.parse(line); } catch { return original.call(this, line, ...args); }
      const arm = JSON.parse(readFileSync(armed, 'utf8'));
      const input = request.input;
      if (request.t === 'req' && request.name === 'session.events' && input?.appSessionId === arm.id) {
        const { afterSeq, before, agentId, seek } = input;
        const range = [afterSeq, before, agentId, seek];
        const held = !!(before && arm.delayOlder);
        appendFileSync(output, JSON.stringify({ barrier: arm.barrier, range, held }) + '\n');
        if (held) {
          setTimeout(() => {
            if (this.writable) original.call(this, line, ...args);
          }, 2000);
          return true;
        }
      }
    }
    return original.call(this, line, ...args);
  };
};
