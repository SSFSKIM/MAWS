import { mkdtempSync,rmSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test,expect } from 'vitest';
import { save, slot, opened, admission, attest, readRig } from './collection';
import { version } from './scenarios';
import example from './example.json';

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
