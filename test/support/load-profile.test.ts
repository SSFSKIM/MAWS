// The load scene's stream planner (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1, "The
// profiles"): the profile file's rates and mixes hold as the spec reads them off real days, and what a directive emits,
// whole or cut off part way, is counted by expectedFrames exactly as the plan lays it out.
import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { TEST_FIXTURE_DIR } from './fixtures';
import { BURST_FENCE_LAST_LINE, PROFILE_FIXTURE, carriesImage, expectedFrames, framesOfDirectives, kindOf, planDirective, readProfiles, toolFileOf, type PlanStep } from './load-profile.mjs';

const profiles = readProfiles(join(TEST_FIXTURE_DIR, PROFILE_FIXTURE));
const STREAM = 'stream_event:';
const isRow = (kind: string) => kind.startsWith(STREAM);
const sum = (counts: Record<string, number>, keep: (kind: string) => boolean) => Object.entries(counts).filter(([kind]) => keep(kind)).reduce((n, [, v]) => n + v, 0);
const DELTA = 'stream_event:content_block_delta:';
// Nearest-rank percentile: the value at rank ceil(p * n) of the sorted values
const percentile = (values: number[], p: number) => [...values].sort((a, b) => a - b)[Math.ceil(p * values.length) - 1]!;
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length / 2;
  return Number.isInteger(mid) ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[Math.floor(mid)]!;
};
const tally = (steps: readonly PlanStep[]) => {
  const out: Record<string, number> = {};
  for (const step of steps) out[step.kind] = (out[step.kind] ?? 0) + 1;
  return out;
};

