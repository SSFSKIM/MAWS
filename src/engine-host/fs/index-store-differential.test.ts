// Stored transcript index, Acceptance 1: replay from cuts of the parent's transcripts, not a shadow
// reading the same fold. The separate log oracle always reads the whole file from scratch.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { expect, it } from 'vitest';
import { OWN_ENTRYPOINT } from '@shared/engine/entrypoint';
import type { AgentId, AppSessionId, EventId, MessageUuid, SessionId } from '@shared/graph/ids';
import { SHEET_RING } from '@shared/maws/sheet-ring';
import { GEN_SESSION, joinLines, LONG, sessionOf, SWEEP, userRow } from '../../../test/support/index-differential';
import { chained, MAPPING_INPUTS, type MappingAnswers } from '../../../test/support/index-mapping';
import { generated, PROBE_SAMPLE, RECORDED, SYNTHETIC } from '../../../test/support/index-transcripts';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { oracleFollow } from '../../../test/support/oracle-follow';
import { Follow, messageOf, QuietFollow, type FollowOptions, type HistoryRequest, SEAM_READING } from './follow';
import { decodeCheckpoint, type CheckpointResult, type FoldCheckpoint } from './fold-checkpoint';

// The probes' transcripts are the sweep's alone: 8 MB more, in shapes MAPPING_INPUTS below cuts at every line
const transcripts: [string, () => Buffer][] = [
  ...[...new Set([...RECORDED, ...SYNTHETIC, ...(SWEEP ? PROBE_SAMPLE : [])])].map((file): [string, () => Buffer] => [basename(file), () => readFileSync(file)]),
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
function cuts(bytes: Buffer, everyLine = SWEEP): Set<number> {
  const ends: number[] = [];
  for (let n = bytes.indexOf(10); n >= 0; n = bytes.indexOf(10, n + 1)) ends.push(n + 1);
  const result = new Set([0, bytes.length, Math.floor(bytes.length * 0.6), Math.max(0, bytes.length - 1)]);
  for (let i = 0; i < ends.length; i += everyLine ? 1 : Math.max(1, Math.ceil(ends.length / 4))) result.add(ends[i]!);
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
    // the journal fixtures hold no conversation record, so their seam is still being looked for: not a cursor of a page
    if (seam !== null && seam !== SEAM_READING) requests.push({ before: seam });
  }
  for (const request of requests) same(await subject.snapshot(request), await oracle.snapshot(request), where);
  // A history may have more events than the limit read accepts: walk every ordinary page as well.
  let cursor: EventId | undefined = (await oracle.snapshot({})).earlier;
  while (cursor !== undefined) {
    const page = await oracle.snapshot({ before: cursor });
    same(await subject.snapshot({ before: cursor }), page, where);
    cursor = page.earlier;
  }
  expect(subject.lastWord(), where).toEqual(oracle.lastWord()); // diverged is a set, invisible to JSON
}

