// The small baseline: 400 slots of X1's own cells, under a name of its own.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { admission, assemble, attest, readRig, save, schedule, sidecar, slot } from './collection';
import type { Hardware } from './paired';
import { evaluate } from './run';
import { attempts, roster, roundTripMs, smallAttempts, smallRoster, smallVersion, version, type Cell } from './scenarios';
import { Observation } from './observation';
import { slotEnd, smallReport, smallSchedule, smallWitness } from './small';
import { owed, runSlots, slotMinutes, stage, timeLimit } from './small-run';

const dirs:string[]=[];
afterEach(()=>{ for (const dir of dirs.splice(0)) rmSync(dir,{recursive:true,force:true}); });

const collection='1'.repeat(32), pin='a'.repeat(40);
const pins={harness:pin,product:pin,sminos:pin};
const mac={platform:'macos',arch:'arm64',cpu:'test',cores:8,memory:8192,release:'test-build'};
const out='1'.repeat(64);
const rigFile=JSON.stringify({client:mac,targets:{macos:mac},initiators:{},fixture:pin});
const rig=createHash('sha1').update('blob '+rigFile.length+'\0').update(rigFile).digest('hex');
const fullHeader={version:version as string,collection,kind:'hardware',topology:'paired',session:'mod-standin',provider:'replay',
  maws:pin,mawsd:pin,sminos:pin,oldMaws:pin,oldSminos:pin,hub:pin,harness:pin,rig,load:'valid',baseline:null as string|null};
const header={...fullHeader,version:smallVersion as string,hubSite:'staging'};
const isolated={...header,kind:'isolated',topology:'one-mac',hubSite:'loopback'};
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

