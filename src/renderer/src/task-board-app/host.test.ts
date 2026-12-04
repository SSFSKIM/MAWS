// The app's TaskBoardHost (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §18; Q5, Q7; B2's P10, P11): one
// line a call as `lineText` writes it, no new line for a task that is not current, the same bytes again for a line the
// door gave no verdict, and the wake's word read from the store each time.
import { describe, expect, it, vi } from 'vitest';
import { doneLine, lineText, reopenLine } from '@shared/task-board/lines';
import type { BoardActLine, BoardActResult } from '@shared/task-board/model';
import { fakeClient } from '../../../../test/support/fake-client';
import { answered, EMPTY_BOARD_MEMORY, press, taskMemory, wakeChoice } from '../task-board';
import { pinTask } from '../task-board/test-support/pin';
import { TASKS } from './copy';
import { appTaskBoardHost } from './host';

const PRESSED = '5eed0000-0000-4000-8000-00000000c001'; // a press's key, in the pin's own form
const line = (key = PRESSED) => doneLine({ key, task: 't1', revision: 2, text: 'logged in with account B', wake: null });
const wakeOf = (pressed: BoardActLine) => ('wake' in pressed ? pressed.wake : undefined);
const applied = (key = PRESSED): BoardActResult => ({ ok: true, verdicts: [{ v: 1, key, act: 'done', verdict: 'applied', task: 't1', revision: 2, state: 'done', outcome: 't1.1', told: 'next-start' }] });

function setup(current = true, wakesMaws = false, takesReopen = true) {
  const fake = fakeClient();
  const store = { current: () => current, wakesMaws: () => wakesMaws, takesReopen: () => takesReopen };
  return { fake, store, host: appTaskBoardHost(fake.client, store) };
}

