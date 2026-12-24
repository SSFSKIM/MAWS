// The Mac schedules the slot. Only the initiating peer owns invocation time;
// the host independently audits the selected operation and its actual effect.
import { z } from 'zod';
import type { peerSlot } from './collection';
import { attemptSchema, hostMarks, readAttempt, requireEvidence } from './evidence';
import type { Trial } from './observation';
import { check, matchPair, type Client } from './paired';
import { isPeerRpcSlot, originSchema, planSchema, seatSchema } from './peer-rpc-actor';
import { maxCalibrationAge, type Cell } from './scenarios';

type Ask=(op:string,input?:Record<string,unknown>)=>Promise<Record<string,unknown>>;
type Pair={source:Ask;target:Ask};
type Rig={clientQuiet():boolean;pair:Pair;control?:Pair;admit():Promise<void>;endLoad():void;now():number};
const shape=attemptSchema.shape;
const report={outcome:shape.outcome,violations:shape.violations};
const response=z.object({...report,sender:shape.sender,end:shape.end,seat:seatSchema.nullable(),probe:shape.probe.nullable(),
  wireBytes:z.int().positive(),calls:z.int(),overlap:z.boolean(),entryGapMs:z.int().nonnegative().optional()});
const audit=z.object({...report,executor:shape.executor.omit({wireBytes:true}),holdMs:z.int().min(2000).nullable(),blockerLeadMs:z.int().nonnegative().nullable()});

export async function rpcTrial(slot:ReturnType<typeof peerSlot>,rig:Rig):Promise<Trial> {
  const {cell,collection,ordinal}=slot;
  const {pair,control}=rig;
  const barrier=collection+':'+cell.key+'#'+ordinal;
  const cold=cell.scene.id==='peer/spawn', busy=cell.scene.id.startsWith('peer/busy-');
  const actors=control?[pair.source,pair.target,control.source,control.target]:[pair.source,pair.target];
  check(isPeerRpcSlot(cell) && !!control===cold && new Set(actors).size===actors.length);
  async function ack(ask:Ask,op:string,input?:Record<string,unknown>) {
    const reply=await ask(op,input);
    check(reply.barrier===barrier);
    return reply;
  }
  const verify=()=>Promise.all(actors.map(ask=>ack(ask,'verify')));
  async function prepare({source,target}:Pair,calibration:boolean) {
    const prepared=await ack(source,'rpc-prepare');
    const {plan,seat}=z.object({plan:planSchema.nullable(),seat:seatSchema.nullable()}).parse(prepared);
    check((calibration ? plan===null : plan?.barrier===barrier) && !!seat===(calibration || !cold));
    const origin=cold&&!calibration ? originSchema.parse(prepared.origin) : undefined;
    check(origin!==undefined || prepared.origin===undefined);
    await ack(target,'rpc-prepare',{plan,seat,...(origin && {origin})});
  }
  await verify();
  // No relay dial before quiet: a single high sample can make admission
  // outlive the pool's 60 s idle expiry. Only the cold caller has no dial.
  if(control) await prepare(pair,false);
  await rig.admit();
  let sample:Trial['probe']|null=null;
  let raw:Record<string,unknown>;
  let elapsed:number;
  try {
    await prepare(control??pair,!!control);
    const checks=await Promise.all(actors.map(ask=>ack(ask,'rpc-quiet')));
    check(checks.every(reply=>reply.under===true) && rig.clientQuiet());
    const start=rig.now();
    const reply=await ack((control??pair).source,'rpc-calibrate');
    if(control) {
      sample=shape.probe.parse(reply.probe);
      check(sample.barrier===barrier && sample.path===cell.path && sample.rtt.length===5);
    } else check(reply.probe===undefined);
    if(busy) {
      await ack(pair.source,'rpc-busy');
      await ack(pair.target,'rpc-held');
    }
    check(rig.now()-start<=maxCalibrationAge);
    raw=await pair.source('rpc-invoke');
    elapsed=rig.now()-start;
  } finally { rig.endLoad(); }
  const receipt=response.parse(raw);
  const {sender,end,wireBytes,seat}=receipt;
  const base=cold?1:busy?3:2;
  const expected=base+sender.interventions.retries;
  check(receipt.calls>=base && receipt.calls<=expected && (receipt.outcome!=='ok' || receipt.calls===expected) &&
    receipt.overlap===busy &&
    !!seat===(cold && receipt.outcome==='ok') && (receipt.probe===null)===cold);
  const probe=sample??receipt.probe;
  check(probe && elapsed+1>=end);
  // Bound age including delayed SSH dispatch. The sender's measured *duration*
  // is contained in the round trip; absolute clock origins are unrelated.
  probe.ageMs=Math.max(probe.ageMs,Math.ceil(elapsed-end)+1);
  const host=audit.parse(await pair.target('rpc-audit',{seat}));
  if(seat && host.outcome==='ok') {
    const {imported}=await ack(pair.source,'rpc-confirm');
    check(typeof imported==='boolean');
    if(!imported) host.outcome='partial';
  }
  await verify();
  const {executor}=host;
  check(!!host.holdMs===busy);
  // The target received the blocker after it entered the source pool. The
  // foreground is released only after the target acknowledges the hold.
  // Subtract just the nested target preparation duration (rounded down)
  // from the source entry interval (rounded up), never cross-clock stamps.
  // A delayed blocker reply after the two-second hold cannot qualify.
  const {blockerLeadMs}=host;
  const {entryGapMs}=receipt;
  if(busy) check(blockerLeadMs!==null && entryGapMs!==undefined &&
    entryGapMs>=blockerLeadMs && entryGapMs-blockerLeadMs<2000);
  else check(blockerLeadMs===null && entryGapMs===undefined);
  const confirmed=host.outcome==='ok';
  if(confirmed) check(executor.result===cell.scene.effect && executor.marks.at(-1)?.[0]===hostMarks(cell.scene.effect).at(-1));
  const violations=new Set([...receipt.violations,...host.violations]);
  if(!confirmed && receipt.outcome==='ok') {
    // All five RPCs have a single required sender mark. A claimed success
    // without its independent effect must not earn a fast percentile.
    violations.add('false-state');
    sender.marks=[];
    sender.bytes=0;
    sender.result='unknown';
  }
  const outcome=receipt.outcome!=='ok'?receipt.outcome:host.outcome;
  const trial={sender,end,executor:{...executor,wireBytes},probe,outcome,violations:[...violations]};
  const evidence=readAttempt(cell,ordinal,trial,collection);
  // X1's shared snapshot validator applies transit to cold views only.
  // This snapshot is an invoked query, never unsolicited state.
  if(cell.scene.id==='peer/busy-query') {
    const found=sender.marks.find(([name])=>name==='found');
    if(found) check(evidence.host.snapshot+(cell.path.endsWith('/impaired')?200:40)<=found[1]+1);
  }
  requireEvidence(!Object.values(evidence.hops).includes('standin'),'simulated peer RPC');
  return trial;
}

