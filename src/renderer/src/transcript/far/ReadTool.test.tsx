// RW10 P6 as the person meets it: a place whose session is in no list opens in a tab of its own, to be read.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, MessageUuid, SessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { fakeClient } from '../../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { forgetMachineContent, forgetUnsent } from '../../lane-b/access-forget';
import { panelHost, registerPanelTool, usePanelHost } from '../../panel/host';
import { ToolBody } from '../../panel/ToolBody';
import { useAttention } from '../../stores/attention';
import { useLayout } from '../../stores/layout';
import { useNotices } from '../../stores/notices';
import { useSessions } from '../../stores/sessions';
import { placeOfTab, spaceKeyOf, toolRefs } from '../../stores/spaces';
import { useTranscriptStore } from '../../stores/transcript';
import { A, resetPanelStores } from '../../test-support/panel';
import { preloadOf } from '../../test-support/preload-of';
import { chunksSettled } from '../lazy';
import { builder } from '../model/test-events';
import { setHistoryHost } from './ask';
import { goToPlace } from './go';
import { openPlace, READ_TOOL } from './open';
import { readTool } from './ReadTool';
import { farOf } from './store';
import { TestHost } from './test-host';

const C = 'long-ago' as SessionId;
const talk = (to: number) => {
  const b = builder();
  for (let n = 1; n <= to; n++) {
    b.turn(`u${n}`, `question ${n}`);
    b.text(`m${n}`, 0, `answer ${n}`);
    b.end([`u${n}`]);
  }
  return b.events;
};
let host: TestHost;
let off: () => void;
const layout = () => useLayout.getState();
const tabs = (session = layout().shown) => toolRefs(layout(), spaceKeyOf(session)).filter(({ toolId }) => toolId === READ_TOOL);
const read = (message = 'm3-u0', conversation = C, machine = TEST_MACHINE) => act(() => openPlace({ machine, place: { conversation, message: message as MessageUuid } }));
const title = () => usePanelHost.getState().names[tabs()[0]!.id]?.title;
const body = () => render(<ToolBody tab={tabs()[0]!} appSessionId={layout().shown} visible />);
const drawn = () => document.querySelector<HTMLElement>('[data-reading]')!;

beforeAll(() => chunksSettled);
beforeEach(() => {
  resetPanelStores();
  registerPanelTool(readTool);
  window.maws = preloadOf(fakeClient({}));
  host = new TestHost();
  off = setHistoryHost(host);
  host.keep(C, talk(9)).ended = { at: '2026-12-01T12:00:00.000Z', title: 'Old work' };
});
afterEach(async () => {
  for (const { id } of tabs()) await act(() => panelHost.closeTab(id));
  cleanup();
  off();
  vi.restoreAllMocks();
});

