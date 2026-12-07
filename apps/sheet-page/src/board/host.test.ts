// The page's TaskBoardHost (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §12, §13; P11, P12, P21):
// a new line goes out only for a task read on the present connection, a line sent before goes again as it was, the
// wake word is the board's last read's, and a key is a lower-case UUID made without a secure context's API (T21).
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StageAnswer } from '@shared/attached-files/stage';
import { commentLine, deferLine, dismissLine, doneLine, lineText, reopenLine, undeferLine } from '@shared/task-board/lines';
import type { BoardActLine, BoardActResult } from '@shared/task-board/model';
import type { BoardApi } from '../api';
import { BOARD_WORDS } from '../../../../src/renderer/src/task-board';
import { saveBytes } from '../../../../src/renderer/src/attached-files';
import { pageBoardHost, withDefers, withDismisses } from './host';

const KEY = '5eed0000-0000-4000-8000-00000000c001';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const APPLIED: BoardActResult = { ok: true, verdicts: [{ v: 1, key: KEY, act: 'done', verdict: 'applied', task: 't1', revision: 2, state: 'done', outcome: 't1.1', told: 'next-start' }] };

const BUSY: BoardActResult = { ok: false, why: 'busy', message: 'The board is busy.' };

function harness(current: (task: string) => boolean = () => true, wakesMaws = () => false, answer: () => BoardActResult = () => APPLIED, takesReopen = () => true, takesFiles = () => true) {
  const sent: BoardActLine[][] = [];
  let pairing = 0;
  const api = { act: vi.fn(async (lines: readonly BoardActLine[]) => (sent.push([...lines]), answer())), file: vi.fn(), frame: vi.fn(), stage: vi.fn(), linked: vi.fn() };
  return { host: pageBoardHost({ api, current, pairing: () => pairing, link: () => 0, wakesMaws, takesReopen, takesFiles }), api, sent, repair: () => void (pairing += 1) };
}

afterEach(() => vi.restoreAllMocks());

