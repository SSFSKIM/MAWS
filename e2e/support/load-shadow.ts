// The transcript index's shadow in an app launch (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §9,
// acceptance 13): after e2e:load-counts' counted windows, one more launch of the counted scene with the shadow switch on
// (MAWS_E2E_FOLLOW_SHADOW, read under MAWS_E2E=1 only), the probe on and the release grace shortened as followRelease's
// launch shortens it (DIAG_FOLLOW_RELEASE_MS). Every history read of that launch is answered from the follow's log and
// from its index, and each difference is counted (`fs.index.shadowDiff`), never thrown. The step shows the 300 MiB
// resumed session, scrolls up two pages, shows another tab until the follow is released (put to sleep: its tab stays
// open), switches back and scrolls up again, so the comparison covers a first read, older pages, a dormancy and a wake.
// It reads the engine host's counters over the launch and its entries for the session; it asserts nothing itself (the
// spec does) and writes only counts and names.
import { expect, type Page } from '@playwright/test';
import { probeDelta, type LoadConfig } from '../../test/support/load';
import { readyAfter, releasedAfter, type ReadEntry, type Ready, type ReleaseLine } from '../../test/support/load-release';
import { DIAG_FOLLOW_RELEASE_MS, buildLoad, launchScene, type Scene, type SceneSession } from './load-scene';
import type { LoadPages } from './load-pages';
import { probeLines } from './load-scratch';
import { mainTabById } from './shell';

const SEC = 1_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

export interface ShadowReading {
  counters: { shadowChecks: number; shadowDiff: number; shadowNotReady: number; dropped: number; lost: number };
  olderPages: { before: number; after: number }; // the complete older pages read before the release and after the switch back
  release: { at: number; dormant: boolean | null };
  back: Pick<Ready, 'how' | 'cause' | 'ms' | 'bytesRead'>;
}

async function until<T>(read: () => T | null, timeoutMs: number, what: string): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value !== null) return value;
    if (Date.now() > deadline) throw new Error(`the shadow launch: ${what}`);
    await sleep(SEC);
  }
}

/** The engine host's complete older pages of `session` read at or after `since` (each a scroll's, Design §9). */
const olderPagesSince = (lines: readonly ReleaseLine[], session: string, since: number): ReadEntry[] =>
  lines
    .filter((l) => l.role === 'engine-host')
    .flatMap((l) => l.reads ?? [])
    .filter((r) => r.session === session && r.page === 'older' && r.outcome === 'complete' && r.at >= since);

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
  const scene = await launchScene({ config: o.config, root: o.root, label: 'shadow', checkout: o.checkout, pages: o.pages, probeMs: 1_000, samples: o.samples, arm: 1, followReleaseMs: DIAG_FOLLOW_RELEASE_MS, followShadow: true });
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
  const hostLines = () => probeLines(scene.probeDir) as unknown as ReleaseLine[];
  const select = async (s: SceneSession) => {
    await expect(async () => {
      await mainTabById(scene.page, `session:${s.address}`).click({ timeout: 2 * SEC });
      await expect(mainTabById(scene.page, `session:${s.address}`)).toHaveAttribute('aria-selected', 'true', { timeout: 2 * SEC });
    }).toPass({ timeout: 30 * SEC });
  };
  const ready = (since: number) => until(() => readyAfter(hostLines(), longest.id, since - SEC), 180 * SEC, 'the 300 MiB session\'s follow was not ready within 180 s of its tab being shown');
  // pages up, each a scroll to the top and the host's complete page before the cursor waited for (a page asked while the
  // follow still reads comes back incomplete and the renderer asks again)
  const scrollPages = async (count: number) => {
    const from = Date.now();
    for (let n = 1; n <= count; n += 1) {
      await expect(async () => {
        await scrollToTop(scene.page);
        await until(() => (olderPagesSince(hostLines(), longest.id, from - SEC).length >= n ? true : null), 5 * SEC, `older page ${n} was not read`);
      }).toPass({ timeout: 120 * SEC });
    }
    return olderPagesSince(hostLines(), longest.id, from - SEC).length;
  };

  const from = Date.now();
  await select(longest);
  await ready(from);
  const before = await scrollPages(2);
  // another tab in front until the release: the session stays in interest (its tab is open), so its follow sleeps
  const unshownAt = Date.now();
  await select(other);
  const released = await until(() => releasedAfter(hostLines(), longest.id, unshownAt), DIAG_FOLLOW_RELEASE_MS + 150 * SEC, 'the 300 MiB session\'s follow was not released after its tab left the front');
  const clickAt = Date.now();
  await select(longest);
  const back = await ready(clickAt);
  const after = await scrollPages(1);
  await sleep(2 * SEC); // two probe periods, so the engine host's last line holds the step's counts

  // the whole launch's counts, the load's build included: a difference anywhere in it is one
  const counts = probeDelta(probeLines(scene.probeDir), 0, Date.now()).counters;
  const counter = (name: string) => counts[`engine-host:fs.index.${name}`] ?? 0;
  return {
    counters: { shadowChecks: counter('shadowChecks'), shadowDiff: counter('shadowDiff'), shadowNotReady: counter('shadowNotReady'), dropped: counter('dropped'), lost: counter('lost') },
    olderPages: { before, after },
    release: { at: released.at, dormant: released.kept?.dormant ?? null },
    back: { how: back.how, cause: back.cause, ms: back.ms, bytesRead: back.bytesRead },
  };
}
