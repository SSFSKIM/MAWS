// The transcript index's shadow in an app launch (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §9,
// acceptance 13): after e2e:load-counts' counted windows, one more launch of the counted scene with the shadow switch on
// (MAWS_E2E_FOLLOW_SHADOW, read under MAWS_E2E=1 only), the probe on and the release grace shortened as followRelease's
// launch shortens it (DIAG_FOLLOW_RELEASE_MS). Every history read of that launch is answered from the follow's log and
// from its index, and each difference is counted (`fs.index.shadowDiff`), never thrown. The step shows the 300 MiB
// resumed session, scrolls up two pages, shows another tab until the follow is released (put to sleep: its tab stays
// open), switches back and scrolls up again, so the comparison covers a first read, older pages, a dormancy and a wake.
// Then the same release once more, its dormant index dropped through the eviction seam (MAWS_E2E_INDEX_EVICT, the
// budget's own path, as followRelease's eviction cycle drops it, IX-24), a short quiet, and a switch back that reads the
// transcript afresh and scrolls up a page: the comparison covers that rebuild too, before any measured run depends on it.
// Stage 2 (M4): the scene also holds a session read from disk and never started (`diskTranscript`), whose history comes
// from a follow that sends events and holds an index: the step shows it and scrolls up two pages, so its first window,
// its sends and its older pages are compared too.
// Last, after its counts are read (IX-31): load-diag's event-follow step on this path, before a measured run depends on
// it: a session read from disk, its transcript (20 MiB here) written then in a folder of its own, discovered, its tab
// opened and never started, and its event follow's first read beside the eviction rebuild's (load-scene.ts
// eventFollowStep). Under the shadow switch and on a hosted lane its timing is no figure; the reading proves the path.
// It reads the engine host's counters over the launch and its entries for the session; it asserts nothing itself (the
// spec does) and writes only counts and names.
import { expect, type Page } from '@playwright/test';
import { probeDelta, type LoadConfig } from '../../test/support/load';
import { evictedAfter, followingAfter, INDEX_EVICT_REQUEST_FILE, readyAfter, releasedAfter, writeRequest, type ReadEntry, type Ready, type ReleaseLine } from '../../test/support/load-release';
import { DIAG_FOLLOW_RELEASE_MS, EVENT_READ_TRANSCRIPT, buildLoad, eventFollowStep, launchScene, type Scene, type SceneSession } from './load-scene';
import type { LoadPages } from './load-pages';
import { probeLines } from './load-scratch';
import { mainTabById } from './shell';

const SEC = 1_000;
// between the eviction and the click: enough that the switch back is not met by the eviction's own work; not a measured
// quiet (followRelease's EVICTION_QUIET_MS is), since hosted timing is no figure
const SHADOW_EVICTION_QUIET_MS = 5 * SEC;
// IX-31's transcript on this path: smaller than the measured launch's 100 MiB, since here the step proves the path only
const SHADOW_EVENT_READ_BYTES = 20 * 1_048_576;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

export interface ShadowReading {
  counters: { shadowChecks: number; shadowDiff: number; shadowNotReady: number; dropped: number; lost: number };
  olderPages: { before: number; after: number }; // the complete older pages read before the release and after the switch back
  // each complete older page's shadow outcome, in order, read after the wake: the first is the page the scroll asked for
  // (the panel's gap-sweep#5: the launch's count alone does not say that page was compared)
  afterWakeShadow: Array<ReadEntry['shadow'] | null>;
  release: { at: number; dormant: boolean | null };
  back: Pick<Ready, 'how' | 'cause' | 'ms' | 'bytesRead'>;
  // the second release, its dormant index dropped through the eviction seam, and the switch back after it: `back.ms` its
  // read-through; null fields for what did not happen (a release that kept no dormant index has none to drop)
  evicted: { dormant: boolean | null; evictedBytes: number | null; back: Pick<Ready, 'how' | 'cause' | 'ms' | 'bytesRead'> | null; olderPages: number; shadow: Array<ReadEntry['shadow'] | null> };
  // the session read from disk (Stage 2): its complete first reads' and older pages' shadow outcomes, in order
  disk: { firstReads: Array<ReadEntry['shadow'] | null>; olderPages: number; shadow: Array<ReadEntry['shadow'] | null> };
  // IX-31's step on this path (eventFollowStep's reading), or why it failed: kept apart, so a failure loses no reading above
  eventFollow: Awaited<ReturnType<typeof eventFollowStep>> | { error: string };
}

