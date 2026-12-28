/* global module */
// mawsd's engine-owner socket, not the SSH observer. Match responses only on
// the socket that sent the armed request; never export the frame or prompt.
const { appendFileSync, existsSync, readFileSync } = module.require('node:fs');
const { createHash } = module.require('node:crypto');
const { Socket } = module.require('node:net');
const { join } = module.require('node:path');
const { setTimeout } = module.require('node:timers');
const { hrtime } = module.require('node:process');
const { StringDecoder } = module.require('node:string_decoder');
const now = () => Number(hrtime.bigint()/1000n)/1000;

module.exports = (root,expiry,extra) => {
  if (expiry) {
    // The paused queue belongs to the detached engine host, not the page
    // or mawsd. Install the wall clock only in that scratch child.
    const cp = module.require('node:child_process');
    const {writeFileSync} = module.require('node:fs');
    const shim = join(root,'rw-clock.cjs');
    const clock = JSON.stringify(join(root,'rw-expiry'));
    writeFileSync(shim,`require(${JSON.stringify(module.filename)}).clock(${clock})\n`);
    const spawn = cp.spawn;
    cp.spawn = function(binary,args,options) {
      if (options?.argv0==='maws-supervisor' && options.env?.MAWS_ENGINE_HOST_SPAWNER==='mawsd' && args.includes('--detached'))
        args = ['--require',shim,...args];
      return spawn.call(this,binary,args,options);
    };
  }
  const original = Socket.prototype.write;
  const armed = join(root, 'rw-app-watch');
  const output = join(root, 'rw-app-reads');
  const staged = join(root, 'rw-history');
  const rowText=e=>e.kind==='user.message' ? e.content : e.block?.text;
  appendFileSync(output, '');
  const sockets = new WeakMap();
  const claims = new Map();
  // fs.sessionChanged follows insertion in the engine host's listing. A
  // summary may precede fs.bind: then require that same socket's successful
  // bind reply as well. Never request a page to test the history cursor.
  function listed(state,history) {
    state.listing = null;
    const event = {kind:'listed',launch:history.launch,at:now()};
    appendFileSync(join(root,history.engine+'.trace'),JSON.stringify(event)+'\n');
  }
  function discovery(state,{appSessionId,summary}) {
    const history = JSON.parse(readFileSync(staged,'utf8'));
    if (history.app!==state.listing.app || !history.leafUuid || summary.sessionId!==history.engine) return;
    state.listing.unbound = null;
    if (summary.transcriptPath!==history.transcript || summary.leafUuid!==history.leafUuid) return;
    if (appSessionId===history.app) listed(state,history);
    else if (appSessionId===null) state.listing.unbound = history;
  }
  function observer(socket) {
    if (!sockets.has(socket)) {
      const pending = new Map();
      const state = {pending,listing:null};
      sockets.set(socket,state);
      let tail = '';
      const decoder = new StringDecoder();
      socket.on('data',bytes=>{
        if (!pending.size && !state.listing) { tail=''; return; }
        const lines = (tail + decoder.write(bytes)).split('\n');
        tail = lines.pop();
        for (const line of lines) {
          if (state.listing && line.startsWith('{"t":"evt","name":"fs.sessionChanged"')) {
            let event;
            try { event = JSON.parse(line); } catch { continue; }
            discovery(state,event.payload);
          }
          if (!pending.size || !line.startsWith('{"t":"res"')) continue;
          let reply;
          try { reply = JSON.parse(line); } catch { continue; }
          const receive = pending.get(reply.id);
          pending.delete(reply.id);
          if (reply.ok) receive?.(reply.value);
        }
      });
    }
    return sockets.get(socket);
  }
  function observe(socket,id,callback) {
    const {pending} = observer(socket);
    const prior = pending.get(id);
    pending.set(id,prior ? value=>{ prior(value); callback(value); } : callback);
  }
  Socket.prototype.write = function (line,...args) {
    const send = () => original.call(this,line,...args);
    if (typeof line!=='string' || !line.startsWith('{') ||
      !/"(?:session\.launch|fs\.bind|session\.(?:events|opening|content|recentContent)|fs\.agentEvents|host\.op|host\.opQuery|session\.send)"/.test(line.slice(0,256))) return send();
    let request;
    try { request = JSON.parse(line); } catch { return send(); }
    if (request.t!=='req') return send();
    if (request.name==='session.events' || request.name==='fs.agentEvents')
      extra?.(request,reply=>observe(this,request.id,reply));
    const arm = existsSync(armed) ? JSON.parse(readFileSync(armed,'utf8')) : null;
    const {name,input,id} = request;
    if (/^session\.(events|opening|content|recentContent)$|^fs\./.test(name)) { // TEMP
      const at = now();
      observe(this,id,value=>{
        const events = value?.events ?? value?.opening?.events ?? (value?.page ?? value?.recent?.page)?.events ?? [];
        const rows = events.filter(e=>e.kind==='assistant.block.complete');
        appendFileSync(join(root,'rw-all-reads'),JSON.stringify({at,name,app:input?.appSessionId?.slice(0,8),armed:arm?.barrier?.slice(35),want:arm?.anchor?.slice(0,16),range:[input?.afterSeq,input?.before,input?.after,input?.through],keys:value && Object.keys(value),n:events.length,rows:rows.length,last:rows.at(-1)?.block?.text?.slice(0,16),light:rows.at(-1) && Object.keys(rows.at(-1))})+'\n');
      });
    }
    if (name==='session.launch' && existsSync(staged)) {
      const history = JSON.parse(readFileSync(staged,'utf8'));
      if (history.awaitListing && history.app===input.spec.appSessionId) observer(this).listing = {app:history.app};
    }
    if (name==='fs.bind' && sockets.get(this)?.listing) {
      const state = sockets.get(this);
      observe(this,id,()=>{
        const history = state.listing?.unbound;
        if (history && input.bindings.some(b=>b.sessionId===history.engine && b.appSessionId===history.app)) listed(state,history);
      });
    }
    // A background fetch could complete after the gesture. Classify it by
    // request time, and reject the run rather than price a warm cache hit.
    if (name==='session.events' && !arm?.window && existsSync(staged)) {
      const history=JSON.parse(readFileSync(staged,'utf8'));
      if (history.app===input?.appSessionId && !input.agentId) observe(this,id,value=>{
        if (value?.events?.some(e=>history.target.includes(rowText(e)))) appendFileSync(join(root,'rw-early-page'),'1');
      });
    }
    if (!arm) return send();
    const start = now();
    function record(kind,extra) {
      const at = now();
      const event = {kind,barrier:arm.barrier,launch:arm.launch,at,since:at-start,...extra};
      appendFileSync(join(root,arm.engine+'.trace'),JSON.stringify(event)+'\n');
    }
    if (arm.barrier.includes(':B/lost-reply:')) {
      if (name==='host.op' && input.name==='session.send' && input.input?.appSessionId===arm.id) {
        record('claim',{key:input.opId});
        claims.set(input.opId,{created:input.opCreated,barrier:arm.barrier});
      } else if (name==='session.send' && input.appSessionId===arm.id) record('claim',{});
      else if (name==='host.opQuery') {
        const claim = claims.get(input.opId);
        if (claim?.barrier===arm.barrier && claim.created===input.opCreated) observe(this,id,value=>{
          if (value?.state==='done' && value.target===arm.id && value.name==='session.send' &&
            value.outcome?.ok && value.outcome.value?.disposition==='sent') record('resolution',{key:input.opId});
        });
      }
    }
    if (!['session.events','fs.agentEvents','session.opening','session.content','session.recentContent'].includes(name) || input?.appSessionId!==arm.id) return send();
    const {afterSeq,before,agentId,seek} = input;
    const range = [afterSeq,before,agentId,seek];
    const held = !!(before && arm.delayOlder);
    appendFileSync(output,JSON.stringify({barrier:arm.barrier,range,held})+'\n');
    observe(this,id,value=>{
      if (value?.historyUnavailable && Number.isSafeInteger(afterSeq)) record('miss',{cursor:afterSeq+1});
      // RW5: what a reader missed, or opens on, is told in one, and its content page by page.
      const events = value?.events ?? value?.opening?.events ?? (value?.page ?? value?.recent?.page)?.events;
      if (!Array.isArray(events)) return;
      if (value.historyUnavailable && afterSeq===null && arm.gap && arm.barrier.includes(':local#') &&
        events[0]?.seq>arm.gap.seq) record('miss',{cursor:arm.gap.seq});
      if (arm.window) {
        if (name!=='session.events' || !before || agentId || seek || value.historyUnavailable ||
          value.omitted || value.provisional) return;
        const rows = events.filter(e=>e.kind==='assistant.block.complete' || e.kind==='user.message');
        const matches = rows.map(e=>arm.window.indexOf(rowText(e)));
        const first = matches.findIndex(i=>i>=0);
        if (first<0) return;
        const last = matches.findLastIndex(i=>i>=0);
        const slice = rows.slice(first,last+1);
        if (!slice.every((e,i)=>e.sessionId===arm.engine && e.agentId===null && e.seq===null && e.messageUuid &&
          matches[first+i]===matches[first]+i && (matches[first+i]%2===0 ? e.kind==='user.message' :
            e.kind==='assistant.block.complete' && e.block?.type==='text' && !e.aborted))) return;
        const ids = slice.map(e=>createHash('sha256').update(e.messageUuid).digest('hex'));
        record('older',{index:matches[first],ids});
        return;
      }
      // Retain only the requested synthetic anchor, even on an 8 MiB read.
      const hit = events.some(e=>e.kind==='assistant.block.complete' && e.block?.text===arm.anchor);
      if (hit) record('page',{index:arm.index});
    });
    if (!held) return send();
    setTimeout(()=>{ if (this.writable) send(); },2000);
    return true;
  };
};

module.exports.clock = flag => {
  const {writeFileSync} = module.require('node:fs');
  const Real = Date;
  let offset = 0;
  function now() {
    if (!offset && existsSync(flag)) {
      const {id,createdAt} = JSON.parse(readFileSync(flag,'utf8'));
      offset = 86_400_000;
      if (Real.now()+offset>=createdAt+offset) writeFileSync(flag+'.seen',id);
    }
    return Real.now()+offset;
  }
  globalThis.Date = new Proxy(Real,{
    get:(target,key)=>key==='now' ? now : Reflect.get(target,key),
    construct:(target,args)=>Reflect.construct(target,args.length ? args : [now()]),
    apply:()=>new Real(now()).toString(),
  });
};
