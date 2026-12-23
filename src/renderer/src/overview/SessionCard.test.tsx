import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sheetItemsOf } from '@shared/attention/sheet-item';
import type { AppSessionId, AttentionId, SessionId } from '@shared/graph/ids';
import { addressOf, bareOf } from '@shared/machine/address';
import type { SheetLine } from '@shared/sheet/model';
import { summaryOf } from '@shared/sheet/read';
import { NEUTRAL_DOOR } from '@shared/sheet/view';
import type { PreloadBridge } from '@shared/ipc/schema';
import { digest, record } from '../../../../test/support/builders';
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
import { ipc } from '../ipc/client';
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

// A held sheet answer belongs to its own record, never to whatever request is actionable: an unrelated request arriving in
// the same session, and the person reselecting the session to answer it, leave the queued answer and its Take back in
// view. The request keeps the article and its keys; the receipt is drawn outside them, so a key pressed in it answers
// nothing of the request.
it('keeps a held sheet answer and its Take back beside an unrelated request, before and after reselecting it', async () => {
  registerSlot('requestCard', RequestCard);
  const id = at('One' as AppSessionId);
  const question = fixtureRequest('pass1', 'question-roundtrip', 137);
  const ask = itemFor(question, id, { id: at('ask' as AttentionId) });
  let model = sheetOf([FIXTURE]);
  const summary = (queued: boolean) => ({ session: model.session, appSessionId: bareOf(id), title: null, live: false, seq: 1, open: queued ? 0 : 1, queued: queued ? 1 : 0, pending: 0, hidden: 0, oldestAskedAt: null, unreadable: false });
  const door = { known: true, available: true };
  const fake = fakeClient({
    'attention.request': { event: question },
    'sheet.list': { sessions: [summary(false)], door },
    'sheet.read': () => ({ model, door }),
    'sheet.put': ({ lines }: { lines: SheetLine[] }) => ({ ok: true, results: lines.map((line) => ({ key: line.key, state: 'queued' })) }),
  });
  window.maws = preloadOf(fake);
  act(() => useSessions.setState((s) => ({ digests: new Map(s.digests).set(id, digest(id, { phase: 'exited' })) })));
  const [waiting] = sheetItemsOf(id, model).map((item) => ({ ...item, id: addressOf(TEST_MACHINE, item.id) }));
  act(() => useAttention.getState().applyChanged({ appSessionId: id, items: [waiting!] }, TEST_MACHINE));
  disconnect = connectSheets(ipc);
  render(<Overview paneIndex={0} />);
  const select = () => fireEvent.click(within(screen.getByRole('list', { name: 'Overview' })).getByRole('button', { name: 'One' }));
  const article = () => screen.getByRole('article', { name: 'One' });
  select();
  await waitFor(() => expect(article().querySelector('[data-sheet-question="q7"]')).not.toBeNull());
  fireEvent.click(within(article()).getByRole('button', { name: /q7/ }));
  fireEvent.click(within(article()).getByRole('radio', { name: 'Replace it' }));
  fireEvent.click(within(article()).getByRole('button', { name: SHEET_WORDS.send(1) }));
  await waitFor(() => expect(fake.invoked('sheet.put')).toHaveLength(1));
  const answer = (fake.invoked('sheet.put') as { lines: SheetLine[] }[])[0]!.lines[0]!;
  model = sheetOf([{ ...FIXTURE, queued: { key: answer.key, kind: 'answer', picks: ['Replace it'], text: '', images: [], revision: 1, by: 'maws' } }], { sent: [{ key: answer.key, state: 'queued', kind: 'answer', id: 'q7' }] });
  act(() => {
    useAttention.getState().applyChanged({ appSessionId: id, items: [] }, TEST_MACHINE);
    fake.event('sheet.changed', { session: model.session, summary: summary(true) });
  });
  await waitFor(() => expect(screen.getByText(SHEET_WORDS.queuedStopped)).toBeTruthy());

  // an unrelated question arrives: the inspected detail does not take it up, and the receipt stays
  act(() => useAttention.getState().applyChanged({ appSessionId: id, items: [ask] }, TEST_MACHINE));
  expect(within(article()).getByRole('status').textContent).toContain('The request changed');
  expect(screen.getByText(SHEET_WORDS.queuedStopped), 'the receipt stays where the answer was sent').toBeTruthy();
  expect(screen.getByRole('button', { name: SHEET_WORDS.takeBack })).toBeTruthy();

  // reselected, the request is the article's, its options armed there, and the receipt is beside it, outside its keys
  select();
  const color = await within(article()).findByRole('radio', { name: /Red/ });
  const takeBack = screen.getByRole('button', { name: SHEET_WORDS.takeBack });
  expect(article().contains(takeBack), 'the receipt is outside the request\'s key owner').toBe(false);
  fireEvent.keyDown(takeBack, { key: '1', code: 'Digit1' });
  expect(within(article()).getAllByRole('radio').some((radio) => radio.getAttribute('aria-checked') === 'true'), 'a key in the receipt picks nothing').toBe(false);
  fireEvent.click(takeBack);
  await waitFor(() => expect(fake.invoked('sheet.put')).toHaveLength(2));
  expect((fake.invoked('sheet.put') as { lines: SheetLine[] }[])[1]!.lines[0]).toMatchObject({ kind: 'retract', target: answer.key });
  expect(color.isConnected, 'the request stays armed in its article').toBe(true);
  expect(fake.invoked('session.answer')).toEqual([]);
  fireEvent.keyDown(article(), { key: '1', code: 'Digit1' }); // the same key on the article picks the request's first option
  expect(within(article()).getAllByRole('radio').some((radio) => radio.getAttribute('aria-checked') === 'true')).toBe(true);
});

