// The pty host's handlers, over one pty table, for both modes (`index.ts` runs them as a utility process or in socket
// mode). The login-shell environment is captured once, at the register, without blocking the handshake; the first spawn
// waits for it.
//
// P5 O2 M4 (docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M8's login-shell capture): `pty.recaptureEnv` (main-only)
// starts a fresh capture, which the table uses for the spawns after it resolves; a spawn already waiting keeps the
// environment it awaited. A socket-mode pty host outlives every app, so `mawsd` sends it at each app welcome on
// `pty-host.sock`; a utility host is new at every launch and is never sent it.
//
// Quiet (P5 Decision Log 124's idle collection, @shared/host/idle-collect.ts): no live pty, the one fact of its own the
// pty host has (its client, `mawsd` or main, stays connected through an app's absence). So it collects once after its
// start and each time its last terminal exits; terminals left running with no app are a quiet it cannot see. The table
// answers it again at the moment of collecting. Its shutdown's kills are not an exit into quiet: the collector stops as
// the shutdown begins.
//
// P5 O7 M3 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, Interfaces §O): `pty.listFor`, `pty.replay`, and
// `pty.op` and `pty.opQuery` over the ledger in `opsDir` (ops.ts), the socket host's directory, opened here because the
// register runs once the host holds that directory's lock; a utility host has none and answers every op unavailable.
import { idleCollector } from '@shared/host/idle-collect';
import { HostCommandError, hostPing, type HostRegister } from '@shared/host/runtime';
import { ipcError } from '@shared/ipc/errors';
import { captureShellEnvironment, invalidateShellEnvironment, shellEnvironment } from '@shared/host/shell-env';
import { baseEnvironment, terminalEnvironment } from './env';
import { openPtyOpsLedger, ptyOps } from './ops';
import { createPtyTable, type PtyTable } from './table';

export interface PtyHostRegisterOptions {
  hostVersion: string;
  capture?: () => Promise<Record<string, string>>; // the login-shell capture (shell-env.ts's, cached per process)
  launcher?: NodeJS.ProcessEnv; // the environment the host inherited
  opsDir?: string; // P5 O7 M3: the socket host's directory, where `pty.op`'s ledger lives; absent for a utility host
}

export interface PtyHostRegister {
  register: HostRegister;
  table(): PtyTable | null; // once the register has run
}

export function ptyHostRegister({ hostVersion, capture = captureShellEnvironment, launcher = process.env, opsDir }: PtyHostRegisterOptions): PtyHostRegister {
  let table: PtyTable | null = null;
  const environment = () => baseEnvironment(capture).then((base) => terminalEnvironment(base, { appVersion: hostVersion, launcher }));
  const register: HostRegister = (on, emit) => {
    const idle = idleCollector({ log: (line) => console.warn(`[pty-host] ${line}`), quiet: () => ptys.quiet() });
    const start = environment();
    const ptys = createPtyTable({ emit, environment: start, onLive: () => idle.set(ptys.quiet()), onShutdown: () => idle.stop() });
    // the start's entry, once its login-shell capture is behind it (no pty can live before: a spawn waits on it)
    void start.catch(() => {}).then(() => idle.set(ptys.quiet()));
    table = ptys;
    // a shell too slow for the start's environment, or for a recapture's: the next terminal has its own once it answers
    shellEnvironment().onAnswer(() => ptys.setEnvironment(environment()));
    on('pty.ping', async () => hostPing(hostVersion));
    on('pty.spawn', (input) => ptys.spawn(input));
    on('pty.write', async (input) => ptys.write(input));
    on('pty.resize', async (input) => ptys.resize(input));
    on('pty.kill', async (input) => ptys.kill(input));
    on('pty.ack', async (input) => ptys.ack(input));
    on('pty.checkpoint', async (input) => ptys.checkpoint(input));
    on('pty.attach', async (input) => ptys.attach(input));
    on('pty.list', async () => ptys.list());
    on('pty.listFor', async (input) => ptys.listFor(input)); // P5 O7 M3
    // RW9 F5: the endpoint's, through `pty.op`, with the folder judged; nobody has judged a bare one
    on('pty.spawnIn', () => {
      throw new HostCommandError(ipcError('internal', 'pty.spawnIn is asked of another machine'));
    });
    on('pty.listBefore', (input) => ptys.listBefore(input));
    on('pty.handOver', async (input) => ptys.handOver(input));
    on('pty.endBefore', (input) => ptys.endBefore(input));
    on('pty.all', async () => ptys.all());
    on('pty.replay', async (input) => ptys.replay(input)); // P5 O7 M3
    const ops = ptyOps({ ledger: opsDir === undefined ? null : openPtyOpsLedger(opsDir), table: ptys }); // P5 O7 M3
    on('pty.op', (input) => ops.op(input));
    on('pty.opQuery', async (input) => ops.opQuery(input));
    on('pty.foreground', (input) => ptys.foreground(input));
    on('pty.idle', (input) => ptys.idle(input));
    // P5 O2 M4: answered at once; the capture runs (within its own bound) behind it
    on('pty.recaptureEnv', async () => {
      invalidateShellEnvironment(); // the answer held is the start's; this one is fresh
      ptys.setEnvironment(environment());
    });
  };
  return { register, table: () => table };
}
