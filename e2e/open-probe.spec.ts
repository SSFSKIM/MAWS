// THROWAWAY (rw5-open-probe, never landed): how fast an app session opens, and what the everyday acts beside it cost.
// MAWS_OPEN_PROBE names what runs; each result is one `OPENPROBE {json}` line of the log. Nothing here holds a bound.
import { appendFileSync, mkdirSync } from 'node:fs';
import { loadavg } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { arm, clockOffset, disarm, seen, watchFrames, type Seen, type Want } from './support/open-probe/page';
import { KINDS, Scene, sleep, type Kind, type Path, type Session } from './support/open-probe/scene';
import { checkShape, clock, SHAPES } from './support/open-probe/shaped-pipe';

const ONLY = process.env.MAWS_OPEN_PROBE ?? '';
test.skip(ONLY === '', 'the open probe runs under its own scripts');
test.describe.configure({ retries: 0, timeout: 110 * 60_000 });

const out = (row: Record<string, unknown>) => {
  const line = JSON.stringify({ job: ONLY, ...row });
  console.log(`OPENPROBE ${line}`);
  const dir = join(test.info().project.outputDir, 'open-probe');
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, `${ONLY}.jsonl`), `${line}\n`);
};
const r1 = (ms: number | null) => (ms === null ? null : Math.round(ms * 10) / 10);
const load = () => Math.round(loadavg()[0]! * 100) / 100;
type ShapeName = keyof typeof SHAPES;

const settled = async (page: Page, want: Want, done: (s: Seen) => boolean, ms = 90_000): Promise<{ s: Seen; ok: boolean }> => {
  const by = Date.now() + ms;
  let s = await seen(page);
  while (!done(s)) {
    if (Date.now() > by) return { s, ok: false };
    await sleep(want.start === 'pointer' ? 50 : 30);
    s = await seen(page);
  }
  await sleep(400); // the controls have to stay right
  s = await seen(page);
  return done(s) ? { s, ok: true } : settled(page, want, done, Math.max(0, by - Date.now()));
};
const opened = (s: Seen) => s.marker !== null && s.controls !== null;
const aside = (page: Page) => page.mouse.move(700, 20);

/** The session's row pressed, and what the page and the pipe saw until it was drawn and usable. */
async function press(scene: Scene, s: Session) {
  const page = scene.app!.page;
  const row = await scene.row(s);
  const want: Want = { address: s.address, marker: s.marker, start: 'pointer', until: 'open' };
  await arm(page, want);
  scene.route.mark();
  await row.click();
  const { s: got, ok } = await settled(page, want, opened);
  await disarm(page);
  await aside(page);
  return { got, ok };
}

/** One cold open of `s` in this launch, checked before and after, as a row of the results. */
async function cold(scene: Scene, s: Session, cell: Record<string, unknown>, desk: Session): Promise<void> {
  const page = scene.app!.page;
  const before = await scene.status(s.app);
  const drops: string[] = [];
  if (before.process !== 'ready' || before.turn !== null || before.launchId !== s.launch) drops.push(`not the live idle launch: ${before.process}`);
  if (await page.evaluate((marker) => document.querySelector('[data-region="main"]')!.textContent!.includes(marker), s.marker)) drops.push('already drawn before the press');
  const offset = await clockOffset(page);
  const { got, ok } = await press(scene, s);
  if (!ok) drops.push(`not open in 90 s: ${got.why}`);
  const link = await scene.linkSays();
  if (scene.remote && link !== `up/${cell.path}`) drops.push(`the link was ${link}`);
  const at = (t: number | null) => (t === null || got.press === null ? null : r1(t - got.press));
  const wire = scene.remote && got.press !== null && got.marker !== null
    ? { downBytes: scene.route.bytesBy('down', got.marker - offset) - scene.route.bytesBy('down', got.press - offset), upBytes: scene.route.bytesBy('up', got.marker - offset), messages: scene.route.messages(got.press - offset, got.marker - offset) }
    : {};
  const commands = got.press !== null && got.marker !== null ? await scene.commands(got.press - offset, got.marker - offset) : {};
  out({ row: 'open', ...cell, kind: s.kind, mb: Math.round(s.journalBytes / 10_000) / 100, frame: at(got.marker), controls: at(got.controls), controlsFirst: at(got.controlsFirst), lost: got.lost, longest: got.longest, longTasks: got.longTasks, longTaskMs: got.longTaskMs, ...wire, commands, load: load(), drops });
  // back to the small session, so the next open starts from the same view
  await press(scene, desk);
  await sleep(1_200);
}