// A session can hold a stale sheet (an answer queued on its earlier record) while a different record of it asks anew.
// The receipt stays on its own record; the new record's question is drawn, and so answerable, only once the session is
// selected again for it.
it('never draws a different record’s new question in a held receipt’s place without deliberate selection', async () => {
  const id = at('One' as AppSessionId);
  const stale = sheetOf([{ ...FIXTURE, queued: { key: 'key-stale-answer', kind: 'answer', picks: ['Replace it'], text: '', images: [], revision: 1, by: 'maws' } }], { sent: [{ key: 'key-stale-answer', state: 'queued', kind: 'answer', id: 'q7' }] });
  const fresh = sheetOf([CLASH], { session: '5eed0000-0000-4000-8000-0000000000bb' });
  const summary = (model: typeof stale, queued: boolean) => ({ session: model.session, appSessionId: bareOf(id), title: null, live: false, seq: 1, open: queued ? 0 : 1, queued: queued ? 1 : 0, pending: 0, hidden: 0, oldestAskedAt: null, unreadable: false });
  const door = { known: true, available: true };
  const fake = fakeClient({
    'sheet.list': { sessions: [summary(fresh, false), summary(stale, true)], door }, // the new record ranks first among the session's
    'sheet.read': ({ session }: { session: string }) => ({ model: session === fresh.session ? fresh : stale, door }),
  });
  window.maws = preloadOf(fake);
  disconnect = connectSheets(ipc);
  render(<Overview paneIndex={0} />);
  const select = () => fireEvent.click(within(screen.getByRole('list', { name: 'Overview' })).getByRole('button', { name: 'One' }));
  const article = () => screen.getByRole('article', { name: 'One' });
  await screen.findByRole('list', { name: 'Overview' }); // on the board once its held sheet is listed
  const drawn = () => [...document.querySelectorAll('[data-sheet-in-place]')].map((sheet) => [sheet.getAttribute('data-sheet-in-place'), article().contains(sheet)]);
  select();
  await waitFor(() => expect(drawn()).toEqual([[stale.session, true]]));
  fireEvent.click(within(article()).getByRole('button', { name: /q7/ })); // unfold the queued answer
  expect(within(article()).getByRole('button', { name: SHEET_WORDS.takeBack })).toBeTruthy();

  act(() => useAttention.getState().applyChanged({ appSessionId: id, items: sheetItemsOf(id, fresh).map((item) => ({ ...item, id: addressOf(TEST_MACHINE, item.id) })) }, TEST_MACHINE));
  expect(within(article()).getByRole('status').textContent).toContain('The request changed');
  expect(document.querySelector('[data-sheet-question="q4"]'), 'the new question is not drawn').toBeNull();
  expect(drawn(), 'the receipt stays, on its own record').toEqual([[stale.session, true]]);
  expect(within(article()).getByRole('button', { name: SHEET_WORDS.takeBack }), 'unfolded as it was').toBeTruthy();

  select();
  await waitFor(() => expect(article().querySelector('[data-sheet-question="q4"]')).not.toBeNull());
  expect(drawn(), 'the new record in the article, the receipt beside it').toEqual(expect.arrayContaining([[fresh.session, true], [stale.session, false]]));
});