async function compareTranscript(name: string, all: Buffer, answers: MappingAnswers, points: Set<number>, covered?: Set<string>) {
  const sessionId = sessionOf(all);
  const restored = { history: 0, events: 0 };
  let refused = 0;
  for (const quiet of [true, false]) {
    const role = quiet ? 'history' : 'events';
    const FollowClass = quiet ? QuietFollow : Follow;
    const expected: unknown[] = [];
    const options: FollowOptions = {
      ...answers,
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
      if (covered && saved.end < all.length) recordCoverage(covered, resume);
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
}

it.each(transcripts)('%s: cut, store, append and load in both roles', { timeout: 60_000 }, async (name, make) => {
  const all = make();
  await compareTranscript(name, all, {}, cuts(all));
});

// SB-3: inspect actual decoded folds, before consuming a nonempty suffix. An end-only cut can
// restore a field without ever testing that it still affects the rest of the mapping.
function recordCoverage(covered: Set<string>, { core, context, delivery }: FoldCheckpoint) {
  const { ring, arrivals, round, ...plain } = context;
  for (const [name, value] of Object.entries({ ...core, ...plain, ...delivery, ...arrivals, ...round, parents: ring?.parents })) {
    const present = value instanceof Map || value instanceof Set ? value.size > 0
      : Array.isArray(value) || value instanceof Uint8Array ? value.length > 0
      : typeof value === 'number' ? value > 0 : Boolean(value);
    if (present) covered.add(name);
  }
  if (core.rewind) covered.add(core.rewind.phase);
}

it('exercises nonempty resolver, delivery and mapping context at every inline boundary', { timeout: 60_000 }, async () => {
  const covered = new Set<string>();
  const every = (name: string, bytes: Buffer, answers: MappingAnswers = {}) => compareTranscript(name, bytes, answers, cuts(bytes, true), covered);
  for (const [name, bytes, answers] of MAPPING_INPUTS) {
    await every(name, bytes, answers);
    if (answers.subagents) await every('a pending agent, no sidecar yet', bytes, { subagents: { byToolUseId: () => null } });
  }
  const successor = '44444444-4444-4444-8444-444444444444' as SessionId;
  await every('a conversation that diverged from its successor', joinLines([
    'malformed', userRow('u1', 'absent', 1, 'before'),
    JSON.stringify({ type: 'last-prompt', leafUuid: 'missing', rewound: true, lastPrompt: '' }),
    JSON.stringify({ type: 'continued-in', continuedInSessionId: successor, sessionId: GEN_SESSION }),
    userRow('u2', 'u1', 2, 'after'), userRow('u3', 'u2', 3, 'still here'),
  ]), { runs: (word) => word.successor === successor || !word.diverged.has(successor) });

  const notification = '<task-notification><task-id>task</task-id><tool-use-id>tool</tool-use-id><status>completed</status><summary>Done</summary></task-notification>';
  const queued = { type: 'queued_command', commandMode: 'task-notification', source_uuid: 'source', prompt: notification };
  await every('a task, its hand-back, the two notification carriers and a scheduled fire', chained([
    { type: 'system', subtype: 'task_started', uuid: 'start', task_id: 'task', task_type: 'agent' },
    { type: 'system', subtype: 'task_notification', uuid: 'done', task_id: 'task', run_id: 'run', handback: 'send' },
    { type: 'user', uuid: 'peer', origin: { kind: 'peer', senderTaskId: 'task' }, message: { role: 'user', content: '<agent-message from="agent">\n[Subagent hand-back] The report follows:\nDone\n</agent-message>' } },
    { type: 'attachment', uuid: 'attachment', attachment: { ...queued, runId: 'run' } },
    { type: 'attachment', uuid: 'repeat', attachment: queued },
    { type: 'user', uuid: 'again', message: { role: 'user', content: notification } },
    { type: 'system', subtype: 'scheduled_task_fire', uuid: 'fire', prompt: 'Check.' },
    { type: 'user', uuid: 'meta', isMeta: true, turnOrigin: 'scheduled', scheduledFireId: 'fire', message: { role: 'user', content: 'Check.' } },
  ]));
  await every('a ring held across attachments, and the end of an API error turn', chained([
    { type: 'user', uuid: 'ring', origin: { kind: 'human' }, entrypoint: OWN_ENTRYPOINT, message: { role: 'user', content: SHEET_RING } },
    { type: 'attachment', uuid: 'between', attachment: { type: 'budget_usd' } },
    { type: 'assistant', uuid: 'a', isApiErrorMessage: true, message: { id: 'msg', role: 'assistant', content: [{ type: 'text', text: 'API error' }] } },
    { type: 'system', subtype: 'turn_duration', uuid: 'end', durationMs: 2 },
  ]));
  // Alternate two short branches; the same ancestor is delivered again on each rejoin. Cross
  // deliveryCounts' byte sentinel before the cut and require the suffix to continue its numbering.
  const flips = [userRow('root', null, 1, 'root'), userRow('again', 'root', 2, 'again')];
  for (let n = 0; n < 255; n++) flips.push(userRow('fork' + n, 'root', 3 + n * 2, 'fork'), userRow('back' + n, 'again', 4 + n * 2, 'back'));
  const bytes = joinLines(flips);
  await compareTranscript('a 256th delivery', bytes, {}, new Set([0, joinLines(flips.slice(0, -2)).length]), covered);
  // Facts are already flushed here. Session checkpoints have no agent or parent tool-use id.
  const required = [
    'chain', 'onChain', 'leaf', 'emitted', 'announced', 'unanchored', 'groups', 'continued', 'diverged', 'skippedLines', 'gap', 'unrootedAt',
    'deliveryCounts', 'manyDeliveries', 'deliveries', 'startedDelivered',
    'seenToolUses', 'pendingAgents', 'notificationSources', 'notificationTools', 'lastAt', 'started', 'lastTurnUserUuid', 'inToolLoop',
    'lastAssistantWasApiError', 'bridgeRows', 'running', 'idle', 'unanswered', 'waitingWords', 'heldApprovals', 'localCaveat', 'appendedLast',
    'commandLast', 'parents', 'message', 'open', 'tasks', 'handedBack', 'handbacks', 'fire',
  ];
  expect(required.filter((key) => !covered.has(key))).toEqual([]);
});
