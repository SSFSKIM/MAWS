// The app's TaskBoardHost (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §18; Q5, Q7; B2's P10, P11): one
// line a call as `lineText` writes it, no new line for a task that is not current, the same bytes again for a line the
// door gave no verdict; files, copies and frames over the wire; and a file staged in pieces.
import { describe, expect, it, vi } from 'vitest';
import { deferLine, dismissLine, doneLine, lineText, reopenLine } from '@shared/task-board/lines';
import type { BoardActLine, BoardActResult } from '@shared/task-board/model';
import { fakeClient } from '../../../../test/support/fake-client';
import { answered, BOARD_WORDS, EMPTY_BOARD_MEMORY, press, taskMemory, wakeChoice } from '../task-board';
import { pinTask } from '../task-board/test-support/pin';
import { TASKS } from './copy';
import { appTaskBoardHost } from './host';

const PRESSED = '5eed0000-0000-4000-8000-00000000c001'; // a press's key, in the pin's own form
const line = (key = PRESSED) => doneLine({ key, task: 't1', revision: 2, text: 'logged in with account B', wake: null });
const wakeOf = (pressed: BoardActLine) => ('wake' in pressed ? pressed.wake : undefined);
const applied = (key = PRESSED): BoardActResult => ({ ok: true, verdicts: [{ v: 1, key, act: 'done', verdict: 'applied', task: 't1', revision: 2, state: 'done', outcome: 't1.1', told: 'next-start' }] });

function setup(current = true, wakesMaws = false, takesReopen = true) {
  const fake = fakeClient();
  const store = { current: () => current, wakesMaws: () => wakesMaws, takesReopen: () => takesReopen, takesFiles: () => false, takesDefer: () => true, takesDismiss: () => true, link: () => 0 };
  return { fake, store, host: appTaskBoardHost(fake.client, store) };
}

