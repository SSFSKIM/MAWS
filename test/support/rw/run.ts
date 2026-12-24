import { createHash } from 'node:crypto';
import { z } from 'zod';
import { attempts, roster, smallVersion, version, deadline, streamMarkers, type Cell } from './scenarios.ts';
import { applicability, hostMarks, EvidenceError, attemptSchema, readAttempt, requireEvidence, type Attempt } from './evidence.ts';
import { score } from './score.ts';

const pin = z.string().regex(/^[0-9a-f]{40}$/);
export const headerSchema = z.strictObject({
  collection: z.string().regex(/^[0-9a-f]{32}$/), version: z.literal(version), kind: z.enum(['fixture', 'isolated', 'hardware']),
  topology: z.enum(['one-mac', 'paired']), session: z.enum(['synthetic', 'mod-standin', 'engine']),
  provider: z.enum(['replay', 'live']),
  maws: pin, mawsd: pin, sminos: pin, hub: pin, oldMaws: pin, oldSminos: pin, rig: pin, harness: pin,
  load: z.literal('valid'), baseline: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
});
type Header = z.infer<typeof headerSchema>;
// `hubSite`: the one hub its slots use: shared staging, a separate test hub by its file's digest (paired.md), or one
// Mac's own loopback hub. (`hub` is X1's source pin and says nothing of where a slot ran.)
export const smallHeaderSchema = headerSchema.extend({
  version: z.literal(smallVersion), hubSite: z.union([z.enum(['staging', 'loopback']), z.string().regex(/^[0-9a-f]{64}$/)]),
});
// What a private slot can be claimed for. The X1 evaluator and assembler take headerSchema alone.
export const slotHeaderSchema = z.union([headerSchema, smallHeaderSchema]);
const absent = z.strictObject({ key: z.string(), absent: z.literal('capability-missing') });
const packet = z.strictObject({ key: z.string(), trials: z.array(z.unknown()) });
export const packetSchema = z.union([absent, packet.extend({ trials: z.array(attemptSchema).max(attempts) })]);

export function exportCatalog() {
  return {
    version, deadline, streamMarkers, header: z.toJSONSchema(headerSchema), packet: z.toJSONSchema(packetSchema),
    roster: roster.map(row => ({ ...row, hops: applicability(row), host: hostMarks(row.scene.effect) })),
  };
}

export function readCell(cell: Cell, raw: unknown, header: Pick<Header, 'baseline' | 'collection'> & { kind: string }) {
  const missing = absent.safeParse(raw);
  if (missing.success) {
    requireEvidence(missing.data.key === cell.key && cell.absenceEligible && !header.baseline, 'invalid absence');
    return null;
  }
  const data = packet.safeParse(raw);
  requireEvidence(data.success && data.data.key === cell.key && data.data.trials.length === cell.count,
    'missing or reordered cell: ' + cell.key);
  return data.data.trials.map((item, i) => {
    try {
      const t = readAttempt(cell, i, item, header.collection);
      requireEvidence(header.kind !== 'hardware' || !Object.values(t.hops).includes('standin'), 'simulated hop');
      return t;
    } catch (error) {
      throw new EvidenceError(cell.key + '#' + i + ': ' + (error instanceof EvidenceError ? error.message : "invalid attempt"));
    }
  });
}

function reader(lines: AsyncIterable<string>) {
  const it = lines[Symbol.asyncIterator]();
  const hash = createHash('sha256');
  return {
    async next() {
      const line = await it.next();
      requireEvidence(!line.done, 'truncated run');
      hash.update(line.value + '\n');
      try { return JSON.parse(line.value); }
      catch { throw new EvidenceError('invalid JSON line'); }
    },
    async finish() {
      requireEvidence((await it.next()).done, 'unexpected extra evidence');
      return hash.digest('hex');
    },
  };
}

const parseHeader = (raw: unknown) => {
  const parsed = headerSchema.safeParse(raw);
  requireEvidence(parsed.success, 'invalid X1 header');
  requireEvidence(parsed.data.kind !== 'hardware' || parsed.data.topology === 'paired', 'invalid hardware topology');
  requireEvidence(parsed.data.provider !== 'live' || parsed.data.session === 'engine', 'invalid provider');
  return parsed.data;
};

// Process the same fixed roster on both sides. Only the local and quiet controls need to outlive their cell.
export async function evaluate(baseline: AsyncIterable<string>, candidate?: AsyncIterable<string>, scope: 'full' | 'rw8' = 'full') {
  requireEvidence(scope === 'full' || candidate, 'need a full baseline');
  const base = reader(baseline);
  const after = candidate && reader(candidate);
  const original = parseHeader(await base.next());
  const current = after ? parseHeader(await after.next()) : original;
  requireEvidence(!original.baseline && (!after || current.baseline), 'wrong header role');
  requireEvidence(!after || current.collection !== original.collection, 'reused collection');
  for (const field of ['kind', 'topology', 'session', 'provider', 'rig', 'harness', 'oldMaws', 'oldSminos'] as const) {
    requireEvidence(original[field] === current[field], 'changed header: ' + field);
  }

  let local: Attempt[] | undefined;
  let currentLocal: Attempt[] | undefined;
  const quiet = new Map<string, Attempt[]>();
  const protectedIds = new Set(roster.map(r => r.scene.quiet));
  const cells: ReturnType<typeof score>[] = [];
  const absentBefore: string[] = [];
  for (const cell of roster) {
    const before = readCell(cell, await base.next(), original);
    if (scope === 'rw8' && !cell.proof) continue;
    const run = after ? readCell(cell, await after.next(), current) : before;
    if (cell.path === 'local') {
      local = before ?? undefined;
      currentLocal = run ?? undefined;
    }
    if (!before) absentBefore.push(cell.key);
    if (!run) continue;
    if (protectedIds.has(cell.scene.id)) quiet.set(cell.key, run);
    const idle = cell.scene.quiet ? quiet.get(cell.scene.quiet + ':' + cell.path) : undefined;
    cells.push(score(cell, run, {
      local, currentLocal, before: after && before ? before : undefined, quiet: idle, unsupportedBefore: !before,
    }));
  }
  const digest = await base.finish();
  const candidateDigest = after ? await after.finish() : null;
  requireEvidence(!after || digest === current.baseline, 'wrong frozen reference');
  const verdict = cells.some(c => c.gaps.length) ? 'incomplete'
    : after && cells.some(c => c.misses.length) ? 'miss'
    : current.kind !== 'hardware' ? current.kind
    : after ? (scope === 'rw8' ? 'rw8-only' : 'met') : 'baseline';
  return { scope, verdict, digest, candidateDigest, original, current, absentBefore, cells };
}
