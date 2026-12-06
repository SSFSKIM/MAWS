// Peers across the real boundary (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §5; M1's "across the real
// boundary"): the daemon in this process with the product's options (test/support/mawsd-scene.ts), its real spine and the
// machine's listing service, a scripted sminos named in MAWS_SMINOS_CLI over a scratch SMINOS_HOME, and main's peers
// (src/main/peers/) over a raw app on machine.sock, as main is to `mawsd`, with stand-ins for the mirror and the org.
// The timing is the product's: the stamp's two seconds are waited out in real time (the fake clock's five minutes are
// src/services/peers/service.test.ts's).
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import { PEER_CAPABILITIES } from '@shared/host/socket-protocol';
import type { ClientRef } from '@shared/ipc/client';
import type { SessionRecord } from '@shared/graph/session';
import type { MachineRef } from '@shared/machine/ref';
import { startPeers, type Peers, type PeersDeps } from '../main/peers';
import { PEERS_SEND_FLOOR, PEERS_SMINOS_FLOOR } from '../services/peers/version';
import { MawsdScene, sleep, until, type RawApp } from '../../test/support/mawsd-scene';

let loginShell: Record<string, string> = {};
vi.mock('@shared/host/shell-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/host/shell-env')>();
  return { ...actual, captureShellEnvironment: async () => ({ ...loginShell }) };
});
vi.setConfig({ testTimeout: 60_000 });

const LOCAL = 'local-machine-ref-0001' as MachineRef;
const LEAD = '6d000000-0000-4000-8000-000000000001';
const HELPER = '6d000000-0000-4000-8000-000000000002';
const SCRIPT = `#!/usr/bin/env node
const fs = require('node:fs');
const argv = process.argv.slice(2);
fs.appendFileSync(process.env.PEERS_HEARD, JSON.stringify(argv) + '\\n');
if (argv[0] === 'send') {
  const answer = JSON.parse(fs.readFileSync(process.env.PEERS_SEND, 'utf8'));
  process.stdout.write(answer.stdout ?? '');
  process.stderr.write(answer.stderr ?? '');
  process.exitCode = answer.code ?? 0;
  return;
}
process.stdout.write(fs.readFileSync(process.env.PEERS_LISTING, 'utf8'));
`;
const ROW = { alias: 'lead', session: LEAD, kind: 'interactive', machine: 'testhost', local: true, state: 'idle', charge: 'work', former: [], thread: null, opened: 'human', origin: { kind: 'human' }, by_machine: null, seat: null }; // as S1 prints it: `by_machine` on every row
const LISTING = [ROW, { ...ROW, alias: 'helper', session: HELPER, kind: 'seat', opened: 'spawned', thread: 'th', origin: { kind: 'sminos-spawn', spawnerSession: LEAD } }];

let scene: MawsdScene;
let home: string;
let heard: string;
let peers: Peers | null = null;

beforeEach(() => {
  scene = new MawsdScene('maws-peers-');
  home = join(scene.root, 'sminos');
  heard = join(scene.root, 'heard.jsonl');
  const plugin = join(scene.root, 'plugin');
  mkdirSync(join(home, 'session-records'), { recursive: true });
  mkdirSync(join(plugin, 'bin'), { recursive: true });
  mkdirSync(join(plugin, '.claude-plugin'), { recursive: true });
  mkdirSync(join(scene.root, 'home'), { recursive: true });
  writeFileSync(join(plugin, 'bin', 'sminos'), SCRIPT);
  chmodSync(join(plugin, 'bin', 'sminos'), 0o755);
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'sminos', version: PEERS_SMINOS_FLOOR }));
  writeFileSync(join(scene.root, 'listing.json'), JSON.stringify(LISTING));
  writeFileSync(join(scene.root, 'send.json'), JSON.stringify({}));
  loginShell = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: join(scene.root, 'home'), PEERS_HEARD: heard, PEERS_LISTING: join(scene.root, 'listing.json'), PEERS_SEND: join(scene.root, 'send.json') };
  onTestFailed(() => void process.stdout.write(`--- mawsd's log\n${scene.logs.join('\n')}\n`));
  for (const method of ['error', 'warn', 'info', 'log'] as const) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(async () => {
  peers?.stop();
  peers = null;
  await scene.dispose();
  vi.restoreAllMocks();
});

const start = () =>
  scene.start({
    env: { MAWS_USER_DATA: scene.root, SMINOS_HOME: home, HOME: join(scene.root, 'home'), CLAUDE_CONFIG_DIR: join(scene.root, 'claude'), MAWS_SMINOS_CLI: join(scene.root, 'plugin', 'bin', 'sminos') },
    permanentClient: true,
    claimSpine: true,
    spine: { wakeOnEvents: true },
  });

