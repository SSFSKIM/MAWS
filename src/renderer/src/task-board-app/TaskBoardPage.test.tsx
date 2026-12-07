// The board's page (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §18; Q1, Q5, Q6, Q7): B2's TaskBoard over
// the window's store and the window's host, with a client the test answers. The page at the task the layout's page
// carries, a choice that opens the page at another and keeps it mounted, an address that writes nothing, the wake's box
// as the board's state says, and no new act on a card read before the link to this machine's daemon last came back.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardState } from '@shared/ipc/schema/task-board';
import type { BoardOutcome, BoardRead, BoardTask } from '@shared/task-board/model';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { record } from '../../../../test/support/builders';
import { TEST_MACHINE } from '../../../../test/support/machine';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { openTaskBoard } from '../main/task-board';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { BOARD_SHOWN_MS, connectTaskBoard, resetTaskBoardStore } from '../stores/task-board';
import { BOARD_WORDS, type TaskBoardHost } from '../task-board';
import { PIN_LIST, pinTask } from '../task-board/test-support/pin';
import { daemonLink } from '../test-support/daemon-link';
import { resetShellStores } from '../test-support/shell-stores';
import { registerTranscriptActions, type TranscriptActions } from '../transcript';
import { TASKS } from './copy';
import { appTaskBoardHost } from './host';
import { TaskBoardPage } from './TaskBoardPage';

const hosted = vi.hoisted(() => ({ host: null as TaskBoardHost | null }));
vi.mock('./host', async (importOriginal) => ({ ...(await importOriginal<typeof import('./host')>()), windowTaskBoardHost: () => hosted.host! }));

const ON = (wakesMaws = false): BoardState => ({ on: true, seq: 3, counts: { open: 2, blocking: 1 }, why: null, wakesMaws });
const read = (tasks: BoardTask[] = PIN_LIST.tasks, seq = 3): BoardRead => ({ ok: true, board: { v: 1, seq, tasks } });
const ASKER = 'session 5eed0000'; // t1's asker, which has no alias
const card = (id: string) => document.querySelector(`[data-task-card="${id}"]`) as HTMLElement | null;
const press = (name: string) => screen.getByRole('button', { name });
const sentLines = (fake: FakeClient) => (fake.invoked('taskBoard.act') as { lines: string[] }[]).map((call) => call.lines);
const lineOf = (fake: FakeClient, n: number) => JSON.parse(sentLines(fake)[n]![0]!) as Record<string, unknown>;

// The page as the shell mounts it: while the layout's page is the board, at the task it carries
function Page() {
  const destination = useLayout((s) => s.destination);
  return destination?.kind === 'taskBoard' ? <TaskBoardPage task={destination.task} /> : null;
}

let fake: FakeClient;
let off: () => void;

beforeEach(() => {
  resetShellStores();
  resetTaskBoardStore();
  fake = fakeClient();
  off = connectTaskBoard(fake.client, { visible: () => true, watchVisibility: () => () => {} });
  hosted.host = appTaskBoardHost(fake.client);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1280, height: 800, top: 0, left: 0, right: 1280, bottom: 800, x: 0, y: 0, toJSON: () => ({}) });
});
afterEach(() => {
  cleanup();
  off();
  vi.restoreAllMocks();
});

const answer = (name: Parameters<FakeClient['reply']>[0], value: unknown) => act(() => fake.reply(name, value));

// The link ready and the board's state read, then the page opened at `task` and its snapshot read
async function opened(task: string | null, state: BoardState = ON(), board: BoardRead = read()): Promise<void> {
  await answer('machines.list', daemonLink(true));
  await answer('taskBoard.state', state);
  act(() => openTaskBoard(task));
  render(<Page />);
  if (state.on) await answer('taskBoard.board', board);
}

