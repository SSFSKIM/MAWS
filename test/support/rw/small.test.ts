// The small baseline: 400 slots of X1's own cells, under a name of its own.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { admission, assemble, attest, readRig, save, schedule, sidecar, slot } from './collection';
import { evaluate } from './run';
import { attempts, roster, smallAttempts, smallRoster, smallVersion, version, type Cell } from './scenarios';
import { smallReport, smallSchedule } from './small';

const dirs:string[]=[];
afterEach(()=>{ for (const dir of dirs.splice(0)) rmSync(dir,{recursive:true,force:true}); });

const collection='1'.repeat(32), pin='a'.repeat(40);
const pins={harness:pin,product:pin,sminos:pin};
const mac={platform:'macos',arch:'arm64',cpu:'test',cores:8,memory:8192,release:'test-build'};
const out='1'.repeat(64);
const rigFile=JSON.stringify({client:mac,targets:{macos:mac},initiators:{},fixture:pin});
const rig=createHash('sha1').update('blob '+rigFile.length+'\0').update(rigFile).digest('hex');
const header={version:smallVersion,collection,kind:'hardware',topology:'paired',session:'mod-standin',provider:'replay',
  maws:pin,mawsd:pin,sminos:pin,oldMaws:pin,oldSminos:pin,hub:pin,harness:pin,rig,load:'valid',baseline:null as string|null};
const window={id:'2'.repeat(32),start:120,end:160};
const quiet={quiet:true,valid:true,swapouts:0,void:false};
const cellOf=(key:string)=>smallRoster.find(c=>c.key===key)!;

function staged(head:unknown=header) {
  const dir=mkdtempSync(join(tmpdir(),'rw-small-'));
  dirs.push(dir);
  writeFileSync(join(dir,'header.json'),JSON.stringify(head));
  writeFileSync(join(dir,'rig.json'),rigFile);
  writeFileSync(join(dir,'builds.json'),JSON.stringify({collection,rig,maws:pin,client:out,targets:{macos:out},initiators:{}}));
  return dir;
}

function trial(cell:Cell,ordinal:number,last:number) {
  const {scene,key,path}=cell;
  const barrier=collection+':'+key+'#'+ordinal;
  const view=scene.effect==='observed', terminal=scene.owner==='A';
  return {
    outcome:'ok',end:last,violations:[] as string[],
    sender:{barrier,clock:'mac',start:scene.start,bytes:scene.bytes,result:scene.effect,confirmation:null,
      marks:scene.marks.map((name,i)=>[name,i===scene.marks.length-1 ? last : 50+i]),
      interventions:{retries:0,stalls:0,flaps:0,disruptions:0,retypes:0,clicks:0},hops:{window:'real',route:'real'}},
    executor:{barrier,clock:'host',owner:scene.owner,result:scene.effect,reads:1,repeated:0,wireBytes:9000,
      marks:view ? [['receive',900],['snapshot',904]] : [['receive',900],['admit',902],['effect',905]],
      hops:{endpoint:'real',daemon:terminal?'real':'na',bridge:terminal?'real':'na',uplink:terminal?'real':'na',inbox:'na'}},
    probe:{barrier,path,ageMs:0,rtt:[41,41,41,41,41]},
  };
}

type Loads={load?:object;target?:object;valid?:boolean};
function record(dir:string,key:string,ordinal:number,{load=quiet,target=quiet,valid=true}:Loads={},attempt?:object,head=header) {
  const s=slot(collection,key,ordinal);
  const claim=admission(s,head,head.kind==='hardware'?'paired':'isolated',pins,readRig(dir,head));
  save(dir,s,[attempt ?? trial(s.cell,ordinal,100+ordinal)]);
  writeFileSync(sidecar(dir,s),JSON.stringify({claim,window,load,valid}));
  writeFileSync(sidecar(dir,s)+'.target',JSON.stringify({collection,key,ordinal,window,target}));
}

