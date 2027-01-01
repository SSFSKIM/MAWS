// The night run's clock lives outside the two stopped process trees. No app
// restart or manual resubmission: the same window, reader and engine throughout.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import type { CommandOutput } from '../../../src/shared/ipc/schema';
import { invoke } from '../remote-page';
import { B_NAME } from '../remote-scene';
import { create, issue, main, message, state, tape, until, type Subject } from './app-session';
import { select } from './app-view';
import { painted, type Native } from './native';
import { link, uploadBytes } from './route';

type Way = 'direct' | 'relay';
const opposite = (way: Way) => way === 'direct' ? 'relay' : 'direct';
const elapsed = (start: number) => Math.ceil(performance.now() - start);
const MiB = 1024 ** 2;
const WINDOW_FLOOR_MS = 10_000; // Staging 23, src/main/net/reach.ts

interface Sample {
  kind: 'freeze' | 'change';
  from: Way;
  expected: Way;
  before: Way | null;
  actual: Way | null;
  awayMs?: number;
  linkMs?: number;
  currentMs?: number;
  up?: number;
  down?: number;
  sameTurn?: boolean;
  draftKept?: boolean;
  queued?: number;
  unsolicited?: number;
  launches?: number;
  stops?: number;
  interrupted?: number;
  upload?: {
    bytes: number;
    beforeCut: number;
    afterRestore?: number;
    finishedMs?: number;
    acknowledged?: boolean;
    files?: number;
    exactlyOnce?: boolean;
    hashMatches?: boolean;
  };
  failedAt?: string;
}

// rw work emits the integers 0,1,... in 16-digit blocks. Require a block
// newer than B's journal at the break, on this turn's actual painted row.
// A cached tail, an up link and even a new subscription aren't enough.
async function reader(n: Native, s: Subject) {
  return n.app.page.evaluateHandle(address => {
    let seen = { seq: 0, row: '', index: 0 };
    let requested = -1;
    let goal = seen;
    const off = window.maws.on('session.eventBatch', (batch, from) => {
      if ((from ?? window.maws.localMachine) + '/' + batch.appSessionId !== address) return;
      for (const e of batch.events) {
        if (e.kind !== 'assistant.block.delta' || !e.seq || e.seq <= seen.seq || !e.apiMessageId ||
            !e.textDelta || !/^\d{16}$/.test(e.textDelta)) continue;
        seen = { seq: e.seq, row: 'text:' + e.apiMessageId + ':' + e.blockIndex, index: Number(e.textDelta) };
      }
    });
    return {
      off,
      async drawn(after: number) {
        if (seen.seq <= after) return false;
        // Pin the marker. A slow painter needn't catch a moving target.
        if (after !== requested) { requested = after; goal = seen; }
        const { row, index } = goal;
        const shown = () => {
          const area = document.querySelector('[data-region="main"]');
          const node = area?.querySelector('[data-row-id="' + CSS.escape(row) + '"] :is(.transcript-answer, .transcript-commentary)');
          if (!node || !node.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) return false;
          const text = (node.textContent ?? '').replace(/\s/g, '');
          const prefix = 'RWworking';
          const blocks = (text.length - prefix.length) / 16;
          if (!text.startsWith(prefix) || !Number.isInteger(blocks) || blocks <= index) return false;
          for (let i = 0; i < blocks; i++) {
            if (!text.startsWith(String(i).padStart(16, '0'), prefix.length + i * 16)) return false;
          }
          // The start of the streaming paragraph can have scrolled away.
          const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
          let last: Node | null = null;
          for (let child = walker.nextNode(); child; child = walker.nextNode()) if (child.textContent?.trim()) last = child;
          if (!last) return false;
          const range = new Range();
          range.selectNodeContents(last);
          range.setStart(last, last.textContent!.length - 1);
          const r = range.getBoundingClientRect();
          return !!r.width && node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        };
        const frame = () => new Promise<void>(done => requestAnimationFrame(() => done()));
        await frame();
        if (!shown()) return false;
        await frame();
        return shown();
      },
    };
  }, s.address);
}