describe('the page’s board host', () => {
  it('hands the door one line a press and answers what the door answered', async () => {
    const { host, sent } = harness();
    const line = doneLine({ key: KEY, task: 't1', revision: 2, text: 'logged in', wake: null });
    expect(await host.act(line)).toEqual(APPLIED);
    expect(sent).toEqual([[line]]);
  });

  it('sends no new line for a task not read on the present connection, and answers it failed (P21)', async () => {
    const { host, api } = harness(() => false);
    expect(await host.act(doneLine({ key: KEY, task: 't1', revision: 2, text: '', wake: true }))).toEqual({ ok: false, why: 'failed', message: expect.any(String) });
    expect(api.act).not.toHaveBeenCalled();
  });

  it('sends a line it sent before and not yet answered again as it was, current or not, whatever line it is handed under that key (P11)', async () => {
    let current = true;
    const { host, sent } = harness(() => current, undefined, () => BUSY);
    const first = commentLine({ key: KEY, task: 't1', text: 'which account?', wake: true });
    await host.act(first);
    current = false;
    await host.act({ ...first, text: 'something else' });
    expect(sent).toEqual([[first], [first]]);
  });

  it('keeps a line only until the door answered its act with a verdict, or refused it whole', async () => {
    let answer: BoardActResult = APPLIED;
    let current = true;
    const { host, api } = harness(() => current, undefined, () => answer);
    const line = doneLine({ key: KEY, task: 't1', revision: 2, text: '', wake: null });
    await host.act(line);
    current = false;
    expect(await host.act(line)).toMatchObject({ ok: false, why: 'failed' }); // answered: a new line, on a task not current
    expect(api.act).toHaveBeenCalledTimes(1);
    current = true;
    answer = { ok: false, why: 'refused', message: 'The door took none of these.' };
    const other = { ...line, key: '5eed0000-0000-4000-8000-00000000c009' };
    await host.act(other);
    current = false;
    await host.act(other);
    expect(api.act).toHaveBeenCalledTimes(2);
  });

  it('keeps no line under another pairing', async () => {
    let current = true;
    const { host, api, repair } = harness(() => current, undefined, () => BUSY);
    const line = commentLine({ key: KEY, task: 't1', text: 'which account?', wake: null });
    await host.act(line);
    current = false;
    repair();
    expect(await host.act(line)).toMatchObject({ ok: false, why: 'failed' });
    expect(api.act).toHaveBeenCalledTimes(1);
  });

  it('asks whether a task is current of the surface, at the moment it is asked', () => {
    const asked: string[] = [];
    const { host } = harness((task) => (asked.push(task), task === 't1'));
    expect(host.current('t1')).toBe(true);
    expect(host.current('t2')).toBe(false);
    expect(asked).toEqual(['t1', 't2']);
  });

  it('reads whether MAWS wakes a MAWS-run session from the board’s last read, each time it is asked (P12)', () => {
    let wakes = false;
    const { host } = harness(undefined, () => wakes);
    expect(host.wakesMawsSessions).toBe(false);
    wakes = true;
    expect(host.wakesMawsSessions).toBe(true);
  });

  // The Task Board's B6 (§28, W19): a reopen is gated by the door's version read on the present connection, never by P21
  describe('a reopen', () => {
    const REOPEN = reopenLine({ key: KEY, task: 't8', revision: 2, text: 'wrong month' });
    const REOPENED: BoardActResult = { ok: true, verdicts: [], reopened: [{ v: 1, key: KEY, act: 'reopen', verdict: 'applied', task: 't8', revision: 3, state: 'open' }] };

    it('says whether the door takes one from the store, each time it is asked', () => {
      let takes = false;
      const { host } = harness(undefined, undefined, undefined, () => takes);
      expect(host.takesReopen).toBe(false);
      takes = true;
      expect(host.takesReopen).toBe(true);
    });

    it('sends a new one only while the door is known to take it, and never holds it to the task being current', async () => {
      let takes = false;
      const { host, api, sent } = harness(() => false, undefined, () => REOPENED, () => takes);
      expect(await host.act(REOPEN)).toEqual({ ok: false, why: 'failed', message: expect.any(String) });
      expect(api.act).not.toHaveBeenCalled();
      takes = true;
      expect(await host.act(REOPEN)).toEqual(REOPENED);
      expect(sent).toEqual([[REOPEN]]);
    });

    it('holds one it sent before and not yet answered while the door is not known to take it, then sends it again as it was, under its key (X2; P11)', async () => {
      let takes = true;
      let answer: BoardActResult = BUSY;
      const { host, api, sent } = harness(() => false, undefined, () => answer, () => takes);
      await host.act(REOPEN);
      takes = false; // a reconnect to an older door: its snapshot says it takes none
      expect(await host.act({ ...REOPEN, text: 'something else' }), 'not sent: answered as a line that did not go').toEqual({ ok: false, why: 'failed', message: expect.any(String) });
      expect(api.act, 'nothing goes to a door known not to take it').toHaveBeenCalledTimes(1);
      takes = true;
      answer = REOPENED;
      expect(await host.act({ ...REOPEN, text: 'something else' })).toEqual(REOPENED);
      expect(sent, 'the line kept under its key, byte for byte').toEqual([[REOPEN], [REOPEN]]);
    });

    it('is answered by its verdict in `reopened`: the line is let go then, and the key is a new line again', async () => {
      let takes = true;
      const { host, api } = harness(() => true, undefined, () => REOPENED, () => takes);
      await host.act(REOPEN);
      takes = false;
      expect(await host.act(REOPEN)).toMatchObject({ ok: false, why: 'failed' });
      expect(api.act).toHaveBeenCalledTimes(1);
    });
  });

  // The Task Board's B8 (§42, L16, L20): the board's view hands the page's host on with the store's word on deferrals
  describe('a deferral and a Move to Open (B8)', () => {
    const DEFER = deferLine({ key: KEY, task: 't1', revision: 2, text: 'after the release', until: '2099-12-10', wake: null });
    const UNDEFER = undeferLine({ key: KEY, task: 't1' });
    const DEFERRED: BoardActResult = { ok: true, verdicts: [], deferred: [{ v: 1, key: KEY, act: 'defer', verdict: 'applied', task: 't1', revision: 2, state: 'open', outcome: 't1.1', told: 'now' }] };

    it('says whether the door and the service take one from the store, each time it is asked; everything else is the host’s own', () => {
      let takes = false;
      let wakes = false;
      const { host } = harness(undefined, () => wakes);
      const deferring = withDefers(host, () => takes);
      expect(deferring.takesDefer).toBe(false);
      takes = true;
      expect(deferring.takesDefer).toBe(true);
      wakes = true;
      expect([deferring.wakesMawsSessions, deferring.takesReopen, deferring.takesFiles, deferring.current('t1')]).toEqual([true, true, true, true]);
      expect(deferring.file).toBe(host.file);
      expect(deferring.newKey()).toMatch(UUID);
    });

    it('sends either only while the store says so, a new one only for a task that is current, and makes no request otherwise', async () => {
      let takes = false;
      let current = true;
      const { host, api, sent } = harness(() => current, undefined, () => DEFERRED);
      const deferring = withDefers(host, () => takes);
      expect(await deferring.act(DEFER)).toEqual({ ok: false, why: 'failed', message: BOARD_WORDS.deferNotRead });
      expect(await deferring.act(UNDEFER)).toMatchObject({ ok: false, why: 'failed' });
      expect(api.act).not.toHaveBeenCalled();
      takes = true;
      current = false;
      expect(await deferring.act(DEFER), 'a card not current sends no new line (L20)').toMatchObject({ ok: false, why: 'failed' });
      expect(api.act).not.toHaveBeenCalled();
      current = true;
      expect(await deferring.act(DEFER)).toEqual(DEFERRED);
      expect(sent).toEqual([[DEFER]]);
      const done = doneLine({ key: '5eed0000-0000-4000-8000-00000000c002', task: 't1', revision: 2, text: '', wake: null });
      takes = false;
      await deferring.act(done);
      expect(sent.at(-1), 'every other line is the host’s own to send').toEqual([done]);
    });

    it('holds one it sent before and not yet answered while the store does not say so, then sends it again as it was, under its key (P11)', async () => {
      let takes = true;
      let answer: BoardActResult = BUSY;
      const { host, api, sent } = harness(() => true, undefined, () => answer);
      const deferring = withDefers(host, () => takes);
      await deferring.act(DEFER);
      takes = false;
      expect(await deferring.act(DEFER)).toMatchObject({ ok: false, why: 'failed' });
      expect(api.act).toHaveBeenCalledTimes(1);
      takes = true;
      answer = DEFERRED;
      expect(await deferring.act({ ...DEFER, text: 'something else' })).toEqual(DEFERRED);
      expect(sent, 'the line kept under its key, byte for byte').toEqual([[DEFER], [DEFER]]);
    });

    it('judges the line kept under a key, not the one it is handed: a deferral kept is held whatever act comes under its key, and a done kept goes', async () => {
      let takes = true;
      const { host, api, sent } = harness(() => true, undefined, () => BUSY);
      const deferring = withDefers(host, () => takes);
      await deferring.act(DEFER);
      takes = false;
      const done = doneLine({ key: KEY, task: 't1', revision: 2, text: '', wake: null });
      expect(await deferring.act(done), 'the deferral kept under the key is held').toEqual({ ok: false, why: 'failed', message: BOARD_WORDS.deferNotRead });
      expect(api.act).toHaveBeenCalledTimes(1);
      const other = harness(() => true, undefined, () => BUSY);
      const plain = withDefers(other.host, () => false);
      await plain.act(done);
      await plain.act(DEFER);
      expect(other.sent, 'the done kept under the key goes again as it was').toEqual([[done], [done]]);
      expect(sent).toEqual([[DEFER]]);
    });
  });

  // The Task Board's B8 (§47, L36, L39): the board's view hands the page's host on with the store's word on dismissals too
  describe('a dismissal (B8, M6)', () => {
    const DISMISS = dismissLine({ key: KEY, task: 't1', revision: 2, text: 'already merged' });
    const DISMISSED: BoardActResult = { ok: true, verdicts: [], dismissed: [{ v: 1, key: KEY, act: 'dismiss', verdict: 'applied', task: 't1', revision: 2, state: 'done' }] };

    it('says whether the door and the service take one from the store, each time it is asked; everything else is the host’s own, its word on deferrals among it', () => {
      let takes = false;
      const { host } = harness();
      const dismissing = withDismisses(withDefers(host, () => true), () => takes);
      expect(dismissing.takesDismiss).toBe(false);
      takes = true;
      expect(dismissing.takesDismiss).toBe(true);
      expect([dismissing.takesDefer, dismissing.takesReopen, dismissing.current('t1')]).toEqual([true, true, true]);
      expect(dismissing.file).toBe(host.file);
    });

    it('sends one only while the store says so, a new one only for a task that is current, and makes no request otherwise', async () => {
      let takes = false;
      let current = true;
      const { host, api, sent } = harness(() => current, undefined, () => DISMISSED);
      const dismissing = withDismisses(host, () => takes);
      expect(await dismissing.act(DISMISS)).toEqual({ ok: false, why: 'failed', message: BOARD_WORDS.dismissNotRead });
      expect(api.act).not.toHaveBeenCalled();
      takes = true;
      current = false;
      expect(await dismissing.act(DISMISS), 'a card not current sends no new line (L39)').toMatchObject({ ok: false, why: 'failed' });
      expect(api.act).not.toHaveBeenCalled();
      current = true;
      expect(await dismissing.act(DISMISS)).toEqual(DISMISSED);
      expect(sent).toEqual([[DISMISS]]);
      const done = doneLine({ key: '5eed0000-0000-4000-8000-00000000c002', task: 't1', revision: 2, text: '', wake: null });
      takes = false;
      await dismissing.act(done);
      expect(sent.at(-1), 'every other line is the host’s own to send').toEqual([done]);
    });

    it('holds one it sent before and not yet answered while the store does not say so, then sends it again as it was, under its key (P11)', async () => {
      let takes = true;
      let answer: BoardActResult = BUSY;
      const { host, api, sent } = harness(() => true, undefined, () => answer);
      const dismissing = withDismisses(host, () => takes);
      await dismissing.act(DISMISS);
      takes = false;
      expect(await dismissing.act(DISMISS)).toMatchObject({ ok: false, why: 'failed' });
      expect(api.act).toHaveBeenCalledTimes(1);
      takes = true;
      answer = DISMISSED;
      expect(await dismissing.act({ ...DISMISS, text: 'something else' })).toEqual(DISMISSED);
      expect(sent, 'the line kept under its key, byte for byte').toEqual([[DISMISS], [DISMISS]]);
    });

    it('judges the line kept under a key, not the one it is handed: a dismissal kept is held whatever act comes under its key, and a done kept goes', async () => {
      let takes = true;
      const { host, api, sent } = harness(() => true, undefined, () => BUSY);
      const dismissing = withDismisses(withDefers(host, () => true), () => takes);
      await dismissing.act(DISMISS);
      takes = false;
      const done = doneLine({ key: KEY, task: 't1', revision: 2, text: '', wake: null });
      expect(await dismissing.act(done), 'the dismissal kept under the key is held').toEqual({ ok: false, why: 'failed', message: BOARD_WORDS.dismissNotRead });
      expect(api.act).toHaveBeenCalledTimes(1);
      expect(sent).toEqual([[DISMISS]]);
      const other = harness(() => true, undefined, () => BUSY);
      const plain = withDismisses(other.host, () => false);
      await plain.act(done);
      await plain.act(DISMISS);
      expect(other.sent, 'the done kept under the key goes again as it was').toEqual([[done], [done]]);
    });

    it('forgets what it kept at a pairing’s change, so a line handed under a key then is judged as itself', async () => {
      let takes = true;
      const { host, sent, repair } = harness(() => true, undefined, () => BUSY);
      const dismissing = withDismisses(host, () => takes);
      const done = doneLine({ key: KEY, task: 't1', revision: 2, text: '', wake: null });
      await dismissing.act(done);
      repair();
      takes = false;
      expect(await dismissing.act(DISMISS), 'a new line under the new pairing, held').toEqual({ ok: false, why: 'failed', message: BOARD_WORDS.dismissNotRead });
      expect(sent).toEqual([[done]]);
    });
  });

  it('makes a key a lower-case UUID from getRandomValues, never randomUUID (T21)', () => {
    const randomUUID = vi.spyOn(crypto, 'randomUUID');
    const { host } = harness();
    const keys = new Set(Array.from({ length: 50 }, () => host.newKey()));
    expect(keys.size).toBe(50);
    for (const key of keys) expect(key).toMatch(UUID);
    expect(randomUUID).not.toHaveBeenCalled();
  });

  it('opens a link in a new tab with no opener and no referrer', () => {
    const open = vi.fn();
    const host = pageBoardHost({ api: { act: vi.fn(), file: vi.fn(), frame: vi.fn(), stage: vi.fn(), linked: vi.fn() }, current: () => true, pairing: () => 0, link: () => 0, wakesMaws: () => false, takesReopen: () => false, takesFiles: () => false, open });
    host.openLink('https://console.example.com/login');
    expect(open).toHaveBeenCalledWith('https://console.example.com/login', '_blank', 'noopener,noreferrer');
  });
});

