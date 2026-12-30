// RW10 G10, P4: the side threads of a chat on another machine, in this window: which the Side pane lists, that it draws one
// with no record yet (drawing it is what has main follow it), and what it tells main it draws.
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Anchor } from '@shared/anchor/anchor';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { PreloadBridge } from '@shared/ipc/schema';
import { addressOf } from '@shared/machine/address';
import { record, remoteRow, status } from '../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE } from '../../../../test/support/machine';
import type { PanelToolContext } from '../panel/tool';
import { panelHost } from '../panel/host';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore } from '../stores/transcript';
import { resetPanelStores } from '../test-support/panel';
import { promoteSide } from './actions';
import { hideCardThread, showCardThread } from './card/store';
import { registerSidePane } from './register';
import { followShownThreads } from './shown-threads';
import { sideTool } from './SideTool';
import { setSideView, sideChildrenShown, sidePaneOf, useSidePane } from './store';

const there = (id: string) => addressOf(OTHER_MACHINE, id as AppSessionId);
const [CHAT, ONE, TWO, GONE] = [there('chat'), there('one'), there('two'), there('gone')];
const ANCHOR: Anchor = { kind: 'file-line', locator: '/there/x.ts#L42', label: 'x.ts:42', path: '/there/x.ts', line: 42 };
const thread = (id: AppSessionId): SessionRecord => ({ ...record(id), createdAt: '2026-12-30T10:00:00.000Z', lineage: { kind: 'side-thread', parentAppSessionId: CHAT, parentEngineSessionId: null, anchor: ANCHOR, openedBy: 'comment' } });
const row = (child: AppSessionId, minute: number, label: string | null) => ({ id: `side:${child}`, turnId: null, at: `2026-12-30T10:0${minute}:00.000Z`, kind: 'side_thread', childAppSessionId: child, label, anchorKind: null, openedBy: label === null ? 'btw' : 'comment', state: 'opened', text: null, turns: 0 });

let fake: FakeClient;
beforeEach(() => {
  resetPanelStores();
  useSidePane.setState({ panes: new Map() });
  registerSidePane();
  fake = fakeClient();
  window.maws = fake.client as unknown as PreloadBridge;
  useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: '2026-12-30T10:00:00.000Z', generation: 1, capabilities: ['rl2.side-threads'], owner: true }]);
  useSessions.setState({ records: new Map([[CHAT, record(CHAT)]]), engine: new Map([[CHAT, status(CHAT)]]), listed: new Map([CHAT, ONE, TWO].map((id) => [id, { ...remoteRow(OTHER_MACHINE, id.split('/').at(-1)!), appId: id }])), listedMachines: new Set([OTHER_MACHINE]) });
});
afterEach(() => {
  cleanup();
  useTranscriptStore.setState({ entries: {} });
  useSessions.setState({ records: new Map(), listed: new Map(), listedMachines: new Set() });
});

function mount(visible = true) {
  const Body = sideTool.render;
  const ctx = (shown: boolean): PanelToolContext => ({ appSessionId: CHAT, session: record(CHAT), status: null, pinned: false, visible: shown, focusRequest: 0, setTitle: () => {}, close: () => {}, openTool: panelHost.addTool, editorHost: { surface: 'panel', tabId: 'side:test' } });
  const view = render(<Body state={{ appSessionId: CHAT }} ctx={ctx(visible)} />);
  return { ...view, hide: () => view.rerender(<Body state={{ appSessionId: CHAT }} ctx={ctx(false)} />) };
}
const chips = () => [...document.querySelectorAll('[data-side-chip]')].map((chip) => [chip.getAttribute('data-side-chip'), chip.textContent, chip.getAttribute('aria-current')]);
const told = () => fake.invoked('remote.showing').map((input) => (input as { threads: string[] }).threads);

