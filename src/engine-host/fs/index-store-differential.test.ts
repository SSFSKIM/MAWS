// Stored transcript index, Acceptance 1: replay from cuts of the parent's transcripts, not a shadow
// reading the same fold. The separate log oracle always reads the whole file from scratch.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { expect, it } from 'vitest';
import type { AgentId, AppSessionId, EventId, MessageUuid } from '@shared/graph/ids';
import { joinLines, LONG, sessionOf, SWEEP, userRow } from '../../../test/support/index-differential';
import { generated, PROBE_SAMPLE, RECORDED, SYNTHETIC } from '../../../test/support/index-transcripts';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { oracleFollow } from '../../../test/support/oracle-follow';
import { Follow, messageOf, QuietFollow, type FollowOptions, type HistoryRequest } from './follow';
import { decodeCheckpoint, type CheckpointResult } from './fold-checkpoint';

const transcripts: [string, () => Buffer][] = [
  ...[...new Set([...RECORDED, ...SYNTHETIC, ...PROBE_SAMPLE])].map((file): [string, () => Buffer] => [basename(file), () => readFileSync(file)]),
  ['a cron before the window, compaction and rewind', () => LONG],
  ['a short user message with a lone surrogate', () => joinLines([userRow('u1', null, 1, 'a\ud800b'), userRow('u2', 'u1', 2, 'c\udfffd')])],
  ['a fork and rejoin', () => joinLines([
    userRow('u1', null, 1, 'one'), userRow('u2', 'u1', 2, 'two'), userRow('u3', 'u1', 3, 'three'),
    userRow('u4', 'u2', 4, 'four'), userRow('u5', 'u3', 5, 'five'), userRow('u6', 'u4', 6, 'six'),
  ])],
  ...Array.from({ length: SWEEP ? 60 : 6 }, (_, i): [string, () => Buffer] => ['generated ' + (i + 1), () => joinLines(generated(i + 1, SWEEP ? 160 : 32).lines)]),
];

// At a newline, in the middle of a line (including in multi-byte text), with no suffix, and before
// the first sealed line (a deliberate refusal). The wider sweep takes every sealed line.
function cuts(bytes: Buffer): Set<number> {
  const ends: number[] = [];
  for (let n = bytes.indexOf(10); n >= 0; n = bytes.indexOf(10, n + 1)) ends.push(n + 1);
  const result = new Set([0, bytes.length, Math.floor(bytes.length * 0.6), Math.max(0, bytes.length - 1)]);
  for (let i = 0; i < ends.length; i += SWEEP ? 1 : Math.max(1, Math.ceil(ends.length / 4))) result.add(ends[i]!);
  const split = bytes.findIndex((b, i) => i > (ends[0] ?? 0) && (b & 0xc0) === 0x80);
  if (split > 0) result.add(split);
  return result;
}

function same(actual: unknown, expected: unknown, where: string): void {
  // B-13 compares the actual wire representation, including field and batch order.
  const got = JSON.stringify(actual);
  const want = JSON.stringify(expected);
  if (got !== want) expect(got, where).toBe(want);
}

async function compareAnswers(subject: Follow, oracle: Follow, where: string) {
  const log = oracle.log;
  const middle = log[Math.floor(log.length / 2)];
  const messages = log.flatMap((event) => messageOf(event) ?? []);
  const seek = messages[Math.floor(messages.length / 2)] ?? 'missing' as MessageUuid;
  const requests: HistoryRequest[] = [
    {}, { seek }, { seek: 'absent' as MessageUuid }, { maxBytes: 1150 }, { limit: 4, maxBytes: 2400 },
    { limit: log.length + 1 }, // every event, including the middle of long histories
  ];
  if (middle) requests.push({ before: middle.id }, { before: middle.id, seek, maxBytes: 1800 });
  const agents = new Set<string>(['absent']);
  for (const event of log) {
    if (event.agentId !== null) agents.add(event.agentId);
    if ('taskId' in event && typeof event.taskId === 'string') agents.add(event.taskId);
  }
  for (const agentId of agents) requests.push({ agentId: agentId as AgentId });
  for (const journal of [[], [seek], ['absent' as MessageUuid]]) {
    const seam = await oracle.seamCursor(journal);
    same(await subject.seamCursor(journal), seam, where);
    if (seam !== null) requests.push({ before: seam });
  }
  for (const request of requests) same(await subject.snapshot(request), await oracle.snapshot(request), where);
  // A history may have more events than the limit read accepts: walk every ordinary page as well.
  let cursor: EventId | undefined = (await oracle.snapshot({})).earlier;
  while (cursor !== undefined) {
    const page = await oracle.snapshot({ before: cursor });
    same(await subject.snapshot({ before: cursor }), page, where);
    cursor = page.earlier;
  }
  same(subject.lastWord(), oracle.lastWord(), where);
}

it.each(transcripts)('%s: cut, store, append and load in both roles', { timeout: 60_000 }, async (name, make) => {
  const all = make();
  const sessionId = sessionOf(all);
  const restored = { history: 0, events: 0 };
  let refused = 0;
  const points = cuts(all);
  for (const quiet of [true, false]) {
    const role = quiet ? 'history' : 'events';
    const FollowClass = quiet ? QuietFollow : Follow;
    const expected: unknown[] = [];
    const options: FollowOptions = {
      sessionId, appSessionId: 'round-trip' as AppSessionId, agent: null, quiet, reader: new MemoryFileReader(all),
      window: { soft: 4000, hard: 32_000 },
      emit: (event, payload) => { expected.push([event, payload]); return true; },
    };
    const oracle = oracleFollow(options);
    await oracle.answerable;
    for (const cut of points) {
      const where = name + ', ' + role + ', cut ' + cut;
      const reader = new MemoryFileReader(all.subarray(0, cut));
      const reports: CheckpointResult[] = [];
      const checkpoint = { minBytes: 1, report: (result: CheckpointResult) => reports.push(result) };
      const first = new FollowClass({ ...options, reader, emit: () => true, index: true, checkpoint });
      await first.answerable;
      first.stop(); // the encoded copy must survive the producer's stop
      expect(reports, where).toHaveLength(1);
      const saved = reports[0]!;
      if (saved.kind === 'refused') {
        expect(saved.reasons, where).toEqual(['small']);
        expect(all.subarray(0, cut).includes(10), where).toBe(false);
        refused++;
        continue;
      }
      if (saved.kind !== 'checkpoint') throw new Error(where + ': no checkpoint');
      const resume = decodeCheckpoint(saved, saved.sections);
      reader.append(all.subarray(cut));
      const sent: unknown[] = [];
      const before = restored[role];
      const loaded = new FollowClass({
        ...options, reader, resume, index: true,
        onLoad: () => { restored[role]++; },
        emit: (event, payload) => { sent.push([event, payload]); return true; },
      });
      await loaded.answerable;
      expect(restored[role], where).toBe(before + 1);
      same(sent, expected, where); // every event, batch boundary and state, in order
      await compareAnswers(loaded, oracle, where);
      loaded.stop();
    }
    oracle.stop();
  }
  expect(restored.history).toBeGreaterThan(0);
  expect(restored.events).toBeGreaterThan(0);
  expect(refused).toBeGreaterThan(0);
  expect(refused + restored.history + restored.events).toBe(2 * points.size);
});
