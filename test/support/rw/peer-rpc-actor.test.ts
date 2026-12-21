import { generateKeyPairSync } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { expect, test, vi } from 'vitest';
import { actorSampler } from './actor-load';
import { issueSeat, acceptSeat, type Target } from './paired';
import { listed, replicated } from './peer-membership';
import { checkOpenSpawn, isPeerRpcSlot, peerRpcActor, rpcObserver, requireHaltPolicy } from './peer-rpc-actor';
import { rpcTrial } from './peer-rpc-client';
import { roster } from './scenarios';

const caller='686c63c0-3e53-4bc1-800b-17df7a4cd207';
const seat={engine:'220f3fab-6692-41df-a587-27d6775fe409',alias:'probe-abcdef42'};
const source='sourceMachineRef', target='destinationMachine';
const destination={machine:'worker',ref:target,project:'97118477-3d80-43a7-b365-f31e07b8aa1d',cwd:'/tmp/rw2-dest/work'};
const local={project:'6214f74b-d16c-4833-b004-16c4627900d0',cwd:'/tmp/rw2-source/work'};
const opId='peer-'+'a'.repeat(32), busyId='peer-'+'b'.repeat(32);

function fixture(scene:string,calibration=false) {
  const cell=roster.find(c=>c.key==='peer/'+scene+':linux/relay/quick')!;
  const ordinal=3, barrier='f'.repeat(32)+':'+cell.key+'#'+ordinal;
  const spawn=scene==='spawn', busy=scene.startsWith('busy-'), cold=spawn&&!calibration;
  const plan={barrier,caller,source,target,project:destination.project,alias:seat.alias,
    engine:spawn?null:seat.engine,opId,opCreated:'2026-12-20T16:30:00.000Z',busyId:busy?busyId:null};
  const probe={barrier,path:cell.path,rtt:[41,41,41,41,41],ageMs:205};
  const sender={barrier,clock:'peer',start:'invoke',marks:[[cell.scene.marks[0],41]],bytes:cell.scene.bytes,result:cell.scene.effect,
    hops:{window:'na',route:'real'},confirmation:null,
    interventions:{retries:0,stalls:0,flaps:0,disruptions:0,retypes:0,clicks:0}};
  const executor={barrier,clock:'host',owner:'peer',
    marks:scene==='busy-query'?[['receive',0],['snapshot',1]]:[['receive',0],['admit',1],['effect',2]],result:cell.scene.effect,reads:0,repeated:0,
    hops:{endpoint:'real',daemon:'real',uplink:'real',bridge:'na',inbox:'na'}};
  const reply={sender,end:41,outcome:'ok',violations:[],seat:spawn?seat:null};
  const audit={executor,outcome:'ok',violations:[],holdMs:busy?2000:null,blockerLeadMs:busy?2100:null};
  const log:string[]=[];
  const ask=vi.fn(async (op:string,params:Record<string,unknown>)=>{
    log.push(op);
    switch(op){
      case 'terminal':return {...local,engine:caller};
      case 'rpcSetupHalt':case 'spawnOn':return {id:1,ok:true,...seat};
      case 'peer':return {...destination,...seat};
      case 'rpcPlan':return {plan};
      case 'rpcArm':case 'rpcBusy':case 'rpcHeld':return {barrier:params.barrier??plan.barrier};
      case 'rpcInvoke':return {...reply,privateText:'not for the client'};
      case 'rpcFinish':return {...audit,confirmedSeat:cold?seat:null};
      default:throw new Error('unplanned command');
    }
  });
  const meter={
    async calibrate(){log.push('calibrate');},
    read(){log.push('read');return spawn&&!calibration ? null:probe;},
    end:vi.fn(async()=>{log.push('end');return {wireBytes:spawn&&calibration?0:190,calls:spawn?1:busy?3:2,overlap:busy,...(busy && {entryGapMs:2400})};}),
  };
  const verify=vi.fn(async()=>{log.push('verify');return true;});
  const readLoad=vi.fn(()=>0);
  const member={listed:vi.fn(async()=>true),imported:vi.fn(async()=>true)};
  function participant(role:'initiator'|'target'){
    let now=0;
    const id='d'.repeat(32),pid=role==='initiator'?10:20;
    const load=actorSampler({barrier,pid,role},{now:()=>now,load:()=>0,swapouts:()=>0,every:()=>()=>{}});
    const call=peerRpcActor({cell,ordinal,barrier,source,target,calibration,ask,verify,load,readLoad,member,
      ...(role==='initiator'?{...local,initiator:{destination,meter}}:destination)});
    const send=(phase:string)=>call('load',{phase,id,role,pid,barrier});
    return {call,async arm(){await send('quiet');now+=30_000;await send('quiet');await send('arm');},
      finish:()=>send('finish')};
  }
  const a=participant('initiator'), b=participant('target');
  async function prepare(){
    if(!cold) await Promise.all([a.arm(),b.arm()]);
    const open=await a.call('rpc-prepare',{});
    const setup={plan:calibration?null:plan,seat:cold?null:seat,...(cold && {origin:local})};
    expect(open).toEqual({barrier,...setup});
    expect(await b.call('rpc-prepare',setup)).toEqual({barrier});
    if(cold) await Promise.all([a.arm(),b.arm()]);
  }
  async function ready(){
    await prepare();
    for(const actor of [a,b]) expect(await actor.call('rpc-quiet',{})).toEqual({barrier,under:true});
  }
  return {slot:{cell,ordinal,collection:'f'.repeat(32)},a,b,ask,prepare,ready,member,meter,readLoad,verify,log,barrier,plan,probe,reply,audit};
}

