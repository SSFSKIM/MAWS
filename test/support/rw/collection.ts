import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { attemptSchema, readAttempt, requireEvidence } from './evidence.ts';
import { attempts, catalog, roster, streamMarkers, type Cell } from './scenarios.ts';
import { headerSchema, packetSchema, readCell } from './run.ts';
import { attest, readRig } from './rig-attestation.ts';
export { admission, attest, loadWindow, matchClaim, readRig, verifyHardware } from './rig-attestation.ts';

const width = (cell:Cell) => cell.scene.id.endsWith('/stream') ? streamMarkers.length : 1;

export function schedule(sender:Cell['sender']='mac') {
  const work:{key:string;ordinal:number}[] = [];
  const groups = catalog.filter(c=>!c.quiet).map(scene => roster.filter(c =>
    c.sender === sender && (c.scene === scene || c.scene.quiet === scene.id)));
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

function ownedSlot(sender:Cell['sender'],collection:string,key:string,ordinal:number) {
  const cell = roster.find(c=>c.key===key);
  requireEvidence(cell && cell.sender===sender && headerSchema.shape.collection.safeParse(collection).success &&
    Number.isInteger(ordinal) && ordinal>=0 && ordinal<cell.count && ordinal%width(cell)===0,'invalid collection slot');
  return {collection,cell,ordinal};
}

export const slot=(collection:string,key:string,ordinal:number)=>ownedSlot('mac',collection,key,ordinal);
export const peerSlot=(collection:string,key:string,ordinal:number)=>ownedSlot('peer',collection,key,ordinal);
type Slot = ReturnType<typeof slot>;
export const pathOf = (dir:string,{collection,cell,ordinal}:Slot) => join(dir,collection+'-'+roster.indexOf(cell)+'-'+ordinal+'.json');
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
export function* assemble(dir:string, rawHeader:unknown, peerPackets?:unknown[]) {
  const header = headerSchema.parse(rawHeader);
  requireEvidence(header.kind!=='hardware' || !peerPackets,'hardware requires attested peer shards');
  const rig=readRig(dir,header);
  const peers = peerPackets?.map(raw=>packetSchema.parse(raw));
  yield header;
  let next = 0;
  for (const cell of roster) {
    let packet:unknown;
    if (cell.sender==='peer' && peers) packet=peers[next++];
    else {
      const trials:unknown[] = [];
      for (let ordinal=0;ordinal<cell.count;ordinal+=width(cell)) {
        const file = pathOf(dir,{collection:header.collection,cell,ordinal});
        if (packet) {
          requireEvidence(!existsSync(file),'trials after absence');
          continue;
        }
        const paired=header.kind==='hardware' && cell.path.includes('/');
        const metadata=file+'.meta';
        attest({collection:header.collection,cell,ordinal},header,rig,JSON.parse(readFileSync(metadata,'utf8')),
          paired ? JSON.parse(readFileSync(metadata+'.target','utf8')) : undefined);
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
  requireEvidence(!peers || next===peers.length,'extra peer packets');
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
