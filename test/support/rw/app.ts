// Private scratch only. The producer and the Mac agree on a barrier before a request;
// no prompt, transcript, engine id, launch id or path belongs in a trial.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { olderEnd } from './observation.ts';
export { record } from './observation.ts';

export const streamText = (stream: number, index: number) => String(stream).padStart(8, '0') + String(index).padStart(8, '0');

export function appReplay(scratch: string) {
  const bin = join(scratch, 'rw-engine');
  const arg = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
  const script = join(__dirname, 'app-engine.mjs');
  writeFileSync(bin, `#!/bin/sh\nexec ${arg(process.execPath)} --experimental-strip-types --no-warnings ${arg(script)} ${arg(scratch)} "$@"\n`, { mode: 0o700 });
  return bin;
}

export interface Trace {
  kind: string;
  at: number;
  launch: string;
  barrier?: string;
  normalized?: true;
  index?: number;
  key?: string;
  cursor?: number;
  since?: number;
  ids?: string[];
}

export function appTrace(scratch: string, engine: string): Trace[] {
  const path = join(scratch, engine + '.trace');
  if (!existsSync(path)) return [];
  const data = readFileSync(path, 'utf8');
  return data.split('\n').slice(0, -1).map(line => JSON.parse(line));
}

// Take the baseline *after* the second device's independent launch. Count the attempted
// write too: a stale answer can reach the wrong process and be refused there.
export function diagnoseStale(before: Trace[], after: Trace[]) {
  const original = before.find(event => event.kind === 'launch');
  if (!original || before.length > after.length) throw new Error('missing launch baseline');
  const delta = after.slice(before.length);
  const attempts = delta.filter(event => event.kind === 'stop' || event.kind === 'answer' || event.kind === 'misdirected');
  return {
    acquisitions: delta.filter(event => event.kind === 'launch').length,
    deliveries: attempts.length,
    successorHit: attempts.some(event => event.launch !== original.launch),
  };
}

export type HostMarks = [string, number][];

// Admission is a lower-bound witness at the engine pipe: e.g. the "started"
// lifecycle can prove entry, but a toolbar callback or user bubble never can.
export function delivery(trace: Trace[], barrier: string, effect: string, launch: string) {
  const marks: HostMarks = [];
  const relevant = trace.filter(t => t.barrier === barrier && !['page','miss','claim','resolution'].includes(t.kind));
  const first = effect === 'interrupted' ? 'stop' : effect === 'settled' ? 'answer' : 'receive';
  const stages = effect === 'observed' ? [first, 'snapshot'] : [first, 'admit', effect];
  const names = effect === 'observed' ? ['receive', 'snapshot'] : ['receive', 'admit', 'effect'];
  const normalized = relevant.some(t => t.kind === 'receive' && t.normalized);
  const violation = relevant.some(t => t.launch !== launch || t.kind === 'misdirected') ? 'wrong-target' as const :
    relevant.some(t => t.kind === 'unexpected') ? 'text-loss' as const :
    relevant.filter(t => t.kind === first).length > 1 ? 'duplicate' as const : undefined;
  let start = 0;
  for (const event of relevant) {
    if (event.launch !== launch || event.kind !== stages[marks.length]) continue;
    if (!marks.length) start = event.at;
    marks.push([names[marks.length], Math.ceil(event.at - start)]);
  }
  return { marks, normalized, violation: violation ?? (normalized ? 'text-loss' as const : undefined), result: !violation && marks.length === stages.length ? effect : 'unknown' };
}

export type Stopped = {process:string;exit?:{reason:string}|null};
export function resumedLaunch(reason:'stop'|'idle',status:Stopped,before:Trace[],after:Trace[]) {
  const starts = (events:Trace[]) => events.filter(e=>e.kind==='launch');
  const original = starts(before);
  const launched = starts(after);
  if (status.process!=='exited' || status.exit?.reason!==reason || original.length!==1 || launched.length!==2 ||
    launched[0].launch!==original[0].launch || launched[1].launch===original[0].launch ||
    starts(after.slice(before.length)).length!==1) return;
  return launched[1].launch;
}

export function liveMarker(origin:number,index:number,now:number) {
  const release = origin+index*10;
  return now>=release && now<release+3600;
}

