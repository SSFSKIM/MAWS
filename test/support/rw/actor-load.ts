// One private control per actor. Their own clocks establish quiet and sample
// spacing; only the order of the acknowledgments crosses clock domains.
import { readFileSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { z } from 'zod';
import { QUIET_LOAD_BELOW, QUIET_READ_EVERY_MS } from '../../../e2e/support/quiet';
import { readVmPaging } from '../daemon-idle';
import { loadVerdict } from '../remote-latency';
import { requireEvidence } from './evidence';

export type LoadReader = {
  now():number;
  load():number;
  swapouts():number;
  every(ms:number,run:()=>void):()=>void;
};

const count=z.int().nonnegative();
const load=z.number().nonnegative();
export function linuxReaders(read:(file:string)=>string) {
  return {
    load:()=>load.parse(Number(/^(\d+\.\d+)\s/.exec(read('/proc/loadavg'))?.[1])),
    swapouts() {
      const lines=read('/proc/vmstat').split('\n').filter(line=>line.startsWith('pswpout '));
      requireEvidence(lines.length===1,'unavailable Linux swap counter');
      return count.parse(Number(/^pswpout (\d+)$/.exec(lines[0])?.[1]));
    },
  };
}

export function system():LoadReader {
  requireEvidence(process.platform==='linux' || process.platform==='darwin','unsupported load observer');
  return {
    now:()=>performance.now(),
    every(ms,run){ const timer=setInterval(run,ms).unref(); return ()=>clearInterval(timer); },
    ...(process.platform==='linux' ? linuxReaders(file=>readFileSync(file,'utf8')) : {
      load:()=>+loadavg()[0].toFixed(2),swapouts:()=>readVmPaging().swapouts,
    }),
  };
}

// Rule B assumes the arm and one sample per nominal 30 s interval.
// Allow a second of timer jitter, never a skipped tick, including when
// finish runs before a long-blocked callback can report the gap.
export function completeCadence(times:readonly number[],finish:number) {
  const jitter=1000;
  const elapsed=finish-times[0];
  return finish>=times.at(-1)! && elapsed<=times.length*QUIET_READ_EVERY_MS+jitter &&
    times.every((time,i)=>Math.abs(time-times[0]-i*QUIET_READ_EVERY_MS)<=jitter);
}

const samples=z.object({
  admission:z.array(load.lt(QUIET_LOAD_BELOW)).length(2),spacingMs:z.number().gte(QUIET_READ_EVERY_MS),
  loads:z.array(load).min(1),terminal:load,swapouts:count,
});
function measured(raw:unknown) {
  const data=samples.parse(raw);
  const verdict=loadVerdict(data.loads,data.terminal);
  return {...data,...verdict,quiet:true,valid:!verdict.void && data.swapouts===0};
}
type Role='target'|'initiator';
type Binding={role:Role;pid:number;barrier:string};
type Phase='quiet'|'arm'|'finish';

export function actorSampler(binding:Binding,reader=system()) {
  const request=z.strictObject({id:z.string().regex(/^[0-9a-f]{32}$/),barrier:z.literal(binding.barrier),
    pid:z.literal(binding.pid),role:z.literal(binding.role),phase:z.enum(['quiet','arm','finish'])});
  let id:string|undefined, previous:number|undefined, cancel:(()=>void)|undefined;
  let spacingMs=0, initial=0, closed=false, bad=false;
  const admission:number[]=[];
  const loads:number[]=[], times:number[]=[];
  const close=()=>{closed=true;cancel?.();cancel=undefined;};
  function read(input:unknown):z.infer<typeof request> & {under?:boolean;load?:ReturnType<typeof measured>} {
    const msg=request.parse(input);
    requireEvidence(!closed && (!id || msg.id===id),'stale actor load window');
    id=msg.id;
    if(msg.phase==='finish'){
      requireEvidence(cancel,'actor not armed');
      close();
      requireEvidence(!bad && completeCadence(times,reader.now()),'lost actor sample');
      return {...msg,load:measured({admission,spacingMs,loads,terminal:reader.load(),swapouts:count.parse(reader.swapouts())-initial})};
    }
    requireEvidence(!cancel,'already armed');
    const now=reader.now();
    const current=load.parse(reader.load());
    if(msg.phase==='quiet'){
      spacingMs=previous===undefined ? 0 : now-previous;
      const under=current<QUIET_LOAD_BELOW && (previous===undefined || spacingMs>=QUIET_READ_EVERY_MS);
      previous=now;
      if (!under) admission.length=0;
      else admission.push(current);
      if (admission.length>2) admission.shift();
      return {...msg,under};
    }
    requireEvidence(admission.length===2 && current<QUIET_LOAD_BELOW && previous!==undefined &&
      now>=previous && now-previous<QUIET_READ_EVERY_MS,'actor not quiet');
    initial=count.parse(reader.swapouts());
    times.push(now);
    loads.push(current);
    cancel=reader.every(QUIET_READ_EVERY_MS,()=>{
      try {
        times.push(reader.now());
        loads.push(load.parse(reader.load()));
      } catch { bad=true; }
    });
    return msg;
  }
  return {read,close};
}

export type LoadActor={pid:number;ask(op:string,input:Record<string,unknown>):Promise<unknown>};
export type Actors={target:LoadActor;initiator?:LoadActor;control?:{target:LoadActor;initiator:LoadActor}};

export function pairedLoad(slot:{collection:string;cell:{key:string};ordinal:number},id:string,actors:Actors) {
  const {collection,cell:{key},ordinal}=slot;
  const barrier=collection+':'+key+'#'+ordinal;
  const {target,initiator,control}=actors;
  requireEvidence(!!initiator===key.startsWith('peer/') && !!control===key.startsWith('peer/spawn:'),'wrong actor set');
  if(control) requireEvidence(new Set([target,initiator,control.target,control.initiator]).size===4,'shared calibration actor');
  async function send(role:Role,actor:LoadActor,phase:Phase) {
    const pid=actor.pid;
    const reply=await actor.ask('load',{phase,id,barrier,role,pid});
    return z.object({phase:z.literal(phase),id:z.literal(id),barrier:z.literal(barrier),role:z.literal(role),pid:z.literal(pid),
      under:z.boolean().optional(),load:samples.optional()}).parse(reply);
  }
  const sample=(phase:Phase)=>Promise.all([
    send('target',target,phase),
    ...(initiator ? [send('initiator',initiator,phase)] : []),
    ...(control ? [send('target',control.target,phase),send('initiator',control.initiator,phase)] : []),
  ]);
  let finished:Promise<Awaited<ReturnType<typeof sample>>|null>|undefined;
  return {
    async quiet(){ return (await sample('quiet')).every(reply=>reply.under===true); },
    async arm(){ await sample('arm'); },
    // Enqueue immediately after the local stop, before the audit or SSH
    // teardown. The observer never awaits a remote reply at the paint.
    end(){ finished ??= sample('finish').catch(()=>null); },
    async record(window:{id:string;start:number;end:number}) {
      const reports=await finished;
      requireEvidence(reports && window.id===id && window.end>=window.start,'missing actor load or stale window');
      const [target,initiator,host,source]=reports;
      return {collection,key,ordinal,window,target:measured(target.load),
        ...(initiator && {initiator:measured(initiator.load)}),
        ...(control && {control:{target:measured(host.load),initiator:measured(source.load)}})};
    },
  };
}

export function saveActorLoad(metadata:string,record:Awaited<ReturnType<ReturnType<typeof pairedLoad>['record']>>) {
  writeFileSync(metadata+'.target',JSON.stringify(record),{flag:'wx',mode:0o600});
  requireEvidence(record.target.valid && (!record.initiator || record.initiator.valid) &&
    (!record.control || record.control.target.valid && record.control.initiator.valid),'invalid actor load window');
}
