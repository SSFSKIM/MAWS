// Stored transcript index, Acceptance 2 and 3. No service or store: the same bytes and outside
// answers feed a Follow and the log oracle. Only a successful read may announce a window.
import { expect, it } from 'vitest';
import type { AgentId, AppSessionId } from '@shared/graph/ids';
import { AgentMetaSchema } from '@shared/wire/transcript';
import { assistantRow, GEN_SESSION, joinLines, TestReader, until, userRow } from '../../../test/support/index-differential';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { Follow, type FollowOptions } from './follow';
import { decodeCheckpoint, encodeCheckpoint, type CheckpointResult, type LoadReport, type StoreFailure } from './fold-checkpoint';
import type { FileReader } from './chain-follower';
import { hashOf, type DigestFunction } from './prefix-digest';
import { workflowProgressEvent } from './workflows';

const first = joinLines(['non-json', userRow('one', 'missing', 1, 'first')]);
const second = joinLines([userRow('two', 'one', 2, 'second')]);
const third = joinLines([userRow('three', 'two', 3, 'third')]);
const empty = { state: 'backfilling', chainLength: 0, leafUuid: null, gap: null, skippedLines: 0 };
type Saved = Extract<CheckpointResult, { kind: 'checkpoint' }>;

function run(reader: FileReader, options: Partial<FollowOptions> = {}) {
  const sent: { name: string; payload: unknown }[] = [];
  const reports: CheckpointResult[] = [];
  const loads: LoadReport[] = [];
  const failed: StoreFailure[] = [];
  const follow = new Follow({
    appSessionId: 'app' as AppSessionId, sessionId: GEN_SESSION, agent: null, index: true, reader,
    emit: (name, payload) => { sent.push({ name, payload }); return true; },
    checkpoint: { minBytes: 1, report: (report) => reports.push(report) },
    storeFailed: (cause) => failed.push(cause), onLoad: (report) => loads.push(report), ...options,
  });
  return { follow, sent, reports, failed, loads };
}

async function save(reader: FileReader, options: Partial<FollowOptions> = {}): Promise<Saved> {
  const { follow, reports } = run(reader, { quiet: true, ...options });
  await follow.answerable;
  follow.stop();
  expect(reports).toMatchObject([{ kind: 'checkpoint' }]);
  return reports[0] as Saved;
}

const resume = (saved: Saved) => decodeCheckpoint(saved, saved.sections);

it('copies exactly [0,E), not a partial tail, with each section independently bounded', async () => {
  const reader = new MemoryFileReader(Buffer.concat([first, second.subarray(0, 18)]));
  const saved = await save(reader);
  expect(saved.end).toBe(first.length);
  expect(saved.stat).toEqual(await reader.stat());
  expect(saved.digest.segments).toEqual([{ start: 0, end: first.length, hash: hashOf(first, saved.digest.fn as DigestFunction) }]);
  expect(saved.counts.rows).toBe(1);
  const decoded = resume(saved);
  expect(decoded.index.occurrences).toBe(saved.counts.occurrences);
  expect(decoded.core).toMatchObject({ leaf: 'one', skippedLines: 1, gap: { parentUuid: 'missing', childUuid: 'one' } });
  expect(encodeCheckpoint(decoded)).toEqual(saved.sections);
  for (const section of saved.sections) {
    const broken = saved.sections.map((item) => item === section ? { ...item, bytes: item.bytes.subarray(0, -1) } : item);
    expect(() => decodeCheckpoint(saved, broken)).toThrow();
  }
  reader.append(second.subarray(18));
  const loaded = run(reader, { resume: decoded, quiet: true });
  await loaded.follow.answerable;
  expect(loaded.loads).toMatchObject([{ cause: 'checked', checkBytes: first.length, suffixBytes: second.length }]);
  expect((await loaded.follow.snapshot({})).events).toContainEqual(expect.objectContaining({ kind: 'user.message', content: 'second' }));
  loaded.follow.stop();
});

it('the unchanged fast path reads no prefix and supplies the exit for a holder gone while there was no follow', async () => {
  const reader = new MemoryFileReader(first);
  const saved = await save(reader, { holders: () => 1, quiet: false });
  reader.ranges.length = 0;
  const loaded = run(reader, { resume: resume(saved) });
  const oracle = run(new MemoryFileReader(first), { index: false, checkpoint: undefined });
  await loaded.follow.answerable;
  await oracle.follow.answerable;
  expect(loaded.loads).toMatchObject([{ cause: 'fast', checkBytes: 0, suffixBytes: 0, prefixRowBytes: expect.any(Number) }]);
  expect(loaded.loads[0]!.prefixRowBytes).toBeGreaterThan(0);
  expect(loaded.follow.bytesRead).toBe(0); // rows of the first window are read separately
  expect(loaded.reports).toEqual([{ kind: 'unchanged' }]);
  expect(loaded.sent).toEqual(oracle.sent);
  expect(oracle.follow.log.map((event) => event.kind)).toContain('process.exited');
  expect(await loaded.follow.snapshot({})).toEqual(await oracle.follow.snapshot({}));
  loaded.follow.stop();
  oracle.follow.stop();
});

