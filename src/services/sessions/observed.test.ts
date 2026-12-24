// Main's `session.observedFacts`: the engine host's read with what the session's transcript says laid over it.
import { describe, expect, it } from 'vitest';
import { emptyObservedFacts } from '@shared/engine/observed-facts';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandName, CommandResult } from '@shared/ipc/schema';
import type { HostDispatch } from '@shared/host/host-supervisor';
import { observedFactsOf } from './observed';
import type { TranscriptFactsReader } from './transcript-facts';

const ID = 'app-main-facts' as AppSessionId;

describe('session.observedFacts in main', () => {
  it('adds what the transcript says: the later of each fact, the window from the machine’s settings, the cost to the digest', async () => {
    const early = '2026-12-01T09:00:00.000Z';
    const late = '2026-12-01T10:00:00.000Z';
    const host = { ...emptyObservedFacts(ID, early, 'journal'), launches: ['L1'], model: { value: 'claude-haiku-5-5', at: early, launchId: 'L1' }, outputStyle: { value: 'Explanatory', at: early, launchId: 'L1' }, contextUsage: { value: { percent: 5, totalTokens: 10_000, maxTokens: 200_000, autoCompactThreshold: null }, at: early, launchId: 'L1' }, complete: true };
    const dispatch: HostDispatch = async () => ({ ok: true, value: host }) as CommandResult<CommandName>;
    const said = { model: { value: 'claude-opus-5-6[1m]', at: late }, effort: null, version: { value: '2.1.357', at: late }, mode: null, context: { value: { tokens: 55_000 as number | null, model: 'claude-opus-5-6[1m]' }, at: late }, costUsd: 4 };
    const costs: unknown[] = [];
    const source = { pathOf: async () => '/t.jsonl', windowOf: async (_: AppSessionId, model: string) => (model === 'claude-opus-5-6[1m]' ? { maxTokens: 550_000, autoCompactThreshold: 517_000 } : null), cost: (...args: unknown[]) => void costs.push(args), reader: { read: async () => said } as unknown as TranscriptFactsReader };
    expect(await observedFactsOf(dispatch, ID, () => {}, source)).toMatchObject({
      launches: ['L1'], complete: true, engineVersion: { value: '2.1.357' }, model: { value: 'claude-opus-5-6[1m]', at: late, launchId: 'transcript' }, outputStyle: { value: 'Explanatory' },
      contextUsage: { value: { percent: 10, totalTokens: 55_000, maxTokens: 550_000, autoCompactThreshold: 517_000 }, at: late },
    });
    expect(costs).toEqual([[ID, 4]]);
    said.context.value.tokens = null; // compacted in the terminal: the host's older sample is of a conversation that is gone
    expect((await observedFactsOf(dispatch, ID, () => {}, source))?.contextUsage).toBeNull();
    // the host down: the transcript's part alone
    expect(await observedFactsOf(async () => ({ ok: false, error: { code: 'host_unavailable', message: 'down' } }) as CommandResult<CommandName>, ID, () => {}, source)).toMatchObject({ launches: [], outputStyle: null, model: { value: 'claude-opus-5-6[1m]' } });
  });
});