describe('the board’s page', () => {
  it('says the board is off while its switch is, and reads nothing of it', async () => {
    await opened(null, { on: false });
    expect(screen.getByText(TASKS.off)).toBeTruthy();
    expect(document.querySelector('[data-task-board]')).toBeNull();
    expect(fake.invoked('taskBoard.board')).toEqual([]);
  });

  it('draws the snapshot; a row chosen opens the page at its task, the page kept mounted, and writes nothing', async () => {
    await opened(null, ON(), { ok: true, board: PIN_LIST, defers: true });
    expect([...document.querySelectorAll('[data-task-row]')].map((row) => row.getAttribute('data-task-row'))).toEqual(['t1', 't2', 't6', 't3']); // t4, the pin's deferred task, is Later's (B8's M3); t6, B10's, needed and undated after t2
    const board = document.querySelector('[data-task-board]');
    act(() => fireEvent.click(document.querySelector('[data-task-row="t2"] a, [data-task-row="t2"] button')!));
    expect(useLayout.getState().destination).toEqual({ kind: 'taskBoard', task: 't2' });
    expect(document.querySelector('[data-task-board]'), 'the same page').toBe(board);
    expect(card('t2')).not.toBeNull();
    expect(fake.invoked('taskBoard.act'), 't2 reads no Updated: nothing to mark seen').toEqual([]);
  });

  it('opened at an Updated task writes nothing; a press inside its card sends one seen (Q6)', async () => {
    await opened('t1');
    expect(card('t1')).not.toBeNull();
    expect(fake.invoked('taskBoard.act')).toEqual([]);
    act(() => void fireEvent.pointerDown(card('t1')!));
    expect(sentLines(fake)).toHaveLength(1);
    expect(lineOf(fake, 0)).toMatchObject({ act: 'seen', task: 't1', seq: 3 });
  });

  it('Done on a running asker’s card hands the door one line, its note and no wake', async () => {
    await opened('t1');
    act(() => void fireEvent.change(screen.getByLabelText(BOARD_WORDS.fieldName('t1')), { target: { value: 'logged in with account B' } }));
    act(() => fireEvent.click(press('Done')));
    expect(sentLines(fake)).toHaveLength(1);
    expect(lineOf(fake, 0)).toEqual({ v: 1, key: expect.stringMatching(/^[0-9a-f-]{36}$/), act: 'done', task: 't1', revision: 2, text: 'logged in with account B', wake: null });
  });

  for (const wakesMaws of [false, true]) {
    it(`for a MAWS-run asker that is gone, ${wakesMaws ? 'with the state saying MAWS wakes, the box ticked and a Done carrying true' : 'the sentence, no box, and a Done carrying false'} (Q7)`, async () => {
      const gone = pinTask({ target: { state: 'gone', runner: 'maws' } }, 't1');
      await opened('t1', ON(wakesMaws), read([gone, pinTask({}, 't2')]));
      const box = screen.queryByRole('checkbox', { name: BOARD_WORDS.wake(ASKER) });
      if (wakesMaws) expect(box?.getAttribute('aria-checked')).toBe('true');
      else expect(box).toBeNull();
      act(() => fireEvent.click(press('Done')));
      expect(lineOf(fake, 0)).toMatchObject({ act: 'done', task: 't1', wake: wakesMaws });
    });
  }

  // perf-under-load M7, review round 2 (board 951): the page subscribes to each value apart, so the wake bit moving alone
  // (the board's snapshot unchanged) must still redraw the box
  it('shows the wake box when only the state’s wake bit turns on, and hides it when it turns off', async () => {
    const gone = pinTask({ target: { state: 'gone', runner: 'maws' } }, 't1');
    await opened('t1', ON(false), read([gone, pinTask({}, 't2')]));
    const box = () => screen.queryByRole('checkbox', { name: BOARD_WORDS.wake(ASKER) });
    expect(box()).toBeNull();
    act(() => fake.event('taskBoard.changed', ON(true)));
    expect(box()?.getAttribute('aria-checked'), 'the box, once MAWS wakes').toBe('true');
    act(() => fake.event('taskBoard.changed', ON(false)));
    expect(box(), 'no box once it does not').toBeNull();
  });

  it('offers no new act on a card read before the link came back, until its first read since has landed; a line pressed before is offered as it was (Q5)', async () => {
    await opened('t1');
    act(() => fireEvent.click(press('Done')));
    await act(() => fake.fail('taskBoard.act', 'taskBoard.act did not answer within its budget', 'timeout'));
    const first = sentLines(fake)[0];

    // main's link to this machine's daemon lost and found again, the engine host's state never moving
    act(() => fake.event('machines.changed', daemonLink(false)));
    act(() => fake.event('machines.changed', daemonLink(true)));
    expect(fake.pending('taskBoard.board'), 'the first read since, held').toBe(1);
    act(() => fireEvent.click(press(BOARD_WORDS.sendAgain)));
    expect(sentLines(fake)).toEqual([first, first]); // the same bytes, though the card is not current
    await act(() => fake.reply('taskBoard.act', { ok: true, verdicts: [{ v: 1, key: lineOf(fake, 0).key, act: 'done', verdict: 'stale', task: 't1', revision: 3, state: 'open' }] }));

    // the line answered, a new press would be a new line: none goes while the card is not current
    expect(document.querySelector('[data-task-not-current]')).not.toBeNull();
    expect((press('Done') as HTMLButtonElement).disabled).toBe(true);
    act(() => fireEvent.click(press('Done')));
    expect(sentLines(fake)).toHaveLength(2);

    await answer('taskBoard.state', ON());
    await answer('taskBoard.board', read());
    expect(document.querySelector('[data-task-not-current]')).toBeNull();
    expect((press('Done') as HTMLButtonElement).disabled).toBe(false);
  });

  // perf-under-load M7, review round 1 (finding 5): an unchanged read draws nothing, the chosen card's included
  it.each([null, 't2'])('commits nothing when the board is read again unchanged (at %s)', async (task) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await answer('machines.list', daemonLink(true));
    await answer('taskBoard.state', ON());
    act(() => openTaskBoard(task));
    let commits = 0;
    render(<Profiler id="board" onRender={() => void (commits += 1)}><Page /></Profiler>);
    await answer('taskBoard.board', read());
    const before = commits;
    act(() => vi.advanceTimersByTime(BOARD_SHOWN_MS));
    await answer('taskBoard.board', read()); // the same board again
    expect(commits, 'an unchanged read').toBe(before);
    vi.useRealTimers();
  });
});