describe('appTaskBoardHost', () => {
  it('sends a line the door gave no verdict again as the same bytes, current or not, until a verdict', async () => {
    const { fake, store, host } = setup();
    const first = host.act(line());
    await fake.fail('taskBoard.act', 'taskBoard.act did not answer within its budget', 'timeout');
    expect(await first).toEqual({ ok: false, why: 'failed', message: 'taskBoard.act did not answer within its budget' });
    store.current = () => false; // the link lost meanwhile: the line pressed before is offered as it was
    const second = host.act({ ...line(), text: 'something else' }); // whatever the card has become, the kept line goes
    await fake.reply('taskBoard.act', { ok: false, why: 'busy', message: 'the store is locked' });
    await second;
    const third = host.act(line());
    await fake.reply('taskBoard.act', applied());
    expect(await third).toEqual(applied());
    const sent = fake.invoked('taskBoard.act') as { lines: string[] }[];
    expect(sent.map((call) => call.lines)).toEqual([[lineText(line())], [lineText(line())], [lineText(line())]]);
    expect(await host.act(line()), 'answered: a new line again, which is not current').toMatchObject({ ok: false, message: TASKS.notRead });
  });

  // Q5's gap: main lost its link to the daemon before the window heard it, so a card still current was pressed. Main
  // refuses the act there, marked as never sent (@shared/ipc/unsent), rather than hold it for the next connection. The
  // door never saw it: the host answers it `refused` and forgets its key, so B2's memory drops the line, and the next
  // press, once the card reads the new link, builds a new line from what the card now shows, the wake choice included.
  it('answers refused a line main never sent, so the card builds a new one from the task as it reads again', async () => {
    const { fake, store, host } = setup();
    const running = pinTask({}, 't1'); // blocking, its asker running: no box, `wake: null`
    const first = press(EMPTY_BOARD_MEMORY, running, 'done', host.newKey(), wakeChoice(running, undefined, false).wake);
    expect(wakeOf(first.line)).toBeNull();
    const pressed = host.act(first.line);
    await fake.fail('taskBoard.act', "taskBoard.act: This Mac's daemon is not connected now", 'host_unavailable', { refusal: 'unsent' });
    const result = await pressed;
    expect(result).toEqual({ ok: false, why: 'refused', message: TASKS.unsent });
    const memory = answered(first.memory, first.line.key, result);
    expect(taskMemory(memory, 't1').pending, 'B2’s memory lets the line go').toBeNull();
    store.current = () => false; // the window has heard the link go, and come back unread
    expect(await host.act(first.line), 'the forgotten key is a new line: not before a read').toEqual({ ok: false, why: 'failed', message: TASKS.notRead });
    expect(fake.invoked('taskBoard.act')).toHaveLength(1);
    store.current = () => true; // the re-read landed: the asker has stopped, with a thread, and would be woken
    const stopped = pinTask({ target: { state: 'stopped', wake: 'woken', thread: '7d000000-0000-4000-8000-0000000000b1' } }, 't1');
    const choice = wakeChoice(stopped, taskMemory(memory, 't1'), false);
    expect(choice).toEqual({ box: true, wake: true });
    const second = press(memory, stopped, 'done', host.newKey(), choice.wake);
    expect([second.line.key === first.line.key, wakeOf(second.line)]).toEqual([false, true]);
    const going = host.act(second.line);
    await fake.reply('taskBoard.act', applied(second.line.key));
    await going;
    expect((fake.invoked('taskBoard.act') as { lines: string[] }[]).map((call) => call.lines)).toEqual([[lineText(first.line)], [lineText(second.line)]]);
  });

  // The supervisor answers `host_unavailable` too, unmarked, for a call it sent when its link closed before the answer:
  // the door may have applied it, so its line is kept and sent again as the same bytes, current or not
  it('keeps a line whose call the link lost after sending it, and sends it again as the same bytes', async () => {
    const { fake, store, host } = setup();
    const first = host.act(line());
    await fake.fail('taskBoard.act', 'machine was recycled before answering taskBoard.act', 'host_unavailable');
    expect(await first).toMatchObject({ ok: false, why: 'failed' });
    store.current = () => false;
    const second = host.act({ ...line(), text: 'something else' });
    await fake.reply('taskBoard.act', applied());
    expect(await second).toEqual(applied());
    expect((fake.invoked('taskBoard.act') as { lines: string[] }[]).map((call) => call.lines)).toEqual([[lineText(line())], [lineText(line())]]);
  });

  it('keeps a line let go before when main refuses its resend: the door may hold the first sending', async () => {
    const { fake, store, host } = setup();
    const first = host.act(line());
    await fake.fail('taskBoard.act', 'taskBoard.act did not answer within its budget', 'timeout');
    await first;
    store.current = () => false;
    const second = host.act(line());
    await fake.fail('taskBoard.act', "taskBoard.act: This Mac's daemon is not connected now", 'host_unavailable', { refusal: 'unsent' });
    expect(await second, 'still unknown: offered again as it was').toMatchObject({ ok: false, why: 'failed' });
    const third = host.act(line()); // still not current: the kept line goes as it was
    await fake.reply('taskBoard.act', applied());
    expect(await third).toEqual(applied());
    expect(fake.invoked('taskBoard.act')).toHaveLength(3);
  });

  it('lets a line go when the call was refused whole', async () => {
    const { fake, store, host } = setup();
    const refused = host.act(line());
    await fake.reply('taskBoard.act', { ok: false, why: 'refused', message: 'more than fifty lines' });
    await refused;
    store.current = () => false;
    expect(await host.act(line())).toMatchObject({ ok: false, message: TASKS.notRead });
    expect(fake.invoked('taskBoard.act')).toHaveLength(1);
  });

  // The Task Board's B6 (§28, W19): a reopen is gated by the door's version read on the present link, never by Q5
  describe('a reopen', () => {
    const REOPEN = reopenLine({ key: PRESSED, task: 't8', revision: 2, text: 'wrong month' });
    const reopened = (key = PRESSED): BoardActResult => ({ ok: true, verdicts: [], reopened: [{ v: 1, key, act: 'reopen', verdict: 'applied', task: 't8', revision: 3, state: 'open' }] });

    it('holds one the door gave no verdict while the door is not known to take it, sends it again as the same bytes once it is, and lets it go at its verdict in `reopened` (X2; P11)', async () => {
      const { fake, store, host } = setup(false, false, true);
      const first = host.act(REOPEN);
      await fake.fail('taskBoard.act', 'taskBoard.act did not answer within its budget', 'timeout');
      await first;
      store.takesReopen = () => false; // a reconnect to an older door: its snapshot says it takes none
      expect(await host.act({ ...REOPEN, text: 'something else' }), 'not sent: answered as a line that did not go').toEqual({ ok: false, why: 'failed', message: expect.any(String) });
      expect(fake.invoked('taskBoard.act'), 'no call to a door known not to take it').toHaveLength(1);
      store.takesReopen = () => true;
      const second = host.act({ ...REOPEN, text: 'something else' });
      await fake.reply('taskBoard.act', reopened());
      expect(await second).toEqual(reopened());
      expect((fake.invoked('taskBoard.act') as { lines: string[] }[]).map((call) => call.lines)).toEqual([[lineText(REOPEN)], [lineText(REOPEN)]]);
      store.takesReopen = () => false;
      expect(await host.act(REOPEN), 'answered: a new line again, which the door is not known to take').toMatchObject({ ok: false, why: 'failed' });
      expect(fake.invoked('taskBoard.act')).toHaveLength(2);
    });
  });

  // The Task Board's B8 (§42, L16, L20): a deferral and a Move to Open are gated by the store's word on the present link,
  // and a new one by Q5 too, as a done is
  describe('a deferral and a Move to Open', () => {
    const DEFER = deferLine({ key: PRESSED, task: 't1', revision: 2, text: 'after the release', until: '2099-12-10', wake: null });
    const deferred = (key = PRESSED): BoardActResult => ({ ok: true, verdicts: [], deferred: [{ v: 1, key, act: 'defer', verdict: 'applied', task: 't1', revision: 2, state: 'open', outcome: 't1.1', told: 'now' }] });

    it('holds one the door gave no verdict while the store does not say so, sends it again as the same bytes once it does, and lets it go at its verdict in `deferred` (P11)', async () => {
      const { fake, store, host } = setup();
      const first = host.act(DEFER);
      await fake.fail('taskBoard.act', 'taskBoard.act did not answer within its budget', 'timeout');
      await first;
      store.takesDefer = () => false;
      expect(await host.act({ ...DEFER, text: 'something else' })).toMatchObject({ ok: false, why: 'failed' });
      expect(fake.invoked('taskBoard.act')).toHaveLength(1);
      store.takesDefer = () => true;
      store.current = () => false; // a line sent before is not held to Q5
      const second = host.act({ ...DEFER, text: 'something else' });
      await fake.reply('taskBoard.act', deferred());
      expect(await second).toEqual(deferred());
      expect((fake.invoked('taskBoard.act') as { lines: string[] }[]).map((call) => call.lines)).toEqual([[lineText(DEFER)], [lineText(DEFER)]]);
      expect(await host.act(DEFER), 'answered: a new line again, held to Q5').toMatchObject({ ok: false, message: TASKS.notRead });
    });
  });

  // The Task Board's B8 (§47, L36, L39): a dismissal is gated by the store's word on the present link, and a new one by Q5
  // too, as a done is
  describe('a dismissal', () => {
    const DISMISS = dismissLine({ key: PRESSED, task: 't1', revision: 2, text: 'already merged' });
    const dismissed = (key = PRESSED): BoardActResult => ({ ok: true, verdicts: [], dismissed: [{ v: 1, key, act: 'dismiss', verdict: 'applied', task: 't1', revision: 2, state: 'done' }] });

    it('holds one the door gave no verdict while the store does not say so, sends it again as the same bytes once it does, and lets it go at its verdict in `dismissed` (P11)', async () => {
      const { fake, store, host } = setup();
      const first = host.act(DISMISS);
      await fake.fail('taskBoard.act', 'taskBoard.act did not answer within its budget', 'timeout');
      await first;
      store.takesDismiss = () => false;
      expect(await host.act({ ...DISMISS, text: 'something else' })).toMatchObject({ ok: false, why: 'failed' });
      expect(fake.invoked('taskBoard.act')).toHaveLength(1);
      store.takesDismiss = () => true;
      store.current = () => false; // a line sent before is not held to Q5
      const second = host.act({ ...DISMISS, text: 'something else' });
      await fake.reply('taskBoard.act', dismissed());
      expect(await second).toEqual(dismissed());
      expect((fake.invoked('taskBoard.act') as { lines: string[] }[]).map((call) => call.lines)).toEqual([[lineText(DISMISS)], [lineText(DISMISS)]]);
      expect(await host.act(DISMISS), 'answered: a new line again, held to Q5').toMatchObject({ ok: false, message: TASKS.notRead });
    });
  });

  it('opens an http or https link in the system’s browser, and no other', () => {
    const fake = fakeClient({ 'layout.openExternal': undefined });
    const host = appTaskBoardHost(fake.client, { current: () => true, wakesMaws: () => false, takesReopen: () => false, takesFiles: () => false, takesDefer: () => false, takesDismiss: () => false, link: () => 0 });
    for (const url of ['https://console.example.com/login', 'http://localhost:3000/', 'mailto:someone@example.com', 'javascript:alert(1)', 'file:///etc/hosts', 'not a url']) host.openLink(url);
    expect(fake.invoked('layout.openExternal')).toEqual([{ url: 'https://console.example.com/login' }, { url: 'http://localhost:3000/' }]);
  });
});

