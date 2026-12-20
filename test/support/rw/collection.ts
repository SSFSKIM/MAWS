import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { attemptSchema, readAttempt, requireEvidence } from './evidence.ts';
import { attempts, catalog, roster, streamMarkers, type Cell } from './scenarios.ts';
import { headerSchema, packetSchema, readCell } from './run.ts';

const width = (cell:Cell) => cell.scene.id.endsWith('/stream') ? streamMarkers.length : 1;

export function schedule() {
  const work:{key:string;ordinal:number}[] = [];
  const groups = catalog.filter(c=>!c.quiet).map(scene => roster.filter(c =>
    c.sender === 'mac' && (c.scene === scene || c.scene.quiet === scene.id)));
  for (let ordinal=0;ordinal<attempts;ordinal++) {
    for (const group of groups) {
      if (!group.length || ordinal % width(group[0])) continue;
      const arm = ordinal/width(group[0]);
      const begin = arm % group.length;
      for (const cell of [...group.slice(begin),...group.slice(0,begin)]) {
        if (ordinal < cell.count) work.push({key:cell.key,ordinal});
      }
    }
  }
  return work;
}

export function slot(collection:string, key:string, ordinal:number) {
  const cell = roster.find(c=>c.key===key);
  requireEvidence(cell && cell.sender==='mac' && headerSchema.shape.collection.safeParse(collection).success &&
    Number.isInteger(ordinal) && ordinal>=0 && ordinal<cell.count && ordinal%width(cell)===0,'invalid native slot');
  return {collection,cell,ordinal};
}

type Slot = ReturnType<typeof slot>;
const pathOf = (dir:string,{collection,cell,ordinal}:Slot) => join(dir,collection+'-'+roster.indexOf(cell)+'-'+ordinal+'.json');
export const opened = (dir:string,s:Slot) => existsSync(pathOf(dir,s));

export function save(dir:string,s:Slot,observations:unknown[]) {
  requireEvidence(observations.length===width(s.cell),'incomplete native cluster');
  const trials = observations.map((raw,i) => {
    const trial = attemptSchema.parse(raw);
    readAttempt(s.cell,s.ordinal+i,trial,s.collection);
    return trial;
  });
  writeFileSync(pathOf(dir,s),JSON.stringify(trials),{flag:'wx',mode:0o600});
}

export function absent(dir:string,s:Slot) {
  requireEvidence(s.ordinal===0 && s.cell.absenceEligible,'cannot excuse a supported capability');
  writeFileSync(pathOf(dir,s),JSON.stringify({key:s.cell.key,absent:'capability-missing'}),{flag:'wx',mode:0o600});
}

// RW2 owns the peer-sender packets, not the Mac's peer/open observation.
export function* assemble(dir:string, rawHeader:unknown, peerPackets:unknown[]) {
  const header = headerSchema.parse(rawHeader);
  const peers = peerPackets.map(raw=>packetSchema.parse(raw));
  yield header;
  let next = 0;
  for (const cell of roster) {
    let packet:unknown;
    if (cell.sender==='peer') packet=peers[next++];
    else {
      const trials:unknown[] = [];
      for (let ordinal=0;ordinal<cell.count;ordinal+=width(cell)) {
        const file = pathOf(dir,{collection:header.collection,cell,ordinal});
        if (packet) {
          requireEvidence(!existsSync(file),'trials after absence');
          continue;
        }
        attest({collection:header.collection,cell,ordinal},header,
          JSON.parse(readFileSync(sidecar(dir,{collection:header.collection,cell,ordinal}),'utf8')));
        const shard:unknown = JSON.parse(readFileSync(file,'utf8'));
        if (!Array.isArray(shard)) {
          requireEvidence(ordinal===0 && packetSchema.safeParse(shard).success && shard && typeof shard === 'object' && 'absent' in shard,
            'bad capability probe');
          packet=shard;
        } else {
          requireEvidence(shard.length===width(cell),'bad cluster length');
          trials.push(...shard);
        }
      }
      packet ??= {key:cell.key,trials};
    }
    readCell(cell,packet,header);
    yield packet;
  }
  requireEvidence(next===peers.length,'extra peer packets');
}

import { isDeepStrictEqual } from 'node:util';

type Pins = {harness:string;product:string;sminos:string};

export function admission(s:Slot,raw:unknown,mode:'isolated'|'paired',pins:Pins) {
  const header = headerSchema.parse(raw);
  requireEvidence(header.collection === s.collection && header.provider==='replay' && header.session==='mod-standin' &&
    header.maws===pins.product && header.mawsd===pins.product && header.sminos===pins.sminos &&
    header.harness===pins.harness, 'wrong native source pins');
  requireEvidence((header.kind==='hardware' && header.topology==='paired') ||
    (header.kind==='isolated' && header.topology==='one-mac'),'wrong rig class');
  requireEvidence((header.kind==='hardware' && s.cell.path.includes('/')) === (mode==='paired'),'unmatched hardware route');
  return {header,mode,key:s.cell.key,ordinal:s.ordinal};
}

export function attest(s:Slot,raw:unknown,record:unknown) {
  const header = headerSchema.parse(raw);
  const expected = admission(s,header,header.kind==='hardware' && s.cell.path.includes('/')?'paired':'isolated',
    {harness:header.harness,product:header.maws,sminos:header.sminos});
  requireEvidence(record && typeof record==='object' && 'claim' in record && isDeepStrictEqual(record.claim,expected)
    && 'valid' in record && record.valid===true,'invalid load or unmatched shard');
}

export const sidecar = (dir:string,s:Slot) => pathOf(dir,s)+'.meta';

// Same-process only. Keep phase costs out of X1, including the time
// spent auditing a virtualized page or cleaning up a pressure run.
export function phases(start = performance.now()) {
  let first = Infinity, last = -Infinity, end = 0;
  return {
    observe(origin:number, elapsed:number) {
      first = Math.min(first,origin);
      last = Math.max(last,origin+elapsed);
    },
    collected(at = performance.now()) { end = at; },
    finish(now = performance.now()) {
      if (!end || !Number.isFinite(first)) return {incompleteMs:Math.ceil(now-start)};
      return {setupMs:Math.ceil(first-start), measurementMs:Math.ceil(last-first),
        auditMs:Math.max(0,Math.ceil(end-last)),teardownMs:Math.ceil(now-end)};
    },
  };
}
