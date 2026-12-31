// A message's file on the hosted page while its Mac is away or does not answer (docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md,
// section 4): what is sent, and what is left behind at the hub. A file that comes is e2e/messages.spec.ts's.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PressFate } from 'org-protocol';
import { INBOX_KIND } from '@shared/inbox-store/records';
import { filePress } from '@shared/inbox-store/press';
import type { CopiedPress, MachineCopy } from '@shared/store-client/copy';
import { AWAY_MS, createHostedFiles, type FilesDeps } from './files';

const NOW = Date.parse('2026-12-31T10:00:00.000Z');
const MAC = { ref: 'm-0123456789abcdef', name: 'studio', message: `m${'a'.repeat(21)}` };
const KEY = 'press-0001';
beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());

function page({ gone = false, presses = [] }: { gone?: boolean; presses?: CopiedPress[] } = {}) {
  let fate: PressFate | null = null;
  const listeners = new Set<() => void>();
  const move = (next: PressFate) => ((fate = next), [...listeners].forEach((listener) => listener()));
  const mac = { ref: MAC.ref, name: MAC.name, store: true, indexed: true, heard: new Date(NOW - 3_600_000).toISOString(), silent: gone, kinds: [{ kind: INBOX_KIND, form: 'whole', records: [], listed: null, status: { on: true, readOnly: false, set: null }, private: 0 }], presses: [] } as unknown as MachineCopy;
  const press = vi.fn<FilesDeps['acts']['press']>(async () => (move({ key: KEY, state: 'waiting' }), { sent: 'recorded', press: KEY }));
  const cancelPress = vi.fn<FilesDeps['acts']['cancelPress']>(async () => ({ key: KEY, state: 'answered', at: new Date().toISOString(), end: 'cancelled' }));
  const files = createHostedFiles({
    copy: { machines: () => [mac], records: () => [], presses: () => presses, fate: () => fate, bytesUrl: () => '', subscribe: (listener) => (listeners.add(listener), () => void listeners.delete(listener)), live: () => true, feedDown: () => false },
    acts: { press, cancelPress },
    client: { fileBytes: async () => new Uint8Array() },
  });
  const asking = new AbortController();
  return { press, cancelPress, move, asking, listeners, open: () => files.open(MAC, '/work/notes.md', asking.signal) };
}
const AWAY = { ok: false, why: 'failed', said: 'studio can’t be reached just now. A file opens only while studio is on and online.' };

it('sends nothing to a Mac the hub has dropped', async () => {
  const { open, press } = page({ gone: true });
  expect(await open()).toEqual(AWAY);
  expect(press).not.toHaveBeenCalled();
});

it('takes back a press an earlier page left at the hub, and not one another tab may still wait for', () => {
  const left = (key: string, age: number): CopiedPress => ({ key, record: null, recorded: new Date(NOW - age).toISOString(), lines: filePress(MAC.message, '/work/notes.md').lines, standing: { state: 'waiting' } });
  const { move, cancelPress } = page({ presses: [left('press-old', 121_000), left('press-new', 60_000)] });
  move({ key: KEY, state: 'handed' });
  move({ key: KEY, state: 'handed' });
  expect(cancelPress).toHaveBeenCalledExactlyOnceWith(MAC.ref, 'press-old');
});

it('asks a Mac last heard from an hour ago, as an idle one is, and takes a press back that its Mac has not taken, and one whose reader was closed', async () => {
  const asleep = page();
  const answer = asleep.open();
  await vi.advanceTimersByTimeAsync(AWAY_MS);
  expect(await answer).toEqual(AWAY);
  expect(asleep.cancelPress).toHaveBeenCalledExactlyOnceWith(MAC.ref, KEY);

  const closed = page();
  const left = closed.open();
  await vi.advanceTimersByTimeAsync(1_000);
  closed.asking.abort();
  await left;
  expect(closed.cancelPress).toHaveBeenCalledExactlyOnceWith(MAC.ref, KEY);
  expect(closed.listeners.size).toBe(1); // the copy's life alone
});

it('asks again for a press it gave up on, where taking it back did not reach the hub', async () => {
  const presses: CopiedPress[] = [];
  const { open, asking, cancelPress, move } = page({ presses });
  cancelPress.mockRejectedValueOnce(new Error('the site did not answer'));
  const left = open();
  await vi.advanceTimersByTimeAsync(1_000);
  asking.abort();
  // the copy shows the press while the hub’s answer to taking it back, which came there first, is on its way; and then nothing moves
  presses.push({ key: KEY, record: null, recorded: new Date(NOW).toISOString(), lines: filePress(MAC.message, '/work/notes.md').lines, standing: { state: 'waiting' } });
  move({ key: KEY, state: 'waiting' });
  await left;
  await vi.advanceTimersByTimeAsync(5_000);
  move({ key: KEY, state: 'waiting' });
  expect(cancelPress.mock.calls).toEqual([[MAC.ref, KEY], [MAC.ref, KEY]]);
});

it('waits on for a Mac that has taken the press, and says what it answers', async () => {
  const { open, move, cancelPress } = page();
  const answer = open();
  await vi.advanceTimersByTimeAsync(1_000);
  move({ key: KEY, state: 'handed' });
  await vi.advanceTimersByTimeAsync(AWAY_MS);
  move({ key: KEY, state: 'answered', at: new Date().toISOString(), receipt: { v: 1, key: 'k', act: 'file', why: 'large' }, verdicts: {} });
  expect(await answer).toEqual({ ok: false, why: 'failed', said: 'This file is too large to open here. Open it on studio.' });
  expect(cancelPress).not.toHaveBeenCalled();
});