// The matched pair is independently staged. Neither the measurement actors
// nor their accounts, ports or one-slot profiles can prime the cold route.
export function matchRpcClients(cell:Cell,subject:Client,control?:Client) {
  check(isPeerRpcSlot(cell) && !subject.pair.calibration && !!control===(cell.scene.id==='peer/spawn'));
  const clients=control?[subject,control]:[subject];
  const actors=clients.flatMap(m=>{
    matchPair(m.pair,m.pair,cell.path);
    check(m.pair.initiator && m.initiatorAlias && m.pair.silent && !m.old);
    return [m.pair,m.pair.initiator];
  });
  const unique=(values:unknown[])=>new Set(values).size===values.length;
  check(unique(actors.map(x=>x.name)) && unique(actors.map(x=>x.pub)) &&
    unique([subject.pair.silent,...actors.map(x=>x.ref)]) && unique(clients.flatMap(m=>[m.alias,m.initiatorAlias])));
  if(!control) return;
  const a=subject.pair,b=control.pair;
  check(b.calibration && a.generation!==b.generation && a.port!==b.port && a.head===b.head && a.hub===b.hub &&
    a.member===b.member && a.silent===b.silent && a.initiator?.platform===b.initiator?.platform &&
    a.product===b.product && a.harness===b.harness && a.sminos===b.sminos && subject.out===control.out &&
    subject.device!==control.device && subject.roots.scratch!==control.roots.scratch);
}
