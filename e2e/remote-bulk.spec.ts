// THROWAWAY (rw7-probe): where an urgent message waits while bulk moves.
import { get, createServer, type ClientRequest } from 'node:http';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { addressOf } from '../src/shared/machine/address';
import { BENCH } from '../test/support/local-latency';
import { LATENCY_STUB, markerOf } from '../test/support/latency-engine';
import { FIXTURE_ENGINE_VERSION } from '../test/support/engine-pin';
import { execFileSync } from 'node:child_process';
import { NativeRoute } from '../test/support/rw/route';
import { launchMaws, type MawsLaunch } from './support/launch';
import { cleanupAll, lastTurn, linkOf, observeMarkers, pings, prompt, raw, seenMarkers, trust, writtenOf } from './support/remote-latency-page';
import { startRemoteScene, type RemoteScene } from './support/remote-scene';
import { openSurface, surface } from './support/shell';
import { showProjectList, sidebarOf } from './support/sidebar';

const PATHS = (process.env.RW7_PATHS ?? '').split(',').filter(Boolean);
const LOADS = (process.env.RW7_LOADS ?? 'quiet,down,up,both,forward,flood,sessions,quiet').split(',');
const KEYS = Number(process.env.RW7_KEYS ?? 24);
test.describe.configure({ timeout: 40 * 60_000 });
const TURN_MS = 240_000;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const wall = () => performance.timeOrigin + performance.now();
const q = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length === 0 ? null : Math.round(s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]! * 10) / 10; };
const stat = (xs: number[]) => ({ n: xs.length, p50: q(xs, 0.5), p95: q(xs, 0.95), max: q(xs, 1) });

async function press(page: Page, id: string): Promise<{ at: number; ms: number | null }> {
  await page.evaluate((id) => {
    const w = window as any;
    const count = () => { const l = w.__maws_terminals.lines(id) as string[] | null; return l === null ? -1 : (l.slice(-40).join('').match(/q/g) ?? []).length; };
    const had = count();
    w.__key = { at: null, ms: null };
    window.addEventListener('keydown', () => {
      const at = performance.timeOrigin + performance.now();
      const mine = { at, ms: null as number | null };
      w.__key = mine;
      const look = () => {
        if (w.__key !== mine) return;
        if (count() <= had) return void requestAnimationFrame(look);
        const c = new MessageChannel();
        c.port1.onmessage = () => { mine.ms = performance.timeOrigin + performance.now() - at; };
        c.port2.postMessage(null);
      };
      requestAnimationFrame(look);
    }, { capture: true, once: true });
  }, id);
  await page.keyboard.press('q');
  const until = Date.now() + 20_000;
  for (;;) {
    const k = await page.evaluate(() => (window as any).__key as { at: number; ms: number | null });
    if (k.ms !== null || Date.now() > until) return k;
    await wait(20);
  }
}

