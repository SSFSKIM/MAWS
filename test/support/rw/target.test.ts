import { afterEach, expect, test, vi } from 'vitest';
import type { Native } from '../../../e2e/support/rw/native';
import { target, olderWindow } from '../../../e2e/support/rw/terminal';

const seat={engine:'engine',project:'project',cwd:'/fixture',alias:'seat'};
const ref='abcdef0123456789';
const evaluate=<T,A>(fn:(arg:A)=>T,arg:A)=>fn(arg);
const page={evaluate,async waitForFunction<T,A>(fn:(arg:A)=>T,arg:A) {
  // Playwright checks truthiness before awaiting the result: a Promise
  // ends this loop even when the IPC reply eventually says 'not listed'.
  const answer=evaluate(fn,arg);
  if (!answer) throw new Error('synchronous predicate');
  return {jsonValue:()=>answer};
}};
afterEach(()=>vi.unstubAllGlobals());

test('terminal discovery waits for the real local holder, not just the first asynchronous reply',async()=>{
  let attempts=0;
  vi.stubGlobal('window',{maws:{invoke:async (name:string)=>{
    if (name==='machine.identity') return {ok:true,value:{ref}};
    if (name!=='session.list') throw new Error('do not open a page to find its record');
    const row={engineSessionId:seat.engine,appId:'local',holder:{kind:attempts>=2?'terminal':'none'}};
    return {ok:true,value:{sessions:attempts++===0 ? [] : [row]}};
  }}});
  const local={app:{page},scene:null} as unknown as Native;
  await expect(target(local,seat,32)).resolves.toMatchObject({id:'local',address:ref+'/local'});
  expect(attempts).toBe(3);
});

test('a remote terminal waits for signed ownership of this exact seat',async()=>{
  let attempts=0;
  vi.stubGlobal('window',{maws:{invoke:async (name:string)=>{
    if (name!=='org.rows') throw new Error('unexpected request');
    const row={machine:ref,lane:'A',session:seat.engine,owners:[++attempts===1?'other':'member']};
    return {ok:true,value:{rows:[row]}};
  }}});
  const remote={app:{page},scene:{b:{ref},member:'member'}} as unknown as Native;
  await expect(target(remote,seat,32)).resolves.toMatchObject({id:seat.engine,address:ref+'/'+seat.engine});
  expect(attempts).toBe(2);
});

import { olderEnd, record } from './observation';