// The Task Board's B7 (§35, Y23; M5's Proves): files only from a read whose service said it reads them
describe('the board’s page and a task’s files', () => {
  const FILE = { id: 'ab'.repeat(32), name: 'console.png', kind: 'image/png' as const, bytes: 445 };
  const withFiles = (files?: true): BoardRead => ({ ok: true, board: { v: 1, set: 7, seq: 3, tasks: [pinTask({ body: '![the console](console.png)', files: [FILE] })] }, ...(files && { files }) });
  beforeEach(() => vi.stubGlobal('IntersectionObserver', undefined));
  afterEach(() => vi.unstubAllGlobals());

  it('draws no file, and never asks for one, from reads that carry the set’s version 7 and no `files` (a daemon of before B7)', async () => {
    await opened('t1', ON(), withFiles());
    await act(async () => {});
    expect(card('t1')!.querySelector('[data-attached-file]')).toBeNull();
    // B7c: an image of no file, its source a relative path whose asker's session this window holds no record of: refused
    const image = card('t1')!.querySelector('[data-task-markdown] [data-link-refused]')!;
    expect(image.textContent).toContain('the console');
    expect(image.getAttribute('title')).toBe('Its session isn’t on this Mac');
    expect(fake.invoked('taskBoard.file')).toEqual([]);
  });

  it('draws the placed picture, asking the wire for its bytes, from a read whose service said it reads files', async () => {
    await opened('t1', ON(), withFiles(true));
    await act(async () => {});
    expect(card('t1')!.querySelector(`[data-attached-as="placed"][data-attached-file="${FILE.id}"]`)).not.toBeNull();
    expect(fake.invoked('taskBoard.file')).toEqual([{ id: FILE.id, offset: 0, length: 1024 * 1024 }]);
  });

  // A picture read and drawn, its URL recorded; and a video beside it, not yet pressed
  const RUN = { id: 'cd'.repeat(32), name: 'run.webm', kind: 'video/webm' as const, bytes: 6786 };
  const PAGE = { ok: true, kind: 'image/png', bytes: 8, content: btoa('\x89PNG\r\n\x1a\n') };
  const both = (files?: true): BoardRead => ({ ok: true, board: { v: 1, set: 7, seq: 3, tasks: [pinTask({ body: '![the console](console.png) ![](run.webm)', files: [FILE, RUN] }), pinTask({ files: [] }, 't2')] }, ...(files && { files }) });
  async function drawn() {
    const urls = { made: [] as string[], revoked: [] as string[] };
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:test/${urls.made.length + 1}`;
      urls.made.push(url);
      return url;
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void urls.revoked.push(url));
    await opened('t1', ON(), both(true));
    await answer('taskBoard.file', PAGE);
    expect(card('t1')!.querySelector('img[src="blob:test/1"]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Play run.webm' })).not.toBeNull();
    return urls;
  }

  it('lets go of a card’s files when the link is lost, and asks the daemon found again for none until a read of it says it reads files (Y23)', async () => {
    const urls = await drawn();
    act(() => fake.event('machines.changed', daemonLink(false)));
    act(() => fake.event('machines.changed', daemonLink(true)));
    expect(urls.revoked, 'the picture’s URL, with the grant it was read under').toEqual(['blob:test/1']);
    expect(card('t1')!.querySelector('[data-attached-file]'), 'the card held from before draws no file').toBeNull();
    await answer('taskBoard.state', ON());
    await answer('taskBoard.board', both()); // a daemon of before B7 in its place
    expect(card('t1')!.querySelector('[data-attached-file]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Play run.webm' })).toBeNull();
    expect(fake.invoked('taskBoard.file')).toHaveLength(1);
  });

  it('revokes the URLs a card made when another task is chosen (Y31)', async () => {
    const urls = await drawn();
    act(() => openTaskBoard('t2'));
    expect(card('t2')).not.toBeNull();
    expect(urls.revoked).toEqual(['blob:test/1']);
  });
});

// The Task Board's B10 (M2; docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md §54, T9): the line under an act
// asks the outcome's `delivery`, and where the window's reads carry the set's version 10 or more and no `delivery`, as a
// daemon of before B10 hands its reader's answer on through a model that drops it, every line is master's
describe('the board’s page and what became of a notice', () => {
  const t6 = pinTask({}, 't6'); // the pin's task of one outcome of each delivery's state (the set's version 10)
  const lines = () => [...card('t6')!.querySelectorAll('[data-task-event="person"] [data-task-sent]')].map((line) => line.textContent);
  const OWED = `A notice to ${ASKER} was recorded; its delivery was not confirmed then`;
  const at11 = (task: BoardTask): BoardRead => ({ ok: true, board: { v: 1, set: 11, seq: 3, tasks: [task] }, defers: true, dismisses: true });

  it('draws each state the reader gives under its act', async () => {
    await opened('t6', ON(), at11(t6));
    const drawn = lines();
    expect(drawn).toHaveLength(5);
    expect(drawn[0]).toMatch(new RegExp(`^Delivered to ${ASKER} at `));
    expect(drawn[1]).toMatch(new RegExp(`^${ASKER} was woken for it at `));
    expect(drawn.slice(2)).toEqual([`A notice to ${ASKER} is waiting to be delivered`, `Not delivered to ${ASKER}; it reads it at its next start`, `A notice to ${ASKER} is no longer waiting; what became of it was not recorded`]);
  });

  it('draws what master draws from reads that carry the set’s version 11 and no `delivery` (a daemon of before B10)', async () => {
    const handedOn = { ...t6, outcomes: t6.outcomes.map((outcome) => Object.fromEntries(Object.entries(outcome).filter(([name]) => name !== 'delivery')) as BoardOutcome) };
    await opened('t6', ON(), at11(handedOn));
    // each sending's own answer, as master reads it: owed, woken, owed, owed, owed
    expect(lines()).toEqual([OWED, `${ASKER} was woken for it`, OWED, OWED, OWED]);
  });
});

// The Task Board's B7 (§37, Y23, Y35; M7's Proves, Z.l): the person attaches only where a read of the link's present
// generation carried the set's version 7 and the service's word that it takes files. A daemon of before B7 over a
// version 7 sminos hands on `set` 7 with no such word: `e2e:cross-build` has no Task Board scene, so its line is here.
describe('the board’s page and the person’s files', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
  const STAGED = { id: '4dace030c5812a646f2bca6b76c57bbf65830c68e79629b9df1024d14c7e6ad7', kind: 'image/png', bytes: 12 };
  const seven = (files?: true): BoardRead => ({ ok: true, board: { v: 1, set: 7, seq: 3, tasks: [pinTask({ updated: false })] }, ...(files && { files }) });
  const attach = () => screen.queryByRole('button', { name: 'Attach' });
  const note = () => screen.getByLabelText(BOARD_WORDS.fieldName('t1'));

  it('over reads that carry the set’s version 7 and no word of the service’s: no Attach, a paste attaches nothing, no staging and no line with files', async () => {
    await opened('t1', ON(), seven());
    expect(attach()).toBeNull();
    expect(card('t1')!.querySelector('input[type="file"]')).toBeNull();
    fireEvent.paste(note(), { clipboardData: { files: [new File([PNG], 'image.png', { type: 'image/png' })], items: [] } });
    await act(async () => {});
    expect(card('t1')!.querySelector('[data-attaching-file]')).toBeNull();
    act(() => void fireEvent.change(note(), { target: { value: 'which account?' } }));
    act(() => fireEvent.click(press('Comment')));
    expect(fake.invoked('taskBoard.stage')).toEqual([]);
    expect(sentLines(fake).map((lines) => JSON.parse(lines[0]!) as Record<string, unknown>).filter((line) => 'files' in line)).toEqual([]);
  });

  // The page's host is made again for each read it subscribes to, and must still be the window host's for B7 (the merge
  // of master's per-read host dropped them once): a placed file read, a frame minted, Attach offered, and Attach gone
  // again when the link's grant moves with no new board
  it('hands the board the window host’s file, frame and staging, and draws again when the grant to take files moves', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const FILE = { id: 'ab'.repeat(32), name: 'console.png', kind: 'image/png' as const, bytes: 445 };
    const shown: BoardRead = { ok: true, board: { v: 1, set: 7, seq: 3, tasks: [pinTask({ updated: false, body: '![the console](console.png)\n\n<div>a block</div>', files: [FILE] })] }, files: true };
    await opened('t1', ON(), shown);
    await act(async () => {});
    expect(card('t1')!.querySelector(`[data-attached-as="placed"][data-attached-file="${FILE.id}"]`)).not.toBeNull();
    expect(fake.invoked('taskBoard.file')).toHaveLength(1);
    expect(card('t1')!.querySelector('[data-sealed-frame]')).not.toBeNull();
    expect(card('t1')!.querySelector('[data-frame-not-run]')).toBeNull();
    expect(fake.invoked('layout.sealedFrame')).toHaveLength(1);
    expect(attach()).not.toBeNull();
    act(() => fake.event('machines.changed', daemonLink(false)));
    expect(card('t1')).not.toBeNull();
    expect(attach()).toBeNull();
    vi.unstubAllGlobals();
  });

  it('over a read whose service said it takes files: a picture picked is staged over the wire, and a comment carries it', async () => {
    // a client whose stagings are answered as they are asked
    off();
    resetTaskBoardStore();
    fake = fakeClient({ 'taskBoard.stage': (step: { step: string }) => (step.step === 'begin' ? { ok: true, upload: 'u1' } : step.step === 'commit' ? { ok: true, file: STAGED } : { ok: true }) });
    off = connectTaskBoard(fake.client, { visible: () => true, watchVisibility: () => () => {} });
    hosted.host = appTaskBoardHost(fake.client);
    await opened('t1', ON(), seven(true));
    expect(attach()).not.toBeNull();
    fireEvent.change(card('t1')!.querySelector('input[type="file"]')!, { target: { files: [new File([PNG], 'shot.png', { type: 'image/png' })] } });
    await vi.waitFor(() => expect(card('t1')!.querySelector('[data-attaching-file="shot.png"]')!.getAttribute('data-attaching-state')).toBe('attached'));
    expect((fake.invoked('taskBoard.stage') as { step: string }[]).map((step) => step.step)).toEqual(['begin', 'append', 'commit']);
    act(() => fireEvent.click(press('Comment')));
    expect(lineOf(fake, 0)).toEqual({ v: 1, key: expect.stringMatching(/^[0-9a-f-]{36}$/), act: 'comment', task: 't1', text: '', wake: null, files: [{ id: STAGED.id, name: 'shot.png' }] });
  });
});

// The Task Board's B7c (MAWS issue 1055): a card's path link opens as a transcript's path chip does, through the window's
// registered `openFile` (tools/code/open-file.ts's, in the app), for the session that wrote the link's words: the
// record on this machine whose engine session the task records (the body's asker, a comment's author), or one that went
// on from it (board 940's `continuedFrom`), whose working folder a relative path resolves against there. A session with
// no record here opens an absolute path alone, for the one the main area shows, and with none this machine's latest
// session; a relative path is then refused, never resolved against an unrelated session's folder. A Command-click opens
// in the main area, as the chip's does.
describe('a card’s path link (B7c)', () => {
  const ASKED_BY = pinTask().askers[0]!.session;
  const HELPER = '5eed0000-0000-4000-8000-0000000000b2';
  const BODY = 'See [a](/abs/x.md), [b](/abs/x.png#L3), [c](rel/x.md) and ![d](shots/d.png).';
  const COMMENT = { n: 1, seq: 3, by: { session: HELPER, alias: 'reviewer', agent: null }, at: '2026-11-27T16:10:00.000Z', text: 'Mine: [e](notes/e.md)', outcome: null };
  let openFile: ReturnType<typeof vi.fn<TranscriptActions['openFile']>>;
  let unregister: () => void;
  beforeEach(() => {
    openFile = vi.fn<TranscriptActions['openFile']>();
    unregister = registerTranscriptActions({ openFile });
  });
  afterEach(() => unregister());
  const sessions = (...records: ReturnType<typeof record>[]) => act(() => useSessions.setState({ records: new Map(records.map((entry) => [entry.appId, entry])) }));
  const press = (selector: string, init: { metaKey?: boolean } = {}) => act(() => fireEvent.click(card('t1')!.querySelector(selector)!, init));
  const BESIDE = { main: false }; // a plain click: beside the chat, as the transcript's chip opens
  const pressBody = () => {
    for (const path of ['/abs/x.md', '/abs/x.png', 'rel/x.md']) press(`[data-task-markdown] [data-chip="path"][data-path="${path}"]`);
    press('[data-task-markdown] [data-chip="image"][data-path="shots/d.png"]');
  };
  async function openedAt(body: string, comments: BoardTask['comments'] = []) {
    await opened('t1', ON(), read([pinTask({ body, comments }), ...PIN_LIST.tasks.slice(1)]));
  }

  it('hands the registered openFile the path, its line and the asker’s session; a comment’s link, its author’s', async () => {
    const asker = addressOf(TEST_MACHINE, 'asker' as AppSessionId); // the window holds this machine's sessions by their address
    sessions(record('other', { engineSessionId: 'eng-other' as SessionId }), record(asker, { engineSessionId: ASKED_BY as SessionId }), record('helper', { engineSessionId: HELPER as SessionId }));
    await openedAt(BODY, [COMMENT]);
    pressBody();
    press('[data-task-event="agent"] [data-chip="path"][data-path="notes/e.md"]');
    expect(openFile.mock.calls).toEqual([
      ['/abs/x.md', undefined, asker, BESIDE],
      ['/abs/x.png', 3, asker, BESIDE],
      ['rel/x.md', undefined, asker, BESIDE],
      ['shots/d.png', undefined, asker, BESIDE],
      ['notes/e.md', undefined, 'helper', BESIDE],
    ]);
  });

  it('opens in the main area at a Command-click, a path link and an image alike, as the transcript’s chip does', async () => {
    const asker = addressOf(TEST_MACHINE, 'asker' as AppSessionId);
    sessions(record(asker, { engineSessionId: ASKED_BY as SessionId }));
    await openedAt(BODY);
    press('[data-task-markdown] [data-chip="path"][data-path="rel/x.md"]', { metaKey: true });
    press('[data-task-markdown] [data-chip="image"][data-path="shots/d.png"]', { metaKey: true });
    press('[data-task-markdown] [data-chip="path"][data-path="rel/x.md"]');
    expect(openFile.mock.calls).toEqual([
      ['rel/x.md', undefined, asker, { main: true }],
      ['shots/d.png', undefined, asker, { main: true }],
      ['rel/x.md', undefined, asker, BESIDE],
    ]);
  });

  it('takes the session that went on from the asker’s, and none of another machine’s', async () => {
    sessions(record(`${'r'.repeat(22)}/remote` as AppSessionId, { engineSessionId: ASKED_BY as SessionId }), record('later', { engineSessionId: 'eng-later' as SessionId, continuedFrom: [ASKED_BY as SessionId] }));
    await openedAt(BODY);
    pressBody();
    expect(openFile.mock.calls.map((call) => call[2])).toEqual(['later', 'later', 'later', 'later']);
  });

  it('falls back, where no session of this machine is the writer’s, for an absolute path alone: to the one the main area shows, and with none to the latest', async () => {
    sessions(record('older', { engineSessionId: 'eng-older' as SessionId, updatedAt: '2026-11-01T10:00:00.000Z' }), record('latest', { engineSessionId: 'eng-latest' as SessionId, updatedAt: '2026-11-20T10:00:00.000Z' }), record('gone', { engineSessionId: 'eng-gone' as SessionId, archived: true, updatedAt: '2026-11-30T10:00:00.000Z' }));
    await openedAt(BODY);
    press('[data-task-markdown] [data-chip="path"][data-path="/abs/x.md"]');
    expect(openFile.mock.calls).toEqual([['/abs/x.md', undefined, 'latest', BESIDE]]);
    act(() => useLayout.getState().openTab({ kind: 'session', appSessionId: 'older' as AppSessionId }));
    act(() => openTaskBoard('t1'));
    press('[data-task-markdown] [data-chip="path"][data-path="/abs/x.md"]');
    expect(openFile.mock.calls.at(-1)).toEqual(['/abs/x.md', undefined, 'older', BESIDE]);
  });

  it('refuses a relative path where no session of this machine is the writer’s, its title saying so, and draws it open once the writer’s session arrives', async () => {
    sessions(record('latest', { engineSessionId: 'eng-latest' as SessionId }));
    await openedAt(BODY);
    for (const name of ['c', 'd']) {
      const link = within(card('t1')!.querySelector('[data-task-markdown]')!).getByText(name).closest('[data-link-refused]')!;
      expect(link.getAttribute('title')).toBe('Its session isn’t on this Mac');
      act(() => fireEvent.click(link));
    }
    expect(card('t1')!.querySelector('[data-chip="path"][data-path="rel/x.md"]')).toBeNull();
    expect(openFile).not.toHaveBeenCalled(); // never against an unrelated session's folder
    sessions(record('latest', { engineSessionId: 'eng-latest' as SessionId }), record('asker', { engineSessionId: ASKED_BY as SessionId }));
    press('[data-task-markdown] [data-chip="path"][data-path="rel/x.md"]');
    expect(openFile.mock.calls).toEqual([['rel/x.md', undefined, 'asker', BESIDE]]);
  });
});