describe('appTaskBoardHost', () => {
  it('hands the door one line, as lineText writes it, and answers its result', async () => {
    const { fake, host } = setup();
    const answered = host.act(line());
    expect(fake.invoked('taskBoard.act')).toEqual([{ lines: [lineText(line())] }]);
    await fake.reply('taskBoard.act', applied());
    expect(await answered).toEqual(applied());
  });

  it('makes no call for a new line on a task that is not current, and answers it failed', async () => {
    const { fake, host } = setup(false);
    expect(await host.act(line())).toEqual({ ok: false, why: 'failed', message: TASKS.notRead });
    expect(fake.invoked('taskBoard.act')).toEqual([]);
    expect(host.current('t1')).toBe(false);
  });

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

    it('says whether the door takes one from the store, each time it is asked', () => {
      const { store, host } = setup(true, false, false);
      expect(host.takesReopen).toBe(false);
      store.takesReopen = () => true;
      expect(host.takesReopen).toBe(true);
    });

    it('makes no call for a new one while the door is not known to take it, and makes one for a task that is not current', async () => {
      const { fake, store, host } = setup(false, false, false);
      expect(await host.act(REOPEN)).toEqual({ ok: false, why: 'failed', message: expect.any(String) });
      expect(fake.invoked('taskBoard.act')).toEqual([]);
      store.takesReopen = () => true;
      const going = host.act(REOPEN);
      expect(fake.invoked('taskBoard.act')).toEqual([{ lines: [lineText(REOPEN)] }]);
      await fake.reply('taskBoard.act', reopened());
      expect(await going).toEqual(reopened());
    });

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

  it('answers a call that rejects as failed', async () => {
    const fake = fakeClient();
    const client = { ...fake.client, invoke: () => Promise.reject(new Error('the bridge is gone')) };
    const host = appTaskBoardHost(client, { current: () => true, wakesMaws: () => false, takesReopen: () => false });
    expect(await host.act(line())).toEqual({ ok: false, why: 'failed', message: 'the bridge is gone' });
  });

  it('reads whether MAWS wakes a MAWS-run session from the store each time it is asked', () => {
    let wakes = false;
    const fake = fakeClient();
    const host = appTaskBoardHost(fake.client, { current: () => true, wakesMaws: () => wakes, takesReopen: () => false });
    expect(host.wakesMawsSessions).toBe(false);
    wakes = true;
    expect(host.wakesMawsSessions).toBe(true);
  });

  it('mints a lower-case UUID for each press', () => {
    const { host } = setup();
    const keys = [host.newKey(), host.newKey()];
    for (const key of keys) expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('opens an http or https link in the system’s browser, and no other', () => {
    const fake = fakeClient({ 'layout.openExternal': undefined });
    const host = appTaskBoardHost(fake.client, { current: () => true, wakesMaws: () => false, takesReopen: () => false });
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
  const served = (size: number, kind = 'image/png', change: (input: { offset: number }) => Partial<{ kind: string; bytes: number }> = () => ({})) => {
    const whole = new Uint8Array(size);
    whole.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (let i = 8; i < size; i += 1) whole[i] = i % 251;
    return { whole, answer: (input: { offset: number; length: number }) => ({ ok: true, kind, bytes: size, content: b64(whole.subarray(input.offset, input.offset + input.length)), ...change(input) }) };
  };
  const host = (file: unknown) => appTaskBoardHost(fakeClient({ 'taskBoard.file': file }).client, { current: () => true, wakesMaws: () => false, takesReopen: () => false });

  it('reads the file in pages until its size, each asked as ATTACHED_PAGE_BYTES, and answers an object URL of the bytes in order', async () => {
    // pages of four bytes, shorter than asked, as a last page is: the host reads on from where each ended
    const { whole, answer } = served(10);
    const fake = fakeClient({ 'taskBoard.file': (input: { offset: number; length: number }) => answer({ offset: input.offset, length: Math.min(input.length, 4) }) });
    const made: Blob[] = [];
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => (made.push(blob as Blob), 'blob:test/1'));
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    try {
      const load = await appTaskBoardHost(fake.client, { current: () => true, wakesMaws: () => false, takesReopen: () => false }).file(ID, 'image/png', new AbortController().signal);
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
    expect(await host(served(10, 'image/png', () => ({ bytes: 16 * 1024 * 1024 + 1 })).answer).file(ID, 'image/png', new AbortController().signal)).toEqual({ ok: false, why: 'gone' });
  });

  it('answers failed for a page whose size or kind is not the first’s, a page that moves nothing, and a read its signal ended', async () => {
    const otherSize = served(PAGE + 1, 'image/png', ({ offset }) => (offset > 0 ? { bytes: PAGE + 2 } : {}));
    expect(await host(otherSize.answer).file(ID, 'image/png', new AbortController().signal)).toEqual({ ok: false, why: 'failed' });
    const otherKind = served(PAGE + 1, 'image/png', ({ offset }) => (offset > 0 ? { kind: 'image/gif' } : {}));
    expect(await host(otherKind.answer).file(ID, 'image/png', new AbortController().signal)).toEqual({ ok: false, why: 'failed' });
    expect(await host({ ok: true, kind: 'image/png', bytes: 10, content: '' }).file(ID, 'image/png', new AbortController().signal)).toEqual({ ok: false, why: 'failed' });
    const ended = new AbortController();
    ended.abort();
    const fake = fakeClient({ 'taskBoard.file': served(10).answer });
    expect(await appTaskBoardHost(fake.client, { current: () => true, wakesMaws: () => false, takesReopen: () => false }).file(ID, 'image/png', ended.signal)).toEqual({ ok: false, why: 'failed' });
    expect(fake.invoked('taskBoard.file')).toEqual([]);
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

  it('answers failed for a call the wire did not carry', async () => {
    const { fake, host: wired } = setup();
    const load = wired.file(ID, 'image/png', new AbortController().signal);
    await fake.fail('taskBoard.file', 'no daemon on the link', 'host_unavailable');
    expect(await load).toEqual({ ok: false, why: 'failed' });
  });
});

// The Task Board's B7 (§34, §36, Y26, Y27): a frame at a sealed token of main's, minted for its document and released
describe('appTaskBoardHost’s frames', () => {
  const TOKEN = 'ab'.repeat(16);
  const store = { current: () => true, wakesMaws: () => false, takesReopen: () => false };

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

  it('answers no address where main refused the token, or the wire did not carry the call', async () => {
    const refused = fakeClient();
    const host = appTaskBoardHost(refused.client, store);
    const asked = host.frame('<p>one</p>');
    await refused.fail('layout.sealedFrame', 'too many file frames in this window');
    expect(await asked).toEqual({ ok: false });
    const gone = appTaskBoardHost({ ...fakeClient().client, invoke: () => Promise.reject(new Error('the bridge is gone')) }, store);
    expect(await gone.frame('<p>one</p>')).toEqual({ ok: false });
  });

  it('opens a frame’s link as a body’s, in the system’s browser', () => {
    const fake = fakeClient({ 'layout.openExternal': undefined });
    appTaskBoardHost(fake.client, store).open('https://example.com/a');
    expect(fake.invoked('layout.openExternal')).toEqual([{ url: 'https://example.com/a' }]);
  });
});
