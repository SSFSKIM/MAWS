// X10. A real peer's transcript, terminal and result bytes under the same key-echo load as rw.results.
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { ResultAnswer } from '../src/shared/ipc/schema/history';
import type { HistoryAnswer } from '../src/shared/graph/history-place';
import { NativeRoute } from '../test/support/rw/route';
import { launchMaws, type MawsLaunch } from './support/launch';
import { cleanupAll, linkOf, trust } from './support/remote-latency-page';
import { startRemoteScene, type RemoteScene } from './support/remote-scene';
import { rgbPng, seedTranscript, slugOf } from './support/side-replay';

for (const carrier of ['direct', 'relay']) for (const speed of ['quick', 'impaired']) {
  test(`a key beside a large result from a terminal, ${carrier} ${speed}`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-read-')));
    const aUserData = join(root, 'a');
    const cwd = join(root, 'checkout');
    mkdirSync(aUserData);
    mkdirSync(cwd);
    const route = new NativeRoute(`macos/${carrier}/${speed}`);
    const engine = 'efa0b0c0-0000-4000-8000-000000000001';
    const taskId = 'b12345';
    const output = join(root, `claude-${process.getuid!()}`, slugOf(cwd), engine, 'tasks', taskId + '.output');
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, 'log '.repeat(300_000) + 'finished');
    const row = { parentUuid: null, isSidechain: false, type: 'user', uuid: 'efa0b0c0-0000-4000-8000-000000000002', timestamp: new Date().toISOString(), sessionId: engine, cwd, version: '2.1.312' };
    const result = { ...row, uuid: 'efa0b0c0-0000-4000-8000-000000000003', parentUuid: row.uuid, toolUseResult: { backgroundTaskId: taskId }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'job', content: `Output is being written to: ${output}.` }] } };
    // Repetition packs almost to nothing. Use an actual PNG whose compressed bytes still fill the link.
    const pixels = randomBytes((1400 * 3 + 1) * 1050);
    for (let y = 0; y < 1050; y++) pixels[y * (1400 * 3 + 1)] = 0;
    const data = rgbPng(1400, 1050, pixels).toString('base64');
    const wanted = createHash('sha256').update(data).digest('hex');
    const image = { ...row, message: { role: 'user', content: [{ type: 'text', text: 'Review this.' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data } }] } };
    let scene: RemoteScene | undefined;
    let client: MawsLaunch | undefined;
    try {
      scene = await startRemoteScene({ scratch: join(root, 'scene'), aUserData, route, b: {
        env: { HOME: root, CLAUDE_CODE_TMPDIR: root },
        prepare: (paths) => {
          trust(cwd)(paths);
          const path = seedTranscript(paths.claudeConfigDir, cwd, engine, [image, result]);
          const side = join(dirname(path), engine, 'subagents');
          mkdirSync(side, { recursive: true });
          writeFileSync(join(side, 'agent-side.jsonl'), JSON.stringify(image) + '\n');
        },
      } });
      const ref = scene.b.ref;
      route.bindTarget(ref);
      scene.sminos.laneA('review', { engine, title: 'Review this', cwd, owners: [scene.member], launch: 'L', main: [], agents: {}, subagents: [] });
      client = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(route.direct), MAWS_MACHINE_NAME: 'A', MAWS_E2E_STEP_UP: 'accept' } });
      const { page } = client;
      await expect.poll(async () => (await linkOf(page, ref))?.carrier, { timeout: 60_000 }).toBe(carrier);
      const measured = await page.evaluate(async ([machine, path, conversation, message, task, digest]) => {
        const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
        async function ask<T>(command: string, input: unknown): Promise<T> {
          const result = await window.maws.invoke(command as never, input as never, machine) as { ok: boolean; value?: T; error?: { message: string } };
          if (!result.ok) throw new Error(`${command}: ${result.error?.message}`);
          return result.value as T;
        }
        const opened = await ask<{ binding: string; status: string; reason?: string }>('folder.open', { path });
        if (opened.status !== 'open') throw new Error('folder.open: ' + JSON.stringify(opened));
        const { binding } = opened;
        const { ptyId } = await ask<{ ptyId: string }>('pty.spawnIn', { binding, chat: 'test-chat', label: 'typing', cols: 80, rows: 24 });
        if (!ptyId) throw new Error('the typing terminal did not start');
        await ask('pty.attach', { ptyId });
        await wait(3000);
        await ask('pty.write', { ptyId, data: 'cat > /dev/null\n' });
        await wait(1000);
        let echo: (() => void) | undefined;
        window.maws.on('pty.data', (event) => {
          if (event.ptyId === ptyId && event.data.includes(120)) echo?.();
        });
        const keys = async () => {
          const ms: number[] = [];
          for (let i = 0; i < 32; i++) {
            const back = new Promise<void>((done) => { echo = done; });
            const start = performance.now();
            await ask('pty.write', { ptyId, data: 'x' });
            await back;
            ms.push(performance.now() - start);
            echo = undefined;
            await wait(20);
          }
          ms.sort((a, b) => a - b);
          return Math.round(ms[30]!);
        };
        const of = { conversation };
        const read = async <T extends HistoryAnswer | ResultAnswer>(command: string, input: object): Promise<Exclude<T, { is: 'reading' }>> => {
          for (;;) {
            const reply = await ask<T>(command, { of, ...input });
            if (reply.is !== 'reading') return reply as Exclude<T, { is: 'reading' }>;
            await wait(250);
          }
        };
        const quiet = await keys();
        const job = { is: 'job', taskId: task, toolUseId: 'job' };
        const tail = await read<ResultAnswer>('history.result', { item: job, offset: 0, length: 8, tail: true });
        if (tail.is !== 'part' || tail.content !== 'finished') throw new Error('tail: ' + tail.is);
        const start = performance.now();
        const readBody = async (item: object, extra: object = {}) => {
          let offset = 0;
          let version: string | undefined;
          let text = '';
          for (;;) {
            const page = await read<ResultAnswer>('history.result', { ...extra, item, offset, version, length: 512 * 1024 });
            if (page.is !== 'part' || page.offset !== offset || (version && version !== page.version)) throw new Error('result: ' + page.is);
            text += page.content;
            version = page.version;
            offset += page.length;
            if (!page.truncated) return text;
          }
        };
        const all = async () => {
          if (!(await readBody(job)).endsWith('finished')) throw new Error('short log');
          for (const scope of [{}, { agent: 'side' }]) {
            const first = await read<HistoryAnswer>('history.window', { ...scope, from: { around: { message } }, maxBytes: 8192, results: true });
            if (first.is !== 'window' || !first.omitted?.length) throw new Error('window: ' + first.is);
            const item = { is: 'event', event: first.omitted[0]!.event, digest: first.omitted[0]!.digest };
            const full = await readBody(item, { ...scope, branch: first.branch });
            const bytes = new TextEncoder().encode(JSON.parse(full).content[1].source.data as string);
            const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
            if (Array.from(sum, n => n.toString(16).padStart(2, '0')).join('') !== digest) throw new Error('wrong picture');
          }
        };
        const [loaded] = await Promise.all([keys(), all()]);
        return { quiet, loaded, extra: loaded - quiet, elapsed: Math.round(performance.now() - start) };
      }, [ref, cwd, engine, row.uuid, taskId, wanted] as const);
      console.log('X10 read', JSON.stringify({ carrier, speed, ...measured, traffic: route.traffic }));
      expect(route.traffic.down).toBeGreaterThan(8 * 1024 ** 2);
      expect(measured.extra).toBeLessThanOrEqual(100);
      expect((await linkOf(page, ref))?.carrier).toBe(carrier);
    } finally {
      await cleanupAll([() => client?.cleanup(), () => scene?.stop(), () => rmSync(root, { recursive: true, force: true })]);
    }
  });
}