test('exactly 400 slots: five journeys, both producers, both quick macOS routes, twenty attempts each', () => {
  expect(smallRoster.map(c=>c.key).sort()).toEqual(['A','B'].flatMap(owner=>
    ['cold-long','switch','send','stop','short-drop'].flatMap(name=>['direct','relay'].map(route=>
      `${owner}/${name}:macos/${route}/quick`))).sort());
  const work=smallSchedule();
  expect(work).toHaveLength(400);
  expect(new Set(work.map(w=>w.key+'#'+w.ordinal)).size).toBe(400);
  expect(work.every(w=>w.ordinal<smallAttempts)).toBe(true);
  // The full roster keeps its own size, count and schedule.
  expect(roster.filter(c=>smallRoster.some(s=>s.key===c.key)).every(c=>c.count===attempts)).toBe(true);
  expect(schedule().filter(w=>w.key==='A/send:macos/relay/quick')).toHaveLength(attempts);
});

test('drift cannot settle on one cell: each cell takes every place in the round once, and no cell or route runs long', () => {
  const work=smallSchedule(), size=smallRoster.length;
  const places=new Map<string,Set<number>>();
  work.forEach(({key,ordinal},i)=>{
    expect(ordinal).toBe(Math.floor(i/size));
    places.set(key,(places.get(key) ?? new Set()).add(i%size));
  });
  expect(places.size).toBe(size);
  for (const seen of places.values()) expect(seen.size).toBe(size);
  const longest=(of:(key:string)=>string)=>{
    let most=0,run=0;
    work.forEach(({key},i)=>{
      run=i && of(work[i-1].key)===of(key) ? run+1 : 1;
      most=Math.max(most,run);
    });
    return most;
  };
  expect(longest(key=>key)).toBe(1);
  expect(longest(key=>key.split('/')[2])).toBeLessThanOrEqual(3); // route
  expect(longest(key=>key[0])).toBeLessThanOrEqual(3); // producer
});

test('a small run admits only its own slots, and neither run can take the other\'s shards', async () => {
  const dir=staged();
  const declared=readRig(dir,header);
  const admit=(key:string,ordinal:number)=>admission(slot(collection,key,ordinal),header,'paired',pins,declared);
  expect(()=>admit('A/send:macos/direct/quick',19)).not.toThrow();
  expect(()=>admit('A/send:macos/direct/quick',20)).toThrow(/small/);
  expect(()=>admit('A/steer:macos/direct/quick',0)).toThrow(/small/);

  const full={...header,version};
  const key='A/send:macos/direct/quick';
  record(dir,key,0);
  const s=slot(collection,key,0);
  const mine={claim:admit(key,0),window,load:quiet,valid:true};
  const remote={collection,key,ordinal:0,window,target:quiet};
  expect(()=>attest(s,header,declared,mine,remote)).not.toThrow();
  expect(()=>attest(s,full,declared,mine,remote)).toThrow(/unmatched/);
  expect(()=>assemble(dir,header).next()).toThrow();
  await expect(evaluate((async function*(){ yield JSON.stringify(header); })())).rejects.toThrow(/header/);
  // The same directory relabelled as a full run, then a full claim under the small name.
  expect(()=>smallReport(dir,full)).toThrow();
  writeFileSync(sidecar(dir,s),JSON.stringify({...mine,claim:admission(s,full,'paired',pins,declared)}));
  expect(()=>smallReport(dir,header)).toThrow(/unmatched/);
});

test('the report gives median and near-worst p95, and keeps every failure and timeout in the denominator', () => {
  const dir=staged(), key='B/send:macos/relay/quick';
  for (let i=0;i<smallAttempts;i++) {
    const attempt=trial(cellOf(key),i,100+i);
    if (i===3) Object.assign(attempt,{outcome:'timeout',end:60_000});
    if (i===7) Object.assign(attempt,{outcome:'withheld'});
    if (i===9) attempt.sender.interventions.stalls=2;
    record(dir,key,i,{},attempt);
  }
  const report=smallReport(dir,header);
  expect(report).toMatchObject({run:smallVersion,verdict:'incomplete',measured:20,planned:400,invalid:0,missing:380});
  expect(report.p95).toMatch(/19th of 20/);
  const cell=report.cells.find(c=>c.key===key)!;
  // 18 successes at 100–119 less the 3rd and 7th, then the two failures at the 60 s charge.
  expect(cell.metrics.displayed).toEqual({n:20,p50:111,p95NearWorst:60_000,worst:60_000});
  expect(cell.metrics.feedback).toMatchObject({n:20,p50:50});
  expect(cell).toMatchObject({planned:20,measured:20,failed:[{ordinal:3,outcome:'timeout'},{ordinal:7,outcome:'withheld'}],invalid:[],missing:[],
    violations:{},interventions:{stalls:2,clicks:0}});
  expect(report.cells).toHaveLength(20);
  expect(report.cells[0]).toMatchObject({measured:0,metrics:{}});
});