async function until<T>(read: () => T | null, timeoutMs: number, what: string | (() => string)): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value !== null) return value;
    if (Date.now() > deadline) throw new Error(`the shadow launch: ${typeof what === 'string' ? what : what()}`);
    await sleep(SEC);
  }
}

/**
 * What the engine host's lines say of `session` around a wait that ran out, for its error: each release, wake, eviction
 * and read-through by kind and seconds from `since`, its last reads, and its indexes' states on the last line. Names,
 * kinds and times only.
 */
function sessionTrail(lines: readonly ReleaseLine[], session: string, since: number): string {
  const host = lines.filter((l) => l.role === 'engine-host').sort((a, b) => a.at - b.at);
  const s = (at: number) => `${((at - since) / SEC).toFixed(1)} s`;
  const own = <T extends { session: string; at: number }>(field: 'releases' | 'wakes' | 'evictions' | 'backfills' | 'reads') => host.flatMap((l) => (l[field] ?? []) as unknown as T[]).filter((e) => e.session === session);
  const releases = own<{ session: string; at: number; quiet: boolean; cause?: string; kept?: { dormant: boolean } | null }>('releases').map((r) => `${s(r.at)}${r.quiet ? '' : ' (not quiet)'}${r.kept?.dormant ? ' dormant' : ' stopped'}${r.cause === undefined ? '' : ` (${r.cause})`}`);
  const wakes = own<{ session: string; at: number; kind: string; cause: string | null }>('wakes').map((w) => `${s(w.at)} ${w.kind}${w.cause === null ? '' : ` (${w.cause})`}`);
  const evictions = own<{ session: string; at: number }>('evictions').map((e) => s(e.at));
  const backfills = own<{ session: string; at: number; ms: number; quiet: boolean }>('backfills').map((b) => `${s(b.at)} for ${b.ms} ms${b.quiet ? '' : ' (not quiet)'}`);
  const reads = own<ReadEntry>('reads').slice(-6).map((r) => `${s(r.at)} ${r.read} ${r.page} ${r.outcome}${r.from === undefined ? '' : ` from ${r.from}`}`);
  const last = host.at(-1);
  const states = (last?.indexes ?? []).filter((e) => e.session === session).map((e) => `${e.role} ${e.state}`);
  return `its releases [${releases.join(', ')}], wakes [${wakes.join(', ')}], evictions [${evictions.join(', ')}], read-throughs [${backfills.join(', ')}], last reads [${reads.join(', ')}], indexes on the last line (${last === undefined ? 'none' : s(last.at)}) [${states.join(', ')}]`;
}

/** The engine host's complete older pages of `session` read at or after `since` (each a scroll's, Design §9). */
const olderPagesSince = (lines: readonly ReleaseLine[], session: string, since: number, page: ReadEntry['page'] = 'older'): ReadEntry[] =>
  lines
    .filter((l) => l.role === 'engine-host')
    .flatMap((l) => l.reads ?? [])
    .filter((r) => r.session === session && r.read === 'eventsSnapshot' && r.page === page && r.outcome === 'complete' && r.at >= since);

/** The main region's transcript scrolled to its top, as a reader's wheel takes it, which asks the host for the page before. */
async function scrollToTop(page: Page): Promise<void> {
  const scroller = page.locator('[data-region="main"] [data-transcript-scroller]').first();
  await expect(scroller).toBeVisible({ timeout: 30 * SEC });
  await scroller.evaluate((el) => {
    el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -400 }));
    el.scrollTop = 0;
  });
}

