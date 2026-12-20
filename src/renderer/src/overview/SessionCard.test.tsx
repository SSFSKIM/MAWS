import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sheetItemsOf } from '@shared/attention/sheet-item';
import type { AttentionId, SessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { summaryOf } from '@shared/sheet/read';
import { NEUTRAL_DOOR } from '@shared/sheet/view';
import type { PreloadBridge } from '@shared/ipc/schema';
import { record } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { registerSlot, resetSlots } from '../app/slots';
import { RequestCard } from '../request-card/RequestCard';
import { fixtureRequest, itemFor } from '../request-card/test-requests';
import { SHEET_WORDS } from '../sheet';
import { CLASH, FIXTURE, sheetOf } from '../sheet/test-support/questions';
import { useSessions } from '../stores/sessions';
import { connectSheets, listSheets, resetSheetStore } from '../stores/sheet';
import { useAttention } from '../stores/attention';
import { preloadOf } from '../test-support/preload-of';
import { fillStores, resetShellStores, scenarioFile } from '../test-support/shell-stores';
import { Overview } from './Overview';

vi.mock('../transcript/view/markdown/Markdown', () => ({ Markdown: ({ markdown }: { markdown: string }) => <div>{markdown}</div> }));

let disconnect: (() => void) | undefined;

beforeEach(() => {
  resetSheetStore();
  resetShellStores();
  fillStores({ ...scenarioFile('empty'), sessions: [record('One'), record('Two')] });
});
afterEach(() => {
  cleanup();
  disconnect?.();
  disconnect = undefined;
  resetSlots();
  delete (window as { maws?: PreloadBridge }).maws;
});

it('switching the one detail preserves each connector form until its own request settles', async () => {
  registerSlot('requestCard', RequestCard);
  const event = fixtureRequest('pass2', 'dialogs', 41);
  const one = itemFor(event, at('One'), { id: at('one' as AttentionId) });
  const two = itemFor(event, at('Two'), { id: at('two' as AttentionId) });
  window.maws = preloadOf(fakeClient({ 'attention.request': { event } }));
  const waiting = (item: typeof one, open = true) => useAttention.getState().applyChanged({ appSessionId: item.appSessionId, items: open ? [item] : [] }, TEST_MACHINE);
  waiting(one);
  waiting(two);
  render(<Overview paneIndex={0} />);
  const form = async (name: string) => {
    fireEvent.click(screen.getByRole('button', { name }));
    return screen.findByRole<HTMLInputElement>('textbox', { name: 'Color (required)' });
  };
  fireEvent.change(await form('One'), { target: { value: 'teal' } });
  const second = await form('Two');
  expect(second.value).toBe('');
  fireEvent.change(second, { target: { value: 'red' } });
  expect((await form('One')).value).toBe('teal');
  act(() => waiting(one, false));
  act(() => waiting(one));
  expect((await form('One')).value).toBe('');
  expect((await form('Two')).value).toBe('red');
});

// The continued session has two records. Even the question number collides: only the item’s
// storage session identifies which record's answer to show and where to send it.
it.each([TEST_MACHINE, OTHER_MACHINE])('pins the waiting record through Send, retiring it on reassignment (%s)', async (machine) => {
  const older = sheetOf([FIXTURE]);
  const current = sheetOf([{ ...CLASH, id: FIXTURE.id, handle: FIXTURE.handle }], { session: '5eed0000-0000-4000-8000-0000000000bb' });
  const session = record(addressOf(machine, 'One'), { unread: true, engineSessionId: current.session as SessionId, continuedFrom: [older.session as SessionId] });
  const appSessionId = session.appId;
  useSessions.setState({ records: new Map([[appSessionId, session]]) });
  const items = sheetItemsOf(appSessionId, older).map((item) => ({ ...item, id: addressOf(machine, item.id) }));
  useAttention.getState().applyChanged({ appSessionId, items }, machine);
  const summaries = [current, older].map((model) => summaryOf(model, { appSessionId, live: true, title: null }));
  const fake = fakeClient();
  window.maws = preloadOf(fake);
  disconnect = connectSheets(fake.client);
  const local = machine === TEST_MACHINE;
  await fake.reply('sheet.list', { sessions: local ? summaries : [], door: NEUTRAL_DOOR });
  if (!local) {
    listSheets(machine);
    await fake.reply('sheet.list', { sessions: summaries, door: NEUTRAL_DOOR });
  }

  render(<Overview paneIndex={0} />);
  const read = local ? 'sheet.read' : 'sheet.view';
  expect(fake.invoked(read)).toEqual([local ? { session: older.session } : { session: older.session, page: 0 }]);
  if (local) await act(() => fake.reply('sheet.read', { model: older, door: NEUTRAL_DOOR }));
  else await act(() => fake.reply('sheet.view', { v: 1, session: older.session, exists: true, seq: 1, cut: '1'.repeat(32), page: 0, pages: 1, items: [{ part: 'open', question: FIXTURE }], door: NEUTRAL_DOOR }));
  expect(screen.queryByTestId('card-summary'), 'one copy of the question, in the sheet').toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /q7/ }));
  fireEvent.click(screen.getByRole('radio', { name: 'Replace it' }));
  fireEvent.click(screen.getByRole('button', { name: SHEET_WORDS.send(1) }));
  await waitFor(() => expect(fake.invoked('sheet.put')).toMatchObject([{ session: older.session, lines: [{ id: 'q7', picks: ['Replace it'] }] }]));
  if (!local) expect(fake.machines('sheet.put')).toEqual([OTHER_MACHINE]);

  if (local) {
    // The local receipt stays pinned when the attention feed moves on before the sheet index.
    act(() => useAttention.getState().applyChanged({ appSessionId, items: [] }, machine));
    expect(document.querySelector('[data-sheet-in-place]')?.getAttribute('data-sheet-in-place')).toBe(older.session);
  }
  // Remotely, the sheet index can change before attention. Neither order may select the other record.
  act(() => fake.event('sheet.changed', { session: older.session, summary: null }, machine));
  expect(document.querySelector('[data-sheet-in-place]')).toBeNull();
  expect(fake.invoked(read)).not.toContainEqual(expect.objectContaining({ session: current.session }));
  expect(fake.invoked('attention.request')).toEqual([]);
});
