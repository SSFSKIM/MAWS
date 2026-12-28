// What a window nobody touches costs while other terminals work (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md
// came before the attention sidebar, and its scene holds twelve sessions): an index of about 620 sessions over sixteen
// projects, 40 of them live in terminals, a finished one shown. On a Mac, with nothing else heavy running:
//   scripts/e2e-build.sh plain
//   IDLE_OUT=/absolute/folder pnpm exec playwright test -c playwright.idle-cpu.config.ts
// Four windows of IDLE_SECONDS (30) each: transcripts written or not (IDLE_RATE rows a second in all, 2), and the Working
// list, which draws the running marks, open or closed. It prints, for each, every process's CPU as a share of one core
// and the page's own split, and writes them with a CPU profile and a trace of the first window's kind to IDLE_OUT.
// IDLE_PAGE=1 opens the Fleet page (on a build before it, the Inbox) beside the sidebar for every window, over a stand-in
// sminos that lists every open session, some of the running ones as teams; its runs are counted.
// IDLE_WINDOWS names the windows to take, comma-separated; IDLE_SHOW=running shows a session that runs in place of the
// finished one; IDLE_PROFILE=0 leaves the profile and the trace out.
// It measures and prints: it asserts only that the scene is the one described.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { addProjects, seedAttentionProfile, type AttentionProfile, type SeedSession } from './support/attention-profile';
import { invoke, value } from './support/c7-replay';
import { launchMaws, type MawsLaunch } from './support/launch';
import { appProcesses, labelProcesses, processTable } from './support/load-sampler';
import { clearToasts } from './support/maws-tools';
import { listHeading, sidebarOf } from './support/sidebar';

const OUT = process.env.IDLE_OUT ?? '';
const SECONDS = Number(process.env.IDLE_SECONDS ?? 30);
const RATE = Number(process.env.IDLE_RATE ?? 2);
const PAGE = process.env.IDLE_PAGE === '1';
const PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** `writes`: the live transcripts grow; `marks`: the Working list is open, its running marks drawn. */
const WINDOWS = { 'writes+marks': { writes: true, marks: true }, writes: { writes: true, marks: false }, marks: { writes: false, marks: true }, still: { writes: false, marks: false } } as const;
type WindowName = keyof typeof WINDOWS;
const ONLY = (process.env.IDLE_WINDOWS?.split(',') ?? Object.keys(WINDOWS)) as WindowName[];

const SHOWN = 'Finished and read';
/** The owner's sidebar as measured: 57 need attention, 22 work and run, the rest at rest, quiet or put away. */
function scene(): SeedSession[] {
  const projects = Array.from({ length: 16 }, (_, at) => `project-${at}`);
  const of = (at: number) => projects[at % projects.length]!;
  const many = (count: number, make: (at: number) => SeedSession) => Array.from({ length: count }, (_, at) => make(at));
  return [
    { project: of(0), title: SHOWN, standing: 'open', ago: 2 * HOUR, says: 'All done, and nothing is left to decide.' },
    ...many(22, (at) => ({ project: of(at), title: `Running ${at}`, standing: 'runs' as const, ago: (1 + at) * MIN })),
    ...many(18, (at) => ({ project: of(at * 3), title: `Asks ${at}`, standing: 'asks' as const, ago: (5 + at) * MIN, says: 'permission prompt' })),
    ...many(39, (at) => ({ project: of(at * 5), title: `Answered ${at}`, standing: 'answered' as const, ago: (1 + at) * HOUR, says: `Finished part ${at}. Two choices are left for you.` })),
    ...many(40, (at) => ({ project: of(at * 7), title: `Put away ${at}`, standing: 'open' as const, ago: (1 + at / 10) * DAY, says: 'Merged.', act: { act: 'complete' as const } })),
    ...many(500, (at) => ({ project: of(at), title: `Earlier ${at}`, standing: 'open' as const, ago: (4 + at / 8) * DAY, says: 'Landed.' })),
  ];
}

