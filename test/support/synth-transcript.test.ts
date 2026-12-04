import { SessionEventSchema, type SessionEvent } from '@shared/graph/events';
import { describe, expect, it } from 'vitest';
import { STREAM_BATCH_INTERVAL_MS, synthesise } from './synth-transcript';

const byKind = <K extends SessionEvent['kind']>(events: SessionEvent[], kind: K) =>
  events.filter((event): event is Extract<SessionEvent, { kind: K }> => event.kind === kind);

const blockText = (event: Extract<SessionEvent, { kind: 'assistant.block.complete' }>) =>
  String((event.block as { text?: string; thinking?: string }).text ?? (event.block as { thinking?: string }).thinking ?? '');

describe('synthetic transcript', () => {
  const events = synthesise({ turns: 500, seed: 1, streamLast: true });

  it('is deterministic for a seed and differs across seeds', () => {
    expect(synthesise({ turns: 30, seed: 7 })).toEqual(synthesise({ turns: 30, seed: 7 }));
    expect(synthesise({ turns: 30, seed: 7 })).not.toEqual(synthesise({ turns: 30, seed: 8 }));
  });

  it('emits valid X1 events only, with unique ids and non-decreasing timestamps', () => {
    for (const event of events) SessionEventSchema.parse(event);
    expect(new Set(events.map((event) => event.id)).size).toBe(events.length);
    const times = events.map((event) => Date.parse(event.at));
    expect(times.every((time, i) => i === 0 || time >= times[i - 1])).toBe(true);
  });

  it('is a five-hundred-turn transcript of about fifty thousand events', () => {
    expect(byKind(events, 'turn.started')).toHaveLength(500);
    expect(byKind(events, 'turn.ended')).toHaveLength(500);
    expect(events.length).toBeGreaterThanOrEqual(45_000);
    expect(events.length).toBeLessThanOrEqual(60_000);
  });

  it('carries nested child activity every tenth turn, never at the top level', () => {
    const starts = byKind(events, 'subagent.started');
    expect(starts).toHaveLength(100); // two agents in each of fifty turns
    const child = events.filter((event) => event.parentToolUseId !== null);
    expect(child.length).toBeGreaterThanOrEqual(50 * 2 * 5);
    expect(child.every((event) => event.agentId !== null)).toBe(true);
    const parents = new Set(starts.map((start) => start.toolUseId));
    expect(child.every((event) => parents.has(event.parentToolUseId as never))).toBe(true);
  });

  it('covers every tool category, receipts, denials, compactions and time gaps', () => {
    const names = new Set(byKind(events, 'tool.use').map((use) => use.toolName.replace(/^mcp__.*/, 'mcp__')));
    for (const name of ['mcp__', 'Skill', 'ToolSearch', 'Edit', 'Write', 'Read', 'Glob', 'Grep', 'Bash', 'WebFetch', 'WebSearch', 'TodoWrite', 'Agent']) {
      expect(names, name).toContain(name);
    }
    const edits = byKind(events, 'tool.result').filter((result) => (result.structured as { structuredPatch?: unknown } | null)?.structuredPatch);
    expect(edits.length).toBeGreaterThanOrEqual(100); // a receipt at least every fifth turn
    expect(byKind(events, 'tool.result').filter((result) => result.denial === 'permission-rule')).toHaveLength(12); // every fortieth turn
    expect(byKind(events, 'boundary.compaction')).toHaveLength(2); // every two hundredth turn
    const starts = byKind(events, 'turn.started').map((event) => Date.parse(event.at));
    const hourGaps = starts.filter((time, i) => i > 0 && time - starts[i - 1] >= 60 * 60_000).length;
    expect(hourGaps).toBeGreaterThanOrEqual(20);
  });

  it('writes answers with headings, lists, tables, code in four languages, math every fifteenth turn and a diagram every twenty-fifth', () => {
    const answers = byKind(events, 'assistant.block.complete').filter((event) => event.block.type === 'text').map(blockText).join('\n');
    for (const fence of ['```ts', '```py', '```json', '```sh']) expect(answers).toContain(fence);
    expect(answers).toMatch(/^## /m);
    expect(answers).toMatch(/^- /m);
    expect(answers).toMatch(/^\| .* \|$/m);
    expect(answers.match(/^```mermaid$/gm)).toHaveLength(20);
    expect((answers.match(/^\$\$$/gm) ?? []).length).toBe(2 * 33); // opening and closing delimiters, turns 15, 30, …, 495
  });

  it('streams the last answer as deltas one batch interval apart, completed by the same text and the turn end', () => {
    const lastStart = events.findLastIndex((event) => event.kind === 'turn.started');
    const tail = events.slice(lastStart);
    const answerDeltas = byKind(tail, 'assistant.block.delta').filter((delta) => delta.textDelta !== null);
    const lastApi = answerDeltas.at(-1)!.apiMessageId;
    const streamed = answerDeltas.filter((delta) => delta.apiMessageId === lastApi);
    expect(streamed.length).toBeGreaterThanOrEqual(2_000); // over half a minute at sixty batches a second
    const gaps = streamed.slice(1).map((delta, i) => Date.parse(delta.at) - Date.parse(streamed[i].at));
    expect(gaps.every((gap) => Math.abs(gap - STREAM_BATCH_INTERVAL_MS) <= 1)).toBe(true);
    const complete = byKind(tail, 'assistant.block.complete').find((event) => event.apiMessageId === lastApi && event.block.type === 'text')!;
    expect(streamed.map((delta) => delta.textDelta).join('')).toBe(blockText(complete));
    expect(blockText(complete)).toMatch(/^```mermaid$/m);
    expect(events.at(-1)!.kind).toBe('turn.ended');
  });

  it('streams history blocks as deltas too, as a live session delivers them', () => {
    const firstTurn = events.slice(0, events.findIndex((event) => event.kind === 'turn.ended') + 1);
    const deltas = byKind(firstTurn, 'assistant.block.delta');
    for (const complete of byKind(firstTurn, 'assistant.block.complete').filter((event) => event.block.type !== 'tool_use')) {
      const own = deltas.filter((delta) => delta.apiMessageId === complete.apiMessageId && delta.blockIndex === complete.blockIndex);
      expect(own.map((delta) => delta.textDelta ?? delta.thinkingDelta).join('')).toBe(blockText(complete));
    }
  });
});

// UX wave U3b, landing 2 (M11; acceptance 26): the two sessions whose one unit find cannot split, a very large turn and a
// very large answer, each with a phrase no other text of the fixture holds, so a scene knows the count find must reach.
describe('synthetic transcript with one very large turn or answer', () => {
  const topLevel = (events: SessionEvent[]) => events.filter((event) => event.agentId === null);
  const turnOf = (events: SessionEvent[], n: number) => {
    const starts = events.flatMap((event, i) => (event.kind === 'turn.started' ? [i] : []));
    return events.slice(starts[n - 1], starts[n] ?? events.length);
  };

  // turn 40 is a turn of every ordinary extra (a receipt every fifth, agents every tenth, a denial every fortieth), and the
  // big turn has none of them: every call it makes is one of its own
  it('gives the big turn exactly its calls, in runs of twenty, every tenth a shell call named by its number, and no other work', () => {
    const events = synthesise({ turns: 40, seed: 1, bigTurn: { turn: 40, calls: 2_000 } });
    for (const event of events) SessionEventSchema.parse(event);
    const turn = turnOf(events, 40);
    const uses = byKind(topLevel(turn), 'tool.use');
    expect(uses).toHaveLength(2_000);
    expect(uses.map((use) => use.toolUseId)).toEqual(Array.from({ length: 2_000 }, (_, i) => `toolu_40_big_${i + 1}`));
    expect(byKind(turn, 'turn.ended')[0].permissionDenials).toEqual([]);
    expect(byKind(turn, 'subagent.started')).toHaveLength(0);
    const swept = uses.filter((use) => use.toolName === 'Bash' && /^Sweep gauge \d+$/.test(String((use.input as { description?: unknown }).description)));
    expect(swept.map((use) => (use.input as { description: string }).description)).toEqual(Array.from({ length: 200 }, (_, i) => `Sweep gauge ${(i + 1) * 10}`));
    const runs = new Set(uses.map((use) => use.apiMessageId));
    expect(runs.size).toBe(100);
    // the phrase is the big turn's alone: no other text of the fixture holds it
    const elsewhere = JSON.stringify(events.filter((event) => !(event.kind === 'tool.use' && swept.includes(event)) && !(event.kind === 'assistant.block.complete' && event.block.type === 'tool_use')));
    expect(elsewhere.toLowerCase()).not.toContain('sweep gauge');
    expect(byKind(events, 'turn.ended')).toHaveLength(40);
  });

  it('gives the big answer at least its characters of markdown with tables and fences, "North gauge reading" closing every tenth section, streamed in few deltas', () => {
    const events = synthesise({ turns: 40, seed: 1, bigAnswer: { turn: 23, chars: 200_000 } });
    for (const event of events) SessionEventSchema.parse(event);
    const turn = turnOf(events, 23);
    const texts = byKind(turn, 'assistant.block.complete').filter((event) => event.block.type === 'text');
    const answer = texts.at(-1)!;
    const text = blockText(answer);
    expect(text.length).toBeGreaterThanOrEqual(200_000);
    expect(text).toMatch(/^\| Row \| Height \| Stable \|$/m);
    expect(text).toMatch(/^```ts$/m);
    const markers = text.match(/North gauge reading \d+\./g) ?? [];
    expect(markers.length).toBeGreaterThanOrEqual(30);
    expect(markers).toEqual(Array.from({ length: markers.length }, (_, i) => `North gauge reading ${(i + 1) * 10}.`));
    const deltas = byKind(turn, 'assistant.block.delta').filter((delta) => delta.apiMessageId === answer.apiMessageId);
    expect(deltas.map((delta) => delta.textDelta).join('')).toBe(text);
    expect(deltas.length).toBeLessThanOrEqual(200);
    const others = events.filter((event) => event !== answer && !deltas.includes(event as never));
    expect(JSON.stringify(others).toLowerCase()).not.toContain('north gauge');
  });

  it('leaves a session without either option as it was', () => {
    expect(synthesise({ turns: 30, seed: 7, bigTurn: undefined, bigAnswer: undefined })).toEqual(synthesise({ turns: 30, seed: 7 }));
  });
});