async function shapes(): Promise<void> {
  for (const shape of [SHAPES.none, SHAPES.quick, SHAPES.impaired]) out({ row: 'shape', ...(await checkShape(shape, shape.bytesPerMs === null ? 20_000_000 : 2_500_000)) });
}
async function seedAll(scene: Scene, plan: readonly (readonly [Kind, number])[]): Promise<Session[]> {
  const sessions: Session[] = [];
  for (const [kind, count] of plan) for (let i = 0; i < count; i += 1) {
    const s = await scene.seed(kind);
    sessions.push(s);
    out({ row: 'seeded', kind: s.kind, journalBytes: s.journalBytes, turns: s.turns, rows: s.events, seededMs: s.seededMs, load: load() });
  }
  return sessions;
}
// A hosted Mac starts busy with its own first minutes: wait them out, five minutes at most, before the first sample.
async function calm(): Promise<void> {
  const from = Date.now();
  while (load() > 5 && Date.now() - from < 5 * 60_000) await sleep(5_000);
  out({ row: 'calm', waitedMs: Date.now() - from, load: load() });
}
async function withScene(where: 'local' | 'remote', body: (scene: Scene) => Promise<void>): Promise<void> {
  const scene = new Scene(where);
  try {
    await scene.start();
    await body(scene);
  } finally {
    await scene.stop();
  }
}
const begin = async (scene: Scene, path: Path, shape: ShapeName, desk: Session) => {
  const page = await scene.launch(path, shape);
  const rtt = await scene.ping(5);
  await press(scene, desk); // the first open of a launch is the small session's, and no sample
  await sleep(2_500);
  return { page, rtt };
};

/** `launches` launches per cell, each opening every session of its kind once; the cells take turns, against drift. */
async function matrix(scene: Scene, cells: readonly { path: Path; shape: ShapeName }[], groups: readonly { kind: Kind; count: number }[], launches: number): Promise<void> {
  const desk = await scene.seed(KINDS.small);
  const sets: Session[][] = [];
  for (const { kind, count } of groups) sets.push(await seedAll(scene, [[kind, count]]));
  await calm();
  for (let n = 0; n < launches; n += 1) {
    for (const [g, set] of sets.entries()) {
      if (n * set.length >= 20) continue; // twenty a cell
      for (const { path, shape } of cells) {
        const { rtt } = await begin(scene, path, shape, desk);
        out({ row: 'launch', path, shape, kind: groups[g]!.kind.name, n, rtt, load: load() });
        for (let i = 0; i < set.length; i += 1) await cold(scene, set[(i + n) % set.length]!, { path, shape, n }, desk);
      }
    }
  }
}

const FOUR = [{ kind: KINDS.small, count: 4 }, { kind: KINDS.mid, count: 4 }, { kind: KINDS.result, count: 4 }, { kind: KINDS.asks, count: 4 }];
const REMOTE = (path: Path) => [{ path, shape: 'quick' as const }, { path, shape: 'impaired' as const }];