/** Appends to the live transcripts in turn, `RATE` rows a second in all, in the engine's shapes. */
function startWriters(config: string, profile: AttentionProfile): () => number {
  const folders = readdirSync(join(config, 'projects')).map((name) => join(config, 'projects', name));
  const files = [...profile.ids].filter(([title]) => title.startsWith('Running')).map(([, id]) => ({ id, path: folders.map((folder) => join(folder, `${id}.jsonl`)).find((path) => existsSync(path))!, tool: null as string | null }));
  let written = 0;
  const timer = setInterval(() => {
    const file = files[written++ % files.length]!;
    const { id } = file;
    const cwd = profile.directories[0];
    const base = { parentUuid: null, uuid: randomUUID(), isSidechain: false, sessionId: id, cwd, version: '2.1.337', entrypoint: 'cli', timestamp: new Date().toISOString() };
    const row = file.tool === null
      ? { ...base, type: 'assistant', message: { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: (file.tool = `toolu_${randomUUID()}`), name: 'Bash', input: { command: `make part-${written}`, description: `Run part ${written}` } }], stop_reason: 'tool_use', usage: { input_tokens: 10, cache_read_input_tokens: 90_000 + written, cache_creation_input_tokens: 400, output_tokens: 120 } } }
      : { ...base, type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: file.tool, content: `part done\n${'line of output\n'.repeat(60)}` }] } };
    if (row.type === 'user') file.tool = null;
    appendFileSync(file.path, `${JSON.stringify(row)}\n`);
  }, 1000 / RATE);
  return () => {
    clearInterval(timer);
    return written;
  };
}

/** Seconds of CPU each process has used, by pid. */
function cpuSeconds(pids: readonly number[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const line of execFileSync('ps', ['-o', 'pid=,time=', '-p', pids.join(',')], { encoding: 'utf8' }).split('\n')) {
    const at = /^\s*(\d+)\s+(?:(\d+)-)?(?:(\d+):)?(\d+):([\d.]+)\s*$/.exec(line);
    if (at) out.set(Number(at[1]), Number(at[2] ?? 0) * 86400 + Number(at[3] ?? 0) * 3600 + Number(at[4]) * 60 + Number(at[5]));
  }
  return out;
}

/** A stand-in sminos (test/support/fake-sminos-fleet.mjs) that lists the sessions not put away; answers how often it was run. */
function standInSminos(root: string): { env: Record<string, string>; list(profile: AttentionProfile): void; runs(): number } {
  const plugin = join(root, 'plugin');
  const threads = join(root, 'threads');
  for (const directory of [join(plugin, 'bin'), join(plugin, '.claude-plugin'), threads, join(root, 'sminos', 'session-records')]) mkdirSync(directory, { recursive: true });
  const cli = join(plugin, 'bin', 'sminos');
  writeFileSync(cli, `#!/bin/sh\nexec '${process.execPath}' '${join(__dirname, '../test/support/fake-sminos-fleet.mjs')}' "$@"\n`);
  chmodSync(cli, 0o755);
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'sminos', version: '1.92.0' }));
  return {
    env: { MAWS_SMINOS_CLI: cli, SMINOS_HOME: join(root, 'sminos'), FAKE_SMINOS_FLEET: threads },
    list(profile) {
      const leadOf = (title: string) => { // the first sixteen lead those of their own project
        const at = /^Running (\d+)$/.exec(title)?.[1];
        return at === undefined || Number(at) < 16 ? null : (profile.ids.get(`Running ${Number(at) - 16}`) ?? null);
      };
      const rows = [...profile.ids].filter(([title]) => !/^(Earlier|Put away)/.test(title)).map(([title, session], at) => ({
        session, alias: title, machine: 'workbench', local: true, project: 'p', kind: 'seat', opened: 'spawned', thread: `7d000000-0000-4000-8000-${String(at + 1).padStart(12, '0')}`, former: [],
        origin: leadOf(title) === null ? { kind: 'terminal' } : { kind: 'session', spawnerSession: leadOf(title) }, by_machine: null, state: 'idle', charge: `Works on ${title}`, charge_session: session, channels: [],
        summary: { doing: 'Going on with it', made: '', next: '' }, summary_age: 60, summary_session: session, seat: {},
      }));
      writeFileSync(join(threads, 'listing.json'), JSON.stringify(rows));
    },
    runs: () => (existsSync(join(threads, 'starts.jsonl')) ? readFileSync(join(threads, 'starts.jsonl'), 'utf8').split('\n').length - 1 : 0),
  };
}

