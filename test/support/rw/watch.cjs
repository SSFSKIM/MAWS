/* global module */
// Both local readers use GET /events. Bind the page's invocation, never
// socket order. Only a scratch daemon preloaded here writes this header.
function decorate(proto=module.require('node:http').ClientRequest.prototype) {
  const channel=module.require('node:diagnostics_channel').channel('maws.lane-a.watch');
  const store=new (module.require('node:async_hooks').AsyncLocalStorage)();
  channel.bindStore(store);
  const end=proto.end;
  proto.end=function(...args) {
    const context=store.getStore();
    if (context?.watch && this.method==='GET' && this.path==='/events' && this.socketPath) {
      this.setHeader('X-MAWS-RW-Watch',context.watch);
      context.watch=null; // don't propagate identity to work spawned later by the stream
    }
    return end.apply(this,args);
  };
  return ()=>{ proto.end=end; channel.unbindStore(store); };
}

// Retain identifiers only. A plane may arrive before the watch reply and
// every page hears every watch; only its own successful invocation counts.
function observe({app,ipcMain}) {
  const opened=new Map(),planes=new Map(),ended=new Set();
  const sends=[];
  globalThis.__rwSends=(app,ref)=>sends.filter(x=>x.app===app && (x.machine??ref)===ref).length;
  const handle=ipcMain.handle;
  ipcMain.handle=function(channel,listener) {
    if (channel==='maws:cmd:laneA.send') return handle.call(this,channel,(event,input,machine)=>{
      sends.push({app:input?.appSessionId,machine});
      return listener(event,input,machine);
    });
    if (channel!=='maws:cmd:laneA.watch' && channel!=='maws:cmd:laneA.unwatch')
      return handle.call(this,channel,listener);
    return handle.call(this,channel,async (event,input,machine)=>{
      const page=event.sender.id;
      const result=await listener(event,input,machine);
      if (result?.ok) {
        if (input.watch) opened.delete(input.watch);
        else if (result.value?.watch && !ended.has(page+':'+result.value.watch)) opened.set(result.value.watch,{page,machine,app:input.appSessionId,agent:input.agentId??null});
      }
      return result;
    });
  };
  app.on('web-contents-created',(_,wc)=>{
    const send=wc.send;
    wc.send=function(channel,...args) {
      const result=send.call(this,channel,...args);
      if (channel==='maws:evt:laneA.plane') {
        const [event,machine]=args;
        const key=wc.id+':'+event.watch;
        if ('ended' in event) {
          ended.add(key);
          if (opened.get(event.watch)?.page===wc.id) opened.delete(event.watch);
          planes.delete(key);
        }
        if (ended.has(key)) return result;
        if (event.reset) planes.delete(key);
        const sub=event.messages?.findLast(message=>!!message.sub)?.sub;
        if (sub) planes.set(key,{sub,machine,app:event.appSessionId});
      }
      return result;
    };
  });
  return (page,app,machine,agent,detached=false)=>{
    const hits=[];
    for (const [watch,request] of opened) {
      const reply=planes.get(page+':'+watch);
      if (request.page===page && request.app===app && request.agent===agent &&
          (request.machine??machine)===machine) {
        if (detached) return false;
        if (reply?.machine===machine && reply.app===app) hits.push(reply.sub);
      }
    }
    if (detached) return true;
    return hits.length===1 ? hits[0] : null;
  };
}

// The app starts a successor itself on a build change. Bind the preload to
// this unpackaged launch, its exact daemon entry and private scratch profile.
function replacements(child,{entry,userData,executable,preload}) {
  const spawn=child.spawn;
  child.spawn=function(binary,args,options) {
    if (binary===executable && options?.argv0==='mawsd' &&
        options.env?.MAWS_USER_DATA===userData && options.env.MAWS_E2E==='1' &&
        Array.isArray(args) && args.at(-5)===entry && args.at(-4)==='run' &&
        args.at(-3)==='--private' && args.at(-2)==='--dir' && args.at(-1)===userData+'/mawsd') {
      args=[...args.slice(0,-5),'--require',preload,...args.slice(-5)];
    }
    return spawn.call(this,binary,args,options);
  };
}
module.exports={decorate,observe,replacements};
