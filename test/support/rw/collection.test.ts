import { mkdtempSync,rmSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test,expect } from 'vitest';
import { schedule, save, slot, opened, admission, attest, phases, loadWindow, assemble, readRig, verifyHardware, peerSlot } from './collection';
import { roster, version } from './scenarios';
import example from './example.json';

test('rotate paths, schedule faults twice and only start each stream once', () => {
  const work = schedule();
  const count = (key:string) => work.filter(r=>r.key===key).map(r=>r.ordinal);
  expect(count('A/stream:macos/relay/quick')).toEqual([0,10,20,30]);
  expect(count('A/cut-before:local')).toEqual([0,1]);
  expect(count('peer/open:local')).toHaveLength(40);
  expect(count('peer/deliver:local')).toHaveLength(0);
  const first = (n:number) => work.find(r=>r.key.startsWith('B/send:') && r.ordinal===n);
  expect(first(0)?.key).not.toEqual(first(1)?.key);
  expect(work.length).toBe(roster.filter(c=>c.sender==='mac').reduce((sum,c) =>
    sum+(c.scene.id.endsWith('/stream') ? c.count/10 : c.count),0));
});

test('a failed attempt cannot be erased by resuming or by an unrelated barrier', () => {
  const path = mkdtempSync(join(tmpdir(),'rw-'));
  try {
    const {collection,key,trial}=example;
    const s=slot(collection,key,0);
    expect(opened(path,s)).toBe(false);
    expect(()=>save(path,s,[{...trial,extra:'private'}])).toThrow();
    expect(()=>save(path,slot(collection,key,1),[trial])).toThrow();
    save(path,s,[{...trial,outcome:'failed'}]);
    expect(opened(path,s)).toBe(true);
    expect(()=>save(path,s,[trial])).toThrow();
    expect(()=>slot(collection,'A/stream:local',1)).toThrow();
    expect(()=>slot(collection,'peer/wake:local',0)).toThrow();
    expect(()=>slot(collection,'A/send:local',40)).toThrow();
  } finally { rmSync(path,{recursive:true,force:true}); }
});

const ref = 'a'.repeat(40);
const old = 'b'.repeat(40);
const pins = {harness:ref,product:ref,sminos:ref};
const s = slot(example.collection,example.key,0);
const mac = {platform:'macos',arch:'arm64',cpu:'test',cores:8,memory:8192,release:'test-build'};
const linux = {...mac,platform:'linux',arch:'x64'};
const client = {...mac,out:'1'.repeat(64)};
const target = {...linux,out:'2'.repeat(64)};
const oldOut = '3'.repeat(64);
const rig = {client:mac,targets:{linux},initiators:{linux:mac},fixture:ref};
const header = {version,collection:s.collection,kind:'hardware',topology:'paired',session:'mod-standin',provider:'replay',
  maws:ref,mawsd:ref,sminos:ref,oldMaws:old,oldSminos:ref,hub:ref,harness:ref,rig:'a7f4ed2826796205b0dc13a173ef993941dfddfd',load:'valid',baseline:null};
const builds = {collection:s.collection,rig:header.rig,maws:ref,client:client.out,oldOut,
  targets:{linux:target.out},initiators:{linux:client.out}};
const verdict = {quiet:true,valid:true,swapouts:0,void:false};
const window = {id:example.collection,start:120,end:160};
const remote = {collection:s.collection,key:s.cell.key,ordinal:0,window,target:verdict};

function staged(rigData:unknown=rig,buildData:unknown=builds) {
  const dir=mkdtempSync(join(tmpdir(),'rw-'));
  try {
    writeFileSync(join(dir,'rig.json'),JSON.stringify(rigData));
    writeFileSync(join(dir,'builds.json'),JSON.stringify(buildData));
    return readRig(dir,header);
  } finally { rmSync(dir,{recursive:true,force:true}); }
}