type Loads={load?:object;target?:object;valid?:boolean;more?:object};
function record(dir:string,key:string,ordinal:number,{load=quiet,target=quiet,valid=true,more={started:true}}:Loads={},attempt?:object,head:typeof header=header,hub?:string) {
  const s=slot(collection,key,ordinal);
  const claim=admission(s,head,head.kind==='hardware'?'paired':'isolated',{...pins,hub},readRig(dir,head));
  save(dir,s,[attempt ?? trial(s.cell,ordinal,100+ordinal)]);
  writeFileSync(sidecar(dir,s),JSON.stringify({claim,window,load,valid,...more}));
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

  const full=fullHeader;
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

test('a switch\'s cell counts how many found their reader still open, and how many had to open one', () => {
  const dir=staged(isolated);
  const [a,b]=['A/switch:macos/relay/quick','B/switch:macos/relay/quick'];
  for (const [key,ordinal,reader] of [[a,0,'detached'],[a,1,'detached'],[a,2,'attached'],[b,0,'attached']] as const)
    record(dir,key,ordinal,{more:{started:true,facts:[{normalized:0},{reader}]}},undefined,isolated);
  record(dir,a,3,{valid:false,load:{...quiet,valid:false},more:{started:true,facts:[{reader:'attached'}]}},undefined,isolated);
  record(dir,b,1,{},undefined,isolated); // no word of it
  record(dir,'A/send:macos/relay/quick',0,{},undefined,isolated);
  const cells=smallReport(dir,isolated).cells;
  expect(cells.find(c=>c.key===a)).toMatchObject({reader:{attached:1,detached:2}});
  expect(cells.find(c=>c.key===b)).toMatchObject({reader:{attached:1,unknown:1}});
  expect(cells.find(c=>c.key==='A/send:macos/relay/quick')).not.toHaveProperty('reader');
});

test('a switch\'s figures are given per side, never over both, and a failed one says its side', () => {
  const dir=staged(isolated), key='A/switch:macos/relay/quick';
  const side=(ordinal:number,reader:string|null,end=100,outcome='ok')=>record(dir,key,ordinal,
    {more:{started:true,facts:reader ? [{reader}] : []}},{...trial(cellOf(key),ordinal,end),outcome},isolated);
  const cell=()=>smallReport(dir,isolated).cells.find(c=>c.key===key)!;
  side(0,'attached',100);
  side(1,'attached',900,'failed');
  // One side alone: its figures are the cell's.
  const alone=cell();
  expect(alone.metrics.current).toMatchObject({n:2,worst:60_000});
  expect(alone.sides).toEqual({attached:expect.objectContaining({metrics:alone.metrics,rtt:alone.rtt})});
  side(2,'detached',300);
  const both=cell();
  expect(both).toMatchObject({measured:3,metrics:{},failed:[{ordinal:1,outcome:'failed',reader:'attached'}],
    sides:{attached:{metrics:{current:{n:2,worst:60_000}}},detached:{metrics:{current:{n:1,p50:300}}}}});
  for (const figure of ['host','rtt','wireBytes','violations','interventions']) expect(both).not.toHaveProperty(figure);
  // Neither side's word is a side of its own, and a started attempt of unknown outcome still withholds every figure.
  side(3,null);
  expect(Object.keys(cell().sides!).sort()).toEqual(['attached','detached','unknown']);
  const s=slot(collection,key,4), claim=admission(s,isolated,'isolated',pins,readRig(dir,isolated));
  writeFileSync(sidecar(dir,s),JSON.stringify({claim,valid:false,started:true}));
  expect(cell()).toMatchObject({withheld:[4],metrics:{},sides:{attached:{metrics:{}},detached:{metrics:{}}}});
});

test('void attempts are listed apart with what they saw, and never enter a percentile', () => {
  const dir=staged(), key='A/cold-long:macos/direct/quick';
  record(dir,key,0);
  record(dir,key,1,{valid:false,load:{...quiet,valid:false,void:true}},{...trial(cellOf(key),1,60_000),outcome:'timeout',violations:['gap','gap']});
  record(dir,key,2,{valid:false,target:{...quiet,valid:false,swapouts:4}});
  const stopped=slot(collection,key,3);
  const claim=admission(stopped,header,'paired',pins,readRig(dir,header));
  writeFileSync(sidecar(dir,stopped),JSON.stringify({claim,valid:false,started:false}));
  writeFileSync(sidecar(dir,slot(collection,key,4)),JSON.stringify({claim:{...claim,ordinal:4},valid:false,window,load:quiet,started:false}));
  const report=smallReport(dir,header);
  const cell=report.cells.find(c=>c.key===key)!;
  expect(cell.metrics.cold).toEqual({n:1,p50:100,p95NearWorst:100,worst:100});
  expect(cell).toMatchObject({failed:[],violations:{},withheld:[]});
  expect(cell.invalid).toEqual([
    {ordinal:1,reason:'load on the Mac',started:true,outcome:'timeout',violations:{gap:2}},
    {ordinal:2,reason:'load on the host',started:true,outcome:'ok',violations:{}},
    {ordinal:3,reason:'stopped before the last observation',started:false,outcome:null,violations:{}},
    {ordinal:4,reason:'evidence or cleanup refused',started:false,outcome:null,violations:{}},
  ]);
  expect(cell.missing).toEqual(Array.from({length:15},(_,i)=>i+5));
  expect(report).toMatchObject({verdict:'incomplete',invalid:4});
});

test('a started action whose route or recovery failed is a failure charged at 60 s, whatever its teardown did', () => {
  const dir=staged(), key='A/short-drop:macos/direct/quick';
  record(dir,key,0);
  const s=slot(collection,key,1);
  writeFileSync(sidecar(dir,s),'{}');
  // The writer: the attempt is on disk before anything after it can throw.
  const witness=smallWitness(dir,s);
  expect(witness.failed()).toBe(false);
  witness.slot.started();
  witness.slot.witnessed([{...trial(s.cell,1,900),outcome:'failed',violations:['gap']}],'recovery unconfirmed');
  expect(witness.failed()).toBe(true);
  witness.unclean();
  expect(witness.facts()).toEqual({started:true,route:'recovery unconfirmed',cleanup:'failed'});
  const claim=admission(s,header,'paired',pins,readRig(dir,header));
  writeFileSync(sidecar(dir,s),JSON.stringify({claim,window,load:quiet,valid:true,...witness.facts()}));
  writeFileSync(sidecar(dir,s)+'.target',JSON.stringify({collection,key,ordinal:1,window,target:quiet}));
  const cell=smallReport(dir,header).cells.find(c=>c.key===key)!;
  expect(cell).toMatchObject({measured:2,invalid:[],violations:{gap:1},
    failed:[{ordinal:1,outcome:'failed',route:'recovery unconfirmed',cleanup:'failed'}]});
  expect(cell.metrics.controllable).toEqual({n:2,p50:100,p95NearWorst:60_000,worst:60_000});

  // The load decides first: the same failure in a void window is listed with its outcome, in no figure.
  record(dir,key,2,{valid:false,load:{...quiet,valid:false},more:{started:true,route:'link down'}},{...trial(s.cell,2,900),outcome:'failed'});
  const again=smallReport(dir,header).cells.find(c=>c.key===key)!;
  expect(again).toMatchObject({measured:2,invalid:[{ordinal:2,reason:'load on the Mac',started:true,outcome:'failed',route:'link down'}]});
  // A route that failed cannot stand beside a success.
  record(dir,key,3,{more:{started:true,route:'link down'}});
  expect(()=>smallReport(dir,header)).toThrow(/route/);
});

test('the action is on record as started before anything can kill the slot, and as not started until then', () => {
  const dir=staged(isolated), key='A/stop:macos/relay/quick';
  const s=slot(collection,key,0), claim=admission(s,isolated,'isolated',pins,readRig(dir,isolated));
  const cell=()=>smallReport(dir,isolated).cells.find(c=>c.key===key)!;
  const witness=smallWitness(dir,s);
  writeFileSync(sidecar(dir,s),JSON.stringify({claim,valid:false,...witness.facts()}));
  expect(cell()).toMatchObject({withheld:[],invalid:[{started:false}]});
  witness.slot.started();
  expect(cell()).toMatchObject({withheld:[0],invalid:[{started:true}]});
});

test('a timeout or failure whose teardown also failed still counts; a success with a failed teardown does not', () => {
  const dir=staged(), key='B/send:macos/direct/quick';
  for (const [ordinal,outcome,kept] of [[0,'timeout',true],[1,'failed',true],[2,'ok',false]] as const) {
    const s=slot(collection,key,ordinal), witness=smallWitness(dir,s);
    writeFileSync(sidecar(dir,s),'{}');
    witness.slot.started();
    witness.slot.witnessed([{...trial(s.cell,ordinal,outcome==='timeout' ? 60_000 : 900),outcome}],null);
    expect(witness.failed()).toBe(kept);
  }
});

test('an action that started and left no outcome withholds its cell\'s figures; one that never started does not', () => {
  const dir=staged(), key='B/stop:macos/direct/quick', other='B/stop:macos/relay/quick';
  const lost=(at:string,ordinal:number,more:object)=>{
    const s=slot(collection,at,ordinal);
    writeFileSync(sidecar(dir,s),JSON.stringify({claim:admission(s,header,'paired',pins,readRig(dir,header)),valid:false,...more}));
  };
  for (const at of [key,other]) record(dir,at,0);
  lost(other,1,{started:false});
  lost(key,1,{started:true,window,load:quiet});
  lost(key,2,{}); // the runner died before it could say
  const cells=smallReport(dir,header).cells;
  expect(cells.find(c=>c.key===other)).toMatchObject({withheld:[],metrics:{displayed:{n:1}}});
  const cell=cells.find(c=>c.key===key)!;
  expect(cell).toMatchObject({measured:1,withheld:[1,2],metrics:{},invalid:[{started:true,outcome:null},{started:null,outcome:null}]});
  expect(cell).not.toHaveProperty('rtt');
  expect(cell).not.toHaveProperty('host');
});

test('an attempt whose driver died with its route keeps only what the Mac alone saw, and is a readable failure', () => {
  const probe={path:'macos/direct/quick',ageMs:0,rtt:[41,41,41,41,41]};
  for (const [name,marks,kept] of [['A/send',['callback','feedback','receipt'],['callback','feedback']],
    ['B/short-drop',['controllable'],[]],['A/stop',['callback'],['callback']]] as const) {
    let now=0;
    const cell=cellOf(name+':macos/direct/quick');
    const o=new Observation(collection,cell,0,()=>now);
    o.start();
    for (const mark of marks) { now+=50; o.mark(mark); }
    now=700;
    const executor=o.lost();
    const failed=o.finish({...executor,wireBytes:0},{...probe,barrier:o.barrier},'real','failed');
    expect(failed).toMatchObject({outcome:'failed',violations:[]});
    expect(failed.sender.marks.map(([mark])=>mark)).toEqual(kept);
    const dir=staged();
    record(dir,cell.key,0,{},failed);
    const read=smallReport(dir,header).cells.find(c=>c.key===cell.key)!;
    expect(Object.values(read.metrics).at(-1)).toMatchObject({n:1,worst:60_000});
  }
});

test('a collection names its one hub: another manifest\'s is refused before the claim, and a mix by the report', () => {
  const digest='d'.repeat(64), key='A/send:macos/direct/quick';
  const hub={...header,hubSite:digest};
  const dir=staged(hub);
  const admit=(head:object,manifestHub?:string)=>admission(slot(collection,key,0),head,'paired',{...pins,hub:manifestHub},readRig(dir,head));
  expect(()=>admit(hub,digest)).not.toThrow();
  for (const other of [undefined,'e'.repeat(64)]) expect(()=>admit(hub,other)).toThrow(/hub/);
  expect(()=>admit(header,digest)).toThrow(/hub/);
  expect(()=>admit(header)).not.toThrow();
  for (const hubSite of [undefined,'','production']) expect(()=>admit({...header,hubSite})).toThrow();
  // One Mac has its own loopback hub, never a named one.
  expect(()=>admission(slot(collection,key,0),{...isolated,hubSite:'staging'},'isolated',pins,readRig(dir,isolated))).toThrow(/hub/);

  record(dir,key,0,{},undefined,hub,digest);
  expect(smallReport(dir,hub)).toMatchObject({hub:digest,measured:1});
  record(dir,key,1); // the same collection's slot, claimed under a header that said staging
  expect(()=>smallReport(dir,hub)).toThrow(/unmatched/);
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
  for (const [head,verdict] of [[header,'small-measured'],[isolated,'one-mac-simulated']] as const) {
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
  // What a stopped run still owes: every slot not claimed, whatever its claim came to.
  const owed=collect('small-schedule',dir);
  expect(owed.status,owed.stderr).toBe(0);
  expect(owed.stdout.trimEnd().split('\n').map(line=>JSON.parse(line))).toEqual(
    smallSchedule().filter(work=>work.key!=='A/send:macos/direct/quick' || work.ordinal!==0));
  const report=collect('small-report',dir);
  expect(report.status,report.stderr).toBe(1);
  expect(JSON.parse(report.stdout)).toMatchObject({run:smallVersion,verdict:'incomplete',measured:1});
  expect(collect('small-report',staged(fullHeader)).status).toBe(2);
},30_000);

test('a one-Mac run names itself and its simulated round trip, complete or not, and joins no two-Mac run', () => {
  const dir=staged(isolated), key='A/send:macos/relay/quick';
  const attempt=trial(cellOf(key),0,100);
  attempt.sender.hops.route='standin';
  record(dir,key,0,{},attempt,isolated);
  const report=smallReport(dir,isolated);
  expect(report).toMatchObject({verdict:'incomplete',setting:expect.stringMatching(/^one Mac, simulated network/),
    roundTrip:{addedMs:40,measured:{'macos/relay/quick':{n:1,p50:41,worst:41}}}});
  expect(roundTripMs('macos/direct/quick')).toBe(40);
  expect(roundTripMs('macos/relay/quick')).toBe(40);
  expect(smallReport(staged(),header).setting).toMatch(/^two machines/);
  // The same shards under a two-Mac header, and the attempt alone under a two-Mac claim.
  expect(()=>smallReport(dir,header)).toThrow(/unmatched/);
  const two=staged();
  record(two,key,0,{},attempt);
  expect(()=>smallReport(two,header)).toThrow(/simulated/);
});

const seen:Hardware={...mac,platform:'macos',out};
const own={harness:pin,product:pin,sminos:pin};
function fresh() {
  const dir=join(mkdtempSync(join(tmpdir(),'rw-small-')),'evidence');
  dirs.push(join(dir,'..'));
  mkdirSync(dir);
  return dir;
}

test('the runner stages a directory once, as one Mac, and refuses to go on with another build, source or machine', () => {
  const dir=fresh();
  const first=stage(dir,own,seen);
  expect(first).toMatchObject({version:smallVersion,kind:'isolated',topology:'one-mac',hubSite:'loopback'});
  expect(stage(dir,own,seen)).toEqual(first);
  expect(()=>stage(dir,own,{...seen,out:'2'.repeat(64)})).toThrow(/build/);
  expect(()=>stage(dir,own,{...seen,cores:3})).toThrow(/hardware/);
  expect(()=>stage(dir,{...own,product:'b'.repeat(40)},seen)).toThrow(/pins/);
  expect(smallReport(dir,first)).toMatchObject({verdict:'incomplete',measured:0,missing:400});
});

test('a call takes whole rounds in order, finishing a stopped one first', () => {
  const dir=fresh(), {collection:mine}=stage(dir,own,seen);
  expect(owed(dir,mine,1)).toEqual(smallSchedule().slice(0,20));
  for (const {key,ordinal} of smallSchedule().slice(0,7)) writeFileSync(sidecar(dir,slot(mine,key,ordinal)),'{}');
  expect(owed(dir,mine,1)).toEqual(smallSchedule().slice(7,20));
  expect(owed(dir,mine,2)).toEqual(smallSchedule().slice(7,40));
});

type End=Partial<Awaited<ReturnType<Parameters<typeof runSlots>[1]['run']>>>;
/** A call over the round's first six slots on a clock of its own: 3 minutes a slot, and the Mac's load as `load` has it. */
async function call(minutes:number,ends:End[],{load=()=>0,sweeps=[],slot}:{load?:(now:number)=>number;sweeps?:{ended?:string[];left?:string[]}[];slot?:number}={}) {
  let now=0;
  const ran:string[]=[], said:string[]=[];
  let swept=0;
  const outcome=await runSlots(smallSchedule().slice(0,6),{minutes,slot,now:()=>now,say:line=>{ said.push(line); },
    load:()=>load(now),sleep:async ms=>{ now+=ms; },
    clear:async()=>({ended:[],left:[],...sweeps[swept++]}),
    run:async item=>{
      ran.push(item.key);
      now+=3*60_000;
      return {line:item.key,fault:false,refused:false,load:false,cleanup:false,...ends[ran.length-1]};
    }});
  return {...outcome,ran:ran.length,said,now,swept};
}
const fault={fault:true}, loaded={load:true};

test('no slot starts that the time left cannot finish, and only a harness fault is counted', async () => {
  const short=await call(slotMinutes+4,[]);
  expect(short).toMatchObject({faults:0,exit:0,ran:2});
  expect(short.said.at(-1)).toMatch(/time limit.*4/);
  expect(await call(600,[{},fault])).toMatchObject({faults:1,exit:1,ran:6});
  // Two in a row are the rig's, and each one uses up its slot.
  const twice=await call(600,[fault,{},fault,fault]);
  expect(twice).toMatchObject({faults:3,exit:1,ran:4});
  expect(twice.said.at(-1)).toMatch(/two harness faults in a row.*2/);
  // Refused before its claim: every later slot would be, and none has been used up.
  expect(await call(600,[{},{fault:true,refused:true}])).toMatchObject({faults:1,exit:1,ran:2});
});

test('a call says why it stopped, on its last slot too, and holds back only the time its own slots may take', async () => {
  expect((await call(600,[{},{},fault])).stop).toBeUndefined(); // gone through, one fault and all
  expect(await call(slotMinutes+4,[])).toMatchObject({ran:2,stop:timeLimit});
  expect(await call(slotMinutes+4,[],{slot:8})).toMatchObject({ran:5,stop:timeLimit});
  expect(await call(600,[{},{},{},{},{},{cleanup:true}])).toMatchObject({exit:1,ran:6,stop:expect.stringMatching(/cleanup failed/)});
  expect(await call(600,[{},{},{},{},fault,fault])).toMatchObject({exit:1,ran:6,stop:expect.stringMatching(/two harness faults/)});
  expect(await call(600,[],{sweeps:[{},{},{},{},{},{},{left:['7 zsh /tmp/mrb-abc123']}]})).toMatchObject({exit:1,ran:6,stop:expect.stringMatching(/still running/)});
  expect(await call(600,[{fault:true,refused:true}])).toMatchObject({exit:1,ran:1,stop:'refused'});
});

test('a loaded Mac is waited out before a slot is claimed, for as long as the call could still finish one', async () => {
  const minute=60_000;
  const waited=await call(60,[],{load:now=>now<10*minute ? 9 : 1});
  expect(waited).toMatchObject({faults:0,exit:0,ran:6,now:(10+6*3)*minute});
  expect(waited.said.filter(line=>/waiting for quiet: load 9/.test(line))).toHaveLength(1);
  // It never comes: no slot is used up, and the call does not end as if its rounds were done.
  const never=await call(60,[],{load:()=>9});
  expect(never).toMatchObject({faults:0,exit:3,ran:0});
  expect(never.now).toBeLessThanOrEqual((60-slotMinutes)*minute);
  expect(never.said.at(-1)).toMatch(/stopped: the Mac stayed loaded.*6 slots/);
});

test('two slots in a row lost to load end the call, and a load void is no answer to a harness fault', async () => {
  const twice=await call(600,[{},loaded,{},loaded,loaded]);
  expect(twice).toMatchObject({faults:0,exit:3,ran:5});
  expect(twice.said.at(-1)).toMatch(/stopped: the Mac was too loaded for two slots in a row; 1 slot/);
  expect(await call(600,[fault,loaded,fault])).toMatchObject({faults:2,exit:1,ran:3});
  expect(await call(600,[loaded,fault,loaded])).toMatchObject({faults:1,exit:3,ran:3});
});

test('no slot starts beside what another left running, and a failed cleanup ends the call', async () => {
  // Asked before the first slot, for a call that was killed, and after each one.
  expect(await call(600,[])).toMatchObject({exit:0,ran:6,swept:7});
  const ended=await call(600,[],{sweeps:[{},{ended:['12 mawsd /tmp/mrb-abc123']}]});
  expect(ended).toMatchObject({exit:0,ran:6});
  expect(ended.said).toContain('ended what the last slot left running: 12 mawsd /tmp/mrb-abc123');
  const resumed=await call(600,[],{sweeps:[{left:['12 mawsd /tmp/mrb-abc123']}]});
  expect(resumed).toMatchObject({faults:0,exit:1,ran:0});
  expect(resumed.said.at(-1)).toMatch(/stopped: still running from the last slot: 12 mawsd.*6 slots/);
  expect(await call(600,[],{sweeps:[{},{},{left:['7 zsh /tmp/mrb-abc123']}]})).toMatchObject({exit:1,ran:2});
  const unclean=await call(600,[{},{cleanup:true}]);
  expect(unclean).toMatchObject({faults:0,exit:1,ran:2,swept:3});
  expect(unclean.said.at(-1)).toMatch(/stopped: .*cleanup failed.*4 slots/);
});

test('a slot measured beside another run\'s processes says so', () => {
  const dir=staged(isolated), key='A/stop:macos/relay/quick';
  const facts=smallWitness(dir,slot(collection,key,0),['41 MAWS /tmp/mws-abc123']).facts();
  expect(smallWitness(dir,slot(collection,key,0),[]).facts()).toEqual({started:false});
  record(dir,key,0,{more:{...facts,started:true}},undefined,isolated);
  record(dir,key,1,{},undefined,isolated);
  record(dir,key,2,{valid:false,more:{...facts,window}},undefined,isolated);
  const cells=smallReport(dir,isolated).cells;
  const beside=['41 MAWS /tmp/mws-abc123'];
  expect(cells.find(c=>c.key===key)).toMatchObject({measured:2,beside:[{ordinal:0,processes:beside},{ordinal:2,processes:beside}]});
  expect(cells.find(c=>c.key!==key)).toMatchObject({beside:[]});
});

test('how a slot ended: a failed action and a loaded Mac are results, a slot with neither is the harness\'s fault', () => {
  const dir=staged(isolated);
  const end=(key:string,ordinal=0)=>slotEnd(dir,slot(collection,key,ordinal));
  const keys=smallRoster.map(c=>c.key);
  expect(end(keys[0])).toEqual({end:'refused before its claim',fault:true,refused:true,load:false,cleanup:false});
  record(dir,keys[0],0,{},undefined,isolated);
  expect(end(keys[0])).toMatchObject({end:'ok',fault:false,load:false});
  record(dir,keys[1],0,{more:{started:true,route:'link down'}},{...trial(cellOf(keys[1]),0,900),outcome:'failed'},isolated);
  expect(end(keys[1])).toMatchObject({end:'failed, link down',fault:false});
  record(dir,keys[1],1,{more:{started:true,cleanup:'failed'}},{...trial(cellOf(keys[1]),1,900),outcome:'failed'},isolated);
  expect(end(keys[1],1)).toMatchObject({end:'failed, cleanup failed',fault:false,cleanup:true});
  record(dir,keys[1],2,{valid:false,load:{...quiet,valid:false},more:{started:true,cleanup:'failed'}},{...trial(cellOf(keys[1]),2,900),outcome:'failed'},isolated);
  expect(end(keys[1],2)).toMatchObject({end:'void: load on the Mac, cleanup failed',load:true,cleanup:true});
  record(dir,keys[2],0,{valid:false,load:{...quiet,valid:false}},undefined,isolated);
  expect(end(keys[2])).toMatchObject({end:'void: load on the Mac',fault:false,load:true});
  for (const [i,more,reason,fault] of [[3,{started:false,quiet:false},'no quiet admission',false],
    [4,{started:false},'stopped before the last observation',true],[5,{started:true,window},'evidence or cleanup refused',true]] as const) {
    writeFileSync(sidecar(dir,slot(collection,keys[i],0)),JSON.stringify({valid:false,...more}));
    expect(end(keys[i])).toMatchObject({end:'void: '+reason,fault,load:!fault});
  }
});