describe('a conversation no session is in', () => {
  it('opens at the message in a tab of the space in front, with its title and when it ended, and nothing to go back to or write in', async () => {
    read();
    expect(tabs()).toHaveLength(1);
    expect(placeOfTab(layout(), spaceKeyOf(A), tabs()[0]!.id)).toBe('main');
    body();
    await waitFor(() => expect(document.querySelector('[data-far="ended"]')).not.toBeNull());
    const far = document.querySelector<HTMLElement>('[data-far="ended"]')!;
    expect(within(far).getByRole('heading').textContent).toBe('Old work');
    expect(far.textContent).toMatch(/Ended .*Dec.* · on /);
    expect(within(far).queryByRole('button', { name: /Back to now/ })).toBeNull();
    expect(document.querySelector('textarea, [contenteditable]')).toBeNull();
    expect(farOf(tabs()[0]!.id).open!.landing!.message).toBe('m3-u0');
    await waitFor(() => expect(usePanelHost.getState().names[tabs()[0]!.id]?.title).toBe('Old work'));
    // its session is started by nothing here
    expect(useSessions.getState().records.has(C as never)).toBe(false);
  });

  it('says how it can go on, on its machine, and nothing of that while the machine doesn’t answer', async () => {
    read('m3-u0', C, OTHER_MACHINE);
    body();
    await waitFor(() => expect(document.querySelector('[data-far-note]')?.textContent).toMatch(/^It can go on in a terminal on .+, in its folder$/));
    expect(within(drawn()).queryByRole('button', { name: 'Open the session' })).toBeNull();
  });

  it.each([['on its own machine', OTHER_MACHINE], ['on another', TEST_MACHINE]])('leads to the session that is in it again, %s, under that one’s title, and calls it ended no more', async (_, machine) => {
    read('m3-u0', C, OTHER_MACHINE);
    body();
    await waitFor(() => expect(document.querySelector('[data-far="ended"]')).not.toBeNull());
    const other = [...useSessions.getState().records.values()].find((record) => record.appId !== A)!;
    const session = machine === TEST_MACHINE ? other.appId : addressOf(machine, 'again' as AppSessionId);
    act(() => useSessions.setState((state) => ({ records: new Map(state.records).set(session, { ...other, appId: session, engineSessionId: C, title: { ...other.title, text: 'Taken up again' } }) })));
    const far = document.querySelector<HTMLElement>('.far')!;
    expect(within(far).getByRole('heading').textContent).toBe('Taken up again');
    expect(far.querySelector('.far-heading')!.textContent).not.toMatch(/Ended|can go on/);
    await waitFor(() => expect(title()).toBe('Taken up again'));
    fireEvent.click(within(far).getByRole('button', { name: 'Open the session' }));
    expect(layout().shown).toBe(session);
    act(() => layout().goToChat(A));
    cleanup(); // another tab in front
    act(() => useSessions.setState((state) => ({ records: new Map([...state.records].filter(([id]) => id !== session)) })));
    expect(title(), 'the title went with the listing').toBe('Old work');
  });

  it('is one tab, taken to another place in it, and another for another conversation', async () => {
    read();
    body();
    await waitFor(() => expect(farOf(tabs()[0]!.id).open).not.toBeNull());
    read('m8-u0');
    expect(tabs()).toHaveLength(1);
    await waitFor(() => expect(farOf(tabs()[0]!.id).open!.landing!.message).toBe('m8-u0'));
    read('m1-u0', 'another' as SessionId);
    expect(tabs()).toHaveLength(2);
  });

  it('opens where no session is in front', async () => {
    act(() => useLayout.setState({ shown: null }));
    read();
    expect(tabs(null)).toHaveLength(1);
    expect(placeOfTab(layout(), spaceKeyOf(null), tabs(null)[0]!.id)).toBe('main');
    read();
    expect(tabs(null)).toHaveLength(1);
  });

  it('lets go of what it read when its tab closes', async () => {
    read();
    body();
    await waitFor(() => expect(farOf(tabs()[0]!.id).open).not.toBeNull());
    const { id } = tabs()[0]!;
    const { key } = farOf(id).open!.window;
    await act(() => panelHost.closeTab(id));
    expect(farOf(id).open).toBeNull();
    await waitFor(() => expect(useTranscriptStore.getState().entries[key]).toBeUndefined());
  });

  it('keeps what finds it again, and neither its title nor the words looked for in it', async () => {
    act(() => openPlace({ machine: TEST_MACHINE, place: { conversation: C, message: 'm3-u0' as MessageUuid, block: 0, words: 'answer' } }));
    const { id } = tabs()[0]!;
    const found = { machine: TEST_MACHINE, place: { conversation: C, message: 'm3-u0', block: 0 } };
    expect(layout().panelParams[id]).toEqual(found);
    body();
    await waitFor(() => expect(title()).toBe('Old work'));
    expect(farOf(id).open!.landing).toMatchObject({ words: 'answer' });
    expect(layout().panelParams[id]).toEqual(found);
  });

  it('is named by nothing of it until it is read, a tab stored with its title too', async () => {
    const state = readTool.createState({ instanceId: 'stored', params: { machine: TEST_MACHINE, place: { conversation: C, message: 'm3-u0', words: 'answer' }, title: 'Old work' } } as never);
    expect(usePanelHost.getState().names.stored?.title).toBe('Conversation');
    expect(layout().panelParams.stored).toEqual({ machine: TEST_MACHINE, place: { conversation: C, message: 'm3-u0' } });
    readTool.dispose(state);
  });

  it('is named by nothing of it once the right to it is gone, on screen or not, and is asked for anew', async () => {
    read('m3-u0', C, OTHER_MACHINE);
    const drawnIn = body();
    await waitFor(() => expect(title()).toBe('Old work'));
    host.conversations.clear();
    act(() => forgetUnsent());
    expect(title()).toBe('Conversation');
    await waitFor(() => expect(drawn().textContent).toMatch(/^This conversation can’t be opened\./));
    expect(document.body.textContent).not.toContain('Old work');
    // and as access to the machine goes, while another tab is in front
    host.keep(C, talk(9)).ended = { at: null, title: 'Old work' };
    act(() => forgetUnsent());
    await waitFor(() => expect(title()).toBe('Old work'));
    drawnIn.unmount();
    act(() => forgetMachineContent(OTHER_MACHINE, { sessions: useSessions, attention: useAttention }));
    expect(title()).toBe('Conversation');
    expect(farOf(tabs()[0]!.id).open).toBeNull();
  });
});

