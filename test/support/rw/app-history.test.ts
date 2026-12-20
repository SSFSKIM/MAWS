import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, realpathSync, createReadStream, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { expect, test } from 'vitest';
import { Follow, FsFileReader } from '../../../src/engine-host/fs/follow';
import { Discovery } from '../../../src/engine-host/fs/discovery';
import { resolveStorePaths, slugOf } from '../../../src/engine-host/fs/paths';
import type { AppSessionId, MessageUuid, SessionId } from '../../../src/shared/graph/ids';
import { appReplay, record } from './app';
import { appHost, prepareApp } from './app-host';
import { olderEnd } from './observation';

// Generate one real long fixture. Exercise the engine's actual seam and
// cursor pages, not a second implementation of their order or byte budgets.
test('the long corpus precedes a 32-record live tail and the older target is reached only through disk pages',async()=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'rw-b-history-')));
  const app=randomUUID() as AppSessionId;
  const engine=randomUUID() as SessionId;
  const command=randomUUID() as MessageUuid;
  const ordinal=3;
  await appHost(root,root).start(app,ordinal,true);
  const child=spawn(appReplay(root),['--session-id',engine],{cwd:root,env:{CLAUDE_CONFIG_DIR:root}});
  const closed=new Promise(resolve=>child.once('close',resolve));
  const live:string[]=[];
  const file=join(root,'projects',slugOf(root),engine+'.jsonl');
  try {
    child.stdin.write(JSON.stringify({type:'control_request',request_id:'init',request:{subtype:'initialize'}})+'\n');
    for await (const line of createInterface({input:child.stdout})) {
      const frame=JSON.parse(line);
      if (frame.type==='control_response') {
        expect(existsSync(file),'history exists before the first live command').toBe(true);
        child.stdin.write(JSON.stringify({type:'user',uuid:command,message:{role:'user',content:'rw seed 3 32768'}})+'\n');
      }
      if (frame.type==='result') break;
      if (frame.type==='assistant') live.push(frame.message.content[0].text);
      if (live.length>32) throw new Error('deep history leaked into the active launch');
    }
    expect(live).toEqual(Array.from({length:32},(_,i)=>record(ordinal,32736+i)));
    let n=0;
    let parent=null;
    const ids=new Set<string>();
    for await (const line of createInterface({input:createReadStream(file)})) {
      const row=JSON.parse(line);
      if (row.parentUuid!==parent || row.sessionId!==engine || ids.has(row.uuid)) throw new Error('broken transcript chain');
      parent=row.uuid;
      ids.add(row.uuid);
      if (row.uuid===command) {
        expect(n).toBe(32736);
        continue;
      }
      const text=row.type==='user'?row.message.content:row.message.content[0].text;
      if (text!==record(ordinal,n) || Buffer.byteLength(text)!==256) throw new Error('wrong record '+n);
      n++;
    }
    expect(n).toBe(32768);
    expect(ids.has(command)).toBe(true);
    // The real discovery summary must match the replay's final leaf, not
    // just a partial write that happened to name this engine. On a fresh
    // index the summary and the binding can arrive in either order.
    const summary=await new Discovery(resolveStorePaths({CLAUDE_CONFIG_DIR:root})).summarizeOne(file);
    expect(summary?.leafUuid).toBe(parent);
    const {nodeArgs}=prepareApp(root);
    const launch={t:'req',name:'session.launch',id:'start',input:{spec:{appSessionId:app,sessionId:engine}}};
    const changed=(appSessionId:string|null,patch={})=>({t:'evt',name:'fs.sessionChanged',
      payload:{appSessionId,summary:{...summary,...patch}}});
    const bind={t:'req',name:'fs.bind',id:'bind',input:{bindings:[{appSessionId:app,sessionId:engine}]}};
    const confirmed={t:'res',id:'bind',ok:true};
    const run=(frames:unknown[])=>JSON.parse(execFileSync(process.execPath,['-e',`
      const {Socket}=require('node:net');
      const {readFileSync,writeSync}=require('node:fs');
      const writes=[];
      Socket.prototype.write=line=>{writes.push(JSON.parse(line).name);return true;};
      require(process.argv[1]);
      const socket=new Socket();
      const seen=JSON.parse(readFileSync(0,'utf8')).map(frame=>{
        const line=JSON.stringify(frame)+'\\n';
        if (frame.t==='req') socket.write(line);
        else {
          socket.emit('data',Buffer.from(line.slice(0,5)));
          socket.emit('data',Buffer.from(line.slice(5)));
        }
        return readFileSync(process.argv[2],'utf8').split('\\n').filter(Boolean)
          .map(line=>JSON.parse(line)).filter(e=>e.kind==='listed').length;
      });
      writeSync(1,JSON.stringify({writes,seen}));
    `,nodeArgs[1]!,join(root,engine+'.trace')],{encoding:'utf8',input:JSON.stringify(frames)}));
    expect(run([launch,changed(app,{sessionId:randomUUID()}),changed(app,{transcriptPath:file+'.old'}),
      changed(app,{leafUuid:command}),changed(randomUUID()),changed(null),bind,{...confirmed,id:'other'},confirmed]))
      .toEqual({writes:['session.launch','fs.bind'],seen:[0,0,0,0,0,0,0,0,1]});
    expect(run([launch,changed(app),changed(app)])).toEqual({writes:['session.launch'],seen:[1,2,2]});
    const follow=new Follow({appSessionId:app,sessionId:engine,reader:new FsFileReader(()=>file),
      quiet:true,index:true,agent:null,emit:()=>true});
    try {
      await follow.started;
      let cursor=await follow.seamCursor([command]);
      const found:string[]=[];
      let pages=0;
      while (cursor && found.length<32 && pages<16) {
        const page=await follow.snapshot({before:cursor});
        const payload=page.events.flatMap(e=>e.kind==='user.message' && typeof e.content==='string' ? [e.content] :
          e.kind==='assistant.block.complete' && e.block.type==='text' && typeof e.block.text==='string' ? [e.block.text] : []);
        if (!pages) expect(payload.at(-1)).toBe(record(ordinal,32735));
        found.unshift(...payload.filter(text=>{
          const i=Number(text.slice(8,16));
          return i>olderEnd-32 && i<=olderEnd;
        }));
        cursor=page.earlier??null;
        pages++;
      }
      expect(pages).toBeGreaterThan(1);
      expect(found).toEqual(Array.from({length:32},(_,i)=>record(ordinal,olderEnd-31+i)));
    } finally { follow.stop(); }
  } finally {
    child.stdin.end();
    if (child.exitCode===null) child.kill('SIGTERM');
    await closed;
    rmSync(root,{recursive:true,force:true});
  }
},30_000);
