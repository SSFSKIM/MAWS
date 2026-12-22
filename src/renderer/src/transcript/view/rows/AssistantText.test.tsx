import type { AppSessionId } from '@shared/graph/ids';
import type { PreloadBridge } from '@shared/ipc/schema';
import { fakeClient } from '../../../../../../test/support/fake-client';
import { at } from '../../../../../../test/support/machine';
import { status } from '../../../../../../test/support/builders';
import { resetSurfaceRegistry } from '../../../engine-surface/registry';
import { useSessions } from '../../../stores/sessions';
import { useTranscriptStore } from '../../../stores/transcript';
import { AnswerActionsStore, Disclosures, NO_ACTIONS, TranscriptProvider } from '../context';
import { RowView } from './Row';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { rowId } from '../../model/keys';
import type { Row } from '../../model/rows';
import { api, builder, uuid } from '../../model/test-events';
import { renderRow, rowOf, storeWith } from './test-support';
import { setDocumentHidden } from '../../../test-support/document-hidden'; // perf-under-load M7

afterEach(() => { cleanup(); resetSurfaceRegistry(); });

const caret = (container: HTMLElement) => container.querySelector('[style*="--streamdown-caret"]') !== null;

function streaming() {
  const b = builder();
  b.turn('u1');
  const delta = (text: string) =>
    b.emit('assistant.block.delta', { apiMessageId: api('m1'), blockIndex: 0, blockType: 'text', textDelta: text, thinkingDelta: null, inputJsonDelta: null, userMessageUuid: null });
  return { b, delta };
}

describe('assistant text row', () => {
  it.each(['light', 'dark'])('renders commentary at the answer’s contrast and type scale in %s', async (theme) => {
    const style = document.createElement('style');
    style.textContent = readFileSync(resolve(__dirname, '../../../styles/tokens.css'), 'utf8') + readFileSync(resolve(__dirname, '../transcript.css'), 'utf8');
    document.head.append(style);
    const previousTheme = document.documentElement.dataset.theme;
    document.documentElement.dataset.theme = theme;
    try {
      const b = builder();
      b.turn('u1');
      b.text('m1', 0, 'The edits are ready; running the suite.');
      const store = await storeWith(b.events);
      const row = rowOf(store.rows(), 'assistant_text');
      const view = renderRow({ ...row, phase: 'answer' }, { storeKey: store.key });
      const typography = () => {
        const css = getComputedStyle(view.container.querySelector('p')!);
        return { color: css.color, size: css.fontSize, weight: css.fontWeight, lineHeight: css.lineHeight };
      };
      const answer = typography();
      expect(answer.color).not.toBe('');
      view.rerenderRow({ ...row, phase: 'commentary' });
      expect(typography()).toEqual(answer);
    } finally {
      style.remove();
      if (previousTheme === undefined) delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = previousTheme;
    }
  });

  // perf-under-load M7, review round 1 (board 951): a hidden window draws none of the stream; shown again, all of it at once
  it('holds the streamed text while the window is hidden, and draws what arrived meanwhile when it shows again', async () => {
    const { b, delta } = streaming();
    delta('Hello');
    const store = await storeWith(b.events);
    const view = renderRow(rowOf(store.rows(), 'assistant_text'), { storeKey: store.key });
    act(() => setDocumentHidden(true));
    try {
      act(() => store.push([delta(' world')]));
      act(() => store.push([delta(', again')]));
      expect(view.container.textContent, 'nothing drawn while hidden').not.toContain('world');
    } finally {
      act(() => setDocumentHidden(false));
    }
    expect(view.container.textContent).toContain('Hello world, again');
  });

  it('streams from the live buffer with a caret, then renders the completed block without one under the same key', async () => {
    const { b, delta } = streaming();
    delta('Hello');
    const store = await storeWith(b.events);
    const live = rowOf(store.rows(), 'assistant_text');
    expect(live.id).toBe(rowId.text(api('m1'), 0));
    expect(live.live).toBe(true);
    const view = renderRow(live, { storeKey: store.key });
    expect(view.container.textContent).toContain('Hello');
    expect(caret(view.container)).toBe(true);

    act(() => store.push([delta(' world')]));
    expect(view.container.textContent).toContain('Hello world'); // the buffer, not a re-derived row
    expect(rowOf(store.rows(), 'assistant_text')).toBe(live);

    b.text('m1', 0, 'Hello world, done.');
    act(() => store.push([b.events.at(-1)!]));
    const done = rowOf(store.rows(), 'assistant_text');
    expect(done.id).toBe(live.id); // the virtualiser's key (getItemKey is the row id) survives completion
    expect(done.live).toBe(false);
    expect(done.messageUuid).toBe(uuid('m1-u0'));
    view.rerenderRow(done);
    expect(view.container.textContent).toContain('Hello world, done.');
    expect(caret(view.container)).toBe(false);
  });

  describe.each([true, false])('hostile markdown (live: %s)', (live) => {
    it('leaves no script, no img from raw HTML and no javascript: href', async () => {
      const hostile = 'Hi <script>alert(1)</script> <img src="x" onerror="alert(2)"> [go](javascript:alert(3))';
      const { b, delta } = streaming();
      if (live) delta(hostile);
      else b.text('m1', 0, hostile);
      const store = await storeWith(b.events);
      const row = rowOf(store.rows(), 'assistant_text');
      expect(row.live).toBe(live);
      const { container } = renderRow(row, { storeKey: store.key });
      expect(container.querySelector('script')).toBeNull();
      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelector('[onerror]')).toBeNull();
      expect([...container.querySelectorAll('[href]')].some((a) => /^javascript:/i.test(a.getAttribute('href') ?? ''))).toBe(false);
      expect(container.textContent).toContain('go');
      expect(container.textContent).toContain('<img src="x" onerror="alert(2)">'); // shown as written, never parsed (W1)
    });
  });
});