type Item = {queueId:string;state:string;content:unknown;createdAt:string;messageUuid:string|null};
export function heldEntry(queue:{paused:boolean;entries:Item[]},original:Item) {
  const pending = queue.entries.filter(e=>e.state!=='released');
  const item = pending[0];
  return queue.paused && pending.length===1 && item.state==='queued' && item.messageUuid===null &&
    item.queueId===original.queueId && item.createdAt===original.createdAt &&
    JSON.stringify(item.content)===JSON.stringify(original.content);
}

export function recovery(before:Trace[],after:Trace[],barrier:string,key:string|null,exited:boolean) {
  const attempts = (events:Trace[]) => events.filter(t=>t.barrier===barrier && t.kind==='claim');
  return !!key && exited && attempts(before).length===1 && attempts(before)[0].key===key &&
    attempts(after).length===1 && !before.some(t=>t.kind==='resolution' && t.barrier===barrier) &&
    after.slice(before.length).some(t=>t.kind==='resolution' && t.barrier===barrier && t.key===key);
}

export function feedCoverage(machines:{ref:string;local:boolean}[],target:string|null,silent:string|null,results:string[],missing:string|null) {
  const local = machines.filter(m=>m.local);
  if (local.length!==1 || !results.includes(local[0].ref)) return false;
  if (!target) return !silent && !missing;
  return !!silent && target!==silent && silent===missing && !results.includes(silent) &&
    [target,silent].every(ref=>machines.some(m=>!m.local && m.ref===ref)) &&
    machines.every(m=>m.ref===silent || results.includes(m.ref));
}

export function replacement(events:Trace[],reader:{seq:number;missing:boolean;snapshot:boolean},index:number) {
  const miss = events.findIndex(t=>t.kind==='miss' && t.cursor===reader.seq);
  return reader.missing && reader.snapshot && miss>=0 && events.slice(miss+1).some(t=>t.kind==='page' && t.index===index);
}

export function viewProof(events:Trace[],barrier:string,launch:string,index:number):HostMarks {
  if (index===olderEnd) {
    // Overlapping or out-of-order replies may cover the window together;
    // missing rows, reused IDs and conflicting overlap may not.
    const ids = new Map<number,string>();
    let start = Infinity;
    for (const e of events) {
      if (e.kind!=='older' || e.barrier!==barrier || e.launch!==launch || !e.ids || e.index===undefined || e.since===undefined) continue;
      start = Math.min(start,e.at-e.since);
      for (const [i,id] of e.ids.entries()) {
        const row = e.index+i;
        if (row<0 || row>=32 || (ids.has(row) && ids.get(row)!==id)) return [];
        ids.set(row,id);
      }
      if (ids.size===32 && new Set(ids.values()).size===32) return [['receive',0],['snapshot',Math.ceil(e.at-start)]];
    }
    return [];
  }
  const page = events.find(t=>t.kind==='page' && t.barrier===barrier && t.launch===launch && t.index===index);
  return page?.since===undefined ? [] : [['receive',0],['snapshot',Math.ceil(page.since)]];
}

// Serialized by ElectronApplication.evaluate into the *new* main. Observe
// its RL4 queried envelope at channel decode; never retain the message,
// initiate a query, or resolve an operation on behalf of the sender.
export function observeResolution(_electron:unknown,key:string) {
  const main = globalThis as {__rwResolution?:()=>boolean};
  const parse = JSON.parse;
  let matched = false;
  JSON.parse = (...args:Parameters<typeof parse>)=>{
    const value = parse(...args);
    if (value?.t==='queried' && value.opId===key && value.state==='done' &&
      value.outcome?.state==='done' && value.outcome.result?.disposition==='sent') matched = true;
    return value;
  };
  main.__rwResolution = ()=>{
    JSON.parse = parse;
    delete main.__rwResolution;
    return matched;
  };
}

type Listing = {machine:string;session:string;owners:string[];lane:string;title:string};
export function listingFilter(rows:Listing[],machine:string,member:string,lane:'A'|'B',id:string) {
  const row = rows.find(r=>r.lane===lane && r.machine===machine && r.session===id && r.owners.includes(member));
  return row && (row.title.trim() || 'New chat');
}
