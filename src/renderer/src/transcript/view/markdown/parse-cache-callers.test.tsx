// perf-under-load M18, review round 1 (board 951): only text a caller knows is finished reaches the parse cache. A streaming
// row's text is never kept, whether MAWS draws it (the native row, live) or an attached renderer draws it: the renderer is
// asked with the row's latest text and answers a Markdown node, which draws in static mode, so a static draw alone must
// not mean "keep it". A finished row is kept where MAWS draws it; MAWS's own drawing is mounted beside an attached
// renderer's too (SurfaceRow keeps the native row in its host), so there the row's own text is kept and the renderer's is not.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { status } from '../../../../../../test/support/builders';
import { fakeClient } from '../../../../../../test/support/fake-client';
import { at } from '../../../../../../test/support/machine';
import { resetSurfaceRegistry } from '../../../engine-surface/registry';
import { useSessions } from '../../../stores/sessions';
import { useTranscriptStore } from '../../../stores/transcript';
import { api, builder } from '../../model/test-events';
import { Disclosures, NO_ACTIONS, TranscriptProvider } from '../context';
import { RowView } from '../rows/Row';
import { parseCacheSize, setParseCache } from './parse-cache';

afterEach(() => {
  cleanup();
  resetSurfaceRegistry();
  setParseCache(true);
});

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));

// A session's transcript drawn as the app draws it, `attached`: an attached renderer answers every AssistantMessage ask
// with a Markdown node of the text it was asked with, as a mod that draws assistant text itself does.
async function drawSession(name: string, events: ReturnType<typeof builder>['events'], attached: boolean) {
  const id = at(name as AppSessionId);
  await useTranscriptStore.getState().attach(id, { subscribe: () => () => {}, snapshot: () => Promise.resolve(events) });
  const fake = fakeClient();
  window.maws = fake.client as unknown as PreloadBridge;
  useSessions.setState({ engine: new Map([[id, { ...status(id), ...(attached ? { uiSurface: { clientId: 'maws-main' } } : {}) }]]) });
  function View() {
    const rows = useTranscriptStore((s) => s.entries[id]!.rows);
    return <TranscriptProvider value={{ storeKey: id, variant: 'session', actions: NO_ACTIONS, rewind: null, renderRequest: null, disclosures: new Disclosures(), idPrefix: name }}>
      {rows.map((row) => <RowView key={row.id} row={row} />)}
    </TranscriptProvider>;
  }
  const view = render(<View />);
  const answered = new Set<number>();
  const answerAsks = async () => {
    const asks = fake.invoked('session.ui.render') as { component: string; props: { text?: string } }[];
    for (let i = 0; i < asks.length; i += 1) {
      if (answered.has(i)) continue;
      answered.add(i);
      const ask = asks[i]!;
      const mine = ask.component === 'AssistantMessage';
      await act(() => fake.reply('session.ui.render', { hooked: mine, rewritten: false, props: ask.props, tree: mine ? { type: 'Markdown', props: { text: `drawn: ${ask.props.text ?? ''}` } } : { type: 'engine', ref: 0 } }));
    }
    return asks;
  };
  await settle();
  return { view, answerAsks };
}

function streaming(text: string) {
  const b = builder();
  b.turn('u');
  b.emit('assistant.block.delta', { apiMessageId: api('m'), blockIndex: 0, blockType: 'text', textDelta: text, thinkingDelta: null, inputJsonDelta: null, userMessageUuid: null });
  return b.events;
}
function finished(text: string) {
  const b = builder();
  b.turn('u');
  b.text('m', 0, text);
  b.end(['u']);
  return b.events;
}

describe('only finished text reaches the parse cache', () => {
  it('a streaming row drawn by MAWS keeps nothing', async () => {
    const { view } = await drawSession('native-live', streaming('Streaming **now**, a list:\n\n- one'), false);
    expect(view.container.textContent).toContain('Streaming');
    expect(parseCacheSize().entries).toBe(0);
  });

  it('a streaming row an attached renderer draws keeps nothing, though its Markdown node draws in static mode', async () => {
    const { view, answerAsks } = await drawSession('attached-live', streaming('Streaming **now**, a list:\n\n- one'), true);
    const asks = await answerAsks();
    await settle();
    expect(asks.some((ask) => ask.component === 'AssistantMessage')).toBe(true); // the renderer was asked, with the live text
    expect(view.container.querySelector('[data-surface="markdown"]')?.textContent).toContain('drawn: Streaming now');
    expect(parseCacheSize().entries).toBe(0);
  });

  it('a finished row drawn by MAWS is kept; beside an attached renderer only MAWS’s own drawing of it is', async () => {
    await drawSession('native-done', finished('Finished **now**.'), false);
    expect(parseCacheSize().entries).toBe(1);
    cleanup();
    setParseCache(true);
    const { view, answerAsks } = await drawSession('attached-done', finished('Finished **too**.'), true);
    await answerAsks();
    await settle();
    expect(view.container.querySelector('[data-surface="markdown"]')?.textContent).toContain('drawn: Finished too');
    expect(parseCacheSize().entries).toBe(1); // the row's own text in MAWS's drawing; the renderer's `drawn: …` is not kept
  });
});
