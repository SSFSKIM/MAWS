// Offline planner and joiner. Check an entire exchange before publishing a header.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assemble, schedule, sidecar, slot } from './collection.ts';
import { EvidenceError } from './evidence.ts';
import { smallReport, smallSchedule } from './small.ts';

try {
  const [verb,root,header,peer,extra] = process.argv.slice(2);
  if ((verb==='schedule' || verb==='peer-schedule') && !root) {
    for (const work of schedule(verb==='schedule'?'mac':'peer')) console.log(JSON.stringify(work));
  } else if (verb==='assemble' && !extra && header) {
    const lines = peer ? readFileSync(peer,'utf8').trimEnd().split('\n').map(line=>JSON.parse(line)) : undefined;
    const joined = [...assemble(root,JSON.parse(readFileSync(header,'utf8')),lines)];
    for (const packet of joined) console.log(JSON.stringify(packet));
  } else if (verb==='small-schedule' && !header) {
    // With the evidence directory, what is still unclaimed there: a claimed slot is never run again.
    const collection = root && JSON.parse(readFileSync(join(root,'header.json'),'utf8')).collection;
    for (const work of smallSchedule())
      if (!root || !existsSync(sidecar(root,slot(collection,work.key,work.ordinal)))) console.log(JSON.stringify(work));
  } else if (verb==='small-report' && root && !header) {
    const report = smallReport(root,JSON.parse(readFileSync(join(root,'header.json'),'utf8')));
    console.log(JSON.stringify(report,null,2));
    if (report.verdict==='incomplete') process.exitCode=1;
  } else throw new EvidenceError('schedule | peer-schedule | small-schedule [SHARD_DIR] | small-report SHARD_DIR | assemble SHARD_DIR HEADER.json [ISOLATED_PEER_PACKETS.jsonl]');
} catch (error) {
  console.error(error instanceof EvidenceError ? error.message : 'Incomplete or unreadable collection');
  process.exitCode=2;
}