test.each(['spawn','retire','busy-query','wrong-seat'])('the coordinator and both %s actors agree on release and post-load audit',async scenario=>{
  const action=scenario==='wrong-seat'?'spawn':scenario;
  const subject=fixture(action), control=action==='spawn'?fixture(action,true):undefined;
  if(scenario==='wrong-seat') subject.reply.seat={...seat,engine:'aa07ce89-fb42-40a6-9954-fca9eea06bc6'};
  const participants=[subject.a,subject.b,...(control?[control.a,control.b]:[])];
  let now=0, finish:Promise<unknown>|undefined;
  function connect(f:ReturnType<typeof fixture>){
    const channel=(actor:typeof f.a)=>async(op:string,input:Record<string,unknown>={})=>{
      if(op==='verify') return {barrier:f.barrier};
      if(op==='rpc-invoke') now+=41;
      if(op==='rpc-calibrate') now+=205;
      if(op==='rpc-audit') await finish;
      return actor.call(op,input);
    };
    return {source:channel(f.a),target:channel(f.b)};
  }
  const result=await rpcTrial(subject.slot,{
    pair:connect(subject),control:control && connect(control),clientQuiet:()=>true,now:()=>now,
    async admit(){
      expect((control??subject).log).not.toContain('spawnOn');
      now+=90_000;
      await Promise.all(participants.map(actor=>actor.arm()));
    },
    endLoad(){finish=Promise.all(participants.map(actor=>actor.finish()));},
  });
  if(scenario==='wrong-seat') {
    expect(result).toMatchObject({outcome:'partial',end:41,sender:{marks:[],result:'unknown'},
      executor:{result:'started',wireBytes:190,marks:[['receive',0],['admit',1],['effect',2]]}});
    expect(result.violations).toContain('wrong-target');
    expect(subject.log).not.toContain('peer');
    expect(subject.member.imported).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result)).not.toContain(seat.engine);
    return;
  }
  expect(result.outcome).toBe('ok');
  expect(result.executor.wireBytes).toBe(190);
  expect(result.end).toBe(41);
  if(control) expect(subject.member.imported).toHaveBeenCalledTimes(2);
});

test('only a pre-existing writable target policy allowing peer auto jobs can support an ordinary halt',()=>{
  for(const ceiling of ['auto','dontAsk','bypassPermissions']){
    requireHaltPolicy({ceiling,read_only:false});
    requireHaltPolicy({ceiling,read_only:false,allow_peer_rpc:true});
  }
  for(const denied of [null,{ceiling:'default'},{ceiling:'settings'},{read_only:true},{allow_peer_rpc:false}]){
    const policy=denied && {ceiling:'auto',read_only:false,...denied};
    expect(()=>requireHaltPolicy(policy)).toThrow();
  }
});

test('the calibration-only seat cannot be used in the measured slot even with the same participant keys',()=>{
  const dest=realpathSync(mkdtempSync('/tmp/rw-')), sender=realpathSync(mkdtempSync('/tmp/rw-'));
  try {
    const {privateKey,publicKey}=generateKeyPairSync('ed25519',{privateKeyEncoding:{format:'pem',type:'pkcs8'},
      publicKeyEncoding:{format:'pem',type:'spki'}});
    writeFileSync(join(dest,'peer-private.pem'),privateKey,{mode:0o600});
    writeFileSync(join(sender,'peer-public.pem'),publicKey,{mode:0o600});
    const pair={generation:'a'.repeat(32),member:'rw',head:'head',name:'worker',ref:target,pub:'target-pub',
      initiator:{ref:source,name:'initiator',pub:'source-pub'}} as Target['pair'];
    const control={...pair,calibration:true as const};
    const {cwd,project}=destination;
    const {barrier}=fixture('spawn');
    const sealed=issueSeat(dest,control,'org',barrier,{cwd,project},{directory:cwd,org:{smnsId:project}});
    expect(()=>acceptSeat(sender,pair,'org',barrier,sealed)).toThrow();
    expect(acceptSeat(sender,control,'org',barrier,sealed)).toEqual({...destination,org:'org'});
    expect(()=>acceptSeat(sender,control,'org',barrier,sealed)).toThrow();
  } finally {
    for(const root of [dest,sender]) rmSync(root,{force:true,recursive:true});
  }
});

