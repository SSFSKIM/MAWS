// `mawsd`'s side of the connectors' transition (P5 O4 M2; docs/doperpowers/plans/2026-10-31-p5-o4-services.md,
// Interfaces §C, §D; D10, D11): it refuses an app's hello that lists no `machine.connectors`, on
// engine-host.sock and on machine.sock alike, with O3-D's refusal encoding (`refuse` with reason `wire`, its log line naming the capability). An app's hello is one that lists
// `machine.spine` (main's own list since O3-D M5b); the CLI's lists nothing and the link's `socket.ptyFrames` alone, and
// both are admitted as before. P5 O4 M4 (D45): the refusal says at least one live session, so an old app waits on it and
// shows its banner rather than replacing in a loop; pty-host.sock refuses it too, so a refused app holds nothing on
// mawsd's idle clock; and the refusal's line is logged once a minute per app and socket. Over the daemon in this process and stand-in hosts on real sockets
// (test/support/mawsd-scene.ts), under the production switches.
import { afterEach, beforeEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import { MACHINE_SPINE_CAPABILITY, PEER_CAPABILITIES, PTY_FRAMES_CAPABILITY, SOCKET_PROTOCOL } from '@shared/host/socket-protocol';
import { wireFingerprint } from '@shared/ipc/wire-fingerprint';
import { buildIdOf } from '../engine-host/supervisor-files';
import { MawsdScene, until } from '../../test/support/mawsd-scene';

let scene: MawsdScene;

beforeEach(() => {
  scene = new MawsdScene('maws-mc-');
  onTestFailed(() => void process.stdout.write(`--- mawsd's log\n${scene.logs.join('\n')}\n`));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(async () => {
  await scene.dispose();
  vi.restoreAllMocks();
});

const PRODUCTION = { claimSpine: true, permanentClient: true } as const; // src/mawsd/index.ts's switches
const POST_O4 = [...PEER_CAPABILITIES.app]; // this build's app
const PRE_O4 = [PTY_FRAMES_CAPABILITY, MACHINE_SPINE_CAPABILITY]; // an app from O3-D M5b to before O4 M2
const CLI: string[] = []; // src/mawsd/machine-client.ts's hello
const LINK = [...PEER_CAPABILITIES.link]; // O6's link to another profile's machine.sock
const PRE_O3 = [PTY_FRAMES_CAPABILITY]; // an app from O2 to before O3-D M5b: no machine.spine (D29: it asks a restart)

// D45: with nothing live the refusal says one session, so an old app's transport waits on it (its banner) and asks again
// every 5 s, rather than replacing mawsd every 200 ms (it reads 0 as "replace", and mawsd ignores that exit)
const refusal = () => ({ t: 'refuse', reason: 'wire', protocol: SOCKET_PROTOCOL, buildId: buildIdOf(scene.self), wire: wireFingerprint(), liveSessions: 1 });
const refusedLine = (socket: string) => new RegExp(`^${socket.replace('.', '\\.')}: refuse wire to appPid \\d+ \\(build raw-app\\): its hello lists no machine\\.connectors`);

describe('the refusal of an app that lists no machine.connectors (D11)', () => {
  it('on machine.sock: refused with the same line, and its exit restarts nothing', async () => {
    const daemon = await scene.start(PRODUCTION);
    const app = await scene.app('machine', { capabilities: PRE_O4 });
    expect(app.first).toEqual(refusal());
    expect(scene.logs).toContainEqual(expect.stringMatching(refusedLine('machine.sock')));
    app.exit('now');
    await until(() => scene.logs.some((line) => line.startsWith('machine.sock: exit now on a connection mawsd refused')), 3_000, 'the exit');
    expect(scene.logs.some((line) => line.includes('exit now on machine.sock: restarting'))).toBe(false);
    expect((await daemon.status()).pid).toBe(process.pid); // still serving
  });

  it('logs one refusal line a minute per app and socket however often the app asks (D45)', async () => {
    await scene.start(PRODUCTION);
    for (let i = 0; i < 3; i++) for (const socket of ['engine-host', 'machine', 'pty-host'] as const) expect((await scene.app(socket, { capabilities: PRE_O4 })).first).toEqual(refusal());
    for (const socket of ['engine-host.sock', 'machine.sock', 'pty-host.sock']) expect(scene.logs.filter((line) => refusedLine(socket).test(line)), socket).toHaveLength(1);
  });

  it('this build’s app is welcomed on all three; the CLI’s hello and the link’s, which carry no app’s list, on machine.sock and pty-host.sock; a pre-O3 app’s on pty-host.sock', async () => {
    await scene.start(PRODUCTION);
    expect((await scene.app('engine-host', { capabilities: POST_O4 })).welcomed()).toBe(true);
    for (const capabilities of [POST_O4, CLI, LINK]) {
      const client = await scene.app('machine', { capabilities });
      expect(client.first, JSON.stringify(capabilities)).toMatchObject({ t: 'welcome' });
      expect(await client.request('daemon.status')).toMatchObject({ ok: true });
    }
    // D45: pty-host.sock refuses only the pre-O4 app; a hello without machine.spine is admitted
    for (const capabilities of [POST_O4, CLI, LINK, PRE_O3]) {
      const client = await scene.app('pty-host', { capabilities });
      expect(client.first, `pty-host.sock: ${JSON.stringify(capabilities)}`).toMatchObject({ t: 'welcome' });
      client.leave();
      await until(() => client.closed, 3_000, 'the departure');
    }
    expect(scene.logs.some((line) => line.includes('refuse wire'))).toBe(false);
  });
});
