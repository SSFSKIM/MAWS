// One private actor per roster slot. The client relays plans and receipts;
// which action runs and which local caller can send it are not client inputs.
import type { EventEmitter } from 'node:events';
import { z } from 'zod';
import { QUIET_LOAD_BELOW } from '../../../e2e/support/quiet';
import type { actorSampler } from './actor-load';
import type { peerMembership } from './peer-membership';
import { attemptSchema } from './evidence';
import { check } from './paired';
import type { RpcObserver, startPeerRpcMeter } from './peer-rpc-meter';
import type { Cell } from './scenarios';

export function isPeerRpcSlot(cell:Cell,calibration=false) {
  return cell.sender==='peer' && cell.protocol==='peer-rpc' &&
    /^(linux|macos)\/relay\/(quick|impaired)$/.test(cell.path) &&
    ['peer/spawn','peer/stop','peer/retire','peer/busy-stop','peer/busy-query'].includes(cell.scene.id) &&
    (!calibration || cell.scene.id==='peer/spawn');
}

// A normal halt (not retire) needs a wakeable job. Never raise a ceiling
// or infer one from user settings; the synthetic target must already allow it.
export function needsHalt(cell:Cell) {
  return cell.scene.id==='peer/stop' || cell.scene.id==='peer/busy-stop';
}
export function requireHaltPolicy(input:unknown) {
  z.strictObject({read_only:z.literal(false),allow_peer_rpc:z.literal(true).optional(),
    ceiling:z.enum(['auto','dontAsk','bypassPermissions'])}).parse(input);
}

const engine=z.uuid();
type Destination={machine:string;ref:string;cwd:string;project:string};
// The legacy peer/open dispatcher passes its params through to X2. In
// particular, no RPC setup selector may be smuggled into that interface.
export function checkOpenSpawn(input:unknown,destination:Destination,seats:Set<string>) {
  const {machine,ref,cwd,project}=destination;
  z.strictObject({machine:z.literal(machine),ref:z.literal(ref),cwd:z.literal(cwd),project:z.literal(project),
    caller:engine.refine(value=>seats.has(value))}).parse(input);
}

export const originSchema=z.strictObject({
  project:z.uuid(),cwd:z.string().regex(/^\/(?:private\/)?tmp\/rw2-[a-z0-9_-]+\/work$/),
});
const alias=z.string().regex(/^probe-[a-f0-9]{8}$/);
const operation=z.string().regex(/^peer-[a-f0-9]{32}$/);
export const seatSchema=z.strictObject({engine,alias});
export const planSchema=z.strictObject({
  barrier:z.string(),caller:engine,source:z.string(),target:z.string(),project:z.string(),
  engine:engine.nullable(),alias,opId:operation,opCreated:z.iso.datetime({precision:3}),busyId:operation.nullable(),
});
const shape=attemptSchema.shape;
const report={outcome:shape.outcome,violations:shape.violations};
const receipt=z.object({...report,sender:shape.sender,end:shape.end,seat:seatSchema.nullable()});
const audit=z.object({...report,confirmedSeat:seatSchema.nullable(),executor:shape.executor.omit({wireBytes:true}),holdMs:z.int().gte(2000).nullable(),blockerLeadMs:z.int().nonnegative().nullable()});

type Config={
  cell:Cell;barrier:string;ordinal:number;source:string;target:string;calibration?:boolean;
  cwd:string;project:string;
  initiator?:{
    destination:Destination;
    meter:ReturnType<typeof startPeerRpcMeter>;
  };
  ask(op:string,input:Record<string,unknown>):Promise<Record<string,unknown>>;
  verify():Promise<boolean>;
  member:ReturnType<typeof peerMembership>;
  readLoad():number;
  load:Pick<ReturnType<typeof actorSampler>,'read'>;
};