test('the rig is its Git blob, and all slots bind the exact same collection-specific build manifest', () => {
  const declared=staged();
  expect(()=>staged({...rig,fixture:old})).toThrow();
  expect(()=>staged(rig,{...builds,maws:old})).toThrow();
  expect(()=>staged(rig,{...builds,collection:'a'.repeat(32)})).toThrow();
  const claim=admission(s,header,'paired',pins,declared);
  const record={claim,valid:true,window,load:verdict};
  expect(()=>attest(s,header,declared,record,remote)).not.toThrow();
  const changed=staged(rig,{...builds,initiators:{linux:oldOut}});
  expect(()=>attest(s,header,changed,record,remote)).toThrow();
});

test('same OS is insufficient: require the observed class, OS build and outputs of every actor', () => {
  const declared=staged();
  const claim=admission(s,header,'paired',pins,declared);
  expect(()=>admission(s,header,'isolated',pins,declared)).toThrow();
  expect(()=>admission(s,header,'paired',{...pins,product:old},declared)).toThrow();
  expect(()=>verifyHardware(claim,{client,target})).not.toThrow();
  for (const changed of [{cpu:'other'},{release:'new'},{cores:16},{memory:4096},{out:oldOut}]) {
    expect(()=>verifyHardware(claim,{client,target:{...target,...changed}})).toThrow();
    expect(()=>verifyHardware(claim,{client:{...client,...changed},target})).toThrow();
  }
  const peer=slot(s.collection,'peer/open:linux/direct/quick',0);
  const open=admission(peer,header,'paired',pins,declared);
  expect(()=>verifyHardware(open,{client,target})).toThrow();
  expect(()=>verifyHardware(open,{client,target,initiator:client})).not.toThrow();
  const audit={...remote,key:peer.cell.key};
  const record={claim:open,valid:true,window,load:verdict};
  expect(()=>attest(peer,header,declared,record,audit)).toThrow();
  expect(()=>attest(peer,header,declared,record,{...audit,initiator:verdict})).not.toThrow();
});

test('prior transitions cannot substitute another verified old build, including on local controls', () => {
  const declared=staged();
  const swapped=staged(rig,{...builds,oldOut:client.out});
  const transition=slot(s.collection,'A/upgrade:linux/direct/quick',0);
  expect(()=>admission(transition,header,'paired',{...pins,oldMaws:old},swapped)).toThrow();
  for (const key of ['A/rollback:linux/direct/quick','B/upgrade:local','B/old-peer:local']) {
    const row=slot(s.collection,key,0);
    const mode=key.endsWith(':local')?'isolated':'paired';
    expect(()=>admission(row,header,mode,pins,declared)).toThrow();
    expect(()=>admission(row,header,mode,{...pins,oldMaws:ref},declared)).toThrow();
    const claim=admission(row,header,mode,{...pins,oldMaws:old},declared);
    const actors=mode==='paired'?{target}:{};
    expect(()=>verifyHardware(claim,{...actors,client:{...client,oldOut:target.out}})).toThrow();
    expect(()=>verifyHardware(claim,{...actors,client:{...client,oldOut}})).not.toThrow();
  }
});

test('a Mac verdict cannot publish a missing, invalid, swapping or stale target window', () => {
  const declared=staged();
  const claim=admission(s,header,'paired',pins,declared);
  const record={claim,valid:true,window,load:verdict};
  for (const invalid of [undefined,{...remote,ordinal:1},{...remote,window:{...window,start:121}},
    {...remote,window:{...window,id:'2'.repeat(32)}},{...remote,target:{...verdict,quiet:false}},
    {...remote,target:{...verdict,void:true}},{...remote,target:{...verdict,swapouts:1}}])
    expect(()=>attest(s,header,declared,record,invalid)).toThrow();
  expect(()=>attest(s,header,declared,{...record,valid:false},remote)).toThrow();
  expect(()=>attest(s,header,declared,{...record,load:{...verdict,valid:false}},remote)).toThrow();
  expect(()=>attest(slot(s.collection,s.cell.key,1),header,declared,record,remote)).toThrow();
  const local=slot(s.collection,'A/send:local',0);
  const localClaim=admission(local,header,'isolated',pins,declared);
  expect(()=>attest(local,header,declared,{...record,claim:localClaim})).not.toThrow();
});

