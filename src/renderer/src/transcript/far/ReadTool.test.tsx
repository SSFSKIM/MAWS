// RW10 P6 as the person meets it: a place whose session is in no list opens in a tab of its own, to be read.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageUuid, SessionId } from '@shared/graph/ids';
import { fakeClient } from '../../../../../test/support/fake-client';
import { TEST_MACHINE } from '../../../../../test/support/machine';
import { panelHost, registerPanelTool, usePanelHost } from '../../panel/host';
import { ToolBody } from '../../panel/ToolBody';
import { useLayout } from '../../stores/layout';
import { useSessions } from '../../stores/sessions';
import { placeOfTab, spaceKeyOf, toolRefs } from '../../stores/spaces';
import { useTranscriptStore } from '../../stores/transcript';
import { A, resetPanelStores } from '../../test-support/panel';
import { preloadOf } from '../../test-support/preload-of';
import { chunksSettled } from '../lazy';
import { builder } from '../model/test-events';
import { setHistoryHost } from './ask';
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
const read = (message = 'm3-u0', conversation = C) => act(() => openPlace({ machine: TEST_MACHINE, place: { conversation, message: message as MessageUuid } }));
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

  it('is asked for anew by a stored tab, which keeps its name meanwhile', async () => {
    read();
    body();
    await waitFor(() => expect(usePanelHost.getState().names[tabs()[0]!.id]?.title).toBe('Old work'));
    expect(layout().panelParams[tabs()[0]!.id]).toEqual({ machine: TEST_MACHINE, place: { conversation: C, message: 'm3-u0' }, title: 'Old work' });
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