describe('the Side pane of a chat on another machine', () => {
  it('lists the threads the chat opened, before any is held here, and draws the newest, held from then on', () => {
    act(() => useTranscriptStore.setState({ entries: { [CHAT]: { rows: [row(ONE, 1, 'x.ts:42'), row(TWO, 2, null), row(GONE, 3, 'y.ts:1')] } } as never }));
    mount();
    expect(chips()).toEqual([[TWO, 'Side question', 'true'], [ONE, 'x.ts:42', null]]); // GONE is listed by its machine no more
    expect(sideChildrenShown()).toEqual(new Map([[CHAT, TWO]]));
  });

  it('draws one just opened, that nothing lists yet, and names it once its record is here', () => {
    act(() => setSideView(CHAT, { kind: 'thread', childAppSessionId: there('new') }));
    mount();
    expect(chips()).toEqual([[there('new'), 'Side thread', 'true']]);
    expect(sideChildrenShown()).toEqual(new Map([[CHAT, there('new')]]));
    act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(there('new'), thread(there('new'))) })));
    expect(screen.getByRole('button', { name: 'Open x.ts:42' })).toBeTruthy();
  });

  it('lets go of one deleted there: the pane turns to the next', () => {
    act(() => useTranscriptStore.setState({ entries: { [CHAT]: { rows: [row(ONE, 1, 'x.ts:42'), row(TWO, 2, null)] } } as never }));
    act(() => setSideView(CHAT, { kind: 'thread', childAppSessionId: TWO }));
    mount();
    expect(sideChildrenShown()).toEqual(new Map([[CHAT, TWO]]));
    act(() => useSessions.setState((s) => ({ listed: new Map([...s.listed].filter(([id]) => id !== TWO)) })));
    expect(chips()).toEqual([[ONE, 'x.ts:42', 'true']]);
    expect(sideChildrenShown()).toEqual(new Map([[CHAT, ONE]]));
  });
});

describe('what the window tells main it draws', () => {
  it('is the pane’s thread while it is drawn, the next one once it turns, and none once it is off screen or closed', () => {
    const off = followShownThreads(fake.client);
    act(() => setSideView(CHAT, { kind: 'thread', childAppSessionId: ONE }));
    const pane = mount();
    expect(told()).toEqual([[], [ONE]]); // the first says none: what a page before this one said is over
    act(() => setSideView(CHAT, { kind: 'thread', childAppSessionId: TWO }));
    expect(told().at(-1)).toEqual([TWO]);
    expect(told().flat().filter((id) => id === ONE)).toHaveLength(1);
    pane.hide();
    expect(told().at(-1)).toEqual([]);
    off();
  });

  it('is a comment card’s thread too, and never one of this Mac’s', () => {
    const off = followShownThreads(fake.client);
    act(() => showCardThread(CHAT, ONE));
    expect(told()).toEqual([[], [ONE]]);
    act(() => hideCardThread(ONE));
    act(() => showCardThread(at('here' as AppSessionId), at('here-thread' as AppSessionId)));
    expect(told()).toEqual([[], [ONE], []]);
    act(() => showCardThread(CHAT, TWO));
    off();
    expect(told().at(-1)).toEqual([]);
    act(() => hideCardThread(TWO));
  });
});

describe('Continue as thread, on another machine', () => {
  const answered = { id: 'op-1', question: 'Word?', state: 'answered', response: 'ZEBRA', synthetic: false, error: null, askedAt: '2026-12-30T10:00:00.000Z', answeredAt: '2026-12-30T10:00:01.000Z' } as const;
  beforeEach(() => useSidePane.setState({ panes: new Map([[CHAT, { view: null, shownChild: null, inlineQuestions: false, exchanges: [answered] }]]) }));

  it('turns the pane to the thread by its address there', async () => {
    const promoting = promoteSide(CHAT, null);
    await fake.reply('side.thread.open', { status: 'starting', appSessionId: 'one' });
    expect(await promoting).toEqual({ ok: true });
    expect(sidePaneOf(useSidePane.getState(), CHAT).view).toEqual({ kind: 'thread', childAppSessionId: ONE });
  });

  it('says in words why none opened, and docks nothing of that machine’s setup here', async () => {
    const promoting = promoteSide(CHAT, null);
    await fake.reply('side.thread.open', { status: 'missing_directory', appSessionId: 'one', directory: '/there' });
    expect(await promoting).toEqual({ ok: false, error: expect.stringMatching(/^Not opened: /) });
    expect(sidePaneOf(useSidePane.getState(), CHAT).view).toBeNull();
  });
});