async function kept(n: Native, s: Subject, draft: string) {
  const saved = await n.host.request<CommandOutput<'session.drafts.get'>>('session.drafts.get', { appSessionId: s.id });
  const doc = saved?.doc as {content: {content?: {text: string}[]}[]} | undefined;
  return doc?.content.map(p => p.content?.map(t => t.text).join('') ?? '').join('\n') === draft;
}

// A fresh multipart file for every cut. Ask the product to list the directory
// and hash the whole file on B. A successful callback alone proves neither.
function upload(n: Native, s: Subject, index: number, previous: Set<string>) {
  const { app: { page }, scene, route } = n;
  const machine = scene!.b.ref;
  const bytes = uploadBytes(index);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const appSessionId = s.id;
  const directory = join(n.cwd, '.claude', 'desk-uploads', s.id);
  const input = { appSessionId, files: [{ name: 'night.txt', bytes: bytes.toString('base64') }] };
  const audit: NonNullable<Sample['upload']> = { bytes: bytes.length, beforeCut: 0 };
  const before = route!.traffic.up;
  let done = false;
  const answer = invoke<CommandOutput<'files.upload'>>(page, 'files.upload', input, machine)
    .then(value => value.status === 'ok' && value.paths.length === 1 ? value.paths[0] : null, () => null)
    .then(path => { done = true; return { path, at: performance.now(), up: route!.traffic.up }; });
  return {
    audit,
    async inFlight() {
      // Well past the first 2 MiB part's base64 on the wire, short of the
      // whole even before encoding. The window has issued no other bulk work.
      const by = performance.now() + 30_000;
      while (!done && route!.traffic.up - before < 4 * MiB && performance.now() < by) await wait(2);
      audit.beforeCut = route!.traffic.up - before;
      return !done && audit.beforeCut >= 4 * MiB && audit.beforeCut < bytes.length;
    },
    async check(start: number, sent: number) {
      const { path, up, at } = await answer;
      audit.acknowledged = !!path;
      audit.afterRestore = up - sent;
      audit.finishedMs = Math.ceil(at - start);
      const list = await invoke<CommandOutput<'files.list'>>(page, 'files.list', { appSessionId, path: directory }, machine);
      const files = list.entries.filter(e => e.kind === 'file');
      audit.files = files.length;
      audit.exactlyOnce = !!path && !list.truncated && !previous.has(path) && files.length === previous.size + 1 &&
        files.every(f => previous.has(f.path) || f.path === path) && files.some(f => f.path === path && f.size === bytes.length);
      if (path && audit.exactlyOnce) {
        previous.add(path);
        const read = await invoke<CommandOutput<'files.read'>>(page, 'files.read', { appSessionId, path, hash: true, length: 1 }, machine);
        audit.hashMatches = read.bytes === bytes.length && read.hash === digest;
      }
      return audit.exactlyOnce && audit.hashMatches && audit.afterRestore >= bytes.length - audit.beforeCut;
    },
  };
}