type Metrics = Record<string, number>;
async function pageMetrics(cdp: CDPSession): Promise<Metrics> {
  const { metrics } = (await cdp.send('Performance.getMetrics')) as { metrics: { name: string; value: number }[] };
  return Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
}
const SPLIT = ['TaskDuration', 'ScriptDuration', 'RecalcStyleDuration', 'LayoutDuration'] as const;

async function setMarks(page: Page, on: boolean): Promise<void> {
  const heading = listHeading(page, 'Working');
  if (((await heading.getAttribute('aria-expanded')) === 'true') !== on) await heading.click();
  await expect(heading).toHaveAttribute('aria-expanded', String(on));
  // Neither the pointer nor the keyboard in the list, which would hold it still
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(900, 500);
}

/** What the page drew over the window: counted in the page by a mutation observer, as a person would see it change. */
const watchDom = (page: Page) => page.evaluate(() => {
  const seen = { mutations: 0, rows: 0 };
  const observer = new MutationObserver((records) => {
    seen.mutations += records.length;
    for (const record of records) if (((record.target as Element).closest?.('[data-kind="session"]') ?? record.target.parentElement?.closest('[data-kind="session"]')) != null) seen.rows += 1;
  });
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  (window as unknown as { __idle: () => typeof seen }).__idle = () => { observer.disconnect(); return seen; };
});

async function measure(maws: MawsLaunch, cdp: CDPSession, name: string, start: () => () => number) {
  const roles = labelProcesses(processTable(), maws.userData, await appProcesses(maws.app));
  const pids = roles.map(({ pid }) => pid);
  await watchDom(maws.page);
  const stop = start();
  const before = { at: performance.now(), cpu: cpuSeconds(pids), page: await pageMetrics(cdp) };
  await new Promise((done) => setTimeout(done, SECONDS * 1000));
  const after = { cpu: cpuSeconds(pids), page: await pageMetrics(cdp), at: performance.now() };
  const written = stop();
  const dom = await maws.page.evaluate(() => (window as unknown as { __idle: () => { mutations: number; rows: number } }).__idle());
  const seconds = (after.at - before.at) / 1000;
  const share = (used: number) => Math.round((used / seconds) * 1000) / 10;
  const cpu: Record<string, number> = {};
  for (const { pid, role } of roles) cpu[role] = share((after.cpu.get(pid) ?? 0) - (before.cpu.get(pid) ?? 0)) + (cpu[role] ?? 0);
  const page = Object.fromEntries(SPLIT.map((key) => [key, share(after.page[key]! - before.page[key]!)]));
  const styles = Math.round((after.page.RecalcStyleCount! - before.page.RecalcStyleCount!) / seconds * 10) / 10;
  const frames = Math.round((after.page.Frames! - before.page.Frames!) / seconds * 10) / 10;
  const reading = { window: name, load: Math.round(loadavg()[0]! * 10) / 10, seconds: Math.round(seconds * 10) / 10, written, cpu, page, stylesPerSecond: styles, frames, dom };
  console.log(JSON.stringify(reading));
  return reading;
}