it('a fast S₀, growth up to the cut, then growth just after: only S₁ enters this checkpoint, the rest is read once on the poke', async () => {
  const file = new MemoryFileReader(first);
  const saved = await save(file);
  file.ranges.length = 0;
  const stat = file.stat.bind(file);
  let calls = 0;
  file.stat = async () => {
    const seen = await stat();
    calls += 1;
    if (calls === 1) file.append(second);
    if (calls === 2) file.append(third);
    return seen;
  };
  const loaded = run(file, { resume: resume(saved), quiet: true });
  await loaded.follow.answerable;
  expect(loaded.loads).toMatchObject([{ cause: 'fast', checkBytes: 0, suffixBytes: second.length }]);
  expect(loaded.reports).toMatchObject([{ kind: 'checkpoint', end: first.length + second.length, stat: { size: first.length + second.length } }]);
  const next = loaded.reports[0] as Saved;
  expect(next.digest.segments).toHaveLength(2);
  await loaded.follow.poke();
  expect(file.ranges).toEqual([{ offset: first.length, length: second.length }, { offset: next.end, length: third.length }]);
  loaded.follow.stop();
  file.ranges.length = 0;
  const checked = run(file, { resume: resume(next), quiet: true });
  await checked.follow.answerable;
  expect(checked.loads).toMatchObject([{ cause: 'checked', checkBytes: next.end, suffixBytes: third.length }]);
  file.assertContiguous(file.size);
  expect(file.ranges.map((r) => r.length)).toEqual([first.length, second.length, third.length]);
  checked.follow.stop();
});

it('reports only empty backfilling while checking, then reads growth that arrived during the check', async () => {
  const reader = new TestReader(first);
  const saved = await save(reader, { quiet: false });
  reader.inner.append(second);
  reader.hold();
  const loaded = run(reader, { resume: resume(saved) });
  await until(() => reader.waiting > 0);
  expect(loaded.sent).toMatchObject([{ name: 'fs.followState', payload: empty }]);
  expect(loaded.follow.placed().length).toBe(0);
  expect(loaded.follow.indexReport()).toBeNull();
  expect(loaded.follow.transcriptIndex).toBeNull();
  expect(await loaded.follow.indexSnapshot()).toEqual({ events: [], complete: false });
  expect((await loaded.follow.snapshot({})).events).toEqual([]);
  reader.inner.append(third);
  reader.release();
  await loaded.follow.answerable;
  expect(loaded.loads).toMatchObject([{ cause: 'checked', checkBytes: first.length, suffixBytes: second.length + third.length }]);
  expect(loaded.sent.at(-1)?.payload).toMatchObject({ state: 'following', leafUuid: 'three' });
  loaded.follow.stop();
});

it.each(['missing', 'inode', 'device', 'birth', 'shrunk', 'anonymous', 'duplicate', 'short', 'throw', 'replace-at-cut', 'shrink-at-cut', 'after-flush', 'after-last'] as const)('rejects %s exactly once and holds back every send', async (change) => {
  const extra = joinLines(['{"type":"last-prompt","lastPrompt":"foo"}', userRow('one', null, 3, 'dup')]);
  const prefix = Buffer.concat([first, extra]);
  const file = new MemoryFileReader(prefix);
  const saved = await save(file, { quiet: false });
  const stat = file.stat.bind(file);
  const read = file.read.bind(file);
  let reason: StoreFailure = 'replaced';
  switch (change) {
    case 'missing': file.remove(); reason = 'missing'; break;
    case 'inode': file.replace(prefix); break;
    case 'device': file.stat = async () => ({ ...(await stat())!, dev: 9 }); break;
    case 'birth': file.stat = async () => ({ ...(await stat())!, birthtimeNs: '2' }); break;
    case 'shrunk': file.truncate(prefix.length - 1); reason = 'shrunk'; break;
    case 'anonymous': case 'duplicate':
      file.rewrite(prefix.toString().replace(change === 'anonymous' ? 'foo' : 'dup', 'bar'));
      reason = 'mismatch';
      break;
    case 'short': file.append(second); file.read = (at, length) => read(at, length - 1); reason = 'short'; break;
    case 'throw': file.stat = async () => { throw new Error('stat'); }; reason = 'error'; break;
    case 'replace-at-cut': case 'shrink-at-cut':
      file.append(second);
      file.read = async (at, length) => {
        const bytes = await read(at, length);
        if (change === 'replace-at-cut') file.replace(prefix);
        else file.truncate(prefix.length); // still as large as E, but smaller than S₀
        return bytes;
      };
      if (change === 'shrink-at-cut') reason = 'shrunk';
      break;
    case 'after-flush': case 'after-last':
      file.append(second);
      if (change === 'after-flush') file.append(Buffer.alloc(1024 * 1024, 32));
      file.read = async (at, length) => {
        if (at > prefix.length) return Buffer.alloc(0);
        const bytes = await read(at, length);
        if (at === prefix.length) file.replace(first);
        return bytes;
      };
      if (change === 'after-flush') reason = 'short';
      break;
  }
  const loaded = run(file, { resume: resume(saved) });
  const queued = loaded.follow.poke();
  await loaded.follow.started;
  await queued;
  expect(loaded.failed).toEqual([reason]);
  expect(loaded.loads).toEqual([]);
  expect(loaded.reports).toEqual([]);
  expect(loaded.sent).toMatchObject([{ name: 'fs.followState', payload: empty }]);
  expect((await loaded.follow.snapshot({})).events).toEqual([]);
  loaded.follow.stop();
});