// The Task Board's B7 (§35, Y18): a task's file read in pages over the wire and drawn from an object URL
describe('appTaskBoardHost’s files', () => {
  const ID = 'ef'.repeat(32);
  const PAGE = 1024 * 1024; // ATTACHED_PAGE_BYTES
  const b64 = (bytes: Uint8Array) => {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  };
  // a file of `size` bytes, its first eight a PNG's signature, served in pages as the service serves them
  const served = (size: number, kind = 'image/png', change: Partial<{ bytes: number }> = {}) => {
    const whole = new Uint8Array(size);
    whole.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (let i = 8; i < size; i += 1) whole[i] = i % 251;
    return { whole, answer: (input: { offset: number; length: number }) => ({ ok: true, kind, bytes: size, content: b64(whole.subarray(input.offset, input.offset + input.length)), ...change }) };
  };
  const host = (file: unknown) => appTaskBoardHost(fakeClient({ 'taskBoard.file': file }).client, { current: () => true, wakesMaws: () => false, takesReopen: () => false, takesFiles: () => false, takesDefer: () => false, takesDismiss: () => false, link: () => 0 });

  it('reads the file in pages until its size, each asked as ATTACHED_PAGE_BYTES, and answers an object URL of the bytes in order', async () => {
    // pages of four bytes, shorter than asked, as a last page is: the host reads on from where each ended
    const { whole, answer } = served(10);
    const fake = fakeClient({ 'taskBoard.file': (input: { offset: number; length: number }) => answer({ offset: input.offset, length: Math.min(input.length, 4) }) });
    const made: Blob[] = [];
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => (made.push(blob as Blob), 'blob:test/1'));
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    try {
      const load = await appTaskBoardHost(fake.client, { current: () => true, wakesMaws: () => false, takesReopen: () => false, takesFiles: () => false, takesDefer: () => false, takesDismiss: () => false, link: () => 0 }).file(ID, 'image/png', new AbortController().signal);
      expect(load).toMatchObject({ ok: true, url: 'blob:test/1' });
      expect(fake.invoked('taskBoard.file')).toEqual([0, 4, 8].map((offset) => ({ id: ID, offset, length: PAGE })));
      expect(made[0]!.type).toBe('image/png');
      expect(new Uint8Array(await made[0]!.arrayBuffer())).toEqual(whole);
      if (load.ok) load.release();
      expect(revoke).toHaveBeenCalledWith('blob:test/1');
    } finally {
      create.mockRestore();
      revoke.mockRestore();
    }
  });

  it('answers what the service answered for a file it has not, and gone for bytes of another kind than the record’s or past its bound', async () => {
    expect(await host({ ok: false, why: 'gone' }).file(ID, 'image/png', new AbortController().signal)).toEqual({ ok: false, why: 'gone' });
    expect(await host({ ok: false, why: 'failed' }).file(ID, 'image/png', new AbortController().signal)).toEqual({ ok: false, why: 'failed' });
    expect(await host(served(10, 'video/mp4').answer).file(ID, 'image/png', new AbortController().signal)).toEqual({ ok: false, why: 'gone' });
    expect(await host(served(10, 'image/png', { bytes: 16 * 1024 * 1024 + 1 }).answer).file(ID, 'image/png', new AbortController().signal)).toEqual({ ok: false, why: 'gone' });
  });

  it('ends a read its signal ends at once, a page still out on the wire, and lets the page’s late answer go: no URL, no next page', async () => {
    const { fake, host: wired } = setup();
    const create = vi.spyOn(URL, 'createObjectURL');
    try {
      const ended = new AbortController();
      const load = wired.file(ID, 'image/png', ended.signal);
      expect(fake.pending('taskBoard.file'), 'the first page, held').toBe(1);
      ended.abort();
      expect(await Promise.race([load, new Promise((resolve) => setTimeout(() => resolve('still waiting'), 0))])).toEqual({ ok: false, why: 'failed' });
      await fake.reply('taskBoard.file', { ok: true, kind: 'image/png', bytes: 20, content: b64(served(20).whole.subarray(0, 10)) });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(fake.invoked('taskBoard.file')).toHaveLength(1);
      expect(create).not.toHaveBeenCalled();
    } finally {
      create.mockRestore();
    }
  });
});

