import { expect, test } from 'vitest';
import { peerSlot } from './collection';
import { MachineRefSchema } from '../../../src/shared/machine/ref';
import type { Client } from './paired';
import { matchRpcClients, rpcTrial } from './peer-rpc-client';
import example from './example.json';

function fixture(action='stop',path='linux/relay/quick') {
  const slot=peerSlot(example.collection,`peer/${action}:${path}`,1);
  const barrier=`${example.collection}:${slot.cell.key}#1`;
  const cold=action==='spawn', busy=action.startsWith('busy-');
  const seat={engine:'a107ce89-fb42-40a6-9954-fca9eea06bc6',alias:'probe-1234abcd'};
  const plan={barrier,caller:'9db0814a-2236-4b3f-9863-377cd7c548dc',source:'source',target:'target',project:'checkout',
    engine:cold?null:seat.engine,alias:seat.alias,opId:'peer-'+'1'.repeat(32),opCreated:'2026-12-20T00:00:00.000Z',
    busyId:busy?'peer-'+'2'.repeat(32):null};
  const probe={barrier,path,ageMs:210,rtt:[40,40,41,42,40]};
  const sender={...example.trial.sender,barrier,clock:'peer',start:'invoke',result:slot.cell.scene.effect,
    marks:[[slot.cell.scene.marks[0],100]],bytes:slot.cell.scene.bytes,hops:{window:'na',route:'real'}};
  const {wireBytes,...host}=structuredClone(example.trial.executor);
  const executor={...host,barrier,owner:'peer',result:sender.result,
    hops:{...host.hops,bridge:'na'},marks:action==='busy-query'?[['receive',900],['snapshot',904]]:host.marks};
  const receipt={sender,end:100,outcome:'ok',violations:[] as string[],seat:cold?seat:null,
    probe:cold?null:probe,wireBytes,calls:cold?1:busy?3:2,overlap:busy,entryGapMs:busy?350:undefined};
  const audit={executor,outcome:'ok',violations:[] as string[],holdMs:busy?2000:null,blockerLeadMs:busy?200:null};
  const order:string[]=[];
  let time=0;
  const options={delay:0,stale:false,changed:false,under:true,mac:true,imported:true,wait:0};
  function pair(calibration:boolean) {
    function side(role:string) {
      let verified=false;
      return async (op:string,input?:Record<string,unknown>)=>{
        const head={id:order.length+1,ok:true,barrier};
        order.push(`${calibration?'control-':''}${role}:${op}`);
        if(op==='verify') {
          if(verified && options.changed) throw new Error('changed generation');
          verified=true;
          return head;
        }
        if(op==='rpc-prepare') {
          const payload={plan:calibration?null:plan,seat:calibration||!cold?seat:null,
            ...(cold&&!calibration&&{origin:{cwd:'/tmp/rw2-origin/work',project:'24f97ee4-143b-4165-b90d-6a133127e072'}})};
          if(role==='target') { expect(input).toEqual(payload);return head; }
          return {...head,...payload,barrier:options.stale?'stale':barrier};
        }
        if(op==='rpc-quiet') return {...head,under:options.under};
        if(op==='rpc-confirm' && role==='source' && cold && !calibration) return {...head,imported:options.imported};
        if(op==='rpc-calibrate' && role==='source') {
          time+=220+options.delay;
          return calibration?{...head,probe}:head;
        }
        if(busy && (op==='rpc-busy' && role==='source' || op==='rpc-held' && role==='target')) return head;
        if(!calibration && op==='rpc-invoke' && role==='source') {time+=110;return {id:head.id,ok:true,...receipt};}
        if(!calibration && op==='rpc-audit' && role==='target') {
          expect(input).toEqual({seat:receipt.seat});return {id:head.id,ok:true,...audit};
        }
        throw new Error('unexpected dispatch');
      };
    }
    return {source:side('source'),target:side('target')};
  }
  const rig={pair:pair(false),control:cold?pair(true):undefined,now:()=>time,
    clientQuiet:()=>options.mac,async admit(){order.push('admit');time+=options.wait;},endLoad(){order.push('freeze');}};
  return {slot,rig,order,receipt,audit,probe,options,run:()=>rpcTrial(slot,rig)};
}

test('a busy query has real overlap, separate host clock, and an audit outside the load window',async()=>{
  const f=fixture('busy-query');
  const result=await f.run();
  expect(result.sender).toEqual(f.receipt.sender);
  expect(result.executor).toEqual({...f.audit.executor,wireBytes:f.receipt.wireBytes});
  expect(f.order.filter(x=>!x.endsWith(':verify'))).toEqual(['admit','source:rpc-prepare','target:rpc-prepare',
    'source:rpc-quiet','target:rpc-quiet',
    'source:rpc-calibrate','source:rpc-busy','target:rpc-held','source:rpc-invoke','freeze','target:rpc-audit']);
});