export function peerRpcActor(config:Config) {
  const {cell,ordinal,barrier,source,target,calibration,initiator,cwd,project,ask,verify,load,member,readLoad}=config;
  const spawn=cell.scene.id==='peer/spawn', busy=cell.scene.id.startsWith('peer/busy-');
  const cold=spawn && !calibration;
  check(isPeerRpcSlot(cell,calibration) && source!==target && (!initiator || initiator.destination.ref===target));
  const local=z.object({cwd:z.literal(cwd),project:z.literal(project),engine});
  let prepared=false, armed=false, finished=false, calibrated=false, blocked=false, done=false;
  let quiet:boolean|undefined;
  let issued:z.infer<typeof seatSchema>|null=null;
  let plan:z.infer<typeof planSchema>|null=null;
  async function attach(seat:z.infer<typeof seatSchema>) {
    const result=local.extend({alias}).parse(await ask('peer',{ordinal,...seat}));
    check(result.engine===seat.engine && result.alias===seat.alias);
  }
  function validate(raw:unknown,seat:z.infer<typeof seatSchema>|null,caller?:string) {
    check(!!seat===!cold);
    if(calibration){check(raw===null);return null;}
    const p=planSchema.parse(raw);
    check(p.barrier===barrier && p.source===source && p.target===target &&
      p.project===(initiator?.destination.project??project) && (!caller || p.caller===caller) &&
      p.engine===(seat?.engine??null) && p.engine!==p.caller && (!seat || p.alias===seat.alias) &&
      !!p.busyId===busy && p.busyId!==p.opId);
    return p;
  }
  async function ack(op:string,args:Record<string,unknown>) {
    check((await ask(op,args)).barrier===barrier);
  }
  return async function dispatch(op:string,input:Record<string,unknown>) {
    if(op==='load'){
      // A prepared warm connection expires after 60s. The actor sampler
      // covers setup, but the pool is opened only after quiet admission.
      check(!cold || prepared);
      if(input.phase==='arm') check(await verify());
      const reading=load.read(input);
      if(reading.phase==='arm') armed=true;
      if(reading.phase==='finish') { finished=true;check(await verify()); }
      return {reading};
    }
    if(op==='rpc-prepare' && !initiator){
      check(!prepared && !finished && armed===!cold && await verify());
      const {plan:raw,seat,origin}=z.strictObject({
        plan:planSchema.nullable(),seat:seatSchema.nullable(),origin:originSchema.optional(),
      }).parse(input);
      plan=validate(raw,seat);
      if(cold) check(plan && origin && origin.project!==project && await member.imported({...origin,engine:plan.caller}));
      else check(origin===undefined);
      if(seat) await attach(seat);
      if(plan) await ack('rpcArm',{plan});
      prepared=true;
      return {barrier};
    }
    if(op==='rpc-audit'){
      check(!initiator && plan && finished && quiet && !done && blocked===busy);
      const {seat}=z.strictObject({seat:seatSchema.nullable()}).parse(input);
      check(!seat || (cold && seat.alias===plan.alias && seat.engine!==plan.caller));
      done=true;
      const {confirmedSeat,...result}=audit.parse(await ask('rpcFinish',{barrier}));
      const {executor,holdMs,outcome}=result;
      check(executor.barrier===barrier && executor.owner==='peer' && !!holdMs===busy &&
        !Object.values(executor.hops).includes('standin'));
      check(cold ? outcome!=='ok' || confirmedSeat : !confirmedSeat);
      if(seat && outcome==='ok') {
        // A contradictory receipt is a product failure. Never ask X2 to
        // attach that seat: its binding refusal would discard the trial.
        if(seat.engine!==confirmedSeat?.engine || seat.alias!==confirmedSeat.alias) {
          result.outcome='partial';
          result.violations.push('wrong-target');
          return result;
        }
        await attach(seat);
        if(!await member.listed({cwd,project,...seat})) {
          result.outcome='partial';
          result.violations.push('false-state');
        }
      }
      return result;
    }
    z.strictObject({}).parse(input);
    if(op==='rpc-confirm') {
      check(initiator && cold && finished && issued && await verify());
      const {cwd,project}=initiator.destination;
      const child={cwd,project,...issued};
      issued=null;
      return {barrier,imported:await member.imported(child)};
    }
    check(!finished && !done);
    if(op==='rpc-prepare'){
      check(initiator && !prepared && armed===!cold && await verify());
      const {engine:caller}=local.parse(await ask('terminal',{ordinal,size:'small'}));
      const origin=cold ? originSchema.parse({cwd,project}):undefined;
      if(origin) check(await member.listed({...origin,engine:caller}));
      const {machine,ref,cwd:work,project:remote}=initiator.destination;
      const setup={machine,ref,cwd:work,project:remote,caller};
      const seat=cold ? null:z.object(seatSchema.shape).parse(needsHalt(cell)
        ? await ask('rpcSetupHalt',{...setup,barrier})
        : await ask('spawnOn',setup));
      check(seat?.engine!==caller);
      const raw=calibration ? null:(await ask('rpcPlan',{barrier,caller})).plan;
      plan=validate(raw,seat,caller);
      prepared=true;
      return {barrier,plan,seat,...(origin && {origin})};
    }
    check(armed && prepared);
    if(op==='rpc-quiet') {
      check(quiet===undefined && await verify());
      quiet=z.number().nonnegative().parse(readLoad())<QUIET_LOAD_BELOW;
      return {barrier,under:quiet};
    }
    check(quiet);
    if(op==='rpc-held'){
      check(!initiator && busy && !blocked);
      await ack('rpcHeld',{barrier});
      blocked=true;
      return {barrier};
    }
    check(initiator && await verify());
    const {meter}=initiator;
    if(op==='rpc-calibrate'){
      check(!cold && !calibrated);
      await meter.calibrate();
      calibrated=true;
      if(!calibration) return {barrier};
      const probe=meter.read();
      await meter.end();
      check(probe && probe.barrier===barrier && probe.path===cell.path);
      done=true;
      return {barrier,probe};
    }
    check(plan && (cold || calibrated));
    if(op==='rpc-busy'){
      check(busy && !blocked);
      await ack('rpcBusy',{barrier});
      blocked=true;
      return {barrier};
    }
    check(op==='rpc-invoke' && blocked===busy);
    done=true;
    // No verification, readback or SSH round trip inside the wire interval.
    const probe=meter.read();
    const result=receipt.parse(await ask('rpcInvoke',{barrier}));
    const {sender,seat,outcome}=result;
    const measurement=await meter.end({outcome,retries:sender.interventions.retries});
    check(sender.barrier===barrier && sender.start==='invoke' && sender.clock==='peer' &&
      sender.hops.route!=='standin' && sender.hops.window==='na' &&
      (cold ? probe===null : probe && probe.barrier===barrier && probe.path===cell.path) &&
      !!seat===(cold && outcome==='ok') && (!seat || (seat.alias===plan.alias && seat.engine!==plan.caller)));
    issued=seat;
    return {...result,probe,...measurement};
  };
}

