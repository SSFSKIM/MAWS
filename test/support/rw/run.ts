import { z } from 'zod';
import { attempts, roster, version, deadline, streamMarkers } from './scenarios.ts';
import { applicability, hostMarks, attemptSchema } from './evidence.ts';

// The catalog the pinned sminos producer is started with. It refuses one that differs from its own copy
// (sminos/tests/rw2/catalog.json.gz) in anything, the shapes nothing here reads included, so a change here takes a new
// `version` and a producer pinned to it.
const pin = z.string().regex(/^[0-9a-f]{40}$/);
export const headerSchema = z.strictObject({
  collection: z.string().regex(/^[0-9a-f]{32}$/), version: z.literal(version), kind: z.enum(['fixture', 'isolated', 'hardware']),
  topology: z.enum(['one-mac', 'paired']), session: z.enum(['synthetic', 'mod-standin', 'engine']),
  provider: z.enum(['replay', 'live']),
  maws: pin, mawsd: pin, sminos: pin, hub: pin, oldMaws: pin, oldSminos: pin, rig: pin, harness: pin,
  load: z.literal('valid'), baseline: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
});
const absent = z.strictObject({ key: z.string(), absent: z.literal('capability-missing') });
const packet = z.strictObject({ key: z.string(), trials: z.array(z.unknown()) });
const packetSchema = z.union([absent, packet.extend({ trials: z.array(attemptSchema).max(attempts) })]);

export function exportCatalog() {
  return {
    version, deadline, streamMarkers, header: z.toJSONSchema(headerSchema), packet: z.toJSONSchema(packetSchema),
    roster: roster.map(row => ({ ...row, hops: applicability(row), host: hostMarks(row.scene.effect) })),
  };
}