export async function shadowLaunch(o: { config: LoadConfig; root: string; checkout: string; pages: LoadPages; samples: string }): Promise<ShadowReading> {
  const scene = await launchScene({ config: o.config, root: o.root, label: 'shadow', checkout: o.checkout, pages: o.pages, probeMs: 1_000, samples: o.samples, arm: 1, followReleaseMs: DIAG_FOLLOW_RELEASE_MS, followShadow: true, indexEvict: true, diskTranscript: true });
  let leftover: unknown;
  let reading: ShadowReading;
  try {
    reading = await shadowStep(scene, o);
  } finally {
    leftover = await scene.close();
  }
  if (leftover !== null) throw leftover;
  return reading;
}

async function shadowStep(scene: Scene, o: { config: LoadConfig; pages: LoadPages }): Promise<ShadowReading> {
  await buildLoad(scene, o);
  const longest = scene.sessions.find((s) => s.role === 'resumed' && s.transcriptMiB === 300);
  if (longest === undefined) throw new Error('the shadow launch: the scene has no session resumed from the 300 MiB transcript');
  const other = scene.sessions.find((s) => s.role === 'shown');
  if (other === undefined) throw new Error('the shadow launch: the scene has no shown session');
  const disk = scene.sessions.find((s) => s.role === 'disk');
  if (disk === undefined) throw new Error('the shadow launch: the scene has no session read from disk');
  const hostLines = () => probeLines(scene.probeDir) as unknown as ReleaseLine[];
  const select = async (s: SceneSession) => {
    await expect(async () => {
      await mainTabById(scene.page, `session:${s.address}`).click({ timeout: 2 * SEC });
      await expect(mainTabById(scene.page, `session:${s.address}`)).toHaveAttribute('aria-selected', 'true', { timeout: 2 * SEC });
    }).toPass({ timeout: 30 * SEC });
  };
  const ready = (since: number) => until(() => readyAfter(hostLines(), longest.id, since - SEC), 180 * SEC, () => `the 300 MiB session's follow was not ready within 180 s of its tab being shown; ${sessionTrail(hostLines(), longest.id, since)}`);
  // pages up, each a scroll to the top and the host's complete page before the cursor waited for (a page asked while the
  // follow still reads comes back incomplete and the renderer asks again)
  const scrollPages = async (count: number, session: SceneSession = longest) => {
    const from = Date.now();
    for (let n = 1; n <= count; n += 1) {
      await expect(async () => {
        await scrollToTop(scene.page);
        await until(() => (olderPagesSince(hostLines(), session.id, from - SEC).length >= n ? true : null), 5 * SEC, `older page ${n} was not read`);
      }).toPass({ timeout: 120 * SEC });
    }
    return olderPagesSince(hostLines(), session.id, from - SEC);
  };
  const outcomes = (pages: readonly ReadEntry[]) => pages.map((r) => r.shadow ?? null);

  // the first show: the follow made ready (woken, or read through afresh), or already awake and through, which the
  // engine host's `indexes` field says on a line written after the show (a follow the load's build left shown)
  const from = Date.now();
  await select(longest);
  await until(() => readyAfter(hostLines(), longest.id, from - SEC) ?? followingAfter(hostLines(), longest.id, from + SEC), 180 * SEC, () => `the 300 MiB session's follow was not ready within 180 s of its tab being shown first; ${sessionTrail(hostLines(), longest.id, from)}`);
  const before = (await scrollPages(2)).length;
  // another tab in front until the release: the session stays in interest (its tab is open), so its follow sleeps
  const unshownAt = Date.now();
  await select(other);
  const released = await until(() => releasedAfter(hostLines(), longest.id, unshownAt), DIAG_FOLLOW_RELEASE_MS + 150 * SEC, 'the 300 MiB session\'s follow was not released after its tab left the front');
  const clickAt = Date.now();
  await select(longest);
  const back = await ready(clickAt);
  const afterPages = await scrollPages(1);
  // the release again, then the eviction seam drops what it kept, then the switch back reads the transcript afresh
  const againAt = Date.now();
  await select(other);
  const again = await until(() => releasedAfter(hostLines(), longest.id, againAt), DIAG_FOLLOW_RELEASE_MS + 150 * SEC, 'the 300 MiB session\'s follow was not released the second time its tab left the front');
  let evicted: ShadowReading['evicted'] = { dormant: again.kept?.dormant ?? null, evictedBytes: null, back: null, olderPages: 0, shadow: [] };
  // a seam that drops nothing leaves `back` null, which the spec's soft assertion reports, so the shadow's reading is kept
  const askedAt = Date.now();
  if (again.kept?.dormant === true) writeRequest(scene.probeDir, INDEX_EVICT_REQUEST_FILE, longest.id);
  const dropped = again.kept?.dormant === true ? await until(() => evictedAfter(hostLines(), longest.id, askedAt - SEC), 30 * SEC, 'the dormant index was not dropped within 30 s of the eviction request').catch(() => null) : null;
  if (dropped !== null) {
    await sleep(dropped.at + SHADOW_EVICTION_QUIET_MS - Date.now());
    const backAt = Date.now();
    await select(longest);
    const rebuilt = await ready(backAt);
    const pages = await scrollPages(1);
    evicted = { ...evicted, evictedBytes: dropped.bytes, back: { how: rebuilt.how, cause: rebuilt.cause, ms: rebuilt.ms, bytesRead: rebuilt.bytesRead }, olderPages: pages.length, shadow: outcomes(pages) };
  }
  // Stage 2: the session read from disk shown, its newest window read complete from its follow's index (the tab was open
  // since the load's build, so its first read is through), then two pages up
  const diskAt = Date.now();
  await select(disk);
  await until(() => (olderPagesSince(hostLines(), disk.id, 0, 'first').length > 0 ? true : null), 180 * SEC, () => `the session read from disk answered no complete first page within 180 s of its tab being shown; ${sessionTrail(hostLines(), disk.id, diskAt)}`);
  const diskPages = await scrollPages(2, disk);
  const diskReading: ShadowReading['disk'] = { firstReads: outcomes(olderPagesSince(hostLines(), disk.id, 0, 'first')), olderPages: diskPages.length, shadow: outcomes(diskPages) };
  await sleep(2 * SEC); // two probe periods, so the engine host's last line holds the step's counts

  // the whole launch's counts, the load's build included: a difference anywhere in it is one
  const counts = probeDelta(probeLines(scene.probeDir), 0, Date.now()).counters;
  const counter = (name: string) => counts[`engine-host:fs.index.${name}`] ?? 0;
  // IX-31: last, after the counts, so the launch's comparison above is as it was; the baseline is the eviction rebuild's
  // read-through, invalid when the seam dropped nothing
  const cold = evicted.back === null ? { readThroughMs: 0, bytesRead: null, invalid: 'the eviction seam dropped nothing, so there was no rebuild' } : { readThroughMs: evicted.back.ms, bytesRead: evicted.back.bytesRead, invalid: evicted.back.how === 'rebuild' && evicted.back.cause === 'eviction' ? null : `the switch back after the eviction was ${evicted.back.how} (cause ${evicted.back.cause ?? 'none named'})` };
  const eventFollow = await eventFollowStep(scene, { ...EVENT_READ_TRANSCRIPT, bytes: SHADOW_EVENT_READ_BYTES }, SHADOW_EVICTION_QUIET_MS, cold).catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
  return {
    counters: { shadowChecks: counter('shadowChecks'), shadowDiff: counter('shadowDiff'), shadowNotReady: counter('shadowNotReady'), dropped: counter('dropped'), lost: counter('lost') },
    olderPages: { before, after: afterPages.length },
    afterWakeShadow: outcomes(afterPages),
    release: { at: released.at, dormant: released.kept?.dormant ?? null },
    back: { how: back.how, cause: back.cause, ms: back.ms, bytesRead: back.bytesRead },
    evicted,
    disk: diskReading,
    eventFollow,
  };
}