test('older navigation yields to real wheel input on every prepend and brackets both ends of a split window',async()=>{
  let frames=0, wheels=0, prepends=0;
  const frame=(fn:()=>void)=>{
    if (++frames>300) throw new Error('no wheel-driven progress');
    fn();
    return 0;
  };
  vi.stubGlobal('requestAnimationFrame',frame);
  let start=olderEnd+197;
  let offset=6000;
  const item=(i:number)=>{
    const top=(i-start)*100-offset;
    const node={
      textContent:record(0,i).trim(),isConnected:true,checkVisibility:()=>true,
      getBoundingClientRect:()=>({top,bottom:top+100,left:0,right:900,height:100}),
      ownerDocument:{defaultView:{innerWidth:900,innerHeight:600,requestAnimationFrame:frame},elementFromPoint:()=>node},
    };
    return node;
  };
  // In particular, the third top will have the *last* marker in view,
  // but the preceding 28 rows are still on another page.
  const root={
    get scrollTop(){return offset;},
    set scrollTop(value:number){if (Number.isFinite(value)) throw new Error('programmatic scroll cannot cancel a native anchor hold');},
    get scrollHeight(){return (32768-start)*100;},
    clientHeight:600,getBoundingClientRect:()=>({top:0,bottom:600,height:600}),
    querySelectorAll:()=>Array.from({length:7},(_,i)=>item(start+Math.floor(offset/100)+i)),
  };
  const row={waitFor:async()=>{},evaluate:(f:(node:unknown)=>unknown)=>f(item(olderEnd))};
  const list={
    hover:async()=>{},locator:()=>({filter:()=>({last:()=>row})}),
    evaluate:(fn:(node:unknown,arg:unknown)=>unknown,arg:unknown)=>fn(root,arg),
  };
  const fake={
    locator:()=>({locator:()=>({first:()=>list})}),
    mouse:{wheel:async(_:number,delta:number)=>{
      wheels++;
      if (wheels>90) throw new Error('unbounded wheel loop');
      offset=Math.min(root.scrollHeight-root.clientHeight,Math.max(0,offset+delta));
      if (offset===0) {
        // Real paging restores the previous anchor back below the new page.
        start-=100;
        offset=10000;
        prepends++;
      }
    }},
  };
  await olderWindow(fake as unknown as Parameters<typeof olderWindow>[0],0);
  expect(prepends).toBeGreaterThanOrEqual(3);
  expect(start).toBeLessThanOrEqual(olderEnd-31);
  expect(item(olderEnd).getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
  expect(item(olderEnd).getBoundingClientRect().bottom).toBeLessThanOrEqual(root.clientHeight);
});

import { runApp } from '../../../e2e/support/rw/app';
import * as sessions from '../../../e2e/support/rw/app-session';
import * as views from '../../../e2e/support/rw/app-view';
import { Observation } from './observation';
import { roster } from './scenarios';

test('a failed queued paint keeps real normalized entry without crediting the sender',async()=>{
  const cell=roster.find(c=>c.key==='B/queued:local')!;
  const observe=new Observation('a'.repeat(32),cell,0);
  const {barrier}=observe;
  const launch='original';
  const subject={id:'session',address:'session',engine:seat.engine,ordinal:0,size:32,launch};
  const trace=[{kind:'receive',launch,at:3,barrier,normalized:true},{kind:'admit',launch,at:5,barrier},
    {kind:'entered',launch,at:7,barrier}];
  const native={cell,ordinal:0,observe,barrier,scene:null,
    appHost:{trace:async()=>trace,reads:async()=>({reads:0,repeated:0})}} as unknown as Native;
  const create=vi.spyOn(sessions,'create').mockResolvedValue(subject);
  const select=vi.spyOn(views,'select').mockImplementation(async()=>{
    observe.start();
    observe.mark('feedback');
    observe.mark('queued');
    throw new Error('renderer closed after queue release');
  });
  try {
    const host=await runApp(native);
    const trial=observe.finish({...host,wireBytes:0},{barrier,path:'local',rtt:[],ageMs:0},'na');
    expect(trial.outcome).toBe('failed');
    expect(trial.sender.marks.map(([name])=>name)).toEqual(['feedback','queued']);
    expect(trial.executor).toMatchObject({result:'entered',marks:[['receive',0],['admit',2],['effect',4]]});
    expect(trial.violations).toEqual(['text-loss']);
  } finally { create.mockRestore(); select.mockRestore(); }
});

test('a renderer failure after the host sent the cold window keeps its interval but never earns a paint',async()=>{
  const cell=roster.find(c=>c.key==='B/cold-long:local')!;
  const observe=new Observation('a'.repeat(32),cell,0);
  const {barrier}=observe;
  const launch='expected';
  const events:import('./app').Trace[]=[{kind:'launch',launch,at:0},{kind:'seeded',launch,at:1}];
  const id='session';
  vi.stubGlobal('window',{maws:{invoke:async(name:string)=>name==='machine.identity' ? {ok:true,value:{ref}} :
    {ok:true,value:{sessions:[{appId:id,directory:seat.cwd}]}}}});
  const sidebar={getByRole:()=>({}),locator:()=>({isVisible:()=>true,click:async()=>{
    const answer={kind:'page',launch,at:42,since:17.3,barrier,index:32767};
    events.push({...answer,launch:'replaced',since:1},{...answer,barrier:'another',since:2},{...answer,index:31,since:3},answer);
    throw new Error('renderer closed before paint');
  }})};
  const native={cell,ordinal:0,observe,barrier,scene:null,cwd:seat.cwd,
    app:{page:{evaluate,locator:()=>sidebar}},
    host:{request:async(name:string)=>{
      if(name==='session.projects.add') return {id:'project'};
      if(name==='session.create') return {appSessionId:id};
      if(name==='session.start') return {status:'started'};
      if(name==='session.status') return {engineSessionId:seat.engine,process:'ready',turn:null};
      if(!['machineSettings.set','session.intent.patch'].includes(name)) throw new Error('unexpected request '+name);
    }},
    appHost:{start:async()=>{},trace:async()=>events,arm:async()=>{},reads:async()=>({reads:1,repeated:0})},
  } as unknown as Native;
  const host=await runApp(native);
  const trial=observe.finish({...host,wireBytes:0},{barrier,path:'local',rtt:[],ageMs:0},'na');
  expect(trial.outcome).toBe('failed');
  expect(trial.sender.marks).toEqual([]);
  expect(trial.executor.result).toBe('unknown');
  expect(trial.executor.marks).toEqual([['receive',0],['snapshot',18]]);
});

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { synchronized } from '../../../e2e/support/rw/app-session';
import { appHost } from './app-host';
import { replacement } from './app';
import { readAttempt } from './evidence';

test.each(['during replacement','after the gesture'])('an older prefetch returning %s costs only the page after a proven long-gap recovery',async when=>{
  const dir=mkdtempSync(join(tmpdir(),'rw-b-prefetch-'));
  try {
    const cell=roster.find(c=>c.key==='B/long-drop:local')!;
    const collection='b'.repeat(32);
    let time=0;
    const observe=new Observation(collection,cell,0,()=>time);
    const {barrier}=observe;
    const id=randomUUID(), engine=randomUUID(), launch=randomUUID();
    const journal=join(dir,'engine-host','journal',id);
    mkdirSync(journal,{recursive:true});
    const file=join(journal,launch+'.jsonl');
    writeFileSync(file,'rows');
    writeFileSync(join(dir,engine+'.owner'),id);
    const trace=[
      {kind:'launch',launch,at:0},
      {kind:'miss',launch,at:10,barrier,cursor:80},
      {kind:'page',launch,at:20,barrier,index:32799,since:7},
    ];
    writeFileSync(join(dir,engine+'.trace'),trace.map(row=>JSON.stringify(row)+'\n').join(''));
    writeFileSync(join(dir,'rw-app-reads'),JSON.stringify({barrier,range:[79,null,null,null]})+'\n');
    const host=appHost(dir,join(dir,'claude-config'));
    const native={cell,observe,barrier,scene:null,appHost:host,host:{request:async(name:string)=>{
      if (name==='session.status') return {process:'ready',turn:null,engineSessionId:engine};
      if (name==='session.queue.list') return {entries:[]};
      if (name==='attention.list') return [];
      throw new Error(name);
    }}} as unknown as Native;
    await host.arm(id,engine,barrier,0,true,undefined,{launchId:launch,seq:80});
    expect(existsSync(file)).toBe(false);
    observe.start();
    observe.mark('readable');
    time=25;
    observe.mark('current');
    observe.effect('observed',8192);
    // app-watch writes the flag at reply time for a request it saw before arm.
    const reply=()=>writeFileSync(join(dir,'rw-early-page'),'1');
    if (when==='during replacement') {
      reply();
      await expect(host.arm(id,engine,barrier,0,true)).rejects.toThrow(/before/);
      observe.violate('gap');
      observe.fail();
    } else {
      await host.arm(id,engine,barrier,0,true);
      time=55;
      observe.mark('page');
      reply();
    }
    const executor=await synchronized(native,{id,engine,launch,ordinal:0,size:32800,address:ref+'/'+id},32799,
      events=>replacement(events,{seq:80,missing:true,snapshot:true},32799));
    expect(readFileSync(file,'utf8')).toBe('rows');
    expect(existsSync(file+'.rw-held')).toBe(false);
    const trial=observe.finish({...executor,wireBytes:0},{barrier,path:'local',ageMs:0,rtt:[]},'na');
    expect(trial.executor).toMatchObject({marks:[['receive',0],['snapshot',7]],result:'observed',reads:1,repeated:0});
    expect(trial.sender.marks).toEqual([['readable',0],['current',25]]);
    expect(readAttempt(cell,0,trial,collection)).toMatchObject({
      outcome:'failed',violations:['gap'],elapsed:{current:25,page:60_000},
    });
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

import { searchEarlier } from '../../../e2e/support/rw/app-view';
import { expectCurrentInView } from '../../../e2e/support/find';

test('earlier search allows a six-second walk but not clipped hits or a fresh minute after input',async()=>{
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout','performance']});
  try {
    const query=record(0,7).slice(0,16);
    let submitted=0;
    const button={click:async()=>{submitted=performance.now();}};
    const page={
      keyboard:{insertText:async()=>{}},
      locator:()=>({locator:()=>({getByRole:()=>button})}),
      evaluate:async()=>{
        const elapsed=performance.now()-submitted;
        return elapsed<6000 ? null : {text:query,outside:elapsed<7000 ? ['clipped'] : []};
      },
    } as unknown as Parameters<typeof expectCurrentInView>[0];
    const run=async(spent:number)=>{
      const o=new Observation('c'.repeat(32),roster.find(c=>c.key==='A/search:local')!,0);
      o.startAt(performance.now()-spent);
      const result=searchEarlier(page,query,o).then(()=>performance.now()-submitted,()=>null);
      await vi.advanceTimersByTimeAsync(8000);
      return result;
    };
    const hit=await run(0);
    expect(hit).toBeGreaterThanOrEqual(7000);
    expect(hit).toBeLessThan(7100); // no second-long polling backoff in the measured interval
    expect(await run(53_500)).toBeNull();
    submitted=performance.now();
    const unrelated=expectCurrentInView(page,query,'ordinary find').then(()=>true,()=>false);
    await vi.advanceTimersByTimeAsync(8000);
    expect(await unrelated).toBe(false);
  } finally { vi.useRealTimers(); }
});
