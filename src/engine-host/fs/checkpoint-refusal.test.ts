// SB-2 and SB-16: the decision is once, inside the end-of-read guard, but remembers the whole pass.
import { expect, it } from 'vitest';
import type { AgentId, AppSessionId } from '@shared/graph/ids';
import { collectCounts } from '@shared/perf/counters';
import { GEN_SESSION, joinLines, userRow } from '../../../test/support/index-differential';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { Follow, type FollowOptions } from './follow';
import type { CheckpointRefusal, CheckpointResult } from './fold-checkpoint';

const root = userRow('u1', null, 1, 'one');
const fork = [root, userRow('u2', 'u1', 2, 'two'), userRow('u3', 'u1', 3, 'three', { entrypoint: 'cli' })];
const rejoin = joinLines([...fork, userRow('u4', 'u2', 4, 'four')]);

function read(reader: MemoryFileReader, options: Partial<FollowOptions> = {}, minimum = 1, oracle = false) {
  const counts = collectCounts();
  const reports: CheckpointResult[] = [];
  const follow = new Follow({
    sessionId: GEN_SESSION, appSessionId: 'app' as AppSessionId, agent: null, index: true, quiet: true,
    holders: () => 1, emit: () => true, reader, ...options,
    checkpoint: { minBytes: minimum, oracle, report: (result) => reports.push(result) },
  });
  return {
    follow, reports,
    refused(...reasons: CheckpointRefusal[]) {
      follow.stop();
      const got = counts();
      expect(reports).toEqual([{ kind: 'refused', reasons: expect.arrayContaining(reasons) }]);
      for (const reason of reasons) expect(got['fs.store.refused.' + reason]?.n, reason).toBe(1);
    },
  };
}

it('an ancestor re-read throws after the new leaf was installed: no later poke can checkpoint that fold', async () => {
  const file = new MemoryFileReader(rejoin);
  const original = file.read.bind(file);
  let thrown = false;
  file.read = async (offset, length) => {
    if (!thrown && offset === Buffer.byteLength(root) + 1) {
      thrown = true;
      throw new Error('ancestor');
    }
    return original(offset, length);
  };
  const run = read(file);
  await run.follow.started;
  expect(thrown).toBe(true);
  expect(run.follow.state).toBe('error');
  expect(run.reports).toEqual([]);
  await run.follow.poke();
  await run.follow.poke();
  expect(run.follow.state).toBe('following');
  run.refused('task');
});

it.each([0, 2])('a read of %i bytes then absent never checkpoints, even on reappearance', async (bytes) => {
  const file = new MemoryFileReader(rejoin);
  const original = file.read.bind(file);
  file.read = async (offset) => {
    file.remove();
    file.read = async () => Buffer.alloc(0);
    return original(offset, bytes);
  };
  const run = read(file);
  await run.follow.started;
  file.read = original;
  file.replace(rejoin);
  await run.follow.poke();
  run.refused('short', 'absent');
});

it('a refold ends an interrupted start; neither it nor the holder call it owed was a clean pass', async () => {
  const file = new MemoryFileReader(rejoin);
  const original = file.read.bind(file);
  file.read = async () => Buffer.alloc(0);
  const run = read(file);
  await run.follow.started;
  expect(run.follow.backfillDone).toBe(false);
  file.read = original;
  await run.follow.refold();
  expect(run.follow.backfillDone).toBe(true);
  run.refused('short', 'interrupted', 'holder', 'refold');
});

it('a holder change queued behind the first read already disqualifies it', async () => {
  const run = read(new MemoryFileReader(rejoin));
  await run.follow.holderChanged(false);
  run.refused('holder');
});

it('a held branch alone disqualifies the pass', async () => {
  const run = read(new MemoryFileReader(joinLines(fork)), { pinned: () => true, isOwnRecord: (row) => row.entrypoint === 'sdk-ts' });
  await run.follow.started;
  run.refused('held');
});

it('an interrupted ancestor re-read owes a reload, even when that reload reconciles on the next attempt', async () => {
  const file = new MemoryFileReader(rejoin);
  const original = file.read.bind(file);
  file.read = async (offset, length) => {
    if (offset !== 0) {
      file.read = original;
      return Buffer.alloc(0);
    }
    return original(offset, length);
  };
  const run = read(file);
  await run.follow.started;
  run.refused('interrupted', 'owedReload', 'reload');
});

it('a reload after a flushed page both reconciles and loses occurrences', async () => {
  const file = new MemoryFileReader(Buffer.concat([joinLines([root]), Buffer.alloc(1024 * 1024, 32)]));
  const original = file.read.bind(file);
  file.read = async (offset, length) => {
    if (offset > 0) {
      file.replace(joinLines([userRow('other', null, 2, 'other')]));
      return Buffer.alloc(0);
    }
    return original(offset, length);
  };
  const run = read(file);
  await run.follow.started;
  run.refused('reload', 'lost');
});

it('an unsealed line the resolver has deferred cannot be checkpointed', async () => {
  const run = read(new MemoryFileReader(Buffer.concat([joinLines([root]), Buffer.alloc(8 * 1024 * 1024 + 1, 32)])));
  await run.follow.started;
  run.refused('deferred');
});

it('service delivery during the backfill is not part of the file', async () => {
  const oracle = new Follow({ sessionId: GEN_SESSION, appSessionId: 'app' as AppSessionId, agent: null, reader: new MemoryFileReader(joinLines([root])), emit: () => true });
  await oracle.started;
  const run = read(new MemoryFileReader(rejoin));
  run.follow.deliver([oracle.log[0]!]);
  oracle.stop();
  await run.follow.started;
  run.refused('service');
});

it.each<[CheckpointRefusal, Partial<FollowOptions>]>([
  ['agent', { agent: { agentId: 'agent' as AgentId, parentToolUseId: null } }],
  ['tail', { startAt: 1 }],
  ['shadow', { shadow: 'throw' }],
  ['indexless', { index: false }],
  ['oracle', { index: false }],
  ['small', {}],
])('refuses a %s read', async (reason, options) => {
  const run = read(new MemoryFileReader(rejoin), options, reason === 'small' ? rejoin.length + 1 : 1, reason === 'oracle');
  await run.follow.started;
  run.refused(reason);
});