export async function recovery(n: Native, rehearsal: boolean, freeze: (ms: number) => Promise<{start: number; traffic: { up: number; down: number }}>) {
  const { scene, route, app, cell } = n;
  if (!scene || !route?.switchable || !n.appHost || cell.scene.id !== 'B/send' || !/^macos\/(direct|relay)\/quick$/.test(cell.path))
    throw new Error('recovery requires a switchable paired Mac session');
  const { page } = app;
  const peer = { ref: scene.b.ref, name: B_NAME };
  const carrier: Way = route.direct ? 'direct' : 'relay';
  const actual = async (): Promise<Way | null> => {
    const way = (await link(app, peer))?.carrier;
    return way === 'direct' || way === 'relay' ? way : null;
  };
  const target = rehearsal ? 1 : 40;
  // Rehearse a full three minutes on the hosted Mac once, beyond the heartbeat deadlines.
  const freezeMs = rehearsal && (carrier === 'relay' || process.platform !== 'darwin') ? 2500 : 180_000;
  const samples: Sample[] = [];
  const files = new Set<string>();
  const began = performance.now();
  let stage = 'opening the session';
  let failure: string | null = null;
  const verify = (ok: unknown) => { if (!ok) throw new Error('unconfirmed'); };
  try {
    const s = await create(n);
    await select(n, s);
    const stream = await reader(n, s);
    const fresh = (seq: number) => until(() => stream.evaluate((r, after) => r.drawn(after), seq), 30_000);
    const editor = message(page);
    const enabled = (kind: 'stop' | 'send') => main(page).locator('[data-submit-state="' + kind + '"]:visible:enabled:not([aria-disabled=true])');
    let from: Way = carrier;
    let restored = 0;
    for (let i = 0; i <= target; i++) {
      if (i > 1 && elapsed(began) > 900_000) { failure = 'time budget'; break; }
      const expected: Way = i ? opposite(from) : from;
      const row: Sample = { kind: i ? 'change' : 'freeze', from, expected, before: null, actual: null };
      samples.push(row);
      stage = 'preparing unsent text';
      const draft = 'Leave this unsent ' + i;
      await editor.click();
      await page.keyboard.insertText(draft);
      await until(() => kept(n, s, draft));
      // Each trial starts on a healthy channel. Cutting a channel younger than the link's floor
      // counts as flapping and carries the previous retry budget over to the next trial.
      // Draft persistence counts toward that quiet time; never wait with the upload already in flight.
      if (restored) await wait(Math.max(0, WINDOW_FLOOR_MS + 250 - elapsed(restored)));
      stage = 'starting the numbered stream';
      const before = await state(n, s);
      verify(before.turn === null);
      await issue(n, s, 'rw work');
      stage = 'seeing the numbered stream before the break';
      await fresh(before.lastEventSeq);
      const running = await state(n, s);
      verify(running.turn && running.engineSessionId === s.engine);
      stage = 'checking the starting route';
      row.before = await actual();
      verify(row.before === from);
      let transfer: ReturnType<typeof upload> | undefined;
      if (i) {
        stage = 'catching the upload in flight';
        transfer = upload(n, s, i, files);
        row.upload = transfer.audit;
        verify(await transfer.inFlight());
      }

      const away = performance.now();
      let thaw: Awaited<ReturnType<typeof freeze>> | undefined;
      if (i) {
        stage = 'cutting both paths';
        route.cut();
        await wait(2000);
      } else {
        stage = 'freezing and resuming both ends';
        thaw = await freeze(freezeMs);
      }
      const start = thaw?.start ?? performance.now();
      row.awayMs = Math.ceil(start - away);
      if (!i) verify(row.awayMs >= freezeMs);
      const traffic = thaw?.traffic ?? route.traffic;
      if (i) route.restoreOn(expected);
      stage = 'observing the restored carrier';
      await until(async () => {
        row.actual = await actual();
        return row.actual === expected;
      }, 30_000);
      row.linkMs = elapsed(start);
      if (i) restored = performance.now();
      stage = 'seeing new, consecutive text and a live composer';
      // Require an event *after* the break, not old output in a socket at
      // freeze time. Charge the independent observation to this upper bound.
      const resumed = await state(n, s);
      await fresh(resumed.lastEventSeq);
      stage = 'checking composer actionability';
      await until(async () => !await main(page).locator('[data-link-phase]:visible').count() &&
        await editor.isEditable() && await enabled('send').isVisible());
      await painted(enabled('send'));
      row.currentMs = elapsed(start);
      row.actual = await actual();
      row.up = route.traffic.up - traffic.up;
      row.down = route.traffic.down - traffic.down;
      verify(row.actual === expected && row.down > 0 && (!i || row.up > 0));

      stage = 'verifying the upload on B';
      if (transfer) verify(await transfer.check(start, traffic.up));
      stage = 'checking the turn and unsent text';
      const now = await state(n, s);
      row.sameTurn = now.launchId === running.launchId && now.engineSessionId === s.engine &&
        now.turn?.id === running.turn?.id && resumed.turn?.id === running.turn?.id;
      row.draftKept = await editor.textContent() === draft && await kept(n, s, draft);
      const queue = await n.host.request<CommandOutput<'session.queue.list'>>('session.queue.list', { appSessionId: s.id });
      // The launch's seed is retained as a released entry; only unreleased entries can send themselves later.
      row.queued = queue.entries.filter(e => e.state !== 'released').length + (queue.steers?.length ?? 0);
      verify(row.sameTurn && row.draftKept && !row.queued);
      stage = 'stopping the recovered turn once';
      await editor.click();
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.press('Backspace');
      await enabled('stop').click({timeout: 10_000});
      await until(async () => (await state(n, s)).turn === null);
      stage = 'checking the engine trace';
      const events = await tape(n, s);
      const count = (kind: string) => events.filter(e => e.kind === kind).length;
      row.launches = count('launch');
      row.unsolicited = count('unexpected') + count('receive');
      row.stops = count('stop');
      row.interrupted = count('interrupted');
      verify(row.launches === 1 && !row.unsolicited && row.stops === i + 1 && row.interrupted === row.stops);
      from = expected;
    }
    await stream.evaluate(r => r.off());
    await stream.dispose();
  } catch {
    failure = stage;
    const row = samples.at(-1);
    if (row) row.failedAt = stage;
  }
  return { carrier, rehearsal, target, freezeMs, elapsedMs: elapsed(began), samples, failure,
    pass: failure === null && samples.length === target + 1 };
}