// The Task Board's B7 (§35, Y18): a file's bytes drawn from an object URL the card releases
describe('the page’s board host’s files', () => {
  const ID = 'cd'.repeat(32);
  const files = (answer: Awaited<ReturnType<BoardApi['file']>>) => {
    const file = vi.fn(async () => answer);
    return { host: pageBoardHost({ api: { act: vi.fn(), file, frame: vi.fn(), stage: vi.fn(), linked: vi.fn() }, current: () => true, pairing: () => 0, link: () => 0, wakesMaws: () => false, takesReopen: () => false, takesFiles: () => false }), file };
  };

  it('asks the api for the file under the card’s signal and answers an object URL of its bytes, which release revokes', async () => {
    const bytes = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });
    const { host, file } = files({ ok: true, kind: 'image/png', bytes });
    const create = vi.spyOn(URL, 'createObjectURL');
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const signal = new AbortController().signal;
    const load = await host.file(ID, 'image/png', signal);
    expect(file).toHaveBeenCalledWith(ID, signal);
    if (!load.ok) throw new Error('not loaded');
    expect(load.url).toMatch(/^blob:/);
    expect(create).toHaveBeenCalledWith(bytes); // the bytes as they came, already of the kind
    load.release();
    expect(revoke).toHaveBeenCalledWith(load.url);
  });

  it('answers gone for bytes the service read as another kind than the record’s, or past the kind’s bound, and passes on what the api answered', async () => {
    expect(await files({ ok: true, kind: 'video/mp4', bytes: new Blob([new Uint8Array(4)]) }).host.file(ID, 'image/png', new AbortController().signal)).toEqual({ ok: false, why: 'gone' });
    expect(await files({ ok: true, kind: 'image/png', bytes: new Blob([new Uint8Array(16 * 1024 * 1024 + 1)]) }).host.file(ID, 'image/png', new AbortController().signal)).toEqual({ ok: false, why: 'gone' });
    expect(await files({ ok: false, why: 'gone' }).host.file(ID, 'image/png', new AbortController().signal)).toEqual({ ok: false, why: 'gone' });
    expect(await files({ ok: false, why: 'failed' }).host.file(ID, 'image/png', new AbortController().signal)).toEqual({ ok: false, why: 'failed' });
  });
});