test('the load guard starts only when setup admits and freezes at the final measurement, before teardown', async () => {
  const events:string[]=[];
  const watch=loadWindow(async()=>{
    events.push('quiet');
    return ()=>{events.push('read'); return verdict;};
  });
  expect(events).toEqual([]);
  expect(()=>watch.endLoad()).toThrow();
  await watch.admit();
  events.push('calibrate','action');
  watch.endLoad();
  events.push('audit');
  const frozen=watch.finish();
  watch.endLoad(); // a capability probe may have already emitted its stop
  expect(watch.close()).toBe(frozen);
  expect(frozen.load).toEqual(verdict);
  expect(events).toEqual(['quiet','calibrate','action','read','audit']);
  await expect(watch.admit()).rejects.toThrow();
});

test('closing an interrupted guard releases the sampler without certifying an incomplete window', async () => {
  let reads=0;
  const watch=loadWindow(async()=>()=>{reads++;return verdict;});
  await watch.admit();
  expect(()=>watch.finish()).toThrow();
  expect(watch.close()).toBeUndefined();
  expect(reads).toBe(1);
  expect(()=>watch.finish()).toThrow();
});

test('hardware peers use per-ordinal shards, not bare JSON from diagnostic runs', () => {
  expect(()=>assemble('',header,[{key:'peer/deliver:local',trials:[]}]).next()).toThrow(/peer/);
  const row=peerSlot(s.collection,'peer/deliver:local',0);
  expect(()=>peerSlot(s.collection,'peer/open:local',0)).toThrow();
  expect(()=>slot(s.collection,row.cell.key,0)).toThrow();
  const declared=staged();
  expect(()=>attest(row,header,declared,{valid:true})).toThrow();
  const claim=admission(row,header,'isolated',pins,declared);
  const record={claim,valid:true,window,load:verdict};
  expect(()=>attest(row,header,declared,record)).not.toThrow();
  expect(()=>attest(peerSlot(s.collection,row.cell.key,1),header,declared,record)).toThrow();
  const paired=peerSlot(s.collection,'peer/deliver:linux/relay/quick',0);
  const host=admission(paired,header,'paired',pins,declared);
  const audit={...remote,key:paired.cell.key,initiator:verdict};
  expect(()=>attest(paired,header,declared,{...record,claim:host})).toThrow();
  expect(()=>attest(paired,header,declared,{...record,claim:host},audit)).not.toThrow();
});

test('operator diagnostics separate setup, the whole timed interval and reset without adding parallel domains', () => {
  const phase = phases(100);
  phase.observe(540,35);
  phase.observe(620,10);
  phase.collected(665);
  expect(phase.finish(735)).toEqual({setupMs:440,measurementMs:90,auditMs:35,teardownMs:70});
  expect(phases(100).finish(300)).toEqual({incompleteMs:200});
});

test('a hardware spawn requires the calibration pair as well as the subject load records',()=>{
  const row=peerSlot(s.collection,'peer/spawn:linux/relay/quick',0);
  const declared=staged();
  const claim=admission(row,header,'paired',pins,declared);
  const record={claim,valid:true,window,load:verdict};
  const audit={...remote,key:row.cell.key,initiator:verdict};
  expect(()=>attest(row,header,declared,record,audit)).toThrow();
  const control={target:verdict,initiator:verdict};
  expect(()=>attest(row,header,declared,record,{...audit,control})).not.toThrow();
  expect(()=>attest(row,header,declared,record,{...audit,control:{...control,target:{...verdict,swapouts:1}}})).toThrow();
});