export function recoveryReport(data: Awaited<ReturnType<typeof recovery>>): string {
  const { carrier, rehearsal, samples, failure, target } = data;
  const changes = samples.filter(s => s.kind === 'change');
  const valid = changes.filter(s => !s.failedAt);
  const lines = [
    `**Starting on ${carrier}: ${rehearsal ? 'rehearsal, ' : ''}${data.pass ? 'complete' : 'incomplete'}** — ${valid.length}/${target} route changes verified.`,
    'Milliseconds from restoring the path or beginning to resume the first process tree. Current includes new, consecutive numbered text in view across two frames, an enabled composer and a host check for freshness. These are upper bounds.',
    '',
    '| Observed | Verified / attempted | Away | Link | Current | Upload complete |',
    '|---|---:|---:|---:|---:|---:|',
  ];
  const stats = (times: number[]) => {
    if (!times.length) return '—';
    if (times.length === 1) return times[0];
    const sorted = times.sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    return median + ' / ' + sorted.at(-1);
  };
  const show = (name: string, rows: Sample[]) => {
    if (!rows.length) return;
    const complete = rows.filter(s => !s.failedAt);
    const times = (of: (s: Sample) => number | undefined) => stats(complete.flatMap(s => of(s) ?? []));
    lines.push(`| ${name} | ${complete.length} / ${rows.length} | ${times(s => s.awayMs)} | ${times(s => s.linkMs)} | ${times(s => s.currentMs)} | ${times(s => s.upload?.finishedMs)} |`);
  };
  show('Freeze on ' + carrier, samples.filter(s => s.kind === 'freeze'));
  for (const way of [carrier, opposite(carrier)] as const) show(way + ' → ' + opposite(way), changes.filter(s => s.from === way));
  lines.push('', 'Single observation, or median / slowest for repeated observations. Only verified rows are timed here. Verification requires the expected carrier, same running turn, unsent draft intact, no queued or unsolicited input and one Stop at the engine. Each change also requires a single new 8 MiB file with the original hash.');
  if (failure) {
    const failed = samples.find(s => s.failedAt);
    lines.push('', 'Stopped at ' + failure + (failed ? ` (wanted ${failed.from} → ${failed.expected}; saw ${failed.before ?? '—'} → ${failed.actual ?? '—'}; current ${failed.currentMs ?? '—'} ms).` : '.'));
  }
  return lines.join('\n');
}