test('void attempts are listed apart with what they saw, and never enter a percentile', () => {
  const dir=staged(), key='A/cold-long:macos/direct/quick';
  record(dir,key,0);
  record(dir,key,1,{valid:false,load:{...quiet,valid:false,void:true}},{...trial(cellOf(key),1,60_000),outcome:'timeout'});
  record(dir,key,2,{valid:false,target:{...quiet,valid:false,swapouts:4}});
  const stopped=slot(collection,key,3);
  const claim=admission(stopped,header,'paired',pins,readRig(dir,header));
  writeFileSync(sidecar(dir,stopped),JSON.stringify({claim,valid:false}));
  writeFileSync(sidecar(dir,slot(collection,key,4)),JSON.stringify({claim:{...claim,ordinal:4},valid:false,window,load:quiet}));
  const report=smallReport(dir,header);
  const cell=report.cells.find(c=>c.key===key)!;
  expect(cell.metrics.cold).toEqual({n:1,p50:100,p95NearWorst:100,worst:100});
  expect(cell.failed).toEqual([]);
  expect(cell.invalid).toEqual([
    {ordinal:1,reason:'load on the Mac',outcome:'timeout'},
    {ordinal:2,reason:'load on the host',outcome:'ok'},
    {ordinal:3,reason:'stopped before the last observation',outcome:null},
    {ordinal:4,reason:'evidence or cleanup refused',outcome:null},
  ]);
  expect(cell.missing).toEqual(Array.from({length:15},(_,i)=>i+5));
  expect(report).toMatchObject({verdict:'incomplete',invalid:4});
});

test('a trial without its claim, or a claim for another slot, is refused rather than counted or voided', () => {
  const dir=staged(), key='A/stop:macos/relay/quick';
  const s=slot(collection,key,0);
  save(dir,s,[trial(s.cell,0,100)]);
  expect(()=>smallReport(dir,header)).toThrow(/claim/);
  const other=admission(slot(collection,key,1),header,'paired',pins,readRig(dir,header));
  writeFileSync(sidecar(dir,s),JSON.stringify({claim:other,valid:false}));
  expect(()=>smallReport(dir,header)).toThrow(/unmatched/);
});

test('all 400 measured is a small result, never an X1 verdict; one Mac or a stand-in hop never becomes one', () => {
  for (const [head,verdict] of [[header,'small-measured'],[{...header,kind:'isolated',topology:'one-mac'},'isolated']] as const) {
    const dir=staged(head);
    for (const {key,ordinal} of smallSchedule()) record(dir,key,ordinal,{},undefined,head);
    expect(smallReport(dir,head)).toMatchObject({verdict,measured:400,invalid:0,missing:0});
  }
  const standin=trial(cellOf('A/send:macos/direct/quick'),0,100);
  standin.sender.hops.route='standin';
  const again=staged();
  record(again,'A/send:macos/direct/quick',0,{},standin);
  expect(()=>smallReport(again,header)).toThrow(/simulated/);
});

test('the operator commands print the plan and the report, and exit 1 while attempts are owed', () => {
  const collect=(...args:string[])=>spawnSync(process.execPath,['--experimental-strip-types','test/support/rw/collect.ts',...args],{encoding:'utf8'});
  const plan=collect('small-schedule');
  expect(plan.status,plan.stderr).toBe(0);
  expect(plan.stdout.trimEnd().split('\n').map(line=>JSON.parse(line))).toEqual(smallSchedule());
  const dir=staged();
  record(dir,'A/send:macos/direct/quick',0);
  const report=collect('small-report',dir);
  expect(report.status,report.stderr).toBe(1);
  expect(JSON.parse(report.stdout)).toMatchObject({run:smallVersion,verdict:'incomplete',measured:1});
  expect(collect('small-report',staged({...header,version})).status).toBe(2);
},30_000);
