// The page's TaskBoardHost (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §12, §13; P11, P12, P21):
// a deferral or a dismissal is judged by the line kept under its key, a line with files goes only over a connection that
// takes them, and a key is a lower-case UUID made without a secure context's API (T21). What the store lets through, and
// a line sent before going again as it was, are wiring.test.ts's.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StageAnswer } from '@shared/attached-files/stage';
import { commentLine, deferLine, dismissLine, doneLine, lineText } from '@shared/task-board/lines';
import type { BoardActLine, BoardActResult } from '@shared/task-board/model';
import type { BoardApi } from '../api';
import { BOARD_WORDS } from '../../../../src/renderer/src/task-board';
import { pageBoardHost, withDefers, withDismisses } from './host';

const KEY = '5eed0000-0000-4000-8000-00000000c001';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const APPLIED: BoardActResult = { ok: true, verdicts: [{ v: 1, key: KEY, act: 'done', verdict: 'applied', task: 't1', revision: 2, state: 'done', outcome: 't1.1', told: 'next-start' }] };

const BUSY: BoardActResult = { ok: false, why: 'busy', message: 'The board is busy.' };

function harness(current: (task: string) => boolean = () => true, wakesMaws = () => false, answer: () => BoardActResult = () => APPLIED, takesReopen = () => true, takesFiles = () => true) {
  const sent: BoardActLine[][] = [];
  const api = { act: vi.fn(async (lines: readonly BoardActLine[]) => (sent.push([...lines]), answer())), file: vi.fn(), play: vi.fn(), frame: vi.fn(), stage: vi.fn(), linked: vi.fn() };
  return { host: pageBoardHost({ api, current, pairing: () => 0, link: () => 0, wakesMaws, takesReopen, takesFiles }), api, sent };
}

afterEach(() => vi.restoreAllMocks());

describe('the page’s board host', () => {
  // The Task Board's B8 (§42, L16, L20): the board's view hands the page's host on with the store's word on deferrals
  describe('a deferral and a Move to Open (B8)', () => {
    const DEFER = deferLine({ key: KEY, task: 't1', revision: 2, text: 'after the release', until: '2099-12-10', wake: null });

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
    const host = pageBoardHost({ api: { act: vi.fn(), file: vi.fn(), play: vi.fn(), frame: vi.fn(), stage: vi.fn(), linked: vi.fn() }, current: () => true, pairing: () => 0, link: () => 0, wakesMaws: () => false, takesReopen: () => false, takesFiles: () => false, open });
    host.openLink('https://console.example.com/login');
    expect(open).toHaveBeenCalledWith('https://console.example.com/login', '_blank', 'noopener,noreferrer');
  });
});

// The Task Board's B7 (§35, Y18): a file's bytes drawn from an object URL the card releases
describe('the page’s board host’s files', () => {
  const ID = 'cd'.repeat(32);
  const files = (answer: Awaited<ReturnType<BoardApi['file']>>) => {
    const file = vi.fn(async () => answer);
    return { host: pageBoardHost({ api: { act: vi.fn(), file, play: vi.fn(), frame: vi.fn(), stage: vi.fn(), linked: vi.fn() }, current: () => true, pairing: () => 0, link: () => 0, wakesMaws: () => false, takesReopen: () => false, takesFiles: () => false }), file };
  };

  it('answers gone for bytes the service read as another kind than the record’s, or past the kind’s bound, and passes on what the api answered', async () => {
    expect(await files({ ok: true, kind: 'video/mp4', bytes: new Blob([new Uint8Array(4)]) }).host.file(ID, 'image/png', new AbortController().signal)).toEqual({ ok: false, why: 'gone' });
    expect(await files({ ok: true, kind: 'image/png', bytes: new Blob([new Uint8Array(16 * 1024 * 1024 + 1)]) }).host.file(ID, 'image/png', new AbortController().signal)).toEqual({ ok: false, why: 'gone' });
    expect(await files({ ok: false, why: 'gone' }).host.file(ID, 'image/png', new AbortController().signal)).toEqual({ ok: false, why: 'gone' });
    expect(await files({ ok: false, why: 'failed' }).host.file(ID, 'image/png', new AbortController().signal)).toEqual({ ok: false, why: 'failed' });
  });
});

// The Task Board's B9 (§52, J9): a linked copy fetched whole from the page's own data route, its kind judged from its
// bytes and never from a header
describe('the page’s board host’s linked copies', () => {
  const ID = 'ef'.repeat(32);
  const copies = (answer: Awaited<ReturnType<BoardApi['linked']>>) => {
    const linked = vi.fn(async () => answer);
    return { host: pageBoardHost({ api: { act: vi.fn(), file: vi.fn(), play: vi.fn(), frame: vi.fn(), stage: vi.fn(), linked }, current: () => true, pairing: () => 0, link: () => 0, wakesMaws: () => false, takesReopen: () => false, takesFiles: () => false }), linked };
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
});

// The Task Board's B7 (§37, Y23, Y35; J1 b): a file staged only under the pairing and connection it was admitted under;
// a line with files, new or sent before, held while the connection does not take them
describe('the page’s board host’s staged files', () => {
  const FILE = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])]);
  const STAGED = { ok: true as const, file: { id: '4dace030c5812a646f2bca6b76c57bbf65830c68e79629b9df1024d14c7e6ad7', kind: 'image/png' as const, bytes: 8 } };
  const WITH_FILE = commentLine({ key: KEY, task: 't1', text: '', wake: null, files: [{ id: STAGED.file.id, name: 'shot.png' }] });

  function staging(takesFiles: () => boolean, answers: StageAnswer[], at = { pairing: 0, link: 0 as number | null }, wait: (ms: number) => Promise<void> = () => Promise.resolve()) {
    const stage = vi.fn<(file: Blob) => Promise<StageAnswer>>(() => Promise.resolve(answers.shift() ?? STAGED));
    const host = pageBoardHost({ api: { act: vi.fn(), file: vi.fn(), play: vi.fn(), frame: vi.fn(), stage, linked: vi.fn() }, current: () => true, pairing: () => at.pairing, link: () => at.link, wakesMaws: () => false, takesReopen: () => true, takesFiles, wait });
    return { host, stage };
  }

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
});