// What one open asks for and how large each answer is (JSON characters), which no sample pays for
async function anatomy(scene: Scene, path: Path, shape: ShapeName): Promise<void> {
  const [desk, ...two] = await seedAll(scene, [[KINDS.small, 2], [KINDS.mid, 1]]) as [Session, ...Session[]];
  scene.weigh = true;
  await begin(scene, path, shape, desk);
  for (const s of two) {
    const offset = await clockOffset(scene.app!.page);
    const { got } = await press(scene, s);
    const answers = await scene.answers(got.press! - offset, got.marker! - offset + 300);
    out({ row: 'anatomy', path, shape, kind: s.kind, frame: r1(got.marker! - got.press!), downBytes: scene.route.bytesBy('down', got.marker! - offset), answers: answers.map((a) => `${a.at}+${a.took ?? '?'} ${a.name} ${a.bytes ?? '?'}`) });
    await press(scene, desk);
    await sleep(1_000);
  }
}
test('smoke', async () => {
  test.skip(ONLY !== 'smoke');
  await shapes();
  await withScene('local', async (scene) => {
    await matrix(scene, [{ path: 'local', shape: 'none' }], [{ kind: KINDS.small, count: 3 }], 1);
    await anatomy(scene, 'local', 'none');
  });
  await withScene('remote', async (scene) => {
    await matrix(scene, [{ path: 'direct', shape: 'quick' }], [{ kind: KINDS.small, count: 3 }], 1);
    await anatomy(scene, 'direct', 'quick');
  });
});
test('open on this Mac', async () => {
  test.skip(ONLY !== 'open-local');
  await withScene('local', (scene) => matrix(scene, [{ path: 'local', shape: 'none' }], [...FOUR, { kind: KINDS.large, count: 2 }], 10));
});
for (const path of ['direct', 'relay'] as const) {
  test(`open over ${path}`, async () => {
    test.skip(ONLY !== `open-${path}`);
    await shapes();
    await withScene('remote', (scene) => matrix(scene, REMOTE(path), FOUR, 5));
  });
  test(`open 30 MB over ${path}`, async () => {
    test.skip(ONLY !== `large-${path}`);
    await withScene('remote', (scene) => matrix(scene, REMOTE(path), [{ kind: KINDS.large, count: 2 }], 10));
  });
}

// ---- The everyday acts of an open 3 MB session

