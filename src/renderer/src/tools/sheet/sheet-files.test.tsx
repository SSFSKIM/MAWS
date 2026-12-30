// A question's recordings on the side sheet where nobody serves their bytes (the question sheet's C9, Track V;
// docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, M7's Proves, E8, E18 and §I6 rows 22 and 23): the side sheet
// as the app mounts it, over the app's real host and the sheet's real Markdown, read through the window's client (a fake).
// Its payload is the set's `mixed-video` as a build of before Track V sends it (`earlier.before.json`, the set's V15): its
// recordings hold no `changed`. Every id and word is invented.
// - Another machine's session (row 23): its host reads pictures only, so a recording, placed or in the list, is its name and the
//   sentence and nothing of it is asked of anyone: no `sheet.file` at any machine, no `sheet.body` for its hash.
// - This Mac on a service of the build before (row 22): the recording is read at its press through `sheet.file`, which
//   that service does not know; the card then draws its name and the sentence, and never asks `sheet.body` for it.
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineState } from '@shared/ipc/schema/machines';
import { commands as sheetCommands } from '@shared/ipc/schema/sheet';
import { ATTACHED_PAGE_BYTES } from '@shared/attached-files/kinds';
import { addressOf } from '@shared/machine/address';
import { filesOf, type SheetModel, type SheetSummary, type SheetVideo } from '@shared/sheet/model';
import { nameOf } from '@shared/sheet/placed';
import { summaryOf } from '@shared/sheet/read';
import { NEUTRAL_DOOR, type SheetViewItem, type SheetViewPage } from '@shared/sheet/view';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { record } from '../../../../../test/support/builders';
import { OTHER_MACHINE } from '../../../../../test/support/machine';
import type { PanelToolContext } from '../../panel/tool';
import { SHEET_WORDS } from '../../sheet';
import { pinEarlier } from '../../sheet/test-support/pin';
import { connectSheets, listSheets, resetSheetStore } from '../../stores/sheet';
import { useMachines } from '../../stores/machines';
import { useSessions } from '../../stores/sessions';
import { A as SHOWN, resetPanelStores } from '../../test-support/panel';
import { preloadOf } from '../../test-support/preload-of';
import { sheetTool, type SheetToolParams } from './SheetTool';

// The record as a Mac of the build before sends it, read as the wire carries it
const EARLIER: SheetModel = JSON.parse(JSON.stringify(pinEarlier('mixed-video', 'before'))) as SheetModel;
const QUESTION = EARLIER.open.find((open) => (open.videos?.length ?? 0) > 0)!;
const FILES = filesOf(QUESTION);
const VIDEOS = FILES.filter((file): file is SheetVideo => file.kind === 'video');
const PLACED = VIDEOS.filter((video) => QUESTION.context!.includes(`](${video.path})`));
const LISTED = VIDEOS.filter((video) => !PLACED.includes(video));
const VIDEO_HASHES = new Set(VIDEOS.map((video) => video.sha256));

let fake: FakeClient;
let off: () => void;

beforeEach(() => {
  resetPanelStores();
  resetSheetStore();
  fake = fakeClient();
  off = connectSheets(fake.client);
  window.maws = preloadOf(fake); // the side sheet's host speaks through the app's client (`ipc`)
  vi.stubGlobal('IntersectionObserver', undefined); // a place is near the view at once
});
afterEach(() => {
  off();
  cleanup();
  resetPanelStores();
  resetSheetStore();
  vi.unstubAllGlobals();
  useMachines.setState({ machines: new Map() });
  useSessions.setState({ listed: new Map(), records: new Map() });
});

function ctx(appSessionId: AppSessionId): PanelToolContext {
  return {
    appSessionId, session: record(appSessionId), status: null, pinned: false, visible: true, focusRequest: 0,
    setTitle: () => {}, close: () => {}, openTool: (() => '') as never, editorHost: { surface: 'panel', tabId: 'sheet:files' },
  };
}

function mount(appSessionId: AppSessionId) {
  const state = sheetTool.createState({ appSessionId, session: record(appSessionId), instanceId: 'sheet:files', params: undefined as unknown as SheetToolParams });
  const Body = sheetTool.render;
  return render(<Body state={state} ctx={ctx(appSessionId)} />);
}

const cardOf = () => document.querySelector<HTMLElement>(`[data-sheet-question="${QUESTION.id}"]`)!;
const contextOf = () => cardOf().querySelector<HTMLElement>('[data-sheet-markdown]')!;
const cannotOf = (scope: HTMLElement, video: SheetVideo) => scope.querySelector(`[data-attached-file="${video.sha256}"] [data-attached-cannot]`)?.textContent;
const shownAsName = (video: SheetVideo) => `${nameOf(video)}${SHEET_WORDS.files.cannotShow}`;
const bodiesOfVideos = () => fake.invoked('sheet.body').filter((input) => VIDEO_HASHES.has((input as { of: { ref?: string } }).of.ref ?? ''));

