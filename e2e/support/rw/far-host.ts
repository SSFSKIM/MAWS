// B's half of ./far-machine.ts, on B's own computer: its private `mawsd` (../profile-daemon.ts) and its sminos
// (../fake-sminos.ts), asked for in lines of JSON on stdin. All it started ends with its stdin.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { startFakeSminos, type FakeSminos } from '../fake-sminos';
import { startProfileDaemon, type ProfileDaemon } from '../profile-daemon';
import { FAKE_TAILNET } from '../remote-scene';

const root = realpathSync(mkdtempSync('/tmp/mrb-')); // short, as remote-scene.ts's own
const say = (line: object) => process.stdout.write(`${JSON.stringify(line)}\n`);
let daemon: ProfileDaemon | null = null;
let sminos: FakeSminos | null = null;
let logged = 0;
const told = () => {
  if (daemon === null) return;
  const { pid, readyAt, welcome, userData, claudeConfigDir, sminosHome } = daemon;
  const log = daemon.log();
  say({ state: { pid, readyAt, welcome, userData, claudeConfigDir, sminosHome }, ...(log.length > logged && { log: log.slice(logged) }) });
  logged = log.length;
};

const ops: Record<string, (input: never) => unknown> = {
  async start({ env, files }: { env: Record<string, string>; files: Record<string, string> }) {
    const preload = join(root, 'fake-tailnet.cjs');
    writeFileSync(preload, FAKE_TAILNET);
    const userData = join(root, 'p');
    mkdirSync(userData);
    daemon = await startProfileDaemon({
      userData, env: { ...env, TMPDIR: root }, nodeArgs: ['--require', preload],
      prepare: ({ claudeConfigDir }) => { for (const [name, text] of Object.entries(files)) writeFileSync(join(claudeConfigDir, name), text); },
    });
  },
  request: ({ name, input }: { name: string; input?: unknown }) => daemon!.request(name, input),
  cli: ({ args, input }: { args: string[]; input: string }) => daemon!.cli(args, input),
  restart: ({ env }: { env?: Record<string, string> }) => daemon!.restart({ ...(env && { env }) }),
  stop: async () => {
    const ended = await daemon?.stop();
    daemon = null;
    return ended;
  },
  async sminos({ rl10Path, name }: { rl10Path: string; name: string }) {
    const { readFileSync } = await import('node:fs');
    sminos = await startFakeSminos(root, JSON.parse(readFileSync(rl10Path, 'utf8')) as { socket: string; token: string }, name);
  },
  'sminos.tell': ({ op, args }: { op: 'project' | 'member' | 'gone' | 'close'; args: unknown[] }) => (sminos![op] as (...args: unknown[]) => void)(...args),
};

const pumping = setInterval(told, 500);
const lines = createInterface({ input: process.stdin });
lines.on('line', (line) => {
  const { id, op, input } = JSON.parse(line) as { id: number; op: string; input: never };
  void (async () => ops[op]!(input))().then(
    (value) => { told(); say({ id, value }); },
    (error: unknown) => { told(); say({ id, error: error instanceof Error ? error.message : String(error) }); },
  );
});
lines.once('close', () => {
  clearInterval(pumping);
  void Promise.resolve(daemon?.stop()).finally(() => { rmSync(root, { recursive: true, force: true }); process.exit(0); });
});
