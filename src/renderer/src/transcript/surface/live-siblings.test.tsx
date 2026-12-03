// perf-under-load M5a, review round 1 (board 951): a turn with two blocks still marked live (a thinking or text block the
// engine stopped but did not yet complete, and the one now streaming). A delta to one draws that row and not the other,
// with the mods surface attached, so the streaming row's ask still carries its source as it arrives.
import { act, cleanup, render } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { status } from '../../../../../test/support/builders';
import { fakeClient } from '../../../../../test/support/fake-client';
import { resetSurfaceRegistry } from '../../engine-surface/registry';
import { useSessions } from '../../stores/sessions';
import { useTranscriptStore } from '../../stores/transcript';
import type { Row } from '../model/rows';
import { api, builder } from '../model/test-events';
import { Disclosures, TranscriptProvider } from '../view/context';
import { RowView } from '../view/rows/Row';
import { spyActions, storeWith } from '../view/rows/test-support';

const holder = vi.hoisted(() => ({ client: null as ReturnType<typeof fakeClient>['client'] | null }));
vi.mock('../../ipc/client', () => ({ ipc: { invoke: (...args: Parameters<ReturnType<typeof fakeClient>['client']['invoke']>) => (holder.client!.invoke as unknown as (...a: unknown[]) => unknown)(...args) } }));
let fake: ReturnType<typeof fakeClient>;
beforeEach(() => { resetSurfaceRegistry(); fake = fakeClient(); holder.client = fake.client; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

type Builder = ReturnType<typeof builder>;
const delta = (b: Builder, blockIndex: number, text: string) =>
  b.emit('assistant.block.delta', { apiMessageId: api('m1'), blockIndex, blockType: 'text', textDelta: text, thinkingDelta: null, inputJsonDelta: null, userMessageUuid: null, toolUseId: null, toolName: null });

describe('two live blocks of one turn (perf-under-load M5a, review round 1)', () => {
  it('a delta to one block draws its row alone, and its ask carries the new text', async () => {
    const b = builder();
    b.turn('u1');
    delta(b, 0, 'First block, stopped but not completed.');
    delta(b, 1, 'Second block');
    const store = await storeWith(b.events);
    const id = store.key as AppSessionId;
    useSessions.setState({ engine: new Map([[id, { ...status(id), uiSurface: { clientId: 'maws-main' } }]]) });
    const live = store.rows().filter((row): row is Extract<Row, { kind: 'assistant_text' }> => row.kind === 'assistant_text' && row.live);
    expect(live.map((row) => row.blockIndex)).toEqual([0, 1]);

    const commits = new Map<number, number>();
    const value = { storeKey: store.key, variant: 'session' as const, actions: spyActions(), rewind: null, renderRequest: null, disclosures: new Disclosures(), idPrefix: 't', sessionDirectory: null };
    render(
      <TranscriptProvider value={value}>
        {live.map((row) => (
          <Profiler key={row.id} id={row.id} onRender={() => commits.set(row.blockIndex, (commits.get(row.blockIndex) ?? 0) + 1)}>
            <RowView row={row} />
          </Profiler>
        ))}
      </TranscriptProvider>,
    );
    await act(async () => {});
    commits.clear();

    const more = builder(new Date(b.at).toISOString());
    for (let i = 0; i < 5; i += 1) delta(more, 1, ` and more ${i}`);
    const batch = more.events.map((event, i) => ({ ...event, id: `more-${i}`, seq: b.events.length + i }) as typeof event);
    for (const event of batch) await act(async () => store.push([event]));

    expect(commits.get(0) ?? 0, 'the first block’s row').toBe(0);
    expect(commits.get(1) ?? 0, 'the streaming row').toBeGreaterThanOrEqual(batch.length);
    expect(useTranscriptStore.getState().rows(store.key)).toBe(store.rows()); // the rows did not move with text alone
    // the streaming row's ask, answered, asks again with the text as it is now
    const asks = () => (fake.invoked('session.ui.render') as { component: string; instanceId: string; props: { text?: string } }[]).filter((ask) => ask.component === 'AssistantMessage' && ask.instanceId === live[1]!.id);
    const all = fake.invoked('session.ui.render') as { props: unknown }[];
    for (const sent of all) await act(() => fake.reply('session.ui.render', { tree: { type: 'engine', ref: 0 }, props: sent.props, rewritten: false, hooked: true }));
    expect(asks().at(-1)!.props.text).toBe('Second block and more 0 and more 1 and more 2 and more 3 and more 4');
  });
});