it('keeps extension presentation when it rewrites the native text to empty', async () => {
  const b = builder(); b.turn('u'); b.text('answer', 0, 'Visible answer.'); b.end(['u']);
  // P5 O6 M2: the session's store key is its id, an address on the page (`storeWith` keys bare ids, which the client refuses to send)
  const id = at('surface-1' as AppSessionId);
  await useTranscriptStore.getState().attach(id, { subscribe: () => () => {}, snapshot: () => Promise.resolve(b.events) });
  const fake = fakeClient(); window.maws = fake.client as unknown as PreloadBridge;
  useSessions.setState({ engine: new Map([[id, { ...status(id), uiSurface: { clientId: 'maws-main' } }]]) });
  function View() {
    const rows = useTranscriptStore((s) => s.entries[id].rows);
    return <TranscriptProvider value={{ storeKey: id, variant: 'session', actions: NO_ACTIONS, rewind: null, renderRequest: null, disclosures: new Disclosures(), idPrefix: 'd1' }}>
      {rows.map((row) => <RowView key={row.id} row={row} />)}
    </TranscriptProvider>;
  }
  const view = render(<View />);
  const asks = fake.invoked('session.ui.render') as { component: string; props: { text?: string } }[];
  expect(asks.filter((ask) => ask.component === 'AssistantMessage').map((ask) => ask.props.text)).toEqual(['Visible answer.']);
  for (const ask of asks) await act(() => fake.reply('session.ui.render', {
    hooked: ask.component === 'AssistantMessage', rewritten: ask.component === 'AssistantMessage', props: ask.component === 'AssistantMessage' ? { ...ask.props, text: '' } : ask.props,
    tree: ask.component === 'AssistantMessage' ? { type: 'Box', children: [{ type: 'Text', children: ['Extension supplied presentation'] }, { type: 'engine', ref: 0 }] } : { type: 'engine', ref: 0 },
  }));
  expect([...view.container.querySelectorAll('[data-kind="assistant_text"]')].map((frame) => frame.textContent)).toEqual(['Extension supplied presentation']);
  expect(view.container.querySelectorAll('.transcript-commentary, .transcript-answer')).toHaveLength(0);
});

// Mod client repair, U4: transcript.css gives the room by the row's own child, right before the answer's actions.
it('says at the row’s own mount where a mod’s line ends it, and nothing where no mod drew or MAWS’s drawing is last', async () => {
  const b = builder();
  b.turn('u1', '/cost');
  b.emit('user.message', { messageUuid: uuid('o1'), content: '<local-command-stdout>Total cost: $0.01</local-command-stdout>', isReplay: false, isSynthetic: false, origin: 'local-command', bash: null });
  b.end(['u1']);
  b.turn('u2', 'Go on'); b.text('a1', 0, 'Marked.'); b.end(['u2']);
  b.turn('u3', 'And now'); b.text('a2', 0, 'Left alone.'); b.end(['u3']);
  const store = await storeWith(b.events);
  const native = { type: 'engine', ref: 0 };
  const marked = { type: 'Box', props: { flexDirection: 'column' }, children: [native, { type: 'Text', children: ['mark'] }] };
  const fake = fakeClient({ 'session.ui.render': (ask: { component: string; props: { text?: string } }) => ({ hooked: true, rewritten: false, props: ask.props, tree: ask.props.text === 'Left alone.' || ask.props.text === 'Go on' ? native : marked }) });
  window.maws = fake.client as unknown as PreloadBridge;
  useSessions.setState({ engine: new Map([[store.key as AppSessionId, { ...status(store.key as AppSessionId), uiSurface: { clientId: 'maws-main' } }]]) });
  const drawn = async (find: (row: Row) => boolean) => {
    const row = store.rows().find(find)!;
    const answerActions = new AnswerActionsStore();
    if (row.kind === 'assistant_text') answerActions.publish(new Map([[row.id, { turnId: row.turnId!, rewindTo: null, fork: true }]]));
    const { container } = renderRow(row, { storeKey: store.key, answerActions });
    await act(async () => {});
    const frame = container.querySelector('.transcript-row')!;
    const mount = frame.querySelector(':scope > [data-mod-foot]');
    const seen = { foot: mount !== null, head: frame.querySelector('[data-mod-head]') !== null, actionsNext: mount?.nextElementSibling?.className ?? null };
    cleanup();
    return seen;
  };
  expect(await drawn((row) => row.kind === 'user' && row.text === '/cost')).toEqual({ foot: true, head: false, actionsNext: null });
  expect(await drawn((row) => row.kind === 'local_command')).toEqual({ foot: true, head: false, actionsNext: null });
  expect(await drawn((row) => row.kind === 'assistant_text' && row.markdown === 'Marked.')).toEqual({ foot: true, head: false, actionsNext: 'transcript-answer-actions' });
  expect(await drawn((row) => row.kind === 'assistant_text' && row.markdown === 'Left alone.')).toEqual({ foot: false, head: false, actionsNext: null });
  expect(await drawn((row) => row.kind === 'user' && row.text === 'Go on')).toEqual({ foot: false, head: false, actionsNext: null });
});