// The Task Board's B9 (§52, J9): a linked copy fetched whole from the page's own data route, its kind judged from its
// bytes and never from a header; and a copy saved as a download through an anchor in no document, with no navigation.
describe('the page’s board host’s linked copies', () => {
  const ID = 'ef'.repeat(32);
  const copies = (answer: Awaited<ReturnType<BoardApi['linked']>>, save?: (name: string, bytes: Uint8Array) => void) => {
    const linked = vi.fn(async () => answer);
    return { host: pageBoardHost({ api: { act: vi.fn(), file: vi.fn(), frame: vi.fn(), stage: vi.fn(), linked }, current: () => true, pairing: () => 0, link: () => 0, wakesMaws: () => false, takesReopen: () => false, takesFiles: () => false, save }), linked };
  };

  it('asks the api for the copy under the card’s signal and answers its bytes with the kind they have', async () => {
    const text = new TextEncoder().encode('<script>alert(1)</script>');
    const { host, linked } = copies({ ok: true, bytes: text });
    const signal = new AbortController().signal;
    expect(await host.linked(ID, signal)).toEqual({ ok: true, kind: 'text/plain', bytes: text });
    expect(linked).toHaveBeenCalledWith(ID, signal);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    expect(await copies({ ok: true, bytes: png }).host.linked(ID, signal)).toMatchObject({ ok: true, kind: 'image/png' });
    expect(await copies({ ok: true, bytes: new Uint8Array([0, 1, 2]) }).host.linked(ID, signal)).toMatchObject({ ok: true, kind: 'application/octet-stream' });
  });

  it('answers gone for bytes past their kind’s bound, and passes on what the api answered', async () => {
    const signal = new AbortController().signal;
    expect(await copies({ ok: true, bytes: new Uint8Array(16 * 1024 * 1024 + 1).fill(0x61) }).host.linked(ID, signal)).toEqual({ ok: false, why: 'gone' });
    expect(await copies({ ok: false, why: 'gone' }).host.linked(ID, signal)).toEqual({ ok: false, why: 'gone' });
    expect(await copies({ ok: false, why: 'failed' }).host.linked(ID, signal)).toEqual({ ok: false, why: 'failed' });
  });

  it('hands its own save on, and saves through `saveBytes` by default', () => {
    const own = vi.fn();
    expect(copies({ ok: false, why: 'gone' }, own).host.save).toBe(own);
    expect(copies({ ok: false, why: 'gone' }).host.save).toBe(saveBytes);
  });
});