// The Task Board's B9 (§51, §52): a linked copy read in pages over `taskBoard.linked`, handed back whole with its kind
// judged again from the bytes
describe('appTaskBoardHost’s linked copies', () => {
  const ID = 'ab'.repeat(32);
  const PAGE = 1024 * 1024; // ATTACHED_PAGE_BYTES
  const STORE = { current: () => true, wakesMaws: () => false, takesReopen: () => false, takesFiles: () => false, takesDefer: () => false, takesDismiss: () => false, link: () => 0 };
  const b64 = (bytes: Uint8Array) => {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  };
  const served = (whole: Uint8Array, kind: string) => (input: { offset: number; length: number }) => ({ ok: true, kind, bytes: whole.length, content: b64(whole.subarray(input.offset, input.offset + input.length)) });
  const TEXT = new TextEncoder().encode('line one\nline two\n');

  it('reads the copy in pages until its size and answers its bytes whole, with the kind they have', async () => {
    const fake = fakeClient({ 'taskBoard.linked': (input: { offset: number; length: number }) => served(TEXT, 'text/plain')({ offset: input.offset, length: Math.min(input.length, 5) }) });
    expect(await appTaskBoardHost(fake.client, STORE).linked(ID, new AbortController().signal)).toEqual({ ok: true, kind: 'text/plain', bytes: TEXT });
    expect(fake.invoked('taskBoard.linked')).toEqual([0, 5, 10, 15].map((offset) => ({ id: ID, offset, length: PAGE })));
  });

  it('judges the kind from the bytes it read, not the service’s word', async () => {
    const host = appTaskBoardHost(fakeClient({ 'taskBoard.linked': served(new Uint8Array([0, 1, 2, 3]), 'text/plain') }).client, STORE);
    expect(await host.linked(ID, new AbortController().signal)).toMatchObject({ ok: true, kind: 'application/octet-stream' });
  });
});