test('a cold spawn never primes the subject and bounds calibration age to the actual release',async()=>{
  const f=fixture('spawn');
  const result=await f.run();
  expect(result.probe).toEqual({...f.probe,ageMs:expect.any(Number)});
  expect(result.probe.ageMs).toBeGreaterThanOrEqual(220);
  expect(f.order.filter(x=>x.endsWith('calibrate'))).toEqual(['control-source:rpc-calibrate']);
  expect(f.order.filter(x=>x.endsWith('invoke'))).toEqual(['source:rpc-invoke']);
  for(const invalid of ['missing','stale','late']) {
    const bad=fixture('spawn');
    if(invalid==='missing') bad.rig.control=undefined;
    if(invalid==='stale') bad.options.stale=true;
    if(invalid==='late') bad.options.delay=61_000;
    await expect(bad.run()).rejects.toThrow();
    expect(bad.order).not.toContain('source:rpc-invoke');
  }
});

test('a missing sender confirmation preserves the independent successful host execution',async()=>{
  const f=fixture('retire');
  Object.assign(f.receipt,{outcome:'unknown',violations:['ambiguous']});
  Object.assign(f.receipt.sender,{result:'unknown',marks:[]});
  expect(await f.run()).toMatchObject({outcome:'unknown',violations:['ambiguous'],executor:{result:'retired'}});
});

test('a reported effect without the host suffix is a failed observation, not a setup omission or a success',async()=>{
  const f=fixture();
  f.audit.outcome='partial';
  f.audit.executor.marks.pop();
  f.audit.executor.result='unknown';
  expect(await f.run()).toMatchObject({outcome:'partial',violations:['false-state'],sender:{marks:[],result:'unknown'},
    executor:{marks:[['receive',900],['admit',903]]}});
});

test('reject wrong actors, inconsistent host claims, invalid calibration or pressure and changed generations',async()=>{
  for(const corrupt of [
    (f:Fixture)=>{f.receipt.sender.barrier='stale';},(f:Fixture)=>{f.audit.executor.owner='A';},
    (f:Fixture)=>{f.audit.executor.hops.endpoint='standin';},(f:Fixture)=>{f.audit.executor.marks.shift();},
    (f:Fixture)=>{f.audit.executor.marks.pop();},(f:Fixture)=>{f.probe.rtt.pop();},
    (f:Fixture)=>{f.receipt.overlap=false;},(f:Fixture)=>{f.receipt.calls=2;},
    (f:Fixture)=>{f.audit.holdMs=1999;},(f:Fixture)=>{f.options.changed=true;},
  ]) {
    const f=fixture('busy-stop');corrupt(f);
    await expect(f.run()).rejects.toThrow();
    expect(f.order).toContain('freeze');
  }
});
type Fixture=ReturnType<typeof fixture>;


function client(n:number):Client {
  const generation=String(n).repeat(32);
  return {version:'rw-paired.1',role:'client',alias:'rw-target'+n,initiatorAlias:'rw-source'+n,device:'client'+n,
    roots:{scratch:'/tmp/rw-'+generation.slice(0,8),harness:'/h',product:'/p',sminos:'/s'},out:'a'.repeat(64),
    pair:{generation,harness:'b'.repeat(40),product:'c'.repeat(40),sminos:'d'.repeat(40),member:'fixture',head:'head',
      name:'target'+n,pub:'target-pub'+n,ref:MachineRefSchema.parse('abcdefghijklmnop'+n),platform:'linux',silent:MachineRefSchema.parse('silentabcdefghij'),
      address:'100.64.1.7',port:5678+n,...(n===2 && {calibration:true as const}),
      initiator:{name:'source'+n,pub:'source-pub'+n,ref:MachineRefSchema.parse('ponmlkjihgfedcba'+n),platform:'macos'}}};
}