// The Task Board's B7 (§36, Y25, Y27): a frame at a ticket minted for its document, and a frame's link opened as a body's
describe('the page’s board host’s frames', () => {
  const URL_OF_FRAME = `http://sealed-frame.localhost:4123/${'A'.repeat(43)}`;

  it('mints a ticket for each document it is handed, one call a frame, and answers its address; a refusal is no address', async () => {
    const frame = vi.fn<BoardApi['frame']>(async () => ({ ok: true, url: URL_OF_FRAME }));
    const host = pageBoardHost({ api: { act: vi.fn(), file: vi.fn(), frame, stage: vi.fn(), linked: vi.fn() }, current: () => true, pairing: () => 0, link: () => 0, wakesMaws: () => false, takesReopen: () => false, takesFiles: () => false });
    const first = await host.frame('<p>one</p>');
    const second = await host.frame('<p>one</p>');
    expect(frame.mock.calls).toEqual([['<p>one</p>'], ['<p>one</p>']]); // none reused
    expect(first).toMatchObject({ ok: true, url: URL_OF_FRAME });
    if (first.ok) first.release(); // forgets it: nothing is asked of the page server
    expect(second.ok).toBe(true);
    expect(frame).toHaveBeenCalledTimes(2);
    frame.mockResolvedValueOnce({ ok: false, why: 'failed' });
    expect(await host.frame('<p>two</p>')).toEqual({ ok: false });
  });

  it('opens a frame’s link as a body’s: a new tab with no opener and no referrer', () => {
    const open = vi.fn();
    const host = pageBoardHost({ api: { act: vi.fn(), file: vi.fn(), frame: vi.fn(), stage: vi.fn(), linked: vi.fn() }, current: () => true, pairing: () => 0, link: () => 0, wakesMaws: () => false, takesReopen: () => false, takesFiles: () => false, open });
    host.open('https://example.com/a');
    expect(open).toHaveBeenCalledWith('https://example.com/a', '_blank', 'noopener,noreferrer');
  });
});

