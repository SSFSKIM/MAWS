// B on another computer that this one reaches by SSH, for e2e/remote-folder.spec.ts: a Mac's app against a Linux host.
// B's daemon, its sminos and its disk are there (./far-host.ts, run in a checkout of this repository with the same build);
// the org's hub is here, which B reaches at the hub's own loopback address through the SSH connection, as the app reaches
// B's direct listener. MAWS_FAR names it: `{"ssh": [… the arguments of ssh, its host last], "tree": "/home/…/maws"}`.
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import { build } from 'esbuild';
import type { FakeSminos } from '../fake-sminos';
import type { ProfileDaemon } from '../profile-daemon';
import type { Ground } from '../remote-folder';
import { B_NAME, freePort, TAILNET, type Elsewhere } from '../remote-scene';

const REPO_ROOT = join(__dirname, '../../..');

export interface FarMachine {
  ground: Ground;
  elsewhere(files: Record<string, string>): Promise<Elsewhere>;
  close(): void;
}

export async function farMachine(config = process.env.MAWS_FAR ?? ''): Promise<FarMachine | undefined> {
  if (config === '') return undefined;
  const { ssh, tree } = JSON.parse(config) as { ssh: string[]; tree: string };
  const there = (path: string) => `'${path.replaceAll("'", `'\\''`)}'`;
  const run = (script: string, input = '') => {
    // the script goes as one word of ssh's command line, so what it reads on stdin is `input`
    const ran = spawnSync('ssh', [...ssh, `bash -euc ${there(script)}`], { input, encoding: 'utf8', maxBuffer: 1 << 28 });
    if (ran.status !== 0) throw new Error(`on B, ${script.slice(0, 200)}: ${ran.status} ${ran.stderr.slice(0, 2_000)}`);
    return ran.stdout.trimEnd();
  };
  const own = 'export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=e2e GIT_AUTHOR_EMAIL=e2e@example.invalid GIT_COMMITTER_NAME=e2e GIT_COMMITTER_EMAIL=e2e@example.invalid; ';
  const root = run('realpath "$(mktemp -d /tmp/maws-far-XXXXXX)"');
  const write = (path: string, text: string) => run(`cat > ${there(path)}`, text);
  let made = 0;
  let helper: ChildProcess | null = null;
  let ways: ChildProcess | null = null;
  const close = () => {
    helper?.stdin?.end();
    ways?.kill();
    spawnSync('ssh', [...ssh, `rm -rf ${there(root)}`]);
  };
  const ground: Ground = {
    root, tree,
    node: run('command -v node'),
    sh: (script) => run(own + script),
    read: (path) => (run(`test -f ${there(path)} && echo yes || true`) === 'yes' ? execFileSync('ssh', [...ssh, `cat ${there(path)}`], { encoding: 'utf8', maxBuffer: 1 << 28 }) : null),
    put: (path) => {
      const there = `${root}/put-${made++}`;
      write(there, readFileSync(path, 'utf8'));
      return there;
    },
  };
  return {
    close,
    ground,
    async elsewhere(files) {
      const port = await freePort();
      const hubPort = await freePort(); // the last: macOS gives them in order, and the hub takes the one after its own too
      ways = spawn('ssh', ['-o', 'ExitOnForwardFailure=yes', '-N', '-L', `${port}:127.0.0.1:${port}`, '-R', `${hubPort}:127.0.0.1:${hubPort}`, ...ssh], { stdio: ['ignore', 'ignore', 'inherit'] });
      const bundle = join(REPO_ROOT, 'node_modules/.cache/far-host.cjs');
      await build({
        entryPoints: [join(__dirname, 'far-host.ts')], outfile: bundle, bundle: true, platform: 'node', format: 'cjs', target: 'node22', packages: 'external', logLevel: 'error',
        alias: { '@shared': join(REPO_ROOT, 'src/shared') },
      });
      write(`${tree}/e2e/support/far-host.cjs`, readFileSync(bundle, 'utf8')); // where the modules it holds look for the checkout from
      const child = (helper = spawn('ssh', [...ssh, `cd ${there(tree)} && exec node e2e/support/far-host.cjs`], { stdio: ['pipe', 'pipe', 'inherit'] }));
      const waiting = new Map<number, { done(value: unknown): void; fail(error: Error): void }>();
      let next = 0;
      let log = '';
      let state = { pid: 0, readyAt: 0, welcome: { pid: 0, build: '' }, userData: '', claudeConfigDir: '', sminosHome: '' };
      createInterface({ input: child.stdout! }).on('line', (line) => {
        const said = JSON.parse(line) as { id?: number; value?: unknown; error?: string; log?: string; state?: typeof state };
        if (said.log !== undefined) log += said.log;
        if (said.state !== undefined) state = said.state;
        if (said.id === undefined) return;
        const one = waiting.get(said.id);
        waiting.delete(said.id);
        if (said.error === undefined) one?.done(said.value);
        else one?.fail(new Error(said.error));
      });
      let ended: Error | null = null;
      const end = (why: string) => {
        ended ??= new Error(`B's helper ended (${why})`);
        for (const one of waiting.values()) one.fail(ended);
        waiting.clear();
      };
      child.once('exit', (code) => end(String(code)));
      child.once('error', (error) => end(error.message));
      child.stdin!.on('error', (error) => end(error.message));
      const ask = <T>(op: string, input: object = {}) =>
        new Promise<T>((done, fail) => {
          if (ended !== null) return fail(ended);
          const id = ++next;
          waiting.set(id, { done: done as (value: unknown) => void, fail });
          child.stdin!.write(`${JSON.stringify({ id, op, input })}\n`);
        });
      const tell = (op: string, ...args: unknown[]) => void ask('sminos.tell', { op, args }).catch((error: unknown) => console.log(`B's sminos: ${String(error)}`));
      return {
        hubPort, port, address: TAILNET, dial: `http://127.0.0.1:${port}`,
        read: ground.read,
        async start(env): Promise<ProfileDaemon> {
          await wait(500); // SSH's ways stand
          await ask('start', { env, files, name: B_NAME });
          return {
            get welcome() { return state.welcome; },
            get pid() { return state.pid; },
            get readyAt() { return state.readyAt; },
            get userData() { return state.userData; },
            get claudeConfigDir() { return state.claudeConfigDir; },
            get sminosHome() { return state.sminosHome; },
            request: (name, input) => ask('request', { name, input }),
            cli: (args, input = '') => ask('cli', { args, input }),
            log: () => log,
            async restart(again = {}) {
              if (again.between) throw new Error('nothing runs between, on another computer');
              await ask('restart', { env: again.env });
            },
            stop: () => ask('stop'),
          } as ProfileDaemon;
        },
        async sminos(rl10Path): Promise<FakeSminos> {
          await ask('sminos', { rl10Path, name: B_NAME });
          return {
            project: (...args) => tell('project', ...args),
            member: (...args) => tell('member', ...args),
            gone: (...args) => tell('gone', ...args),
            laneA: () => { throw new Error('no terminal session on another computer'); },
            said: () => 'on the other computer',
            close: () => tell('close'),
          };
        },
      };
    },
  };
}