test('a cold calibration requires independently staged identities but the same hardware roles, roster and revisions',()=>{
  const {cell}=fixture('spawn').slot;
  const subject=client(1);
  expect(()=>matchRpcClients(cell,subject,client(2))).not.toThrow();
  expect(()=>matchRpcClients(cell,subject)).toThrow();
  expect(()=>matchRpcClients(fixture().slot.cell,subject,client(2))).toThrow();
  for(const change of [
    (m:Client)=>{delete m.pair.calibration;},(m:Client)=>{m.pair.head='other';},(m:Client)=>{m.pair.hub='f'.repeat(64);},
    (m:Client)=>{m.pair.initiator!.ref=subject.pair.ref;},(m:Client)=>{m.pair.pub=subject.pair.initiator!.pub;},
    (m:Client)=>{m.pair.harness='e'.repeat(40);},(m:Client)=>{m.device=subject.device;},
    (m:Client)=>{m.pair.initiator!.platform='linux';},(m:Client)=>{m.roots.scratch=subject.roots.scratch;},
    (m:Client)=>{m.initiatorAlias=subject.alias;},(m:Client)=>{m.pair.generation=subject.pair.generation;},
    (m:Client)=>{m.pair.port=subject.pair.port;},(m:Client)=>{m.pair.ref=subject.pair.silent!;},
  ]) {
    const m=client(2);change(m);
    expect(()=>matchRpcClients(cell,subject,m)).toThrow();
  }
});

test('quiet admission can exceed the idle lifetime without opening or retrying the setup route',async()=>{
  for(const action of ['busy-stop','spawn']) {
    const f=fixture(action);
    f.options.wait=120000;
    expect((await f.run()).outcome).toBe('ok');
    const open=action==='spawn'?'control-source:rpc-prepare':'source:rpc-prepare';
    expect(f.order.filter(x=>x===open)).toHaveLength(1);
    expect(f.order.indexOf(open)).toBeGreaterThan(f.order.indexOf('admit'));
    if(action==='spawn') expect(f.order.indexOf('source:rpc-prepare')).toBeLessThan(f.order.indexOf('admit'));
  }
  for(const key of ['under','mac'] as const) {
    const f=fixture();f.options[key]=false;
    await expect(f.run()).rejects.toThrow();
    expect(f.order).not.toContain('source:rpc-invoke');
    expect(f.order.at(-1)).toBe('freeze');
  }
});

test('a missing signed reverse membership invalidates the claimed spawn, not the actual execution',async()=>{
  const f=fixture('spawn');f.options.imported=false;
  expect(await f.run()).toMatchObject({outcome:'partial',violations:['false-state'],executor:{result:'started'}});
  expect(f.order.indexOf('source:rpc-confirm')).toBeGreaterThan(f.order.indexOf('target:rpc-audit'));
});

test('an actual failed recovery may include another exchange, never credit an unrelated call',async()=>{
  const f=fixture();
  Object.assign(f.receipt,{calls:3,outcome:'unknown',violations:['ambiguous']});
  Object.assign(f.receipt.sender,{marks:[],result:'unknown',interventions:{...f.receipt.sender.interventions,retries:1}});
  expect(await f.run()).toMatchObject({outcome:'unknown',violations:['ambiguous'],executor:{result:'stopped'}});
  f.receipt.calls=4;
  await expect(f.run()).rejects.toThrow();
});

test('a query snapshot requires a full shaped round trip, including in a failed prefix',async()=>{
  const f=fixture('busy-query');
  f.receipt.sender.marks=[['found',42]];
  await expect(f.run()).rejects.toThrow();
  f.receipt.sender.marks=[['found',43]];
  expect((await f.run()).outcome).toBe('ok');
});

test('an impaired query cannot use the quick-path floor',async()=>{
  const f=fixture('busy-query','linux/relay/impaired');
  f.probe.rtt=[200,201,200,200,201];
  f.receipt.sender.marks=[['found',100]];
  await expect(f.run()).rejects.toThrow();
  f.receipt.sender.marks=[['found',203]];
  f.receipt.end=203;
  f.options.delay=1000;
  expect((await f.run()).outcome).toBe('ok');
});

test('a confirmed operation after recovery requires exactly the corroborated calls',async()=>{
  const f=fixture('retire');
  f.receipt.calls=3;
  f.receipt.sender.interventions={...f.receipt.sender.interventions,retries:1};
  expect((await f.run()).sender.interventions.retries).toBe(1);
  f.receipt.calls=2;
  await expect(f.run()).rejects.toThrow();
});

test('slow target preparation does not consume the hold; late foreground or impossible intervals still fail',async()=>{
  const f=fixture('busy-query');
  f.audit.blockerLeadMs=2300;
  f.receipt.entryGapMs=4299;
  const result=await f.run();
  expect(result.outcome).toBe('ok');
  expect(result).not.toHaveProperty('entryGapMs');
  expect(result.executor).not.toHaveProperty('blockerLeadMs');
  for(const gap of [4300,2299,undefined]) {
    f.receipt.entryGapMs=gap;
    await expect(f.run()).rejects.toThrow();
  }
  f.receipt.entryGapMs=4299;
  f.audit.blockerLeadMs=null;
  await expect(f.run()).rejects.toThrow();
});
