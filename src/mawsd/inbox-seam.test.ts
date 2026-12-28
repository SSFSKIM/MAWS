// The inbox kind's mark (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md, section 4): what loads the spine and
// what makes the kind read, over a stand-in for the spine's Messages service.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SpineRoot } from '../services/spine-root';
import { inboxSeam } from './inbox-seam';

const HOUR = 3_600_000;
let profile: string;
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-24T12:10:00.000Z') });
  profile = mkdtempSync(join(tmpdir(), 'maws-inbox-seam-'));
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(profile, { recursive: true, force: true });
});

/** A daemon on the profile, its spine cold until something loads it. `page.shown`: what the service would say it shows. */
function daemon(page: { shown: string; until: number; strangers?: string[] }, read = vi.fn((asked: { repliesFrom: number }) => (void asked, { mark: page.shown, until: page.until, strangers: page.strangers ?? [], records: [] }))) {
  let loaded: SpineRoot | null = null;
  let told: ((soon: boolean) => void) | null = null;
  const now = vi.fn(() => ({ mark: page.shown, until: page.until, strangers: page.strangers ?? [] }));
  const discover = vi.fn();
  const root = { messages: { inbox: { now, read, onMoved: (listener: (soon: boolean) => void) => ((told = listener), () => (told = null)) } } } as unknown as SpineRoot;
  const ensure = vi.fn(async () => (state('loaded'), root));
  const seam = inboxSeam({ profile, spine: { ensure, root: () => loaded }, discover }, { MAWS_INBOX_STORE: '1' }, () => {});
  const state = (to: 'loaded' | 'releasing' | 'cold') => {
    loaded = to === 'loaded' ? root : null;
    seam.spineState(to);
  };
  const changed = vi.fn();
  const source = seam.extras.inbox!.source;
  const unwatch = source.watch(changed);
  return { source, unwatch, ensure, now, changed, discover, release: (last = () => {}) => (state('releasing'), last(), seam.spineSettled(root), state('cold')), tell: (soon: boolean) => told!(soon) };
}
const sent = async ({ source }: ReturnType<typeof daemon>) => (await source.read({ owner: 'me' }))!.mark;

it('keeps its mark while the spine is away and across a daemon’s restart, until time alone changes the page', async () => {
  const page = { shown: 'a', until: Date.now() + 3 * HOUR };
  const first = daemon(page);
  const mark = first.source.mark();
  expect(first.ensure).not.toHaveBeenCalled();
  expect(await sent(first)).toBe(mark); // the first read is of the mark the kind asked under, so it is not made twice
  first.release();

  const second = daemon(page); // a unit daemon starts again after each release
  expect(second.source.mark()).toBe(mark);
  vi.setSystemTime(page.until);
  page.until += HOUR;
  const due = second.source.mark();
  expect(due).not.toBe(mark);
  expect(second.source.mark()).toBe(due);
  expect(second.ensure).not.toHaveBeenCalled();
  expect(await sent(second)).toBe(due);
});

it('asks the loaded spine seldom while sessions only work, and tells the kind only of a page that changed', async () => {
  const page = { shown: 'a', until: Date.now() + HOUR };
  const d = daemon(page);
  const mark = await sent(d);
  await vi.advanceTimersByTimeAsync(5_000);
  d.now.mockClear();
  for (let n = 0; n < 100; n += 1) {
    d.tell(false);
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(d.now.mock.calls.length).toBeLessThanOrEqual(2);
  expect(d.changed).not.toHaveBeenCalled();
  page.shown = 'b';
  d.tell(true); // a message, or a mark
  await vi.advanceTimersByTimeAsync(1_000);
  expect(d.changed).toHaveBeenCalledTimes(1);
  expect(d.source.mark()).not.toBe(mark);
});

it('sees a change told as the spine is let go, and begins a new mark after a daemon that died with one loaded', async () => {
  const page = { shown: 'a', until: Date.now() + HOUR };
  const d = daemon(page);
  const mark = await sent(d);
  d.unwatch(); // a daemon that stops ends the endpoint before the spine
  d.release(() => {
    page.shown = 'b';
    d.tell(false);
  });
  const second = d.source.mark();
  expect(second).not.toBe(mark);

  const next = daemon(page);
  expect(await sent(next)).toBe(second);
  page.shown = 'c'; // and nothing told of it yet
  expect(daemon(page).source.mark()).not.toBe(second);
});

it('has a session it never met looked for, again while a look may have been too early, and gives up on one that is gone', async () => {
  const page = { shown: 'a', until: Date.now() + HOUR, strangers: [] as string[] };
  const d = daemon(page);
  await sent(d);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(d.discover).not.toHaveBeenCalled();
  page.strangers = ['one'];
  d.tell(true); // its first message, the app closed
  await vi.advanceTimersByTimeAsync(1_000);
  expect(d.discover).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(40_000); // the look before was still fresh, so nothing was read
  expect(d.discover).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(600_000);
  expect(d.discover).toHaveBeenCalledTimes(3);
  d.release();
  const next = daemon(page); // a unit daemon starts again after each release
  await sent(next);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(next.discover).not.toHaveBeenCalled();
  page.strangers = ['one', 'two'];
  next.tell(true);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(next.discover).toHaveBeenCalledTimes(1);
});

it('tells a reply’s words only from when the machine’s one owner was alone', async () => {
  const read = vi.fn(() => ({ mark: 'a', until: Date.now() + HOUR, strangers: [], records: [] }));
  const from = () => (read.mock.lastCall as unknown as [{ repliesFrom: number }])[0].repliesFrom;
  const first = daemon({ shown: 'a', until: 0 }, read);
  await first.source.read({ owner: 'me' });
  expect(from()).toBe(0);
  await first.source.read({ owner: null });
  expect(from()).toBe(Number.POSITIVE_INFINITY);
  first.release();
  vi.advanceTimersByTime(HOUR);
  const second = daemon({ shown: 'a', until: 0 }, read); // the other owner left: what they wrote is still among the replies
  await second.source.read({ owner: 'me' });
  expect(from()).toBe(Date.now());
});

it('is on unless it is switched off, which it tells the hub', () => {
  const inbox = (env: Record<string, string>) => inboxSeam({ profile, spine: { ensure: vi.fn(), root: () => null }, discover: vi.fn() }, env, () => {}).extras.inbox;
  expect(inbox({})).toMatchObject({ on: true });
  expect(inbox({ MAWS_INBOX_STORE: '0' })).toMatchObject({ on: false });
});