const token = () => Math.random().toString(36).slice(2, 9).toUpperCase();
async function journeys(scene: Scene, path: Path, shape: ShapeName, count: number): Promise<void> {
  const [desk, x, y] = await seedAll(scene, [[KINDS.small, 1], [KINDS.mid, 2]]) as [Session, Session, Session];
  await calm();
  const { page } = await begin(scene, path, shape, desk);
  await press(scene, x);
  await press(scene, y);
  await sleep(3_000);
  const cell = { path, shape, kind: KINDS.mid.name };

  for (let n = 0; n < count; n += 1) {
    const { got, ok } = await press(scene, n % 2 === 0 ? x : y);
    const at = (t: number | null) => r1(t === null || got.press === null ? null : t - got.press);
    out({ row: 'switch', ...cell, n, frame: at(got.marker), controls: at(got.controls), longest: got.longest, load: load(), drops: ok ? [] : [`not shown: ${got.why}`] });
    await sleep(700);
  }

  const shown = count % 2 === 0 ? y : x;
  const box = page.locator(`[data-composer="${shown.address}"]`).getByRole('textbox', { name: 'Message', exact: true });
  let turns = scene.done(shown.engine).length;
  for (let n = 0; n < count; n += 1) {
    const word = token();
    await box.click();
    await page.keyboard.insertText(`Please answer this (say ${word})`);
    await sleep(300);
    const want: Want = { address: shown.address, userText: word, marker: `Reply ${word}`, start: 'enter', until: 'send' };
    await arm(page, want);
    await page.keyboard.press('Enter');
    const { s, ok } = await settled(page, want, (s) => s.user !== null && s.marker !== null && s.controls !== null, 30_000);
    await disarm(page);
    const at = (t: number | null) => r1(t === null || s.press === null ? null : t - s.press);
    out({ row: 'send', ...cell, n, message: at(s.user), reply: at(s.marker), controls: at(s.controls), load: load(), drops: ok ? [] : [`not answered on screen: ${s.why}`] });
    await scene.idle(shown.app, shown.engine, ++turns);
    await sleep(700);
  }

  for (let n = 0; n < count; n += 1) {
    const word = token();
    await scene.send(shown.app, `Keep writing until I stop you (hold ${word})`);
    const stop = page.locator('[data-region="main"] [data-submit-state="stop"]:visible').first();
    await stop.waitFor({ timeout: 30_000 });
    await page.locator('[data-region="main"]').getByText(`Streaming ${word}`).first().waitFor({ timeout: 30_000 });
    await sleep(600);
    const want: Want = { address: shown.address, marker: null, start: 'pointer', until: 'stop' };
    await arm(page, want);
    await stop.click();
    const { s, ok } = await settled(page, want, (s) => s.notStop !== null && s.controls !== null, 30_000);
    await disarm(page);
    const at = (t: number | null) => r1(t === null || s.press === null ? null : t - s.press);
    out({ row: 'stop', ...cell, n, notStop: at(s.notStop), controls: at(s.controls), load: load(), drops: ok ? [] : [`still running on screen: ${s.why}`] });
    await scene.idle(shown.app, shown.engine, ++turns);
    await aside(page);
    await sleep(700);
  }

  if (!scene.remote) return;
  for (let n = 0; n < count; n += 1) {
    const word = token();
    const offset = await clockOffset(page);
    scene.remote.aHub.cut();
    scene.remote.aDirect!.cut();
    const cutAt = clock();
    await sleep(300);
    await scene.send(shown.app, `While you were away (say ${word})`);
    await scene.idle(shown.app, shown.engine, ++turns);
    const want: Want = { address: shown.address, marker: `Reply ${word}`, start: 'now', until: 'open' };
    await arm(page, want);
    await sleep(Math.max(0, cutAt + 2_000 - clock()));
    const early = await seen(page);
    const restoredAt = clock();
    scene.remote.aHub.restore();
    scene.remote.aDirect!.restore();
    const { s, ok } = await settled(page, want, opened, 60_000);
    await disarm(page);
    const link = await scene.linkSays();
    const at = (t: number | null) => r1(t === null ? null : t - offset - restoredAt);
    const drops = [...(ok ? [] : [`not current in 60 s: ${s.why}`]), ...(link === `up/${path}` ? [] : [`the link came back ${link}`]), ...(early.marker === null ? [] : ['drawn before the restore'])];
    // the controls can have been right all along (no line stands over a short drop): the current view is the later of both
    out({ row: 'drop', ...cell, n, frame: at(s.marker), controls: at(s.controls), current: s.marker === null || s.controls === null ? null : at(Math.max(s.marker, s.controls)), cutMs: r1(restoredAt - cutAt), load: load(), drops });
    await expect.poll(() => scene.linkSays(), { timeout: 60_000 }).toBe(`up/${path}`);
    await sleep(4_000);
  }
}
test('the everyday acts', async () => {
  test.skip(ONLY !== 'journeys');
  await withScene('local', (scene) => journeys(scene, 'local', 'none', 20));
  await withScene('remote', (scene) => journeys(scene, 'direct', 'quick', 20));
});

// ---- Frames while text streams into an open 3 MB session: scrolled up from the end, and left at the end

