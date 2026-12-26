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
function daemon(page: { shown: string; until: number }) {
  let loaded: SpineRoot | null = null;
  let told: ((soon: boolean) => void) | null = null;
  const now = vi.fn(() => ({ mark: page.shown, until: page.until }));
  const root = { messages: { inbox: { now, read: () => ({ ...now(), records: [] }), onMoved: (listener: (soon: boolean) => void) => ((told = listener), () => (told = null)) } } } as unknown as SpineRoot;
  const ensure = vi.fn(async () => (state('loaded'), root));
  const seam = inboxSeam({ profile, spine: { ensure, root: () => loaded } }, { MAWS_INBOX_STORE: '1' }, () => {});
  const state = (to: 'loaded' | 'cold') => {
    loaded = to === 'loaded' ? root : null;
    seam.spineState(to);
  };
  const changed = vi.fn();
  const source = seam.extras.inbox!.source;
  source.watch(changed);
  return { source, ensure, now, changed, release: () => state('cold'), tell: (soon: boolean) => told!(soon) };
}
const sent = async ({ source }: ReturnType<typeof daemon>) => (await source.read({ replyWords: true }))!.mark;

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

it('sees a change told just before the spine was let go', async () => {
  const page = { shown: 'a', until: Date.now() + HOUR };
  const d = daemon(page);
  const mark = await sent(d);
  page.shown = 'b';
  d.tell(false);
  d.release();
  expect(d.source.mark()).not.toBe(mark);
});

it('tells the hub it is off once it was on, and is not there before', () => {
  const off = () => inboxSeam({ profile, spine: { ensure: vi.fn(), root: () => null } }, {}, () => {}).extras.inbox;
  expect(off()).toBeUndefined();
  daemon({ shown: 'a', until: 0 });
  expect(off()).toMatchObject({ on: false });
});
