// Offline planner and joiner. Check an entire exchange before publishing a header.
import { readFileSync } from 'node:fs';
import { assemble, schedule } from './collection.ts';
import { EvidenceError } from './evidence.ts';

try {
  const [verb,root,header,peer,extra] = process.argv.slice(2);
  if ((verb==='schedule' || verb==='peer-schedule') && !root) {
    for (const work of schedule(verb==='schedule'?'mac':'peer')) console.log(JSON.stringify(work));
  } else if (verb==='assemble' && !extra && header) {
    const lines = peer ? readFileSync(peer,'utf8').trimEnd().split('\n').map(line=>JSON.parse(line)) : undefined;
    const joined = [...assemble(root,JSON.parse(readFileSync(header,'utf8')),lines)];
    for (const packet of joined) console.log(JSON.stringify(packet));
  } else throw new EvidenceError('schedule | peer-schedule | assemble SHARD_DIR HEADER.json [ISOLATED_PEER_PACKETS.jsonl]');
} catch (error) {
  console.error(error instanceof EvidenceError ? error.message : 'Incomplete or unreadable collection');
  process.exitCode=2;
}