const state=z.strictObject({calls:z.int().nonnegative(),ready:z.boolean(),idle:z.boolean(),overlap:z.boolean(),entryGapMs:z.int().nonnegative().optional()});
const ping=z.strictObject({carrier:z.literal('relay'),rtt:z.number().positive()});
type Channel=EventEmitter & {connected:boolean;send(message:object):boolean};

export function rpcObserver(child:Channel):RpcObserver {
  let next=0;
  function sample<T>(op:'ping'|'read'|'end',schema:z.ZodType<T>) {
    return new Promise<T>((resolve,reject)=>{
      check(child.connected);
      const id=++next;
      const timer=setTimeout(fail,15_000);
      function clean() {
        clearTimeout(timer);
        child.off('message',receive).off('disconnect',fail).off('error',fail);
      }
      function fail(){clean();reject(new Error('lost private peer meter'));}
      function receive(raw:unknown){
        try {
          const reply=z.strictObject({id:z.literal(id),value:z.unknown()}).parse(raw);
          const value=schema.parse(reply.value);
          clean();
          resolve(value);
        } catch {fail();}
      }
      child.once('message',receive).once('disconnect',fail).once('error',fail);
      try{child.send({id,op});}catch{fail();}
    });
  }
  return {ping:()=>sample('ping',ping),read:()=>sample('read',state),end:()=>sample('end',state)};
}