test('what a window at rest costs', async () => {
  if (!isAbsolute(OUT)) throw new Error('Use an absolute IDLE_OUT');
  mkdirSync(OUT, { recursive: true });
  const root = mkdtempSync('/private/tmp/maws-idle-');
  const home = join(root, 'home');
  mkdirSync(home);
  let profile: AttentionProfile | undefined;
  let config = '';
  const sessions = scene();
  const sminos = PAGE ? standInSminos(root) : null;
  try {
    const maws = await launchMaws({
      env: { HOME: home, PATH, MAWS_MACHINE_NAME: 'workbench', MAWS_SESSION_SOURCE: 'index', MAWS_HARNESS: '0', MAWS_ENGINE_REPLAY: '1', MAWS_E2E_FOREGROUND: '0', ...sminos?.env },
      prepare: ({ shellHome, claudeConfigDir }) => {
        config = claudeConfigDir;
        for (const file of ['.zshrc', '.bash_profile']) appendFileSync(join(shellHome, file), `export PATH='${PATH}'\n`);
        profile = seedAttentionProfile({ home, config: claudeConfigDir, sessions });
        sminos?.list(profile);
      },
    });
    try {
      const { page } = maws;
      await maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900));
      await expect.poll(async () => value(await invoke(page, 'session.list', {})).sessions.length, { timeout: 120_000 }).toBe(sessions.length);
      await addProjects(page, profile!);
      await expect.poll(async () => value(await invoke(page, 'triage.list', undefined)).entries.length, { timeout: 60_000, message: 'the hand-over files are applied' }).toBe(40);
      await clearToasts(page);
      await setMarks(page, true);
      await sidebarOf(page).getByRole('treeitem', { name: SHOWN, exact: true }).click();
      await expect(page.getByText('All done, and nothing is left to decide.').first()).toBeVisible();
      await expect(listHeading(page, 'Working')).toContainText('22 running');
      if (process.env.IDLE_SHOW === 'running') {
        await sidebarOf(page).getByRole('treeitem', { name: 'Running 1', exact: true }).click();
        await expect(page.locator('[data-shimmer]').first()).toBeVisible();
      }
      await setMarks(page, PAGE);
      if (PAGE) {
        await page.locator('[data-region="sidebar"]').locator('[data-fleet-row], [data-inbox-row]').click();
        await expect(page.locator('[data-region="page"]')).toBeVisible();
        await page.mouse.move(900, 12);
      }
      await page.waitForTimeout(10_000); // the launch's own work over
      expect(await page.evaluate(() => document.visibilityState)).toBe('visible');
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Performance.enable');
      const readings = [];
      for (const name of ONLY) {
        const { writes, marks } = WINDOWS[name];
        if (!PAGE) await setMarks(page, marks);
        await page.waitForTimeout(3_000);
        const ran = sminos?.runs() ?? 0;
        readings.push(await measure(maws, cdp, name, writes ? () => startWriters(config, profile!) : () => () => 0));
        if (sminos !== null) console.log(JSON.stringify({ window: name, sminosRuns: sminos.runs() - ran, sinceLaunch: sminos.runs() }));
        await page.screenshot({ path: join(OUT, `${name}.png`), scale: 'css', animations: 'disabled' });
      }
      writeFileSync(join(OUT, 'readings.json'), `${JSON.stringify(readings, null, 2)}\n`);
      if (process.env.IDLE_PROFILE !== '0') {
        const { writes, marks } = WINDOWS[ONLY[0]!];
        if (!PAGE) await setMarks(page, marks);
        const stop = writes ? startWriters(config, profile!) : () => 0;
        await cdp.send('Profiler.enable');
        await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
        await cdp.send('Profiler.start');
        await page.waitForTimeout(15_000);
        const { profile: taken } = await cdp.send('Profiler.stop');
        writeFileSync(join(OUT, 'profile.cpuprofile'), JSON.stringify(taken));
        await maws.app.evaluate(({ contentTracing }) => contentTracing.startRecording({ included_categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'cc', 'blink', 'blink.animations', 'toplevel', 'disabled-by-default-devtools.timeline.invalidationTracking'] }));
        await page.waitForTimeout(6_000);
        const trace = join(OUT, 'trace.json');
        await maws.app.evaluate(({ contentTracing }, path) => contentTracing.stopRecording(path), trace);
        stop();
      }
    } finally {
      await maws.cleanup();
    }
  } finally {
    profile?.stop();
    rmSync(root, { recursive: true, force: true });
  }
});