test('only the five relay RPC scenes, with a separate control role only for spawn',()=>{
  const accepted=roster.filter(c=>isPeerRpcSlot(c));
  expect([...new Set(accepted.map(c=>c.scene.id))].sort()).toEqual([
    'peer/busy-query','peer/busy-stop','peer/retire','peer/spawn','peer/stop']);
  expect(accepted.every(c=>c.path.includes('/relay/'))).toBe(true);
  expect(isPeerRpcSlot(accepted.find(c=>c.scene.id==='peer/spawn')!,true)).toBe(true);
  for (const cell of roster.filter(c=>c.scene.id!=='peer/spawn'||!c.path.includes('/relay/')))
    expect(isPeerRpcSlot(cell,true)).toBe(false);
});

test.each(['stop','retire','busy-stop','busy-query'])('%s: pin both participants and freeze before audit',async scene=>{
  const {a,b,ready,ask,barrier,log,probe,reply,audit}=fixture(scene);
  await ready();
  expect(ask).toHaveBeenCalledWith('terminal',{ordinal:3,size:'small'});
  const setup=scene.endsWith('stop')?'rpcSetupHalt':'spawnOn';
  expect(ask).toHaveBeenCalledWith(setup,{caller,...destination,...(scene.endsWith('stop')&&{barrier})});
  expect(ask).toHaveBeenCalledWith('peer',{ordinal:3,...seat});
  expect(await a.call('rpc-calibrate',{})).toEqual({barrier});
  const busy=scene.startsWith('busy-');
  if(busy){
    await a.call('rpc-busy',{});
    await b.call('rpc-held',{});
  }
  expect(await a.call('rpc-invoke',{})).toEqual({...reply,probe,wireBytes:190,calls:busy?3:2,overlap:busy,...(busy && {entryGapMs:2400})});
  await Promise.all([a.finish(),b.finish()]);
  expect(await b.call('rpc-audit',{seat:null})).toEqual(audit);
  expect(log.filter(v=>v!=='verify')).toEqual(['terminal',setup,'rpcPlan','peer','rpcArm','calibrate',
    ...(busy?['rpcBusy','rpcHeld']:[]),'read','rpcInvoke','end','rpcFinish']);
  expect(log.slice(log.indexOf('read'),log.indexOf('end')+1)).toEqual(['read','rpcInvoke','end']);
  await expect(a.call('rpc-invoke',{})).rejects.toThrow();
  await expect(b.call('rpc-audit',{seat:null})).rejects.toThrow();
});

test('measured spawn stays cold; only the returned receipt can attach after the target audit',async()=>{
  const {a,b,ready,ask,log,reply,barrier,member}=fixture('spawn');
  await ready();
  await expect(a.call('rpc-calibrate',{})).rejects.toThrow();
  expect(await a.call('rpc-invoke',{})).toMatchObject({...reply,probe:null});
  expect(log).not.toContain('peer');
  await Promise.all([a.finish(),b.finish()]);
  await expect(b.call('rpc-audit',{seat:{...seat,alias:'probe-ffffffff'}})).rejects.toThrow();
  await b.call('rpc-audit',{seat});
  expect(log.filter(v=>v!=='verify')).toEqual(['terminal','rpcPlan','rpcArm','read','rpcInvoke','end','rpcFinish','peer']);
  expect(ask).toHaveBeenLastCalledWith('peer',{ordinal:3,...seat});
  expect(await a.call('rpc-confirm',{})).toEqual({barrier,imported:true});
  expect(member.listed.mock.calls).toEqual([[{...local,engine:caller}],[{cwd:destination.cwd,project:destination.project,...seat}]]);
  expect(member.imported.mock.calls).toEqual(member.listed.mock.calls);
  await expect(a.call('rpc-confirm',{})).rejects.toThrow();
});