/** main's link to `mawsd`: an app on machine.sock that has told it it is ready. */
async function link(): Promise<RawApp> {
  const app = await scene.app('machine', { capabilities: [...PEER_CAPABILITIES.app] });
  expect(app.welcomed()).toBe(true);
  app.ready();
  return app;
}

const runs = () => (existsSync(heard) ? readFileSync(heard, 'utf8').trim().split('\n').filter(Boolean) : []);
const moveStamp = () => writeFileSync(join(home, 'session-records', `r-${Date.now()}-${Math.random()}.json`), '{}');
const record = (appId: string, engineSessionId: string) => ({ appId, engineSessionId }) as unknown as SessionRecord;
const window = (id: string): ClientRef => ({ id: id as ClientRef['id'], onGone: () => () => {} });

/** main's peers over `app` (replaced by `relink`), the mirror's records the test adds, signed out. */
function mainPeers(first: RawApp) {
  let app = first;
  const records: SessionRecord[] = [];
  const recordListeners = new Set<(id: string, r: SessionRecord | null) => void>();
  const streaming = new Set<() => void>();
  const listing = new Set<() => void>();
  const handlers = new Map<string, (input: never, context: never) => unknown>();
  let seen = 0;
  const watcher = setInterval(() => {
    const events = app.events('peers.listingChanged');
    if (events.length > seen) for (const l of [...listing]) l();
    seen = events.length;
  }, 20);
  const deps: PeersDeps = {
    local: LOCAL,
    invoke: (async (name: string, input: unknown) => {
      const answer = await app.request(name, input, 60_000);
      return answer.ok === true ? { ok: true, value: answer.value } : { ok: false, error: answer.error };
    }) as PeersDeps['invoke'],
    onListingChanged: (l) => (listing.add(l), () => void listing.delete(l)),
    onStreaming: (l) => (streaming.add(l), () => void streaming.delete(l)),
    streaming: () => true, // a request goes to the app linked now
    streamWaitMs: 60_000,
    view: { records: () => records, on: ((_: string, l: (id: string, r: SessionRecord | null) => void) => (recordListeners.add(l), () => void recordListeners.delete(l))) as PeersDeps['view']['on'] },
    rows: { rows: () => ({ machines: [], rows: [], complete: false, pending: [], members: [], member: null }), onRows: () => () => {} },
    session: { current: () => null, onChanged: () => () => {} },
    remote: { records: () => [], onRecords: () => () => {} },
    emit: () => {},
    register: ((name: string, handler: (input: never, context: never) => unknown) => void handlers.set(name, handler)) as PeersDeps['register'],
    log: () => {},
  };
  peers = startPeers(deps);
  const made = peers;
  const stop = made.stop;
  made.stop = () => {
    clearInterval(watcher);
    stop();
  };
  return {
    peers: made,
    addRecord(r: SessionRecord) {
      records.push(r);
      for (const l of [...recordListeners]) l(r.appId, r);
    },
    watch: (on: boolean) => handlers.get('peers.watch')!({ on, appSessionId: 'app-lead' } as never, { client: window('w1'), target: LOCAL } as never),
    /** A window's `peers.standing` for this Mac's session `appSessionId` (M3). */
    standing: (appSessionId: string) => handlers.get('peers.standing')!({ appSessionId } as never, { client: window('w1'), target: LOCAL } as never) as Promise<{ standing: string }>,
    /** A window's `peers.wake` for this Mac's session `appSessionId` (M4). */
    wake: (appSessionId: string, text: string) =>
      handlers.get('peers.wake')!({ appSessionId, session: records.find((r) => r.appId === appSessionId)?.engineSessionId, text } as never, { client: window('w1'), target: LOCAL } as never) as Promise<{ outcome: string; words: string; id: string | null }>,
    /** main's link made again to a `mawsd` that streams again. */
    relink(next: RawApp) {
      app = next;
      seen = 0;
      for (const l of [...streaming]) l();
    },
  };
}