it('progress at a suffix page boundary takes the same place as in a fresh read and prevents another checkpoint', async () => {
  // Exactly one forward page: the fresh read and the load can both be held after the same flush.
  const prefix = Buffer.concat([first, Buffer.alloc(1024 * 1024 - first.length - 1, 32), Buffer.from('\n')]);
  const reader = new TestReader(prefix);
  const saved = await save(reader, { quiet: false });
  reader.inner.append(second);
  const cold = new TestReader(Buffer.concat([prefix, second]));
  cold.holdFrom(prefix.length);
  reader.holdFrom(prefix.length);
  const loaded = run(reader, { resume: resume(saved) });
  const oracle = run(cold, { index: false, checkpoint: undefined });
  await until(() => reader.waiting > 0 && cold.waiting > 0);
  const progress = workflowProgressEvent(GEN_SESSION, { runId: 'run', workflowProgress: [{ step: 1 }] }, 1);
  for (const { follow, sent } of [loaded, oracle]) {
    follow.deliver([progress]);
    expect(sent).toMatchObject([{ name: 'fs.followState', payload: empty }]);
  }
  reader.release();
  cold.release();
  await loaded.follow.answerable;
  await oracle.follow.answerable;
  expect(loaded.sent).toEqual(oracle.sent);
  expect(loaded.reports).toEqual([{ kind: 'refused', reasons: ['service'] }]);
  expect((await loaded.follow.snapshot({})).events).toContainEqual(progress);
  loaded.follow.stop();
  oracle.follow.stop();
});

it('a pending agent is asked again at its result, through this run’s lookup and not on hydration', async () => {
  const prefix = joinLines([userRow('u', null, 1, 'go'), assistantRow('a', 'u', 2, [
    { type: 'tool_use', id: 'toolu_fg', name: 'Agent', input: { description: 'count the files', prompt: 'count them' } },
  ])]);
  const file = new MemoryFileReader(prefix);
  const saved = await save(file, { subagents: { byToolUseId: () => null } });
  const meta = AgentMetaSchema.parse({ agentType: 'general-purpose', description: 'count the files', toolUseId: 'toolu_fg', spawnDepth: 1, requestShape: 'sync' });
  const asked: string[] = [];
  let listed = false;
  const subagents = { byToolUseId: (id: string) => {
    asked.push(id);
    if (!listed) return null;
    return { agentId: 'afg0001' as AgentId, meta, prompt: 'count them' };
  } };
  const staticLoad = run(file, { quiet: true, resume: resume(saved), subagents });
  await staticLoad.follow.answerable;
  expect(asked).toEqual([]);
  staticLoad.follow.stop();
  file.append(joinLines([userRow('r', 'a', 3, [{ type: 'tool_result', tool_use_id: 'toolu_fg', content: 'three' }], { sourceToolAssistantUUID: 'a' })]));
  // SB-4: meta and result arrived after the original listing. The listing is still pending
  // after the cut; the one opportunity to map this result must wait for it.
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const stat = file.stat.bind(file);
  let stats = 0;
  file.stat = async () => { stats++; return stat(); };
  let listingAt = 0;
  const loaded = run(file, { quiet: true, resume: resume(saved), subagents, prepareWake: () => {
    listingAt = stats;
    return pending;
  } });
  await until(() => listingAt > 0 || loaded.follow.backfillDone);
  expect(listingAt).toBe(2);
  expect(asked).toEqual([]);
  expect(loaded.follow.backfillDone).toBe(false);
  listed = true;
  release();
  await loaded.follow.answerable;
  expect(asked).toEqual(['toolu_fg']);
  const page = await loaded.follow.snapshot({ agentId: 'afg0001' as AgentId });
  expect(page.events.map((event) => event.kind)).toContain('subagent.started');
  expect(page.events.map((event) => event.kind)).toContain('subagent.finished');
  loaded.follow.stop();
});