test('matched spawn control attaches its own setup child but never arms or invokes',async()=>{
  const {a,b,ready,log,probe,barrier}=fixture('spawn',true);
  await ready();
  expect(await a.call('rpc-calibrate',{})).toEqual({barrier,probe});
  await expect(a.call('rpc-invoke',{})).rejects.toThrow();
  await Promise.all([a.finish(),b.finish()]);
  await expect(b.call('rpc-audit',{seat:null})).rejects.toThrow();
  expect(log.filter(v=>v!=='verify')).toEqual(['terminal','spawnOn','peer','calibrate','read','end']);
});

test('fail closed on role, caller-supplied arguments, stale generations and missing boundaries',async()=>{
  const {a,b,ready,verify,log}=fixture('busy-stop');
  await expect(a.call('rpc-prepare',{})).rejects.toThrow();
  await expect(a.call('rpc-prepare',{caller})).rejects.toThrow();
  await ready();
  for (const op of ['x2','request','depth','application','rpc-prepare','rpc-held','rpc-audit','rpc-invoke','rpc-busy'])
    await expect(a.call(op,{})).rejects.toThrow();
  for (const op of ['rpc-busy','rpc-invoke','rpc-calibrate','rpc-audit'])
    await expect(b.call(op,{})).rejects.toThrow();
  await a.call('rpc-calibrate',{});
  await expect(a.call('rpc-invoke',{})).rejects.toThrow();
  await a.call('rpc-busy',{});
  await expect(a.call('rpc-invoke',{mode:'retire'})).rejects.toThrow();
  verify.mockResolvedValue(false);
  await expect(a.call('rpc-invoke',{})).rejects.toThrow();
  expect(log).not.toContain('read');
});

test.each([{source:target},{target:source},{caller:seat.engine},{project:'other'},{engine:caller},{opId:'op'},
  {busyId:opId},{barrier:'stale'},{alias:'probe-12345678'},{argv:[]}])('reject a mismatched target plan before attaching: %j',async patch=>{
  const {b,plan,ask}=fixture('busy-query');
  await b.arm();
  await expect(b.call('rpc-prepare',{plan:{...plan,...patch},seat})).rejects.toThrow();
  expect(ask).not.toHaveBeenCalled();
});

test('reject foreign sender caller and stand-in launch evidence',async()=>{
  const {a,plan}=fixture('stop');
  await a.arm();
  plan.caller='686c63c0-3e53-4bc1-800b-17df7a4cd208';
  await expect(a.call('rpc-prepare',{})).rejects.toThrow();
  const slot=fixture('spawn');
  await slot.ready();
  slot.reply.sender.hops.route='standin';
  await expect(slot.a.call('rpc-invoke',{})).rejects.toThrow();
  expect(slot.log).toContain('end');
});

test('only bounded scalar samples cross private daemon IPC, and stale replies or disconnects fail closed',async()=>{
  const state={ready:true,idle:true,calls:1,overlap:false};
  const parent=Object.assign(new EventEmitter(),{connected:true,send:vi.fn((m:unknown):boolean=>child.emit('message',m))});
  const child=Object.assign(new EventEmitter(),{send:vi.fn((m:unknown)=>parent.emit('message',m))});
  const observer=rpcObserver(parent);
  const listen=createRequire(import.meta.url)('./peer-rpc-actor-preload.cjs').listen;
  listen(child,{ping:async()=>({carrier:'relay',rtt:45}),read:()=>state,end:()=>state});
  expect(await observer.read()).toEqual(state);
  expect(await observer.ping()).toEqual({carrier:'relay',rtt:45});
  expect(await observer.end()).toEqual(state);
  expect(parent.listenerCount('message')).toBe(0);
  parent.send.mockImplementationOnce(()=>parent.emit('message',child.send.mock.calls[0][0]));
  await expect(observer.read()).rejects.toThrow();
  parent.send.mockImplementationOnce(()=>parent.emit('disconnect'));
  await expect(observer.read()).rejects.toThrow();
  expect(parent.listenerCount('message')).toBe(0);
});


test('legacy peer/open cannot choose a special mode, command, caller or alternate checkout',()=>{
  const owners=new Set([caller]), args={...destination,caller};
  checkOpenSpawn(args,destination,owners);
  for(const change of [{barrier:'extra'},{mode:'auto'},{op:'rpcSetupHalt'},{caller:seat.engine},{project:local.project},
    {cwd:local.cwd},{ref:source},{machine:'other'}])
    expect(()=>checkOpenSpawn({...args,...change},destination,owners)).toThrow();
});