// The Task Board's B7 (§34, §36, Y26, Y27): a frame at a sealed token of main's, minted for its document and released
describe('appTaskBoardHost’s frames', () => {
  const TOKEN = 'ab'.repeat(16);
  const store = { current: () => true, wakesMaws: () => false, takesReopen: () => false, takesFiles: () => false, takesDefer: () => false, takesDismiss: () => false, link: () => 0 };

  it('asks main for a sealed token for each document, one a frame, answers its address, and releases the token once', async () => {
    const fake = fakeClient({ 'layout.sealedFrame': { token: TOKEN, url: `maws-artifact://${TOKEN}/frame.html` }, 'layout.releaseFrame': undefined });
    const host = appTaskBoardHost(fake.client, store);
    const first = await host.frame('<p>one</p>');
    const second = await host.frame('<p>one</p>');
    expect(fake.invoked('layout.sealedFrame')).toEqual([{ document: '<p>one</p>' }, { document: '<p>one</p>' }]); // none reused
    expect(first).toMatchObject({ ok: true, url: `maws-artifact://${TOKEN}/frame.html` });
    if (!first.ok || !second.ok) throw new Error('not framed');
    first.release();
    first.release();
    expect(fake.invoked('layout.releaseFrame')).toEqual([{ token: TOKEN }]);
  });
});