async function frames(scene: Scene, path: Path, shape: ShapeName): Promise<void> {
  const [desk, ...four] = await seedAll(scene, [[KINDS.small, 1], [KINDS.mid, 4]]) as [Session, ...Session[]];
  await calm();
  for (let n = 0; n < 3; n += 1) {
    const { page } = await begin(scene, path, shape, desk);
    for (const [i, s] of four.entries()) {
      const { ok } = await press(scene, s);
      await sleep(1_500);
      const word = token();
      const over = scene.done(s.engine).length;
      await scene.send(s.app, `Write it all out (stream ${word} 16)`);
      await page.locator('[data-region="main"]').getByText(`Streaming ${word}`).first().waitFor({ timeout: 30_000 });
      await sleep(1_000);
      const box = (await page.locator('[data-region="main"] [data-transcript-scroller]:visible').first().boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      const still = await watchFrames(page, 4_000);
      out({ row: 'frames', what: 'at the end', path, shape, n: n * 4 + i, ...still, load: load(), drops: ok ? [] : ['not open'] });
      const watching = watchFrames(page, 9_000);
      const by = clock() + 8_800;
      let wheels = 0;
      while (clock() < by) { await page.mouse.wheel(0, -300); wheels += 1; await sleep(80); }
      const moved = await watching;
      out({ row: 'frames', what: 'scrolled up', path, shape, n: n * 4 + i, wheels, ...moved, load: load(), drops: ok ? [] : ['not open'] });
      await scene.idle(s.app, s.engine, over + 1);
      // the marker of this session is no longer its last answer; its next open waits for the stream's end instead
      s.marker = await lastWords(page, scene, s, word);
      await press(scene, desk);
      await sleep(1_000);
    }
  }
}
// A one-line turn after the stream, whose reply is the session's marker from now on
async function lastWords(page: Page, scene: Scene, s: Session, word: string): Promise<string> {
  const over = scene.done(s.engine).length;
  await scene.send(s.app, `And one line to end on (say ${word})`);
  await scene.idle(s.app, s.engine, over + 1);
  return `Reply ${word}`;
}
test('frames', async () => {
  test.skip(ONLY !== 'frames');
  await withScene('local', (scene) => frames(scene, 'local', 'none'));
  await withScene('remote', (scene) => frames(scene, 'direct', 'quick'));
});

// ---- Memory: ten 3 MB sessions shown one after another

async function weigh(scene: Scene): Promise<Record<string, number>> {
  const { app, page } = scene.app!;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.enable');
  for (let i = 0; i < 2; i += 1) await cdp.send('HeapProfiler.collectGarbage');
  const heap = await cdp.send('Runtime.getHeapUsage');
  await cdp.detach();
  const window = await page.evaluate(() => (window as unknown as { __maws_processMemory(): Promise<{ private: number; residentSet?: number; shared: number }> }).__maws_processMemory());
  const main = await app.evaluate(async ({ app: electron }) => {
    const { setFlagsFromString } = process.getBuiltinModule('node:v8');
    const { runInNewContext } = process.getBuiltinModule('node:vm');
    setFlagsFromString('--expose-gc');
    const gc = runInNewContext('gc') as () => void;
    gc();
    await new Promise((done) => setTimeout(done, 200));
    gc();
    const info = await process.getProcessMemoryInfo();
    const { heapUsed, external, arrayBuffers, rss } = process.memoryUsage();
    return { private: info.private, heapUsed, external, arrayBuffers, rss, metrics: electron.getAppMetrics().map((m) => ({ type: m.type, name: m.name ?? '', kb: m.memory.workingSetSize })) };
  });
  const mb = (bytes: number) => Math.round(bytes / 104_857.6) / 10;
  return { windowPrivateMb: mb(window.private * 1024), windowHeapMb: mb(heap.usedSize), mainPrivateMb: mb(main.private * 1024), mainRssMb: mb(main.rss), mainHeapMb: mb(main.heapUsed), mainExternalMb: mb(main.external) };
}
async function memory(scene: Scene, path: Path, shape: ShapeName): Promise<void> {
  const [desk, ...ten] = await seedAll(scene, [[KINDS.small, 1], [KINDS.mid, 10]]) as [Session, ...Session[]];
  await calm();
  for (let n = 0; n < 3; n += 1) {
    await begin(scene, path, shape, desk);
    await sleep(10_000);
    out({ row: 'memory', what: 'none open', path, shape, n, ...(await weigh(scene)), load: load(), drops: [] });
    const missed: string[] = [];
    for (const s of ten) { const { got, ok } = await press(scene, s); if (!ok) missed.push(got.why); await sleep(500); }
    await sleep(10_000);
    const spaces = await scene.app!.page.evaluate(async () => { const r = await window.maws.invoke('layout.get', { key: 'spaces' }); return r.ok ? ((r.value.value as { recent?: string[] } | null)?.recent?.length ?? 0) : -1; });
    out({ row: 'memory', what: 'ten open', path, shape, n, spaces, ...(await weigh(scene)), load: load(), drops: missed.length ? [`not open: ${missed.join(', ')}`] : [] });
  }
}
test('memory', async () => {
  test.skip(ONLY !== 'memory');
  await withScene('local', (scene) => memory(scene, 'local', 'none'));
  await withScene('remote', (scene) => memory(scene, 'direct', 'quick'));
});
