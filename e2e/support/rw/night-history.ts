// One slot keeps B and the profile. Only the app is launched anew; a fresh profile's
// cold-long (which also prices the controls) belongs to the separate five-journey run.
import { setTimeout as wait } from 'node:timers/promises';
import type { Locator, Page } from '@playwright/test';
import { record } from '../../../test/support/rw/observation';
import { routeFailure } from '../../../test/support/rw/paired';
import { B_NAME } from '../remote-scene';
import { create, main, sessionRow, until } from './app-session';
import { painted, type Native } from './native';
import { calibrate, link } from './route';
import { target } from './terminal';

const long = 32_768;
const list = (page: Page) => main(page).locator('[data-transcript-scroller]:visible').first();
const tail = (page: Page, ordinal: number, size: number) =>
  painted(list(page).locator('[data-row-id]').filter({ hasText: record(ordinal, size - 1).trim() }).last());

// Stamp the input and the first of two consecutive frames in the renderer. A row can be
// mounted for overscan or much taller than the viewport: hit-test the text itself.
async function measure(page: Page, ordinal: number, pick?: () => Promise<Locator>) {
  const scroll = list(page);
  const target = await pick?.();
  if (!target) await scroll.hover();
  const watch = await page.evaluateHandle(({ last, older }) => {
    const state = { pressed: false, ms: null as number | null, reveal: 0, edge: null as number | null };
    const prefix = last.slice(0, 8);
    const scroller = () => Array.from(document.querySelectorAll('[data-region="main"] [data-transcript-scroller]'))
      .find(el => el.getClientRects().length && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }));
    const records = (row: Element) => Array.from((row.textContent ?? '').matchAll(/\d{16}[A-Z]{239}/g), m => m[0])
      .filter(text => text.startsWith(prefix));
    const index = (text: string) => Number(text.slice(8, 16));
    // The initial window differs by producer. Catch its leading edge as the virtualizer
    // mounts index zero, before a fast reply can prepend anything, even within a frame.
    const edge = () => {
      const root = scroller();
      if (!root?.querySelector('[data-row-id][data-index="0"]')) return;
      const held = Array.from(root.querySelectorAll('[data-row-id]')).flatMap(records);
      if (!held.length) return;
      state.edge = Math.min(...held.map(index));
      changes.disconnect();
    };
    const changes = new MutationObserver(edge);
    const visible = (root: Element) => {
      const box = root.getBoundingClientRect();
      for (const row of Array.from(root.querySelectorAll('[data-row-id]'))) {
        for (const text of records(row)) {
          if (older ? state.edge === null || index(text) >= state.edge : text !== last) continue;
          const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const offset = node.textContent?.indexOf(text.slice(0, 16)) ?? -1;
            if (offset < 0) continue;
            const range = new Range();
            range.setStart(node, offset);
            range.setEnd(node, offset + 16);
            for (const r of Array.from(range.getClientRects())) {
              const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
              if (y >= box.top && y <= box.bottom && r.width && node.parentElement?.contains(document.elementFromPoint(x, y)))
                return [index(text), x, y].join(',');
            }
          }
        }
      }
      return null;
    };
    addEventListener(older ? 'wheel' : 'pointerdown', event => {
      state.pressed = true;
      const start = event.timeStamp;
      let previous: string | null = null;
      let at = 0;
      if (older) {
        changes.observe(document.body, { childList: true, subtree: true });
        edge();
      }
      const look = () => {
        const root = scroller();
        const hit = root && visible(root);
        if (hit && previous === hit) {
          state.ms = at - start;
          return;
        }
        previous = hit ?? null;
        at = performance.now();
        // Prepending keeps the reader at the old edge. Like the reader, wheel up
        // another screen to see the new rows; charge that time too.
        state.reveal = root && !hit && state.edge !== null && root.scrollTop > 0 ? Math.ceil(root.clientHeight * .8) : 0;
        if (at - start < 30_000) requestAnimationFrame(look);
        else changes.disconnect();
      };
      requestAnimationFrame(look);
    }, { capture: true, once: true, passive: true });
    return state;
  }, { last: record(ordinal, long - 1).trim(), older: !pick });
  try {
    if (pick && target) {
      // A relaunch can replace the listed title with the hydrated checkout while the pointer is
      // still on its way. Re-find the same addressed row only if the gesture never began.
      let row = target;
      for (let i = 0; ; i++) {
        try { await row.click({ timeout: 3000 }); break; }
        catch (error) {
          if (i >= 2 || (await watch.jsonValue()).pressed) throw error;
          row = await pick();
        }
      }
    } else await page.mouse.wheel(0, -await scroll.evaluate(root => root.scrollHeight));
    let ms = 0;
    await until(async () => {
      const state = await watch.jsonValue();
      if (state.ms !== null) {
        ms = state.ms;
        return true;
      }
      if (state.reveal) {
        await page.mouse.wheel(0, -state.reveal);
        await wait(80);
      }
      return false;
    });
    return ms;
  } finally {
    await watch.dispose();
  }
}

interface Sample {
  rttMs: number;
  firstMs?: number;
  warmMs?: number;
  olderMs?: number;
}

