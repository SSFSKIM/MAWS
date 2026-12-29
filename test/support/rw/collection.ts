import { requireEvidence } from './evidence.ts';
import { headerSchema } from './run.ts';
import { roster, streamMarkers, type Cell } from './scenarios.ts';

const width = (cell:Cell) => cell.scene.id.endsWith('/stream') ? streamMarkers.length : 1;

function ownedSlot(sender:Cell['sender'],collection:string,key:string,ordinal:number) {
  const cell = roster.find(c=>c.key===key);
  requireEvidence(cell && cell.sender===sender && headerSchema.shape.collection.safeParse(collection).success &&
    Number.isInteger(ordinal) && ordinal>=0 && ordinal<cell.count && ordinal%width(cell)===0,'invalid collection slot');
  return {collection,cell,ordinal};
}

export const slot=(collection:string,key:string,ordinal:number)=>ownedSlot('mac',collection,key,ordinal);
export const peerSlot=(collection:string,key:string,ordinal:number)=>ownedSlot('peer',collection,key,ordinal);

// Same-process only. Keep phase costs out of the attempt, including the time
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