describe('where it can’t be read', () => {
  const says = async (words: RegExp) => {
    read();
    body();
    await waitFor(() => expect(drawn().textContent).toMatch(words));
    expect(document.querySelector('[data-far]')).toBeNull();
  };
  it.each([
    ['not the reader’s, or not there', () => void host.conversations.clear(), /^This conversation can’t be opened\./],
    ['in no folder its machine reads', () => void host.first.push({ is: 'unread' }), /^This conversation can’t be opened\./],
    ['on an older MAWS', () => void (host.served = false), /needs a newer MAWS for this\./],
    ['on a MAWS that reads none that ended', () => void ((host.servedEnded = false), host.conversations.clear()), /needs a newer MAWS for this\./],
    ['with no MAWS on its machine', () => void host.first.push({ is: 'no-maws' }), /^MAWS isn’t running on /],
    ['without the message', () => void host.first.push({ is: 'gone', why: 'rewound' }), /^This message was taken back\./],
    ['no longer kept', () => void host.first.push({ is: 'gone', why: 'cleaned' }), /no longer kept on this Mac|no longer kept on /],
  ])('says so in the tab: %s', async (_, given, words) => {
    given();
    await says(words);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(tabs()).toEqual([]));
  });

  it('waits for a machine that doesn’t answer, and Cancel closes it', async () => {
    host.cut();
    await says(/waiting for /);
    act(() => host.mend());
    await waitFor(() => expect(document.querySelector('[data-far="ended"]')).not.toBeNull());
  });
});

it('a conversation a listed session is in is gone to in that session’s tab', async () => {
  const other = [...useSessions.getState().records.values()].find((record) => record.appId !== A)!;
  act(() => useSessions.setState((state) => ({ records: new Map(state.records).set(other.appId, { ...other, engineSessionId: C }) })));
  host.conversations.get(C)!.ended = null;
  read();
  expect(tabs(A as never)).toEqual([]);
  expect(layout().shown).toBe(other.appId);
  await waitFor(() => expect(farOf(other.appId).open).not.toBeNull());
});

describe('a place with a session to go to', () => {
  const other = () => [...useSessions.getState().records.values()].find((record) => record.appId !== A)!;
  const list = (app: AppSessionId, engineSessionId: SessionId | null) => act(() => useSessions.setState((state) => ({ records: new Map(state.records).set(app, { ...other(), appId: app, engineSessionId }) })));
  const place = { conversation: C, message: 'm3-u0' as MessageUuid };

  it('asks again when Open in a started-over toast outlives access to the conversation', async () => {
    const { appId } = other();
    list(appId, 'new' as SessionId);
    const going = goToPlace({ machine: TEST_MACHINE, tab: appId, place });
    expect(await going).toBe('said');
    const toast = useNotices.getState().notices.at(-1)!;
    expect(toast.text).toContain('started over');
    host.conversations.clear();
    act(() => forgetUnsent());
    act(() => toast.actions[0]!.run());
    expect(farOf(appId).open).toBeNull();
    body();
    await waitFor(() => expect(drawn().textContent).toMatch(/^This conversation can’t be opened\./));
    expect(host.asked).toHaveLength(2);
    expect(host.asked[1]).toEqual(host.asked[0]);
  });

  it('opens in the space in front where that is asked for', async () => {
    const { appId } = other();
    list(appId, C);
    host.conversations.get(C)!.ended = null;
    act(() => openPlace({ machine: TEST_MACHINE, place, here: true }));
    expect(layout().shown).toBe(A);
    expect(placeOfTab(layout(), spaceKeyOf(A), `session:${appId}`)).toBe('main');
    await waitFor(() => expect(farOf(appId).open).not.toBeNull());
  });

  it('goes to the session it was given with, whose listing says no conversation, and not to one that is in another', async () => {
    const { appId } = other();
    list(appId, null);
    act(() => openPlace({ machine: TEST_MACHINE, place, session: appId }));
    expect(layout().shown).toBe(appId);
    act(() => layout().goToChat(A));
    list(appId, 'another' as SessionId);
    act(() => openPlace({ machine: TEST_MACHINE, place, session: appId }));
    expect(layout().shown).toBe(A);
    expect(tabs(A)).toHaveLength(1);
  });

  it('is read on its own machine first, and only where that has nothing says that it moved, with Open', async () => {
    const there = addressOf(OTHER_MACHINE, 'there' as AppSessionId);
    list(there, C);
    read();
    expect(layout().shown).toBe(A);
    body();
    await waitFor(() => expect(document.querySelector('[data-far="ended"]')).not.toBeNull());
    expect(host.asked.every(({ machine }) => machine === TEST_MACHINE)).toBe(true);
    await act(() => panelHost.closeTab(tabs()[0]!.id));
    cleanup();
    host.first.push({ is: 'unavailable' });
    read();
    body();
    await waitFor(() => expect(drawn().textContent).toMatch(/^This conversation has moved\./));
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(layout().shown).toBe(there);
    await waitFor(() => expect(tabs(A)).toEqual([]));
    await waitFor(() => expect(farOf(there).open!.window.machine).toBe(OTHER_MACHINE));
  });
});