export async function history(n: Native, rehearsal: boolean) {
  const { route, scene, cell, ordinal } = n;
  const lane = cell.scene.owner;
  if (!route || !scene || !n.appHost || (lane !== 'A' && lane !== 'B') || cell.scene.id !== lane + '/older' ||
    route.path !== cell.path || !/^macos\/(direct|relay)\/quick$/.test(cell.path)) throw new Error('history: wrong slot');
  const carrier = route.direct ? 'direct' : 'relay';
  const peer = { ref: scene.b.ref, name: B_NAME };
  const meter = () => ({ ...route.traffic, revision: route.revision });
  const goal = rehearsal ? 2 : 40;
  const samples: Sample[] = [];
  const start = performance.now();
  let stage = 'seeding';
  let failedAt: string | null = null;
  try {
    const other = (ordinal + 1) % 40;
    const away = lane === 'A' ? await target(n, await n.producer.terminal(other, 'small'), 32) : await create(n, 32, other);
    const subject = lane === 'A' ? await target(n, await n.producer.terminal(ordinal, 'long'), long) : await create(n, long, ordinal);
    const park = async () => {
      await (await sessionRow(n, away, lane)).click();
      await tail(n.app.page, other, 32);
    };
    let next = start;
    while (samples.length < goal) {
      stage = 'parking';
      await park();
      await until(() => n.app.page.evaluate(async address => {
        const r = await window.maws.invoke('layout.get', { key: 'spaces' });
        return r.ok && (r.value.value as { shown: string } | null)?.shown === address;
      }, away.address));
      // The direct listener replenishes one handshake every 12 s. Its initial burst covers rehearsal.
      if (next - start >= 660_000 || performance.now() - start >= 660_000) break;
      if (next > performance.now()) await wait(next - performance.now());
      next = performance.now() + (route.direct && !rehearsal ? 13_000 : 0);
      stage = 'relaunch';
      const { page, app } = await n.restart();
      stage = 'ready link';
      await until(async () => (await link(n.app, peer))?.carrier === carrier);
      stage = 'restored other conversation';
      await tail(page, other, 32);
      const pick = () => sessionRow(n, subject, lane);
      stage = 'calibration';
      const probe = await calibrate(route, app, peer.ref, n.barrier);
      const sample: Sample = { rttMs: probe().rtt.sort((a, b) => a - b)[2]! };
      samples.push(sample);
      const before = meter();
      const stable = async () => {
        const seen = await link(n.app, peer);
        if (!seen?.stable || seen.switched || seen.carrier !== carrier || route.revision !== before.revision)
          throw new Error('history: route changed');
      };
      stage = 'first selection';
      const firstMs = await measure(page, ordinal, pick);
      await stable();
      sample.firstMs = firstMs;
      stage = 'switch away';
      await park();
      stage = 'warm return';
      const warmMs = await measure(page, ordinal, pick);
      await stable();
      sample.warmMs = warmMs;
      stage = 'older page';
      const prior = meter();
      const olderMs = await measure(page, ordinal);
      stage = 'older carrier';
      if (routeFailure(cell.path, { before: prior, after: meter(), link: await link(n.app, peer) })) throw new Error();
      sample.olderMs = olderMs;
      if (samples.length === goal) break;
      stage = 'back to latest';
      await main(page).getByRole('button', { name: 'Jump to latest' }).click();
      await tail(page, ordinal, long);
    }
  } catch {
    // A locator or transport error can quote private session details. Keep only
    // the step and the observations already proved, never silently retry a miss.
    failedAt = stage;
  }
  return { lane, carrier, rehearsal, goal, samples, failedAt, elapsedMs: Math.round(performance.now() - start) };
}

export function historyReport(data: Awaited<ReturnType<typeof history>>): string {
  const { lane, carrier, rehearsal, samples, goal, failedAt } = data;
  const rank = (values: number[], p: number) => values.length
    ? values.sort((a, b) => a - b)[Math.ceil(values.length * p) - 1]!.toFixed(1) : '—';
  const row = (name: string, field: keyof Sample, target: string) => {
    const values = samples.flatMap(sample => sample[field] ?? []);
    const within = samples.filter(sample => {
      const ms = sample[field];
      return ms !== undefined && ms <= (field === 'warmMs' ? 100 : sample.rttMs + 300);
    });
    return `| ${name} | ${values.length}/${goal} | ${rank(values, .5)} | ${values.length >= 40 ? rank(values, .95) : '—'} | ${target} | ${field === 'rttMs' ? '—' : within.length} |`;
  };
  return [
    `**${lane === 'A' ? 'Terminal' : 'App'} · ${carrier}${rehearsal ? ' · rehearsal' : ''}** (ms)`,
    '',
    '| Action | Seen | Median | p95 | Reference | Within |',
    '|---|---:|---:|---:|---|---:|',
    row('Same-path RTT (median of five)', 'rttMs', '—'),
    row('First selection after relaunch', 'firstMs', 'RTT + 300 p95, uncached open'),
    row('Warm switch back', 'warmMs', '100 p95'),
    row('First older page', 'olderMs', 'RTT + 300 median (G13)'),
    '',
    'Each relaunch restores a different chat. On a ready link, press to the visible last row of the same 32,768-row chat, then away and back. ' +
      'Fresh renderer, retained profile and host caches: neither launch time nor a guaranteed cold open. ' +
      (samples[0]?.firstMs === undefined ? '' : `Only the first selection in the run (${samples[0].firstMs.toFixed(1)} ms) is new to this profile. `) +
      'Wheel to the first visible row earlier than the opening window, not the deep X1 traversal. Two stable frames, content only, not control readiness. ' +
      'No p95 below 40 witnesses. “Within” uses each cycle’s own RTT. The G13 app paging target is a comparison for terminal history too.',
    ...(failedAt ? [`Stopped at ${failedAt}; timings cover witnessed actions only.`] : samples.length < goal ? ['Stopped at the time budget.'] : []),
  ].join('\n');
}