// The Task Board's B7 (§37, Y23, Y35; J1 b): a file staged one at a time, a busy waited out; nothing of a file asked
// while the connection does not take files; a line with files, new or sent before, held while it does not
describe('the page’s board host’s files', () => {
  const FILE = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])]);
  const STAGED = { ok: true as const, file: { id: '4dace030c5812a646f2bca6b76c57bbf65830c68e79629b9df1024d14c7e6ad7', kind: 'image/png' as const, bytes: 8 } };
  const WITH_FILE = commentLine({ key: KEY, task: 't1', text: '', wake: null, files: [{ id: STAGED.file.id, name: 'shot.png' }] });

  function staging(takesFiles: () => boolean, answers: StageAnswer[], at = { pairing: 0, link: 0 as number | null }, wait: (ms: number) => Promise<void> = () => Promise.resolve()) {
    const stage = vi.fn<(file: Blob) => Promise<StageAnswer>>(() => Promise.resolve(answers.shift() ?? STAGED));
    const waits: number[] = [];
    const host = pageBoardHost({ api: { act: vi.fn(), file: vi.fn(), frame: vi.fn(), stage, linked: vi.fn() }, current: () => true, pairing: () => at.pairing, link: () => at.link, wakesMaws: () => false, takesReopen: () => true, takesFiles, wait: (ms) => (waits.push(ms), wait(ms)) });
    return { host, stage, waits };
  }

  it('stages a file through the page’s route while the connection takes files, and says it does', async () => {
    let takes = true;
    const { host, stage } = staging(() => takes, []);
    expect(host.takesFiles).toBe(true);
    expect(await host.stage(FILE)).toEqual(STAGED);
    expect(stage).toHaveBeenCalledWith(FILE);
    takes = false;
    expect(host.takesFiles).toBe(false);
    expect(await host.stage(FILE)).toMatchObject({ ok: false, why: 'failed' });
    expect(stage, 'nothing asked of a connection that does not take files').toHaveBeenCalledTimes(1);
  });

  it('sends a staging answered busy again after a wait, one staging at a time (J1 b)', async () => {
    const { host, stage, waits } = staging(() => true, [{ ok: false, why: 'busy', message: 'busy' }]);
    const first = host.stage(FILE);
    const second = host.stage(FILE);
    expect(await first).toEqual(STAGED);
    expect(await second).toEqual(STAGED);
    expect(stage).toHaveBeenCalledTimes(3);
    expect(waits).toHaveLength(1);
  });

  it('sends no line with files while the connection does not take them, new or sent before, and sends it as it was once it does (Y35)', async () => {
    let takes = false;
    const { host, sent, api } = harness(() => true, () => false, () => ({ ok: false, why: 'failed', message: 'no answer' }), () => true, () => takes);
    expect(await host.act(WITH_FILE)).toEqual({ ok: false, why: 'failed', message: BOARD_WORDS.filesWait });
    expect(api.act).not.toHaveBeenCalled();
    takes = true;
    await host.act(WITH_FILE); // sent, its answer lost
    takes = false;
    expect(await host.act({ ...WITH_FILE, text: 'changed' })).toEqual({ ok: false, why: 'failed', message: BOARD_WORDS.filesWait });
    expect(sent).toHaveLength(1);
    takes = true;
    await host.act({ ...WITH_FILE, text: 'changed' });
    expect(sent.map((lines) => lineText(lines[0]!))).toEqual([lineText(WITH_FILE), lineText(WITH_FILE)]);
  });

  it('sends a line with no files whether or not the connection takes files', async () => {
    const { host, sent } = harness(() => true, () => false, () => APPLIED, () => true, () => false);
    await host.act(doneLine({ key: KEY, task: 't1', revision: 2, text: 'logged in', wake: null }));
    expect(sent).toHaveLength(1);
  });

  it('stages a file only under the pairing and the connection it was handed under: one waiting its turn or a busy wait when either moves is not sent', async () => {
    for (const move of [(at: { pairing: number; link: number | null }) => void (at.pairing += 1), (at: { pairing: number; link: number | null }) => void (at.link = 1)]) {
      const at = { pairing: 0, link: 0 as number | null };
      let resume!: () => void;
      const { host, stage } = staging(() => true, [{ ok: false, why: 'busy', message: 'busy' }], at, () => new Promise<void>((done) => (resume = done)));
      const first = host.stage(FILE);
      const second = host.stage(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])]));
      await vi.waitFor(() => expect(stage).toHaveBeenCalledTimes(1));
      move(at); // a reset, or a new connection, while the first waits out its busy answer and the second its turn
      resume();
      expect(await first).toMatchObject({ ok: false, why: 'failed' });
      expect(await second).toMatchObject({ ok: false, why: 'failed' });
      expect(stage, 'nothing sent under what came next').toHaveBeenCalledTimes(1);
    }
  });

  it('lets a line go at the door’s file-missing for its key, which is a verdict', async () => {
    let answer: BoardActResult = { ok: true, verdicts: [], fileMissing: [KEY] };
    let current = true;
    const { host, sent } = harness(() => current, undefined, () => answer);
    await host.act(WITH_FILE);
    current = false;
    answer = APPLIED;
    expect(await host.act(WITH_FILE)).toMatchObject({ ok: false, why: 'failed' }); // a new line again, on a task not current
    expect(sent).toHaveLength(1);
  });

  it('stages a file under the pairing and the connection it was admitted under, however late it is handed', async () => {
    for (const move of [(at: { pairing: number; link: number | null }) => void (at.pairing += 1), (at: { pairing: number; link: number | null }) => void (at.link = 1)]) {
      const at = { pairing: 0, link: 0 as number | null };
      const { host, stage } = staging(() => true, [], at);
      const admitted = host.admit();
      move(at);
      expect(await host.stage(FILE, admitted)).toMatchObject({ ok: false, why: 'failed' });
      expect(stage).not.toHaveBeenCalled();
    }
  });

  it('stages nothing while the connection takes no files, whatever admission it is handed', async () => {
    const { host, stage } = staging(() => false, []);
    expect(await host.stage(FILE, () => true)).toMatchObject({ ok: false, why: 'failed' });
    expect(stage).not.toHaveBeenCalled();
  });
});