// The Task Board's B7 (§32, §37, Y20, Y23, Y35): a file staged over taskBoard.stage in pieces, in order, one file at a
// time; nothing of a file asked of a link that does not take files; a line with files held while it does not
describe('appTaskBoardHost’s files', () => {
  const PAGE = 1024 * 1024;
  const STAGED = { id: 'a'.repeat(64), kind: 'image/png' as const, bytes: 3 * PAGE };
  const decoded = (content: string) => Uint8Array.from(atob(content), (c) => c.charCodeAt(0));
  // three MiB whose every byte says where it stands, with a picture's head
  const threeMiB = () => {
    const bytes = new Uint8Array(3 * PAGE);
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = (i * 7 + (i >> 20)) & 0xff;
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    return bytes;
  };
  const steps = (answer: (step: { step: string; upload?: string; content?: string }) => unknown) => fakeClient({ 'taskBoard.stage': answer });
  const files = (fake: ReturnType<typeof fakeClient>, takesFiles = () => true, wait?: (ms: number) => Promise<void>, link: () => number | null = () => 0) =>
    appTaskBoardHost(fake.client, { current: () => true, wakesMaws: () => false, takesReopen: () => true, takesFiles, takesDefer: () => false, takesDismiss: () => false, link }, wait);

  it('stages a file as an upload begun, its bytes appended in pieces of a MiB in order, and committed', async () => {
    const fake = steps((step) => (step.step === 'begin' ? { ok: true, upload: 'u1' } : step.step === 'commit' ? { ok: true, file: STAGED } : { ok: true }));
    const bytes = threeMiB();
    expect(await files(fake).stage(new Blob([bytes]))).toEqual({ ok: true, file: STAGED });
    const asked = fake.invoked('taskBoard.stage') as { step: string; upload?: string; content?: string }[];
    expect(asked.map((step) => [step.step, step.upload])).toEqual([['begin', undefined], ['append', 'u1'], ['append', 'u1'], ['append', 'u1'], ['commit', 'u1']]);
    const received = asked.filter((step) => step.step === 'append').map((step) => decoded(step.content!));
    expect(received.map((piece) => piece.length)).toEqual([PAGE, PAGE, PAGE]);
    const whole = new Uint8Array(3 * PAGE);
    received.forEach((piece, i) => whole.set(piece, i * PAGE));
    expect(Buffer.from(whole).equals(Buffer.from(bytes)), 'the pieces are the file, in order').toBe(true);
  });

  it('drops an upload a piece failed in, and answers the refusal; a commit refused drops nothing, the commit having taken it', async () => {
    const tooLarge = steps((step) => (step.step === 'begin' ? { ok: true, upload: 'u1' } : step.step === 'append' ? { ok: false, why: 'too-large', message: 'too large' } : { ok: true }));
    expect(await files(tooLarge).stage(new Blob([threeMiB()]))).toEqual({ ok: false, why: 'too-large', message: 'too large' });
    await vi.waitFor(() => expect((tooLarge.invoked('taskBoard.stage') as { step: string }[]).map((step) => step.step)).toEqual(['begin', 'append', 'drop']));
    const full = steps((step) => (step.step === 'begin' ? { ok: true, upload: 'u2' } : step.step === 'commit' ? { ok: false, why: 'full', message: 'full' } : { ok: true }));
    expect(await files(full).stage(new Blob([new Uint8Array(8)]))).toEqual({ ok: false, why: 'full', message: 'full' });
    expect((full.invoked('taskBoard.stage') as { step: string }[]).map((step) => step.step)).toEqual(['begin', 'append', 'commit']);
    const old = steps((step) => (step.step === 'begin' ? { ok: true, upload: 'u3' } : step.step === 'commit' ? { ok: false, why: 'old-sminos', message: 'old' } : { ok: true }));
    expect(await files(old).stage(new Blob([new Uint8Array(8)]))).toEqual({ ok: false, why: 'failed', message: 'old' });
  });

  it('stages again from its start a file whose commit was answered busy', async () => {
    let commits = 0;
    const fake = steps((step) => (step.step === 'begin' ? { ok: true, upload: 'u1' } : step.step === 'commit' ? ((commits += 1), commits === 1 ? { ok: false, why: 'busy', message: 'The board was busy; try again.' } : { ok: true, file: STAGED }) : { ok: true }));
    const waits: number[] = [];
    expect(await files(fake, () => true, (ms) => (waits.push(ms), Promise.resolve())).stage(new Blob([new Uint8Array(8)]))).toEqual({ ok: true, file: STAGED });
    expect((fake.invoked('taskBoard.stage') as { step: string }[]).map((step) => step.step)).toEqual(['begin', 'append', 'commit', 'begin', 'append', 'commit']);
    expect(waits).toHaveLength(1);
  });

  it('sends no line with files while the link does not take them, new or sent before, and the same bytes once it does (Y35)', async () => {
    let takes = false;
    const fake = fakeClient();
    const host = files(fake, () => takes);
    const withFile = { ...line(), files: [{ id: 'a'.repeat(64), name: 'proof.png' }] };
    expect(await host.act(withFile)).toEqual({ ok: false, why: 'failed', message: BOARD_WORDS.filesWait });
    expect(fake.invoked('taskBoard.act')).toEqual([]);
    takes = true;
    const first = host.act(withFile);
    await fake.fail('taskBoard.act', 'taskBoard.act did not answer within its budget', 'timeout');
    await first;
    takes = false;
    expect(await host.act(withFile)).toEqual({ ok: false, why: 'failed', message: BOARD_WORDS.filesWait });
    expect(fake.invoked('taskBoard.act')).toHaveLength(1);
    takes = true;
    const second = host.act(withFile);
    await fake.reply('taskBoard.act', applied());
    await second;
    expect((fake.invoked('taskBoard.act') as { lines: string[] }[]).map((call) => call.lines)).toEqual([[lineText(withFile)], [lineText(withFile)]]);
  });

  it('stops an upload once its link moves or no longer takes files: no further piece and no commit; dropped on the link it began on, and never on the next', async () => {
    for (const lose of ['link', 'files'] as const) {
      let link = 0;
      let takes = true;
      const fake = steps((step) => {
        if (step.step === 'append') {
          if (lose === 'link') link = 1;
          else takes = false;
        }
        return step.step === 'begin' ? { ok: true, upload: 'u1' } : step.step === 'commit' ? { ok: true, file: STAGED } : { ok: true };
      });
      expect(await files(fake, () => takes, undefined, () => link).stage(new Blob([threeMiB()])), lose).toMatchObject({ ok: false, why: 'failed' });
      const expected = lose === 'link' ? ['begin', 'append'] : ['begin', 'append', 'drop'];
      await vi.waitFor(() => expect((fake.invoked('taskBoard.stage') as { step: string }[]).map((step) => step.step), lose).toEqual(expected));
      await new Promise((settled) => setTimeout(settled, 0));
      expect((fake.invoked('taskBoard.stage') as { step: string }[]).map((step) => step.step), lose).toEqual(expected);
    }
  });

  it('stages a file under the link it was admitted under: admitted before the link moved, nothing of it is asked', async () => {
    let link = 0;
    const fake = steps(() => ({ ok: true }));
    const host = files(fake, () => true, undefined, () => link);
    const admitted = host.admit();
    link = 1;
    expect(await host.stage(new Blob([new Uint8Array(8)]), admitted)).toMatchObject({ ok: false, why: 'failed' });
    expect(fake.invoked('taskBoard.stage')).toEqual([]);
  });

  it('lets a line go at the door’s file-missing for its key, which is a verdict', async () => {
    let current = true;
    const fake = fakeClient();
    const host = appTaskBoardHost(fake.client, { current: () => current, wakesMaws: () => false, takesReopen: () => true, takesFiles: () => true, takesDefer: () => false, takesDismiss: () => false, link: () => 0 });
    const withFile = { ...line(), files: [{ id: 'a'.repeat(64), name: 'proof.png' }] };
    const first = host.act(withFile);
    await fake.reply('taskBoard.act', { ok: true, verdicts: [], fileMissing: [PRESSED] });
    await first;
    current = false;
    expect(await host.act(withFile)).toMatchObject({ ok: false, message: TASKS.notRead });
    expect(fake.invoked('taskBoard.act')).toHaveLength(1);
  });
});