test('warm preparation follows admission and a fresh under-5 reading gates release',async()=>{
  const {a,prepare,readLoad,log}=fixture('stop');
  await expect(a.call('rpc-prepare',{})).rejects.toThrow();
  expect(log).not.toContain('terminal');
  await prepare();
  await expect(a.call('rpc-calibrate',{})).rejects.toThrow();
  readLoad.mockReturnValue(5);
  expect(await a.call('rpc-quiet',{})).toMatchObject({under:false});
  await expect(a.call('rpc-calibrate',{})).rejects.toThrow();
  await expect(a.call('rpc-quiet',{})).rejects.toThrow();
  expect(log).not.toContain('calibrate');
});

test('cold caller must be listed and independently imported before admission',async()=>{
  for(const missing of ['listed','imported'] as const){
    const {a,prepare,member,log}=fixture('spawn');
    await expect(a.arm()).rejects.toThrow();
    member[missing].mockResolvedValue(false);
    await expect(prepare()).rejects.toThrow();
    expect(log).not.toContain('rpcArm');
  }
});

test('missing seat membership fails credit without losing a measured receipt',async()=>{
  for(const missing of ['listed','imported'] as const){
    const {a,b,ready,member}=fixture('spawn');
    await ready();
    member[missing].mockResolvedValue(false);
    await a.call('rpc-invoke',{});
    await expect(a.call('rpc-confirm',{})).rejects.toThrow();
    await Promise.all([a.finish(),b.finish()]);
    const result=await b.call('rpc-audit',{seat});
    if(missing==='listed') expect(result).toMatchObject({outcome:'partial',violations:['false-state']});
    else expect(await a.call('rpc-confirm',{})).toMatchObject({imported:false});
  }
});

test('a failed receipt preserves retry evidence without claiming or waiting for a returned seat',async()=>{
  const {a,b,ready,member,meter,reply,log}=fixture('spawn');
  await ready();
  reply.seat=null;
  reply.outcome='failed';
  reply.sender.interventions.retries=2;
  const result=await a.call('rpc-invoke',{});
  expect(result).toMatchObject({outcome:'failed',seat:null});
  expect(meter.end).toHaveBeenCalledWith({outcome:'failed',retries:2});
  await Promise.all([a.finish(),b.finish()]);
  await b.call('rpc-audit',{seat:null});
  await expect(a.call('rpc-confirm',{})).rejects.toThrow();
  expect(log).not.toContain('peer');
  expect(member.listed).toHaveBeenCalledTimes(1);
  expect(member.imported).toHaveBeenCalledTimes(1);
});

test('a listing is not a replica: require a complete signed join by the expected writer, checkout, alias and seat',()=>{
  const root=realpathSync(mkdtempSync('/tmp/rw-'));
  try{
    const writer={ref:target,machine:'worker',daemon:{userData:root,sminosHome:root}};
    const endpoint=join(root,'mawsd','endpoint');
    const dir=join(root,'projects',destination.project,'log');
    mkdirSync(endpoint,{recursive:true});
    mkdirSync(dir,{recursive:true});
    const session={...destination,...seat};
    const body={session:seat.engine,machine:target,org:'org',fields:{lane:'A',project:destination.project,owners:['owner']}};
    writeFileSync(join(endpoint,'listings.json'),JSON.stringify({[seat.engine]:{record:{body}}}));
    expect(listed(writer,session,'org','owner')).toBe(true);
    expect(listed(writer,session,'org','foreign')).toBe(false);
    const reader={daemon:{sminosHome:root}};
    const file=join(dir,'worker.'+seat.engine+'.jsonl');
    const event={kind:'joined',writer:'worker/'+seat.engine,session:seat.engine,alias:seat.alias,session_kind:'seat',
      machine:'worker',cwd:destination.cwd,verified:{signer:{kind:'machine',ref:target,name:'worker',keyId:'key'}},sig:{kid:'key'}};
    const imported=()=>replicated(reader,writer,session,true);
    expect(imported()).toBe(false);
    writeFileSync(file,JSON.stringify(event));
    expect(imported()).toBe(false);
    for(const change of [{alias:'other'},{session_kind:'caller'}]){
      writeFileSync(file,JSON.stringify({...event,...change})+'\n');
      expect(imported()).toBe(false);
    }
    for(const change of [{cwd:local.cwd},{sig:{kid:'another'}},{verified:undefined}]){
      writeFileSync(file,JSON.stringify({...event,...change})+'\n');
      expect(imported).toThrow();
    }
    writeFileSync(file,JSON.stringify(event)+'\n');
    expect(imported()).toBe(true);
  } finally {rmSync(root,{recursive:true,force:true});}
});