describe('the side sheet of a session on another machine whose recordings it cannot read (§I6 row 23)', () => {
  const REMOTE = addressOf(OTHER_MACHINE, 'app-elsewhere') as AppSessionId;
  const ENGINE = EARLIER.session;
  const page = (items: SheetViewItem[]): SheetViewPage => ({ v: 1, session: ENGINE, exists: true, seq: 1, cut: '0'.repeat(31) + '1', page: 0, pages: 1, items, door: NEUTRAL_DOOR });
  const remoteSummary: SheetSummary = { session: ENGINE, appSessionId: REMOTE, title: null, live: null, seq: 1, open: EARLIER.open.length, queued: 0, pending: 0, hidden: 0, oldestAskedAt: EARLIER.open[0]!.askedAt, unreadable: false };
  const studio: MachineState = { ref: OTHER_MACHINE, name: 'Studio', local: false, state: 'up', since: '2026-11-30T09:00:00.000Z', generation: 1, capabilities: ['rl2.sheet'] };

  async function shown() {
    await act(() => fake.reply('sheet.list', { sessions: [], door: { known: false } }));
    useMachines.getState().applyRoster([studio]);
    act(() => listSheets(OTHER_MACHINE));
    await act(() => fake.reply('sheet.list', { sessions: [remoteSummary], door: NEUTRAL_DOOR }));
    useSessions.setState({ records: new Map([[REMOTE, record(REMOTE, { engineSessionId: ENGINE as never })]]) });
    mount(REMOTE);
    const sent = JSON.parse(JSON.stringify(page(EARLIER.open.map((question) => ({ part: 'open', question }))))) as SheetViewPage;
    expect(sheetCommands['sheet.view'].output.parse(sent), 'the view’s schema takes the page as it was sent').toEqual(sent);
    await act(() => fake.reply('sheet.view', sent));
    await waitFor(() => expect(cardOf()).not.toBeNull());
  }

  it('draws each recording as its name and the sentence, placed or in its row, and asks nobody for its bytes', async () => {
    await shown();
    const away = (video: SheetVideo) => `${nameOf(video)}Watch this recording on Studio.`;
    for (const video of PLACED) expect(cannotOf(contextOf(), video), `${video.path}, where the context placed it`).toBe(away(video));
    expect(cardOf().querySelector('video, button[aria-label^="Play"]'), 'no recording to press').toBeNull();
    for (const video of LISTED) {
      const row = cardOf().querySelector<HTMLElement>(`[data-sheet-reference="${video.sha256}"]`)!;
      fireEvent.click(row.querySelector('button')!);
      expect(cannotOf(row, video), `${video.path}, its row opened`).toBe(away(video));
    }
    expect(fake.invoked('sheet.file'), 'no page of a recording asked, at any machine').toEqual([]);
    expect(bodiesOfVideos()).toEqual([]);
    expect(fake.machines('sheet.body')).toContain(OTHER_MACHINE);
  });
});

describe('the side sheet of this Mac’s session, its service of the build before (§I6 row 22, E18)', () => {
  it('reads a recording at its press through `sheet.file`, which that service does not know, then draws its name and the sentence; `sheet.body` is never asked for it', async () => {
    await act(() => fake.reply('sheet.list', { sessions: [summaryOf(EARLIER, { appSessionId: SHOWN, title: null, live: true })], door: { known: false } }));
    mount(SHOWN);
    expect(fake.invoked('sheet.read')).toEqual([{ session: EARLIER.session }]);
    await act(() => fake.reply('sheet.read', { model: EARLIER, door: { known: false } }));
    await waitFor(() => expect(cardOf()).not.toBeNull());
    const [video] = PLACED as [SheetVideo];
    const tile = within(contextOf()).getByRole('button', { name: SHEET_WORDS.files.play('as built') });
    expect(fake.invoked('sheet.file'), 'nothing asked before the press').toEqual([]);
    fireEvent.click(tile);
    await waitFor(() => expect(fake.invoked('sheet.file')).toEqual([{ session: EARLIER.session, video: video.sha256, offset: 0, length: ATTACHED_PAGE_BYTES }]));
    expect(fake.machines('sheet.file')).not.toContain(OTHER_MACHINE);
    await act(() => fake.fail('sheet.file', 'no such command', 'unknown_command'));
    await waitFor(() => expect(cannotOf(contextOf(), video)).toBe(`${shownAsName(video)}${SHEET_WORDS.files.again}`));
    expect(contextOf().querySelector('video')).toBeNull();
    expect(fake.invoked('sheet.file'), 'and asked once').toHaveLength(1);
    expect(bodiesOfVideos()).toEqual([]);
  });
});