describe('the listing across the boundary', () => {
  it('reads a held service and main’s projection has the peer; a record reaching the mirror after the listing raises the revision, and the peer appears with no new command', async () => {
    await start();
    const main = mainPeers(await link());
    main.watch(true);
    main.addRecord(record('app-lead', LEAD));
    const first = await main.peers.list(LOCAL, 'app-lead');
    expect(first).toMatchObject({ ok: true, spawner: null, spawned: [] }); // `helper` has a row and no record yet
    expect(runs()).toEqual([JSON.stringify(['list', '--org', '--json'])]);
    const before = main.peers.revision();
    main.addRecord(record('app-helper', HELPER));
    expect(main.peers.revision()).toBeGreaterThan(before);
    expect(await main.peers.list(LOCAL, 'app-lead')).toMatchObject({ ok: true, spawned: [{ alias: 'helper', target: `${LOCAL}/app-helper` }] });
    expect(runs()).toHaveLength(1);
  });

  it('starts no command while nobody holds it, the stamp moving; reads at the stamp once main holds it', async () => {
    await start();
    const main = mainPeers(await link());
    moveStamp();
    await sleep(3_000);
    moveStamp();
    await sleep(2_500);
    expect(runs()).toEqual([]);
    main.watch(true);
    await sleep(2_500); // the stamp's baseline taken at the hold
    moveStamp();
    await until(() => runs().length >= 1, 10_000, 'a read at the stamp');
  });

  it('starts no command after main’s connection ends, its hold let go with it', async () => {
    await start();
    const app = await link();
    const main = mainPeers(app);
    main.watch(true);
    await sleep(2_500);
    moveStamp();
    await until(() => runs().length >= 1, 10_000, 'the held read');
    await sleep(6_000); // the trailing read
    const held = runs().length;
    app.destroy();
    await sleep(500);
    moveStamp();
    await sleep(5_000);
    moveStamp();
    await sleep(3_000);
    expect(runs()).toHaveLength(held);
  });

  it('gives main’s hold back after mawsd restarts, and a read runs at the stamp', async () => {
    const daemon = await start();
    const main = mainPeers(await link());
    main.watch(true);
    await daemon.stop('restart');
    await start();
    main.relink(await link());
    await sleep(2_500); // the new service's baseline
    const before = runs().length;
    moveStamp();
    await until(() => runs().length > before, 10_000, 'a read at the stamp, under the hold given back');
  });

  it('answers where a thread stands from a read made for the ask: one retired after the kept listing was read, held or not, is ended (M3)', async () => {
    await start();
    const main = mainPeers(await link());
    main.addRecord(record('app-lead', LEAD));
    main.addRecord(record('app-helper', HELPER));
    const stopped = LISTING.map((row) => (row.session === HELPER ? { ...row, state: 'stopped' } : row));
    writeFileSync(join(scene.root, 'listing.json'), JSON.stringify(stopped));
    main.watch(true);
    expect(await main.peers.list(LOCAL, 'app-lead')).toMatchObject({ ok: true, spawned: [{ alias: 'helper', state: 'stopped' }] });
    const retired = (state: string) => writeFileSync(join(scene.root, 'listing.json'), JSON.stringify(LISTING.map((row) => (row.session === HELPER ? { ...row, state } : row))));
    retired('retired'); // the kept listing, under ten seconds old, still says stopped
    expect(await main.standing('app-helper')).toEqual({ standing: 'ended' });
    main.watch(false); // the tool closed: nothing held
    retired('stopped');
    expect(await main.standing('app-helper')).toEqual({ standing: 'stopped' });
    retired('retired');
    expect(await main.standing('app-helper')).toEqual({ standing: 'ended' });
    expect(runs().length).toBeGreaterThanOrEqual(4); // the list's read and the three made for the asks
  });
  it('wakes a stopped thread through main’s check, the guarded send naming the session from main’s record; a seat filled again since comes back refused in sminos’s words (M4)', async () => {
    writeFileSync(join(scene.root, 'plugin', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'sminos', version: PEERS_SEND_FLOOR }));
    writeFileSync(join(scene.root, 'listing.json'), JSON.stringify(LISTING.map((row) => (row.session === HELPER ? { ...row, state: 'stopped' } : row))));
    await start();
    const main = mainPeers(await link());
    main.addRecord(record('app-lead', LEAD));
    main.addRecord(record('app-helper', HELPER));
    writeFileSync(join(scene.root, 'send.json'), JSON.stringify({ stdout: 'recorded testhost/human:3 for helper; the endpoint decides its delivery\nid: ebd5fd84\n' }));
    expect(await main.wake('app-helper', 'are you there?')).toEqual({ outcome: 'pending', words: 'recorded testhost/human:3 for helper; the endpoint decides its delivery', id: 'ebd5fd84' });
    writeFileSync(join(scene.root, 'send.json'), JSON.stringify({ code: 4, stderr: `sminos: no send: session ${HELPER.slice(0, 8)} does not fill seat work/helper, which holds 6d000000; nothing was recorded\n` }));
    expect(await main.wake('app-helper', 'and now?')).toEqual({ outcome: 'refused', words: `no send: session ${HELPER.slice(0, 8)} does not fill seat work/helper, which holds 6d000000; nothing was recorded`, id: null });
    expect(await main.wake('app-lead', 'not a thread')).toMatchObject({ outcome: 'refused', id: null }); // `lead` is no thread: nothing is sent
    expect(runs().filter((run) => run.startsWith('["send"'))).toEqual([JSON.stringify(['send', '--session', HELPER, '--', HELPER, 'are you there?']), JSON.stringify(['send', '--session', HELPER, '--', HELPER, 'and now?'])]);
  });
});
