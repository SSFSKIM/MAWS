import { lstatSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { quietWait } from '../../../e2e/support/quiet';
import { loadWindow } from './rig-attestation';
import { actorSampler, pairedLoad, linuxReaders, saveActorLoad, type LoadActor, type LoadReader } from './actor-load';

const collection = 'a'.repeat(32);
const id = 'b'.repeat(32);
const selected = {collection,cell:{key:'peer/open:linux/relay/quick'},ordinal:4};
const barrier = collection+':'+selected.cell.key+'#4';

function fake(role:'target'|'initiator',events:string[]=[],barrierId=barrier) {
  const pid=role==='target'?123:456;
  const state={now:role==='target'?1_000_000:50,value:1,swaps:80};
  let tick:(()=>void)|undefined;
  const reader:LoadReader={
    now:()=>state.now,load:()=>state.value,swapouts:()=>state.swaps,
    every(ms,run) {
      expect(ms).toBe(30_000);
      tick=run;
      return ()=>{tick=undefined;};
    },
  };
  const monitor=actorSampler({role,pid,barrier:barrierId},reader);
  const pipe:LoadActor={
    pid,
    async ask(op,input){
      expect(op).toBe('load');
      events.push(role+' '+input.phase);
      return monitor.read(input);
    },
  };
  const read=(phase:string,patch:Record<string,unknown>={})=>monitor.read({phase,id,role,pid,barrier,...patch});
  const arm=()=>{read('quiet');state.now+=30_000;read('quiet');read('arm');};
  return {state,pipe,read,arm,close:monitor.close,running:()=>!!tick,
    sample(load:number){state.now+=30_000;state.value=load;tick!();}};
}

test('Linux uses the one-minute load and pswpout only, rejecting missing or malformed readings',()=>{
  const files:Record<string,string>={
    '/proc/loadavg':'3.12 4.08 5.10 4/110 11488\n',
    '/proc/vmstat':'pswpin 900\npswpout 54\npgpgout 7401\n',
  };
  const read=linuxReaders(file=>files[file]);
  expect(read.load()).toBe(3.12);
  expect(read.swapouts()).toBe(54);
  for(const bad of ['pgpgout 0','pswpout -1','pswpout 1.5','pswpout 5\npswpout 0','pswpout 9007199254740992']){
    files['/proc/vmstat']=bad;
    expect(()=>read.swapouts()).toThrow();
  }
  files['/proc/loadavg']='unknown';
  expect(()=>read.load()).toThrow();
});

test('an actor cannot arm on compressed or busy local reads, a stale window, or a foreign barrier or pid',()=>{
  for (const gap of [0,29_999]) {
    const a=fake('target');
    a.read('quiet');
    a.state.now+=gap;
    expect(()=>{a.read('quiet');a.read('arm');}).toThrow();
    expect(a.running()).toBe(false);
  }
  for (const patch of [{id:'d'.repeat(32)},{role:'initiator'},{pid:321},{barrier:barrier+'1'}]) {
    const a=fake('target');
    a.read('quiet');
    a.state.now+=30_000;
    a.read('quiet');
    expect(()=>a.read('arm',patch)).toThrow();
    expect(a.running()).toBe(false);
  }
  const a=fake('target');
  a.state.value=5;
  expect(a.arm).toThrow();
  expect(a.running()).toBe(false);
});

test('one admission wait covers all machines; actor ACKs precede the Mac window and finish follows its freeze',async()=>{
  const events:string[]=[];
  const a=fake('target',events), b=fake('initiator',events);
  b.state.value=5;
  let mac=100;
  const clock={
    now:()=>mac,load:()=>1,
    async sleep(ms:number){
      mac+=ms;a.state.now+=ms;b.state.now+=ms;
      b.state.value=1;
    },
  };
  const watch=loadWindow<string>(async()=>{
    const admission=await quietWait({clock,alsoQuiet:guard.quiet});
    expect(admission.waitedMs).toBe(60_000);
    await guard.arm();
    expect(a.running() && b.running()).toBe(true);
    events.push('Mac opens');
    return ()=>{events.push('Mac closes');return 'local';};
  });
  const guard=pairedLoad(selected,watch.id,{target:a.pipe,initiator:b.pipe});
  await watch.admit();
  a.sample(2);
  b.sample(3);
  events.push('paint');
  watch.endLoad();
  guard.end();
  guard.end();
  const {window}=watch.finish();
  const record=await guard.record(window);
  expect(events.slice(-7)).toEqual(['target arm','initiator arm','Mac opens','paint','Mac closes','target finish','initiator finish']);
  expect(record).toMatchObject({collection,key:selected.cell.key,ordinal:4,window,
    target:{valid:true,quiet:true,admission:[1,1],spacingMs:30000,swapouts:0,loads:[1,2]},
    initiator:{valid:true,admission:[1,1],spacingMs:30000,loads:[1,3]}});
  expect(a.running() || b.running()).toBe(false);
  await expect(guard.record({...window,id:'0'.repeat(32)})).rejects.toThrow();
});

test('stale or missing actors cannot turn a Mac verdict into paired evidence',async()=>{
  const a=fake('target');
  expect(()=>pairedLoad(selected,id,{target:a.pipe})).toThrow();
  const b=fake('initiator');
  for (const patch of [{id:'9'.repeat(32)},{barrier:barrier+'1'},{role:'target'},{pid:999}]) {
    const guard=pairedLoad(selected,id,{target:a.pipe,initiator:{pid:b.pipe.pid,async ask(op,input){
      return {...(await b.pipe.ask(op,input) as object),...patch};
    }}});
    await expect(guard.quiet()).rejects.toThrow();
    a.state.now+=30_000;b.state.now+=30_000;
  }
});

test('the terminal sample counts only in peak; swaps, sustained pressure or unreadable samples invalidate',()=>{
  const burst=fake('target');
  burst.arm();
  burst.sample(1);burst.sample(1);burst.state.value=6;
  expect(burst.read('finish').load).toMatchObject({peak:6,pair:1,void:false,valid:true});
  const busy=fake('target');
  busy.arm();busy.sample(6);busy.sample(6);
  expect(busy.read('finish').load).toMatchObject({void:true,valid:false});
  const swap=fake('target');
  swap.arm();swap.state.swaps++;
  expect(swap.read('finish').load).toMatchObject({swapouts:1,valid:false});
  for(const fail of ['read','counter','reset']){
    const a=fake('target');a.arm();
    if(fail==='read') a.sample(NaN);
    else a.state.swaps=fail==='counter'?NaN:0;
    expect(()=>a.read('finish')).toThrow();
    expect(a.running()).toBe(false);
  }
});

test('a dropped controller cannot leak a sampler or finish another actor’s window',()=>{
  const a=fake('target');
  a.arm();
  expect(()=>a.read('finish',{role:'initiator'})).toThrow();
  a.close();a.close();
  expect(a.running()).toBe(false);
  expect(()=>a.read('finish')).toThrow();
});

test('an untriggered capability probe closes the same actor once and writes only the private target evidence',async()=>{
  const slot={...selected,cell:{key:'A/file:linux/direct/quick'}};
  const root=mkdtempSync(join(tmpdir(),'rw-load-'));
  const metadata=join(root,'slot.meta');
  const events:string[]=[];
  try {
    const a=fake('target',events,collection+':'+slot.cell.key+'#4');
    const guard=pairedLoad(slot,id,{target:a.pipe});
    await guard.quiet();a.state.now+=30_000;await guard.quiet();await guard.arm();
    guard.end();guard.end();
    const record=await guard.record({id,start:88,end:88});
    expect(events.filter(e=>e==='target finish')).toHaveLength(1);
    expect(record.initiator).toBeUndefined();
    expect(a.running()).toBe(false);
    saveActorLoad(metadata,record);
    const contents=readFileSync(metadata+'.target','utf8');
    expect(JSON.parse(contents)).toEqual(record);
    expect(contents).not.toContain('pid');
    expect(lstatSync(metadata+'.target').mode & 0o077).toBe(0);
    expect(()=>saveActorLoad(metadata,record)).toThrow();
    const swapped={...record,target:{...record.target,swapouts:1,valid:false}};
    expect(()=>saveActorLoad(metadata+'-bad',swapped)).toThrow();
  } finally {rmSync(root,{recursive:true,force:true});}
});

test('a missing initiator finish or failed setup cannot publish incomplete measurements',async()=>{
  const a=fake('target'),b=fake('initiator');
  const guard=pairedLoad(selected,id,{target:a.pipe,initiator:{...b.pipe,async ask(op,input) {
    if (input.phase==='finish') throw new Error('disconnected');
    return b.pipe.ask(op,input);
  }}});
  await guard.quiet();
  a.state.now+=30_000;b.state.now+=30_000;
  await guard.quiet();await guard.arm();
  await expect(guard.record({id,start:4,end:7})).rejects.toThrow();
  guard.end();
  await expect(guard.record({id,start:4,end:7})).rejects.toThrow();
  b.close();
  expect(a.running() || b.running()).toBe(false);
});


test('a switched or compressed actor at finish cannot publish a slot',async()=>{
  const row={...selected,cell:{key:'A/send:linux/direct/quick'}};
  for (const change of [{pid:777},{id:'e'.repeat(32)},{load:{loads:[1],terminal:1,swapouts:0,admission:[1,1],spacingMs:29_999}}]){
    const a=fake('target',[],collection+':'+row.cell.key+'#4');
    const guard=pairedLoad(row,id,{target:{...a.pipe,async ask(op,input) {
      const reply=await a.pipe.ask(op,input) as object;
      return input.phase==='finish'?{...reply,...change}:reply;
    }}});
    await guard.quiet();a.state.now+=30_000;await guard.quiet();await guard.arm();guard.end();
    await expect(guard.record({id,start:1,end:7})).rejects.toThrow();
    expect(a.running()).toBe(false);
  }
});

test.each(['first','middle','last'])('a missing %s interval invalidates even a quiet load series', missed=>{
  const a=fake('target');
  a.arm();
  if (missed !== 'first') a.sample(1);
  a.state.now+=30_000; // event loop stalled: the scheduled callback never ran
  if (missed !== 'last') a.sample(1);
  a.state.now+=5_000;
  expect(()=>a.read('finish')).toThrow();
  expect(a.running()).toBe(false);
});

test('ordinary timer jitter and a partial final interval still permit a quiet verdict',()=>{
  const a=fake('target');
  a.arm();
  a.state.now+=95;
  a.sample(2);
  a.state.now-=62;
  a.sample(3);
  a.state.now+=29_980;
  expect(a.read('finish').load).toMatchObject({valid:true,loads:[1,2,3]});
});

test('a cold peer spawn admits both independent pairs and cannot hide a swapped control',async()=>{
  const key='peer/spawn:linux/relay/quick';
  const row={...selected,cell:{key}};
  const events:string[]=[];
  const actor=(role:'target'|'initiator')=>fake(role,events,collection+':'+key+'#4');
  const all=[actor('target'),actor('initiator'),actor('target'),actor('initiator')];
  const subject={target:all[0].pipe,initiator:all[1].pipe};
  expect(()=>pairedLoad(row,id,subject)).toThrow();
  expect(()=>pairedLoad(row,id,{...subject,control:subject})).toThrow();
  const watch=pairedLoad(row,id,{...subject,control:{target:all[2].pipe,initiator:all[3].pipe}});
  expect(await watch.quiet()).toBe(true);
  for(const a of all) a.state.now+=30_000;
  expect(await watch.quiet()).toBe(true);
  await watch.arm();
  all[3].state.swaps++;
  watch.end();
  const result=await watch.record({id,start:125,end:300});
  expect(result.control?.initiator.valid).toBe(false);
  expect(events.filter(e=>e.endsWith('finish'))).toHaveLength(4);
  const dir=mkdtempSync(join(tmpdir(),'rw-cold-'));
  try { expect(()=>saveActorLoad(join(dir,'probe'),result)).toThrow(/invalid actor load/); }
  finally {rmSync(dir,{recursive:true,force:true});}
});
