// The transcript index's lookups for the newest window's cron history and an agent's slice (history-lookups.ts;
// docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §2's Lookups and §4): they answer what the walks
// over the whole log answer (cronHistoryAt, agentSliceAt), for every prefix of the table, over seeded sequences built to
// reach the walks' corners (results before their calls and given twice, rewinds to prompts, to messages and to ids,
// retractions and supersessions, turns started again, agents by task id and by agent id, events with no row); and an
// answer from the index visits only what it returns or needs, never every occurrence before its window. Synthetic
// content only.
import { describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import { CRON_HISTORY_BYTES, cronHistoryAt } from '@shared/graph/history-window';
import type { AgentId, AppSessionId, MessageUuid } from '@shared/graph/ids';
import type { TranscriptRecord } from '@shared/wire/transcript';
import { assistantRow, GEN_SESSION, joinLines, userRow } from '../../../test/support/index-differential';
import { seeded } from '../../../test/support/index-shadow';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { QuietFollow } from './follow';
import { agentSliceAt } from './history-answer';
import { PageCache } from './page-cache';
import { placementFieldsOf, TranscriptIndex, type PlacementFields } from './transcript-index';

const sizeOf = (i: number) => 40 + ((i * 7919) % 600);

// A seeded sequence of events, added to a table as a follow delivers them: about two in three from a row (often a new
// one), each event's message usually its row's own, and now and then a row's uuid named before its row exists (a
// message the lookups key apart until it is a row, then find under either)
function generated(seed: number, steps: number): { index: TranscriptIndex; fields: PlacementFields[]; agents: string[]; rowAt: Map<string, number> } {
  const random = seeded(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
  const chance = (p: number) => random() < p;
  const index = new TranscriptIndex();
  const fields: PlacementFields[] = [];
  const messages: string[] = ['m-free-0'];
  const toolIds: string[] = ['toolu-0'];
  const agents = ['agent-a', 'agent-b', 'task-c'];
  const turnIds: string[] = [];
  let row: { uuid: string; record: TranscriptRecord } | null = null;
  let rows = 0;
  const rowAt = new Map<string, number>(); // each row's uuid, and the position its first event has
  for (let p = 0; p < steps; p++) {
    if (chance(0.3)) row = null;
    else if (row === null || chance(0.4)) {
      const uuid = `row-${seed}-${(rows += 1)}`;
      row = { uuid, record: { type: 'assistant', uuid, timestamp: `2026-12-01T00:00:${String(rows % 60).padStart(2, '0')}.000Z` } as TranscriptRecord };
      messages.push(uuid);
      rowAt.set(uuid, p);
    }
    if (chance(0.1)) messages.push(`m-free-${p}`);
    if (chance(0.06)) messages.push(`row-${seed}-${rows + 1 + Math.floor(random() * 3)}`); // a row to come
    if (chance(0.3)) toolIds.push(`toolu-${p}`);
    const message = (): string | null => (chance(0.1) ? null : row !== null && chance(0.6) ? row.uuid : pick(messages));
    const lane = chance(0.15) ? { agentId: pick(agents) } : chance(0.05) ? { parentToolUseId: pick(toolIds) } : {};
    const roll = random();
    const body: Record<string, unknown> =
      roll < 0.18
        ? { kind: 'turn.started', userMessageUuid: chance(0.15) ? null : chance(0.2) ? pick(messages) : (row?.uuid ?? pick(messages)), ...lane }
        : roll < 0.36
          ? { kind: 'tool.use', toolName: pick(['CronCreate', 'CronDelete', 'Read']), toolUseId: chance(0.1) ? null : chance(0.6) ? toolIds.at(-1) : pick(toolIds), messageUuid: message(), ...lane }
          : roll < 0.5
            ? { kind: 'tool.result', toolUseId: pick(toolIds), messageUuid: message(), ...(chance(0.15) ? lane : {}) }
            : roll < 0.56
              ? { kind: 'boundary.rewind', targetMessageUuid: chance(0.15) && turnIds.length > 0 ? `e${pick(turnIds)}` : pick(messages) }
              : roll < 0.6
                ? { kind: 'boundary.retraction', retractedMessageUuids: messages.filter(() => chance(0.08)) }
                : roll < 0.66
                  ? { kind: 'assistant.block.complete', messageUuid: message(), supersedes: chance(0.3) ? [pick(messages)] : [], ...lane }
                  : roll < 0.72
                    ? { kind: 'process.exited', ...(chance(0.2) ? { agentId: pick(agents) } : {}), ...(chance(0.3) ? { taskId: pick(agents) } : {}) }
                    : roll < 0.8
                      ? { kind: 'task.notification', taskId: pick(agents), ...lane }
                      : { kind: 'assistant.text', messageUuid: message(), ...lane };
    // a turn started with no prompt is keyed by its id: now and then one comes again under an id given before
    const promptless = body.kind === 'turn.started' && body.userMessageUuid === null;
    const id = promptless && turnIds.length > 0 && chance(0.4) ? pick(turnIds) : `ev-${seed}-${p}`;
    if (promptless) turnIds.push(id);
    const event = { id, sessionId: GEN_SESSION, at: '2026-12-01T00:00:00.000Z', seq: null, agentId: null, parentToolUseId: null, ...body } as unknown as SessionEvent;
    index.add(event, row === null ? null : { uuid: row.uuid as MessageUuid, g: 1, record: row.record });
    if (p === steps >> 1) index.compact(); // as a follow going dormant does: the lookups grow again from their exact size
    fields.push(placementFieldsOf(event));
  }
  index.endBatch();
  return { index, fields, agents: [...agents, 'no-such-agent'], rowAt };
}

describe("the index's lookups for the cron history and an agent's slice", () => {
  it.each(Array.from({ length: 40 }, (_, seed) => seed + 1))('answer as the walks do, for every prefix (seed %i)', (seed) => {
    const { index, fields, agents } = generated(seed, 220);
    expect(index.occurrences).toBe(fields.length);
    for (let count = 0; count <= fields.length; count++) {
      const prefix = fields.slice(0, count);
      for (const start of new Set([Math.min(1, count), Math.floor(count / 2), count])) {
        for (const bytes of [CRON_HISTORY_BYTES, 1200]) expect(index.cronHistoryAt(count, start, sizeOf, bytes), `crons of ${count} before ${start} in ${bytes}`).toEqual(cronHistoryAt(prefix, start, sizeOf, bytes));
      }
      for (const agent of agents) for (const hard of [null, 1500]) expect(index.agentSliceAt(count, agent, hard, sizeOf), `${agent}'s slice of ${count}`).toEqual(agentSliceAt(prefix, agent as AgentId, hard, sizeOf));
    }
  });

  it('reach the walks corners in those sequences: hidden turns, dropped calls, results paired and cut by bytes', () => {
    // the property above is only as strong as what the sequences hold: across the seeds, the walk's answers include
    // calls whose turn a rewind hid, calls a retraction dropped, calls with a result, and a budget that cut calls short
    let paired = 0;
    let cut = 0;
    let lifecycle = 0;
    let early = 0; // events that name a row's uuid before the row's first event, its turn's prompt or its message
    let earlyThenRow = 0; // and the row's own events after them, naming it again
    for (let seed = 1; seed <= 40; seed++) {
      const { fields, rowAt } = generated(seed, 220);
      const named = new Set<string>();
      fields.forEach((f, p) => {
        for (const uuid of [f.messageUuid, f.userMessageUuid, f.targetMessageUuid]) {
          if (uuid === null) continue;
          const at = rowAt.get(uuid);
          if (at !== undefined && p < at) {
            early += 1;
            named.add(uuid);
          } else if (at !== undefined && named.has(uuid)) earlyThenRow += 1;
        }
      });
      const all = cronHistoryAt(fields, fields.length, sizeOf);
      const short = cronHistoryAt(fields, fields.length, sizeOf, 1200);
      paired += all.filter((i) => fields[i]!.kind === 'tool.result').length;
      if (short.length < all.length) cut += 1;
      lifecycle += agentSliceAt(fields, 'task-c' as AgentId, 0, sizeOf).length;
    }
    expect(paired).toBeGreaterThan(20);
    expect(cut).toBeGreaterThan(10);
    expect(lifecycle).toBeGreaterThan(20);
    expect(early).toBeGreaterThan(20);
    expect(earlyThenRow).toBeGreaterThan(20);
  });
});

// A long session (`turns` turns, a cron call in the third): the shape whose whole-history walk a newest window would
// otherwise pay for. Followed as an agent's transcript, every event is that agent's, so its slice is capped at the hard
// budget and the walk would read them all to find the newest
function longSession(turns: number): Buffer {
  const lines: string[] = [];
  let parent: string | null = null;
  for (let n = 1; n <= turns; n++) {
    const u = `u-${n}`;
    lines.push(userRow(u, parent, n, `prompt ${n} ${'p'.repeat(200)}`));
    const t = `t-${n}`;
    const tool = n === 3 ? 'CronCreate' : 'Read';
    lines.push(assistantRow(t, u, n, [{ type: 'tool_use', id: `toolu_${n}`, name: tool, input: tool === 'CronCreate' ? { cron: '0 3 * * *', prompt: 'nightly', recurring: true } : { path: `/work/f${n}` } }]));
    const r = `r-${n}`;
    lines.push(userRow(r, t, n, [{ type: 'tool_result', tool_use_id: `toolu_${n}`, content: tool === 'CronCreate' ? 'Scheduled recurring job c1 (Every day at 3:00 AM).' : `result ${n}` }], { sourceToolAssistantUUID: t }));
    const a = `a-${n}`;
    lines.push(assistantRow(a, r, n, [{ type: 'text', text: `reply ${n} ${'r'.repeat(300)}` }]));
    parent = a;
  }
  return joinLines(lines);
}

describe('an answer from the index visits what it returns, never every occurrence before its window', () => {
  const followed = async (agent: AgentId | null): Promise<{ follow: QuietFollow; index: TranscriptIndex }> => {
    const reader = new MemoryFileReader(longSession(3000));
    const follow = new QuietFollow({ appSessionId: 'app-lookups' as AppSessionId, sessionId: GEN_SESSION, agent: agent === null ? null : { agentId: agent, parentToolUseId: null }, reader, emit: () => true, index: true, cache: new PageCache(64 * 1024 * 1024), window: { soft: 8 * 1024, hard: 32 * 1024 } });
    await follow.started;
    await (follow as unknown as { indexed: { priming: Promise<unknown> | null } }).indexed.priming;
    expect(follow.transcriptIndex!.occurrences).toBeGreaterThan(12_000);
    return { follow, index: follow.transcriptIndex! };
  };

  it('the newest window with its cron history reads placement fields in proportion to the answer, bounded or not', async () => {
    const { follow, index } = await followed(null);
    const fields = vi.spyOn(index, 'fields');
    try {
      const newest = await follow.snapshot({});
      expect(newest.cronHistory?.some((event) => event.kind === 'tool.use' && event.toolName === 'CronCreate')).toBe(true);
      const answered = newest.events.length + newest.cronHistory!.length;
      // the window's walk back reads each of its events and the one before it; the cron history reads none
      expect(fields.mock.calls.length).toBeLessThanOrEqual(2 * answered + 8);
      fields.mockClear();
      const bounded = await follow.snapshot({ maxBytes: 20_000 });
      expect(bounded.cronHistory?.length).toBeGreaterThan(0);
      expect(fields.mock.calls.length).toBeLessThanOrEqual(2 * (bounded.events.length + bounded.cronHistory!.length) + 8);
    } finally {
      fields.mockRestore();
      follow.stop();
    }
  });

  it("an agent's slice, capped at the hard budget, reads no more placement fields than it answers", async () => {
    const agent = 'agent-long' as AgentId;
    const { follow, index } = await followed(agent);
    const fields = vi.spyOn(index, 'fields');
    try {
      const slice = await follow.snapshot({ agentId: agent });
      expect(slice.events.length).toBeGreaterThan(10);
      expect(slice.events.length).toBeLessThan(index.occurrences / 20); // capped: the newest of the agent's events
      expect(slice.events.every((event) => event.agentId === agent)).toBe(true);
      expect(fields.mock.calls.length).toBeLessThanOrEqual(slice.events.length);
    } finally {
      fields.mockRestore();
      follow.stop();
    }
  });
});
