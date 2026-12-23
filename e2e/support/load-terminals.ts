// What unshown terminal tabs cost (MAWS #1049; docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §1
// and §9): the reading that decides whether a cap on live emulators is worth building. An opt-in part of e2e:load-diag
// (MAWS_LOAD_DIAG_ONLY=terminals, test/support/load.ts), in launches of its own over the scene's scratch profile with one
// session in it and none of the load, so the terminals alone move the readings.
//
// A launch opens 0, 1, 5 and 10 terminals in the session's side column, each a real login shell whose emulator holds the
// app's whole scrollback (SCROLLBACK_LINES), then hides the column, as a person does, and with every terminal unshown reads:
//
//   memory   each process's footprint after one full collection in every process that runs V8 (load-collect.ts, DL-67),
//            which is what they hold; and the GPU process's before it, 5 s after the hide
//   idle     30 s of CPU and wakeups by process, nothing arriving
//   slow     at 5 and 10, the same with a line a second arriving in each: a gap over the registry's 500 ms of quiet, after
//            which it serializes the whole buffer into a checkpoint, so every line costs one
//   fast     at 10, twenty lines a second in each: no such gap, so what is left is parsing, relaying and acknowledging
//
// Then it closes them all and reads memory and idle once more: what closing gives back is the nearest reading of what
// releasing them would, and shows any drift of the launch. One terminal is opened, filled and closed before the first
// level, so what only the first costs (the pty host's start, the emulator's code, the shader programs) is in no slope.
//
// The rules are the diagnostics' own. The probe is off in every launch (DL-54: these readings judge a CPU floor). A stretch
// reads a pinned process list, and is not counted when that list changed or other work passed the limit (DL-44); such a
// stretch is read again once, which moves nothing here, as nothing in this scene ages within a stretch. Every level proves
// its load before a number counts, and throws when it cannot: as many live ptys as it says, every emulator's buffer full,
// none in the page, and, for a stretch with output, every emulator holding the last line its shell wrote.
//
// diag/terminals.json: `costs` (test/support/load-terminals.ts terminalCosts), then every level's readings. Numbers alone.
import { copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { SCROLLBACK_LINES } from '../../src/renderer/src/terminal/constants';
import { COLLECTED, longTasksIn, windowMetrics, type LoadConfig } from '../../test/support/load';
import { costLines, FLOOR, MOST, OPEN_LEVELS, TERMINAL_ROLES, terminalCosts, type Level, type Stretch, type TerminalLaunch } from '../../test/support/load-terminals';
import { invoke, value } from './c7-replay';
import { collectionPass } from './load-collect';
import { idleStretch } from './load-diag';
import { REPO_ROOT } from './launch';
import type { LoadPages } from './load-pages';
import { buildOneSession, launchScene, type Scene } from './load-scene';
import { resetCheckout } from './load-scratch';
import { hideSurface, openSurface, sideColumn, sideGroup, surface } from './shell';

const SEC = 1_000;
const LAUNCHES = 2;
const STRETCH_S = 30;
const FILL_LINES = SCROLLBACK_LINES + 2_000;
const LINE_COLS = 54; // the writer's line as drawn (terminal-emitter.mjs)
const SLOW = { name: 'slow', everyMs: 1_000 } as const;
const FAST = { name: 'fast', everyMs: 50 } as const;
const SLOW_FROM = 5; // the levels output arrives at: below it a line a second is under what 30 s can tell from the idle

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

interface Term {
  id: string; // the emulator's (`data-terminal-id`)
  ptyId: string;
  last: number; // the number of the last line its shell was asked for or wrote
}

export async function runTerminals(o: { config: LoadConfig; root: string; checkout: string; pages: LoadPages; out: string; driver: string }): Promise<void> {
  const launches: TerminalLaunch[] = [];
  const grids: { cols: number; rows: number }[] = [];
  for (let n = 0; n < LAUNCHES; n += 1) {
    if (n > 0) resetCheckout(o.checkout);
    const scene = await launchScene({ config: o.config, root: o.root, label: `terminals-${n + 1}`, checkout: o.checkout, pages: o.pages, probeMs: 1_000, samples: join(o.out, `samples-terminals-${n + 1}.jsonl`), arm: n, probe: false, longTranscripts: false });
    let leftover: unknown;
    try {
      const read = await launchReadings(scene);
      launches.push(read.launch);
      grids.push(read.grid);
    } finally {
      leftover = await scene.close();
    }
    if (leftover !== null) throw leftover;
    // written after each launch, so a later one's failure loses none of what was read
    const costs = terminalCosts(launches);
    writeFileSync(
      join(o.out, 'terminals.json'),
      `${JSON.stringify(
        {
          driver: o.driver,
          unit: 'MiB; CPU seconds and wakeups a minute; long tasks over 50 ms, count and total ms',
          floor: FLOOR,
          terminal: { scrollbackLines: SCROLLBACK_LINES, linesWritten: FILL_LINES, grids },
          stretchSeconds: STRETCH_S,
          arriving: { slowEveryMs: SLOW.everyMs, fastEveryMs: FAST.everyMs },
          launchesPlanned: LAUNCHES,
          costs,
          launches,
        },
        null,
        2,
      )}\n`,
    );
    if (launches.length === LAUNCHES) for (const line of costLines(costs)) console.log(line);
  }
}

async function launchReadings(scene: Scene): Promise<{ launch: TerminalLaunch; grid: { cols: number; rows: number } }> {
  const session = await buildOneSession(scene);
  const emitter = join(scene.dir, 'terminal-emitter.mjs'); // under the launch's root, so its teardown finds one left running
  copyFileSync(join(REPO_ROOT, 'test', 'support', 'terminal-emitter.mjs'), emitter);
  const terms: Term[] = [];
  const livePtys = async () => value(await invoke(scene.page, 'pty.list', undefined)).ptys.filter((p) => p.appSessionId === session.id && p.alive);
  const emit = (t: Term, mode: string, a: number, b?: number) => type(scene, t, `'${process.execPath}' '${emitter}' ${mode} ${a}${b === undefined ? '' : ` ${b}`}\r`);

  // one more terminal, opened from the strip, its shell up and its emulator filled while it is shown
  const openOne = async () => {
    const known = new Set((await livePtys()).map((p) => p.ptyId as string));
    await openSurface(scene.page, 'Terminal');
    if (terms.length > 0) {
      await sideGroup(scene.page, 'upper').getByRole('button', { name: 'Add a tool', exact: true }).click();
      await scene.page.getByRole('menuitem', { name: 'Terminal', exact: true }).click();
    }
    const shown = surface(scene.page, 'terminal').locator('[data-terminal-id]:visible');
    const found: { id: string | null; ptyId: string | null } = { id: null, ptyId: null };
    await expect
      .poll(async () => {
        const ids = await shown.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-terminal-id')));
        found.id = ids.find((id) => id !== null && !terms.some((t) => t.id === id)) ?? null;
        found.ptyId = (await livePtys()).find((p) => !known.has(p.ptyId))?.ptyId ?? null;
        return found.id !== null && found.ptyId !== null && ((await buffers(scene, [found.id]))[0]?.written ?? 0) > 0;
      }, { timeout: 30 * SEC, message: `terminal ${terms.length + 1} open with a prompt` })
      .toBe(true);
    const term: Term = { id: found.id!, ptyId: found.ptyId!, last: FILL_LINES };
    terms.push(term);
    await emit(term, 'fill', FILL_LINES);
    await idleShell(scene, term, 'fill', FILL_LINES);
  };

  const hide = async () => {
    await hideSurface(scene.page, 'Terminal');
    await scene.page.mouse.move(700, 20);
  };

  const closeAll = async () => {
    await openSurface(scene.page, 'Terminal');
    while (terms.length > 0) {
      const tab = sideColumn(scene.page).locator('[data-side-strip] [data-tab-id]').filter({ has: scene.page.locator('[role="tab"][aria-selected="true"]') });
      const id = (await tab.getAttribute('data-tab-id'))!;
      await tab.getByRole('button', { name: /^Close / }).click();
      await expect(scene.page.locator(`[data-side-strip] [data-tab-id="${id}"]`)).toHaveCount(0, { timeout: 10 * SEC });
      terms.pop();
      await expect.poll(async () => (await livePtys()).length, { timeout: 10 * SEC, message: 'a closed tab ends its shell' }).toBe(terms.length);
    }
    await expect(sideColumn(scene.page), 'the column goes with its last tab, so every level reads one layout').toHaveCount(0);
    await scene.page.mouse.move(700, 20);
  };

  // the load a level claims, before any of its numbers count
  const proven = async () => {
    expect((await livePtys()).length, 'the terminals this level says are open').toBe(terms.length);
    expect(await scene.page.locator('[data-terminal-id]').count(), 'no terminal is in the page').toBe(0);
    for (const b of await buffers(scene, terms.map((t) => t.id))) expect(b.rows, 'an unshown emulator holds the whole scrollback').toBeGreaterThan(SCROLLBACK_LINES);
  };

  const level = async (): Promise<Level> => {
    const open = terms.length;
    await sleep(5 * SEC); // past the last checkpoint (500 ms of quiet) and the hidden acknowledgements
    const standing = await scene.sampler!.take(`terminals.${open}`);
    await proven(); // before the collection, which takes away what reading the buffers left
    const collected = await collectionPass(scene);
    if (standing === null || collected === null) throw new Error('the terminals diagnostic needs the outside readings of a measured scene');
    return {
      open,
      mem: Object.fromEntries(TERMINAL_ROLES.map((role) => [role, collected.metrics[`mem.${role}${COLLECTED}`]?.value ?? null])),
      uncollected: collected.pass.missed.map(({ role, why }) => ({ role, why })),
      gpuBeforeMiB: windowMetrics([standing])['mem.gpu']?.value ?? null,
      heapMiB: collected.metrics[`heap.renderer${COLLECTED}`]?.value ?? null,
      idle: await stretch(scene),
    };
  };

  const arriving = async ({ name, everyMs }: typeof SLOW | typeof FAST): Promise<Stretch> => {
    const from = terms.map((t) => t.last + 1);
    const startedAt = Date.now();
    for (const [i, t] of terms.entries()) await emit(t, 'stream', everyMs, from[i]);
    await sleep(5 * SEC); // each shell has started its writer
    const read = await stretch(scene);
    for (const t of terms) await type(scene, t, '\x03');
    const least = Math.floor(((STRETCH_S * SEC) / everyMs) * 0.8);
    const most = Math.ceil((Date.now() - startedAt) / everyMs) + 1;
    for (const [i, t] of terms.entries()) {
      const done = await idleShell(scene, t, 'stream', from[i]!);
      const wrote = done.done! - from[i]! + 1;
      if (wrote < least || wrote > most) throw new Error(`the ${name} stretch: terminal ${i + 1} wrote ${wrote} lines, not ${least} to ${most}`);
      if (done.line !== done.done) throw new Error(`the ${name} stretch: terminal ${i + 1}'s emulator holds line ${done.line}, not the last written, ${done.done}`);
      t.last = done.done!;
    }
    return read;
  };

  // the first terminal's one-time costs, before the first level
  await openOne();
  const { cols, rows } = (await livePtys())[0]!;
  if (cols < LINE_COLS) throw new Error(`the terminal is ${cols} columns wide: the writer's ${LINE_COLS} would wrap, and no line could be read back whole`);
  await closeAll();
  await sleep(30 * SEC); // the launch's own work, and the load of the one session, done

  const levels: Level[] = [];
  for (const open of OPEN_LEVELS) {
    if (terms.length < open) {
      while (terms.length < open) await openOne();
      await hide();
    }
    const read = await level();
    if (open >= SLOW_FROM) read.slow = await arriving(SLOW);
    if (open === MOST) read.fast = await arriving(FAST);
    levels.push(read);
  }
  await closeAll();
  return { launch: { levels, closed: await level() }, grid: { cols, rows } };
}

/** Bytes to a terminal's shell, as its keyboard sends them, whether or not it is shown. */
async function type(scene: Scene, t: Term, data: string): Promise<void> {
  value(await invoke(scene.page, 'pty.write', { ptyId: t.ptyId as never, data }));
}

/**
 * What each emulator's buffer holds, read in the page through the terminals' seam: its rows, how many are written, the
 * last numbered line, and the last `… done <n>` a writer closed with (null where there is none).
 */
function buffers(scene: Scene, ids: readonly string[]): Promise<{ rows: number; written: number; line: number | null; mode: string | null; done: number | null }[]> {
  return scene.page.evaluate((list) => {
    const seam = (window as unknown as { __maws_terminals: { lines(id: string): string[] | null } }).__maws_terminals;
    return list.map((id) => {
      const lines = seam.lines(id) ?? [];
      const last = (pattern: RegExp) => {
        for (let i = lines.length - 1; i >= 0; i -= 1) {
          const m = pattern.exec(lines[i]!);
          if (m) return m;
        }
        return null;
      };
      const closing = last(/^(fill|stream) done (\d+)$/);
      return { rows: lines.length, written: lines.filter((l) => l !== '').length, line: Number(last(/ info #(\d{7}) /)?.[1] ?? NaN) || null, mode: closing?.[1] ?? null, done: closing === null ? null : Number(closing[2]) };
    });
  }, ids);
}

/** Waits until the terminal's `mode` writer has closed, at line `least` or after (never an earlier one's close), and its shell runs nothing. */
async function idleShell(scene: Scene, t: Term, mode: 'fill' | 'stream', least: number): Promise<{ line: number | null; done: number | null }> {
  const now: { b: Awaited<ReturnType<typeof buffers>>[number] | null } = { b: null };
  await expect
    .poll(async () => {
      if (value(await invoke(scene.page, 'pty.foreground', { ptyId: t.ptyId as never })).busy) return 'busy';
      now.b = (await buffers(scene, [t.id]))[0]!;
      return now.b.mode === mode && now.b.done !== null && now.b.done >= least ? 'idle' : 'not closed';
    }, { timeout: 60 * SEC, message: `a terminal's ${mode} writer closed` })
    .toBe('idle');
  return now.b!;
}

/** STRETCH_S of CPU and wakeups by process, and the renderer's long tasks; read again once when it cannot count. */
async function stretch(scene: Scene): Promise<Stretch> {
  const take = async () => {
    await scene.reader.longTasks(); // what came before is not this stretch's
    const from = Date.now();
    const read = await idleStretch(scene, { seconds: STRETCH_S, roles: TERMINAL_ROLES });
    const longTasks = longTasksIn(await scene.reader.longTasks(), from, Date.now());
    return { invalid: read.reason ?? read.otherWork, cpu: read.reading, longTasks };
  };
  const first = await take();
  if (first.invalid === null) return { ...first, setAside: null };
  return { ...(await take()), setAside: first.invalid };
}
