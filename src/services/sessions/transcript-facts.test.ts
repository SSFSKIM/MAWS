// What a terminal session's transcript says of itself (transcript-facts.ts), over invented rows in the engine's shapes.
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OpenFile } from '@shared/fs/read-tail';
import { observedOf, TranscriptFactsReader } from './transcript-facts';

const SESSION = '11111111-2222-4333-8444-555555555555';
let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maws-facts-'));
  path = join(dir, `${SESSION}.jsonl`);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const at = (minute: number) => `2026-12-01T10:${String(minute).padStart(2, '0')}:00.000Z`;
const lines = (...rows: unknown[]) => rows.map((row) => `${JSON.stringify(row)}\n`).join('');
const assistant = (minute: number, tokens: number, over: Record<string, unknown> = {}) => ({
  type: 'assistant', isSidechain: false, timestamp: at(minute), version: '2.1.357', effort: 'high', requestedModel: 'claude-opus-5-6[1m]', sessionId: SESSION,
  message: { model: 'claude-opus-5-6', usage: { input_tokens: 2, cache_creation_input_tokens: 98, cache_read_input_tokens: tokens - 200, output_tokens: 100 } }, ...over,
});
const mode = (permissionMode: string) => ({ type: 'permission-mode', permissionMode, sessionId: SESSION });
const cost = (totalCostUSD: number, sessionId = SESSION) => ({ type: 'cost-state', sessionId, totalCostUSD });
const boundary = (minute: number) => ({ type: 'system', subtype: 'compact_boundary', timestamp: at(minute), version: '2.1.357', compactMetadata: { preTokens: 90_000, postTokens: 9_000 } });
// the bytes read of the file, by an `open` that counts them
function counting(): { open: OpenFile; bytes: () => number } {
  let bytes = 0;
  return {
    bytes: () => bytes,
    open: async (file, flags) => {
      const handle = await open(file, flags);
      const read = handle.read.bind(handle) as (...args: unknown[]) => Promise<{ bytesRead: number }>;
      Object.assign(handle, { read: async (...args: unknown[]) => { const result = await read(...args); bytes += result.bytesRead; return result; } });
      return handle;
    },
  };
}

describe('TranscriptFactsReader', () => {
  it('gives the last of each fact, with when, whatever the read’s chunk', async () => {
    writeFileSync(path, lines(cost(1), mode('plan'), assistant(1, 10_000), cost(2.5), cost(9, 'another'), assistant(2, 42_000), mode('auto'), assistant(3, 7_000, { isSidechain: true }), { ...assistant(4, 0), message: { model: '<synthetic>', usage: { input_tokens: 0 } } }) + '{"type":"assistant","torn');
    for (const chunk of [7, 100, 1000, 100_000]) {
      expect(await new TranscriptFactsReader({ chunk }).read(path)).toEqual({
        model: { value: 'claude-opus-5-6[1m]', at: at(2) }, effort: { value: 'high', at: at(2) }, version: { value: '2.1.357', at: at(4) }, mode: { value: 'auto', at: at(2) },
        context: { value: { tokens: 42_000, model: 'claude-opus-5-6[1m]' }, at: at(2) }, costUsd: 2.5,
      });
    }
    expect(await new TranscriptFactsReader().read(join(dir, 'missing.jsonl'))).toBeNull();
  });

  it('names the model that answered where another took over, and a gateway’s by the name it was asked for', async () => {
    const answered = (requestedModel: string, model: string) => assistant(1, 5_000, { requestedModel, message: { ...assistant(1, 5_000).message, model } });
    writeFileSync(path, lines(answered('claude-fable-5-2[1m]', 'claude-opus-5-6')));
    expect((await new TranscriptFactsReader().read(path))?.model?.value).toBe('claude-opus-5-6');
    writeFileSync(path, lines(answered('claude/vendor/some-model[1m]', 'some-model-20260901')));
    expect((await new TranscriptFactsReader().read(path))?.model?.value).toBe('claude/vendor/some-model[1m]');
  });

  it('says no context of a conversation compacted since its last request, until the next one', async () => {
    writeFileSync(path, lines(assistant(1, 90_000), boundary(2)));
    const reader = new TranscriptFactsReader();
    expect((await reader.read(path))?.context).toEqual({ value: { tokens: null, model: '' }, at: at(2) });
    appendFileSync(path, lines(assistant(3, 33_000)));
    expect((await reader.read(path))?.context?.value.tokens).toBe(33_000);
  });

  it('reads nothing of a file that did not change, only what a grown one gained, and never past its bound', async () => {
    const filler = Array.from({ length: 200 }, () => ({ type: 'attachment', text: 'x'.repeat(500) }));
    writeFileSync(path, lines(cost(3), ...filler, assistant(1, 10_000)));
    const { open: opened, bytes } = counting();
    const reader = new TranscriptFactsReader({ open: opened, bound: 20_000, chunk: 5_000 });
    expect(await reader.read(path)).toMatchObject({ costUsd: null, context: { value: { tokens: 10_000 } } }); // the cost lies beyond the bound
    expect(bytes()).toBe(20_000);
    await reader.read(path);
    expect(bytes()).toBe(20_000);
    const more = lines(assistant(2, 12_000));
    appendFileSync(path, more);
    expect(await reader.read(path)).toMatchObject({ context: { value: { tokens: 12_000 } }, version: { at: at(2) } });
    expect(bytes()).toBe(20_000 + more.length);
    appendFileSync(path, lines(cost(4)));
    expect(await reader.read(path)).toMatchObject({ costUsd: 4, context: { value: { tokens: 12_000 } } }); // what it held before stands
  });
});

describe('observedOf', () => {
  const WINDOW = { maxTokens: 550_000, autoCompactThreshold: 517_000 };
  const facts = async (tokens: number) => {
    writeFileSync(path, lines(assistant(1, tokens)));
    return (await new TranscriptFactsReader().read(path))!;
  };
  it('gives the share of the window in force, and the tokens alone where it is not known or cannot be the session’s', async () => {
    expect(observedOf(await facts(55_000), WINDOW).contextUsage).toEqual({ value: { percent: 10, totalTokens: 55_000, ...WINDOW }, at: at(1), launchId: 'transcript' });
    expect(observedOf(await facts(55_000), null).contextUsage?.value).toMatchObject({ percent: 0, totalTokens: 55_000, maxTokens: 0 });
    expect(observedOf(await facts(700_000), WINDOW).contextUsage?.value).toMatchObject({ maxTokens: 0 });
  });
});