for (const path of PATHS) test(`bulk ${path}`, async () => {
  const carrier = path.includes('/direct/') ? 'direct' : 'relay';
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-rk-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-rka-'));
  const checkout = join(root, 'b-checkout');
  mkdirSync(checkout);
  const out = join(process.cwd(), 'test-results', 'rw7');
  mkdirSync(out, { recursive: true });
  const tag = path.replaceAll('/', '-');
  const samplesDir = join(root, 'samples');
  mkdirSync(samplesDir);
  execFileSync('git', ['init', '-q'], { cwd: checkout });
  const bin = join(root, 'b-engine');
  const quoted = (t: string) => `'${t}'`;
  writeFileSync(bin, ['#!/bin/sh', 'sid=none', 'prev=', 'for arg in "$@"; do', '  case "$prev" in --session-id|--resume) sid=$arg ;; esac', '  prev=$arg', 'done', `MAWS_LATENCY_STUB_VERSION=${quoted(FIXTURE_ENGINE_VERSION)} exec ${quoted(process.execPath)} ${quoted(LATENCY_STUB)} ${quoted(samplesDir)}/"$sid.jsonl" "$@"`, ''].join('\n'), { mode: 0o755 });
  const route = new NativeRoute(path);
  let scene: RemoteScene | null = null;
  let a: MawsLaunch | null = null;
  const server = createServer((_q, res) => {
    const chunk = randomBytes(64 * 1024);
    const go = () => { while (res.write(chunk)); };
    res.on('drain', go);
    go();
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as AddressInfo).port;
  const result: Record<string, unknown>[] = [];
  try {
    scene = await startRemoteScene({ scratch: join(root, 'scene'), aUserData, route, b: { env: { MAWS_E2E_ENGINE_BIN: bin, RW7_STAMPS: join(out, `${tag}-B`) }, prepare: trust(checkout) } });
    const { b } = scene;
    route.bindTarget(b.ref);
    await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
    const project = await b.request<{ id: string }>('session.projects.add', { directory: checkout });
    const begin = async (title: string) => {
      const app = (await b.request<{ appSessionId: string }>('session.create', { projectId: project.id, location: null })).appSessionId;
      await b.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
      await b.request('session.start', { appSessionId: app, message: { content: prompt(1), display: prompt(1) }, options: {} });
      const status = () => b.request<{ process: string; turn: unknown; engineSessionId: string | null }>('session.status', { appSessionId: app }).catch(() => null);
      await expect.poll(async () => (await status())?.engineSessionId ?? null, { timeout: TURN_MS, message: b.log().slice(-3000) }).not.toBeNull();
      const engine = (await status())!.engineSessionId!;
      const samples = join(samplesDir, `${engine}.jsonl`);
      const over = async () => { const x = await status(); return x?.process === 'ready' && x.turn === null ? x.engineSessionId : null; };
      await expect.poll(() => writtenOf(samples).length, { timeout: TURN_MS, message: b.log().slice(-3000) }).toBe(BENCH.markersPerTurn);
      await expect.poll(over, { timeout: TURN_MS }).not.toBeNull();
      await scene!.sminos.list({ engine, app, owners: [scene!.member], project: 'e2e-bulk', title, cwd: checkout });
      return { app, samples, over };
    };
    const beside = LOADS.includes('sessions') ? [await begin('B’s second'), await begin('B’s third')] : [];
    const { app, samples, over } = await begin('B’s bulk session');
    const line = 'x'.repeat(79) + '\n';
    writeFileSync(join(checkout, 'big.txt'), line.repeat(Math.floor((3.4 * 1024 * 1024) / 82)));

    a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(carrier === 'direct'), MAWS_MACHINE_NAME: 'A', RW7_STAMPS: join(out, `${tag}-A`) } });
    const page = a.page;
    page.setDefaultTimeout(60_000);
    const up = async () => { const m = await linkOf(page, b.ref); return m === undefined ? null : `${m.state}/${m.carrier ?? ''}`; };
    await expect.poll(up, { timeout: 60_000 }).toBe(`up/${carrier}`);
    await expect.poll(async () => (await raw<{ rows: { machine: string; session: string }[] }>(page, 'org.rows', undefined)).rows.some((r) => r.machine === b.ref && r.session === app), { timeout: 60_000 }).toBe(true);
    await showProjectList(page);
    const machineRow = sidebarOf(page).locator(`[data-kind="project"][data-tree-id="p:machine:${b.ref}"]`);
    await expect(async () => {
      if ((await machineRow.getAttribute('aria-expanded')) !== 'true') await machineRow.locator('[data-project-line]').click();
      await expect(machineRow).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    for (const id of [...beside.map((x) => x.app), app]) {
      const row = sidebarOf(page).locator(`[role="treeitem"][data-tree-id="s:${addressOf(b.ref, id)}"]`);
      await expect(row).toBeVisible({ timeout: 60_000 });
      await row.click();
      await expect(page.locator('[data-region="main"]').getByRole('textbox', { name: 'Message' })).toBeVisible({ timeout: 60_000 });
      await wait(3_000);
    }
    await expect(page.locator('[data-region="main"]').getByRole('textbox', { name: 'Message' })).toBeVisible({ timeout: 30_000 });
    await openSurface(page, 'Terminal');
    const shown = surface(page, 'terminal').locator('[data-terminal-id]:visible');
    await expect(shown).toHaveCount(1, { timeout: 60_000 });
    const terminal = (await shown.getAttribute('data-terminal-id'))!;
    const rows = () => page.evaluate((id) => (window as any).__maws_terminals.lines(id) as string[] | null, terminal);
    await expect.poll(async () => (await rows() ?? []).some((r) => r.trim() !== ''), { timeout: 60_000 }).toBe(true);
    await surface(page, 'terminal').locator(`[data-terminal-id="${terminal}"] textarea`).focus();
    await page.keyboard.type('clear; echo RE""ADY; cat');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await rows() ?? []).some((r) => r.includes('READY')), { timeout: 30_000 }).toBe(true);
    await observeMarkers(page);

    // The loads, each in the page as a view would ask, or through main's forward.
    await page.evaluate(() => {
      const w = window as any;
      w.__load = { on: {}, bytes: {}, errors: [] };
      w.maws.on('pty.data', (d: any, from: any) => {
        if (d.ptyId !== w.__flood) return;
        w.__load.bytes.flood = (w.__load.bytes.flood ?? 0) + d.data.length;
        void w.maws.invoke('pty.ack', { ptyId: d.ptyId, offset: d.offset + d.data.length }, from);
      });
    });
    const start = async (load: string): Promise<() => Promise<Record<string, number>>> => {
      const stops: (() => Promise<void> | void)[] = [];
      const extra: Record<string, number> = {};
      const loop = async (name: string, command: string, input: unknown, target: unknown, bytes: number) => {
        await page.evaluate(([name, command, input, target, bytes]) => {
          const w = window as any;
          w.__load.on[name] = true;
          w.__load.bytes[name] = 0;
          void (async () => {
            while (w.__load.on[name]) {
              const r = await w.maws.invoke(command, input, target);
              if (r.ok) w.__load.bytes[name] += bytes;
              else { w.__load.errors.push(`${name}: ${JSON.stringify(r.error).slice(0, 200)}`); await new Promise((k) => setTimeout(k, 200)); }
            }
          })();
        }, [name, command, input, target, bytes] as const);
        stops.push(() => page.evaluate((n) => { (window as any).__load.on[n] = false; }, name));
      };
      if (load === 'down' || load === 'both' || load === 'sessions') await loop('down', 'git.diff', { directory: checkout, scope: 'untracked', path: 'big.txt' }, { machine: b.ref, session: app }, 3.4 * 1024 * 1024);
      if (load === 'up' || load === 'both' || load === 'sessions') await loop('up', 'files.upload', { appSessionId: app, files: [{ name: 'bulk.bin', bytes: randomBytes(2.6 * 1024 * 1024).toString('base64') }] }, b.ref, 2.6 * 1024 * 1024);
      if (load === 'forward') {
        const { localPort } = await raw<{ localPort: number }>(page, 'remote.forward.open', { machine: b.ref, port });
        extra.forward = 0;
        const request: ClientRequest = get({ host: '127.0.0.1', port: localPort, agent: false }, (r) => { r.on('data', (c: Buffer) => { extra.forward! += c.length; }); r.on('error', () => {}); });
        request.on('error', () => {});
        stops.push(async () => { request.destroy(); await raw(page, 'remote.forward.close', { machine: b.ref, port }); });
      }
      if (load === 'flood') {
        await page.evaluate(async ([ref, id, cwd]) => {
          const w = window as any;
          const r = await w.maws.invoke('pty.spawn', { appSessionId: id, label: `flood-${Math.random()}`, cwd, cols: 80, rows: 24, shell: '/usr/bin/yes', args: ['y'.repeat(78)] }, ref);
          if (!r.ok) throw new Error(JSON.stringify(r.error));
          w.__flood = r.value.ptyId;
          w.__load.bytes.flood = 0;
        }, [b.ref, app, checkout] as const);
        stops.push(() => page.evaluate(async (ref) => { const w = window as any; await w.maws.invoke('pty.kill', { ptyId: w.__flood, signal: 'SIGKILL' }, ref); }, b.ref));
      }
      const from = Date.now();
      return async () => {
        const seconds = (Date.now() - from) / 1000;
        const bytes = await page.evaluate(() => ({ ...(window as any).__load.bytes }));
        for (const stop of stops) await stop();
        const got = { ...bytes, ...extra } as Record<string, number>;
        return Object.fromEntries(Object.entries(got).filter(([k]) => load === k || ((load === 'both' || load === 'sessions') && (k === 'up' || k === 'down'))).map(([k, v]) => [k + '_KBps', Math.round(v / 1024 / seconds)]));
      };
    };

    const rtt = (await pings(a.app, b.ref, 10)).map((e) => e.arrived - e.at);
    result.push({ path, rtt: stat(rtt) });
    for (const load of LOADS) {
      await a.app.evaluate(() => { const g = globalThis as any; const { monitorEventLoopDelay } = process.getBuiltinModule('perf_hooks'); g.__eld = monitorEventLoopDelay({ resolution: 5 }); g.__eld.enable(); });
      const stop = await start(load);
      await wait(load === 'quiet' ? 500 : 3_000);
      const cellFrom = wall();
      const keys: { at: number; ms: number | null }[] = [];
      const acts: number[] = [];
      const calls: number[] = [];
      const sends: number[] = [];
      const firstTurn = lastTurn(writtenOf(samples)) + 1;
      let running = true;
      const timed = (name: string, input: unknown) => page.evaluate(async ([name, input, ref]) => { const at = performance.now(); const r = await (window as any).maws.invoke(name, input, ref); return r.ok ? performance.now() - at : `${JSON.stringify(r.error)}`; }, [name, input, b.ref] as const);
      const errors: string[] = [];
      const put = (to: number[], v: number | string) => { if (typeof v === 'number') to.push(v); else errors.push(v.slice(0, 200)); };
      const turns = (async () => {
        for (let turn = firstTurn; running && turn < firstTurn + 3; turn++) {
          put(sends, await timed('session.send', { appSessionId: app, content: prompt(turn) }));
          await expect.poll(() => writtenOf(samples).filter((x) => x.turn === turn).length, { timeout: TURN_MS }).toBe(BENCH.markersPerTurn);
          await expect.poll(over, { timeout: TURN_MS }).not.toBeNull();
        }
      })();
      const elsewhere = load !== 'sessions' ? [] : beside.map(async (x) => {
        while (running) {
          const turn = lastTurn(writtenOf(x.samples)) + 1;
          await b.request('session.send', { appSessionId: x.app, content: prompt(turn) });
          await expect.poll(() => writtenOf(x.samples).filter((w) => w.turn === turn).length, { timeout: TURN_MS }).toBe(BENCH.markersPerTurn);
          await expect.poll(x.over, { timeout: TURN_MS }).not.toBeNull();
        }
      });
      const others = (async () => {
        for (let i = 0; running; i++) {
          if (i % 2 === 0) put(acts, await timed('session.drafts.set', { appSessionId: app, draft: { doc: null, attachments: [], updatedAt: new Date().toISOString() } }));
          else put(calls, await timed('session.getContextUsage', { appSessionId: app, detail: 'summary' }));
          await wait(150);
        }
      })();
      for (let i = 0; i < KEYS; i++) {
        await surface(page, 'terminal').locator(`[data-terminal-id="${terminal}"] textarea`).focus();
        keys.push(await press(page, terminal));
        await wait(200 + Math.random() * 150);
      }
      running = false;
      await others;
      await turns;
      await Promise.all(elsewhere);
      const moved = await stop();
      const seen = new Map((await seenMarkers(page)).map((s) => [s.marker, s]));
      await wait(1_500);
      const seenLate = new Map((await seenMarkers(page)).map((s) => [s.marker, s]));
      const kept = writtenOf(samples).filter((x) => x.turn >= firstTurn);
      const text = kept.flatMap((x) => { const s = seenLate.get(markerOf(x.turn, x.k).trim()); return s?.at == null ? [] : [s.at - x.writtenAt]; });
      const loop = await a.app.evaluate(() => { const h = (globalThis as any).__eld; h.disable(); return { p95: Math.round(h.percentile(95) / 1e5) / 10, max: Math.round(h.max / 1e5) / 10 }; });
      const line = { path, load, key: stat(keys.flatMap((k) => k.ms === null ? [] : [k.ms])), lostKeys: keys.filter((k) => k.ms === null).length, act: stat(acts), call: stat(calls), send: stat(sends), text: stat(text), textMissing: kept.length - text.length, moved, mainLoop: loop, carrier: await up(), errors: [...new Set(errors)].slice(0, 3), loadErrors: await page.evaluate(() => (window as any).__load.errors.splice(0).slice(0, 3)) };
      void seen;
      result.push({ ...line, cellFrom, keys });
      console.log(`[rw7] ${JSON.stringify(line)}`);
      await wait(2_000);
    }
  } finally {
    writeFileSync(join(out, `${tag}.json`), JSON.stringify(result));
    server.closeAllConnections();
    server.close();
    await cleanupAll([() => a?.cleanup(), () => scene?.stop(), () => rmSync(aUserData, { recursive: true, force: true }), () => rmSync(root, { recursive: true, force: true })]);
  }
});