describe('the stream profiles', () => {
  it('are version 1 and hold realistic and burst', () => {
    expect(profiles.version).toBe(1);
    expect(Object.keys(profiles).filter((key) => key !== 'version' && key !== 'about').sort()).toEqual(['burst', 'realistic']);
  });

  it("realistic's cycle of rows per active second has median 1, p99 20 and maximum 102", () => {
    const cycle = profiles.realistic.rowsPerSecond;
    expect(cycle).toHaveLength(100);
    expect(Math.min(...cycle)).toBeGreaterThanOrEqual(1); // every second of it active
    expect(median(cycle)).toBe(1);
    expect(percentile(cycle, 0.5)).toBe(1);
    expect(percentile(cycle, 0.99)).toBe(20);
    expect(Math.max(...cycle)).toBe(102);
  });

  it('plays exactly the cycle’s rows in each second, over two cycles', () => {
    const { steps, closingFrom } = planDirective(profiles, 'realistic', 200);
    const perSecond = new Array<number>(200).fill(0);
    for (const step of steps.slice(0, closingFrom)) if (isRow(step.kind)) perSecond[Math.floor(step.at / 1000)]! += 1;
    expect(perSecond).toEqual([...profiles.realistic.rowsPerSecond, ...profiles.realistic.rowsPerSecond]);
  });

  it('over a cycle, 66% of rows are pings and 76% of content deltas are input_json_delta', () => {
    const counts = expectedFrames(profiles, 'realistic', 99.999, { complete: false }); // every row of the first 100 s
    const rows = sum(counts, isRow);
    const deltas = sum(counts, (kind) => kind.startsWith(DELTA));
    expect(rows).toBe(400);
    expect(counts['stream_event:ping']! / rows).toBeCloseTo(0.66, 2);
    expect(counts[`${DELTA}input_json_delta`]! / deltas).toBeCloseTo(0.76, 2);
    expect(counts[`${DELTA}text_delta`]! + counts[`${DELTA}thinking_delta`]!).toBe(deltas - counts[`${DELTA}input_json_delta`]!);
    expect(counts['system:thinking_tokens']).toBe(counts[`${DELTA}thinking_delta`]); // one with each thinking delta
  });

  it('follows each tool input with a 4 KB tool result that rewrites the tool file, and closes each block with its assistant message', () => {
    const { steps } = planDirective(profiles, 'realistic', 100, { sessionId: '1234abcd-0000-4000-8000-000000000000' });
    const results = steps.filter((s) => s.kind === 'user' && s.toolResult);
    expect(results.length).toBe(4);
    for (const result of results) {
      expect(Buffer.byteLength(result.toolResult!.text)).toBe(4096);
      expect(Buffer.byteLength(result.toolResult!.file)).toBe(1024);
    }
    steps.forEach((step, i) => {
      if (step.kind === 'stream_event:content_block_stop') expect(steps[i - 1]).toMatchObject({ kind: 'assistant', index: step.index });
      if (step.kind === `${DELTA}thinking_delta`) expect(steps[i - 1]!.kind).toBe('system:thinking_tokens');
    });
    const toolInputs = steps.filter((s) => s.kind === 'assistant' && s.block === 'tool_use');
    expect(toolInputs).toHaveLength(results.length); // each answered, the closing's own round included
    expect(JSON.stringify(toolInputs[0]!.input)).toContain(toolFileOf('1234abcd-0000-4000-8000-000000000000'));
  });

  it('counts a cut-off play as the frames up to the time played, and a whole one as those plus its closing and result', () => {
    for (const seconds of [3, 30, 81, 100]) {
      const partial = expectedFrames(profiles, 'realistic', seconds - 0.001, { complete: false });
      const whole = expectedFrames(profiles, 'realistic', seconds);
      const { steps, closingFrom } = planDirective(profiles, 'realistic', seconds);
      expect(whole).toEqual(tally(steps));
      expect(partial).toEqual(tally(steps.slice(0, closingFrom)));
      const closing = tally(steps.slice(closingFrom));
      expect(closing.result).toBe(1);
      expect(steps.at(-1)).toMatchObject({ kind: 'command_lifecycle', state: 'completed' });
      expect(whole['stream_event:content_block_start']).toBe(whole['stream_event:content_block_stop']);
      expect(whole['stream_event:message_start']).toBe(whole['stream_event:message_stop']);
      // additive: the whole seconds' frames, second by second, are the partial count
      const bySecond = Array.from({ length: seconds }, (_, i) => tally(steps.slice(0, closingFrom).filter((s) => Math.floor(s.at / 1000) === i)));
      const added: Record<string, number> = {};
      for (const second of bySecond) for (const [kind, n] of Object.entries(second)) added[kind] = (added[kind] ?? 0) + n;
      expect(added).toEqual(partial);
    }
  });

  it('sums a counts file’s directives, whole and under way', () => {
    const whole = expectedFrames(profiles, 'burst', 2);
    const under = expectedFrames(profiles, 'realistic', 4.25, { complete: false });
    const summed = framesOfDirectives(profiles, [
      { profile: 'burst', seconds: 2, startedAt: 0, endedAt: 2_000, playedSeconds: 2 },
      { profile: 'realistic', seconds: 60, startedAt: 2_000, endedAt: null, playedSeconds: 4.25 },
    ]);
    for (const kind of new Set([...Object.keys(whole), ...Object.keys(under)])) expect(summed[kind]).toBe((whole[kind] ?? 0) + (under[kind] ?? 0));
  });

  it('bursts 49 text deltas a second, and closes its 150-line fence well within 60 s', () => {
    const { steps, closingFrom } = planDirective(profiles, 'burst', 60);
    const deltas = steps.slice(0, closingFrom).filter((s) => s.kind === `${DELTA}text_delta`);
    for (let second = 0; second < 60; second += 1) expect(deltas.filter((s) => Math.floor(s.at / 1000) === second)).toHaveLength(49);
    let text = '';
    let closedAt: number | null = null;
    for (const delta of deltas) {
      text += delta.text!;
      if (closedAt === null && /```ts\n[\s\S]*\n```\n/.test(text)) closedAt = delta.at;
    }
    expect(closedAt).not.toBeNull();
    expect(closedAt!).toBeLessThan(30_000);
    const fence = /```ts\n([\s\S]*?)\n```\n/.exec(text)![1]!.split('\n');
    expect(fence).toHaveLength(150);
    expect(fence.at(-1)).toContain(BURST_FENCE_LAST_LINE);
    expect(text.split(BURST_FENCE_LAST_LINE)).toHaveLength(2); // in the last line only
    const assistant = steps.find((s) => s.kind === 'assistant')!;
    expect(assistant.text).toBe(text); // the completed block is every delta
  });

  it('places a directive’s images by its own tool results, half a period in, so a replay of it carries them where it did', () => {
    const at = (n: number, every: number) => Array.from({ length: n }, (_, i) => i + 1).filter((k) => carriesImage(k, every));
    expect(at(60, 20)).toEqual([10, 30, 50]);
    expect(at(9, 20)).toEqual([]); // under half a period: none
    expect(at(14, 20)).toEqual([10]); // the rate rounded to the nearest whole image
    expect(at(3, 2)).toEqual([1, 3]);
    expect(at(3, 1)).toEqual([1, 2, 3]);
  });

  it('names the tool file under one directory, by a short id', () => {
    expect(toolFileOf('0f0f0f0f-1111-4222-8333-444444444444')).toBe('load-scratch/0f0f0f0f.md');
  });

  it('keys a frame by its type, a stream row by its event, a delta by its subtype and a system row by its subtype', () => {
    expect(kindOf({ type: 'stream_event', event: { type: 'ping' } })).toBe('stream_event:ping');
    expect(kindOf({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'input_json_delta' } } })).toBe(`${DELTA}input_json_delta`);
    expect(kindOf({ type: 'system', subtype: 'thinking_tokens' })).toBe('system:thinking_tokens');
    expect(kindOf({ type: 'assistant' })).toBe('assistant');
  });

  it('refuses a profile it does not hold', () => {
    expect(() => planDirective(profiles, 'steady', 5)).toThrow(/steady/);
  });
});
