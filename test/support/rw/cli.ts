import { createReadStream, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { roster, version, deadline, streamMarkers } from './scenarios.ts';
import { applicability, hostMarks, readAttempt, requireEvidence, EvidenceError } from './evidence.ts';
import { headerSchema, packetSchema, evaluate } from './run.ts';

const lines = (path: string) => createInterface({ input: createReadStream(path), crlfDelay: Infinity });

async function main([verb, file, other, extra]: string[]) {
  if (verb === 'catalog' && !file) {
    return {
      version, deadline, streamMarkers, header: z.toJSONSchema(headerSchema), packet: z.toJSONSchema(packetSchema),
      roster: roster.map(row => ({ ...row, hops: applicability(row), host: hostMarks(row.scene.effect) })),
    };
  }
  if (verb === 'inspect' && file && !other) {
    const example = z.strictObject({ collection: headerSchema.shape.collection, key: z.string(), index: z.int().nonnegative(), trial: z.unknown() })
      .parse(JSON.parse(readFileSync(file, 'utf8')));
    const cell = roster.find(c => c.key === example.key);
    requireEvidence(cell && example.index < cell.count, 'unknown trial');
    return { verdict: 'diagnostic', ...readAttempt(cell, example.index, example.trial, example.collection) };
  }
  requireEvidence(file && !extra && ((verb === 'freeze' && !other) || (['compare', 'rw8'].includes(verb) && other)),
    'usage: catalog | inspect EXAMPLE | freeze BEFORE | compare BEFORE AFTER | rw8 BEFORE SLICE');
  const result = await evaluate(lines(file), other ? lines(other) : undefined, verb === 'rw8' ? 'rw8' : 'full');
  if (['miss', 'incomplete'].includes(result.verdict)) process.exitCode = 1;
  return result;
}

main(process.argv.slice(2)).then(result => console.log(JSON.stringify(result))).catch(error => {
  // No raw parse errors, untrusted keys or paths in reports.
  console.error(error instanceof EvidenceError ? error.message : 'Unreadable X1 evidence');
  process.exitCode = 2;
});
