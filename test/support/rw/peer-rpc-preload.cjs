/* global module, performance, setTimeout, clearTimeout */
// One initiating scratch mawsd, one target, one slot. The private actor forwards
// only ping/read/end, never a callback, message, address or session identifier.
const process = module.require('node:process');
const {join,isAbsolute} = module.require('node:path');
const {URL} = module.require('node:url');
const {channel} = module.require('node:diagnostics_channel');
const {install} = module.require('./paired-preload.cjs');

function start({bundle,hub,ref,socket}) {
  const events = channel('maws.rw.peer-rpc');
  const url = new URL(hub);
  const secure = url.protocol === 'https:';
  if (process.env.MAWS_E2E !== '1' || process.env.MAWS_E2E_PEER_METER !== '1' || events.hasSubscribers ||
      !isAbsolute(bundle) || /\.asar[/\\]/.test(bundle) || process.argv[1] !== join(bundle,'mawsd.js') ||
      process.argv[2] !== 'run' || process.argv[3] !== '--private' || !isAbsolute(socket) ||
      !/^[A-Za-z0-9_-]{16,64}$/.test(ref) || (hub !== url.origin && hub !== url.origin+'/') ||
      (!secure && (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port)))
    throw new Error('expected isolated private peer meter');

  let dialed = false, ended = false, invalid = false, overlap = false;
  let calls = 0, active = 0, completed = 0, probes = 0;
  let send, pending;
  function poison() {
    invalid = true;
    pending?.reject(new Error('invalid peer calibration'));
  }
  function check(ok) {
    if (!ok || invalid || ended) {
      poison();
      throw new Error('invalid peer meter');
    }
  }
  const hook = install({bundle,host:url.hostname,socket,peerDial(tls,host,port,path) {
    check(!dialed && tls===secure && host===url.hostname && port===Number(url.port||443) &&
      path==='/machine/peer/'+encodeURIComponent(ref));
    dialed = true;
  }});

  // Peer pongs have no echoed nonce: no competing exchange, retry, or
  // replacement can be admitted after a probe has become ambiguous.
  function witness(event) {
    if (typeof event === 'function') {
      if (!dialed || send || calls!==1) return poison();
      send = event;
    } else if (event==='enter') {
      if (pending || (probes && probes<5)) return poison();
      calls++;
      overlap = active>0;
    } else if (event==='exchange') {
      active++;
    } else if (event==='finish') {
      if (--active<0) return poison();
      completed++;
    } else if (event==='pong' && pending && !pending.received) {
      pending.received = true;
      pending.resolve(performance.now()-pending.start);
    } else poison();
  }
  events.subscribe(witness);
  function read() {
    check(true);
    return {calls,overlap,idle:completed===calls,ready:!!send};
  }
  async function ping() {
    check(!pending && send && calls===1 && completed===1 && probes<5);
    const timeout = setTimeout(poison,10_000);
    try {
      const rtt = await new Promise((resolve,reject)=>{
        pending = {resolve,reject,start:performance.now()};
        if (!send()) poison();
      });
      check(true);
      probes++;
      return {carrier:'relay',rtt};
    } catch {
      poison();
      throw new Error('invalid peer calibration');
    } finally {
      clearTimeout(timeout);
      pending = undefined;
    }
  }
  function end() {
    if (ended) throw new Error('peer meter already ended');
    events.unsubscribe(witness);
    hook.deregister();
    try {
      check(!pending && completed+active===calls &&
        (completed===calls || (calls===3 && overlap && completed===2)));
      return read();
    } finally {
      ended = true;
      send = undefined;
    }
  }
  return {ping,read,end};
}

module.exports = {start};
