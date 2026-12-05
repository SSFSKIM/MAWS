// One run of `sminos list` as the machine's listing reads it (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md
// §5, Constraints; M1's Decisions: the five failures; acceptance 14): over a scripted command named in MAWS_SMINOS_CLI,
// laid out as an installed plugin (`<plugin>/bin/sminos` beside `<plugin>/.claude-plugin/plugin.json`), with a scratch
// SMINOS_HOME. The script prints what its knobs file says and records how it was run.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPeersListingService, type PeersListingService } from './service';
import { RECORDED } from '@shared/peers/fixtures';
import { PEERS_SMINOS_FLOOR } from './version';

let root: string;
let plugin: string;
let command: string;
let service: PeersListingService | null = null;
let logged: string[] = [];

const SCRIPT = `#!/usr/bin/env node
const fs = require('node:fs');
const knobs = JSON.parse(fs.readFileSync(process.env.PEERS_KNOBS, 'utf8'));
fs.appendFileSync(process.env.PEERS_HEARD, JSON.stringify({ argv: process.argv.slice(2), home: process.env.SMINOS_HOME, parent: process.env.CLAUDE_CODE_SESSION_ID ?? null }) + '\\n');
if (knobs.sleepMs) { setTimeout(() => {}, knobs.sleepMs); return; }
if (knobs.stderr) process.stderr.write(knobs.stderr);
process.stdout.write(knobs.stdout ?? '[]');
process.exitCode = knobs.code ?? 0;
`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-peers-cmd-'));
  plugin = join(root, 'plugin');
  command = join(plugin, 'bin', 'sminos');
  mkdirSync(join(plugin, 'bin'), { recursive: true });
  mkdirSync(join(plugin, '.claude-plugin'), { recursive: true });
  mkdirSync(join(root, 'sminos'), { recursive: true });
  writeFileSync(command, SCRIPT);
  chmodSync(command, 0o755);
  version(PEERS_SMINOS_FLOOR);
  knobs({});
  logged = [];
});
afterEach(() => {
  service?.stop();
  service = null;
  rmSync(root, { recursive: true, force: true });
});

const version = (v: string) => writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'sminos', version: v }));
const knobs = (k: Record<string, unknown>) => writeFileSync(join(root, 'knobs.json'), JSON.stringify(k));
const heard = () =>
  readFileSync(join(root, 'heard.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { argv: string[]; home: string; parent: string | null });

function make(named: string | null = command, readMs?: number): PeersListingService {
  service = createPeersListingService({
    home: Promise.resolve(join(root, 'sminos')),
    shell: Promise.resolve({ PATH: process.env.PATH ?? '/usr/bin:/bin', PEERS_KNOBS: join(root, 'knobs.json'), PEERS_HEARD: join(root, 'heard.jsonl'), CLAUDE_CODE_SESSION_ID: '6d000000-0000-4000-8000-0000000000ee' }),
    env: named === null ? {} : { MAWS_SMINOS_CLI: named },
    configHome: Promise.resolve(join(root, 'claude')),
    locate: { underTest: true },
    log: (line) => void logged.push(line),
    ...(readMs === undefined ? {} : { timing: { readMs } }),
  });
  return service;
}

const SEAT = { project: 'p', alias: 'helper', session: '6d000000-0000-4000-8000-000000000002', kind: 'seat', machine: 'testhost', local: true, state: 'idle', charge: 'work', former: [], thread: 't', opened: 'spawned', origin: { kind: 'sminos-spawn', spawnerSession: '6d000000-0000-4000-8000-000000000001' }, seat: { created: '2026-12-04T10:00:00Z', options: {} }, first_joined: '2026-12-04T10:00:00.000Z', by_machine: null, cwd: '/somewhere' };

describe('one read of the listing', () => {
  it('runs `list --org --json` with the scratch home and without the parent session’s variables, and keeps every field of each row it reads', async () => {
    knobs({ stdout: JSON.stringify([SEAT, { ...SEAT, session: null, alias: 'vacant' }, { ...SEAT, session: '6d000000-0000-4000-8000-000000000003', local: 'yes' }]) });
    const read = await make().listing();
    expect(read).toEqual({ ok: true, readAt: expect.any(String), sminos: PEERS_SMINOS_FLOOR, rows: [SEAT] }); // a vacant seat and a malformed row skipped; `cwd` and `project` kept
    expect(heard()).toEqual([{ argv: ['list', '--org', '--json'], home: join(root, 'sminos'), parent: null }]);
  });

  it('runs the history read as `list --org --state retired --json`', async () => {
    await make().history();
    expect(heard().map((call) => call.argv)).toEqual([['list', '--org', '--state', 'retired', '--json']]);
  });

  it('answers not-installed for no command, and for a named one that is not there', async () => {
    expect(await make(null).listing()).toMatchObject({ ok: false, why: 'not-installed' });
    service?.stop();
    expect(await make(join(root, 'nowhere', 'sminos')).listing()).toMatchObject({ ok: false, why: 'not-installed' });
  });

  it('answers too-old for a sminos below S1’s version, and for one whose version does not read, and runs nothing', async () => {
    version('1.82.0'); // the release before S1's (another change took 1.82.0), which prints local spawners unredacted
    expect(await make().listing()).toMatchObject({ ok: false, why: 'too-old', detail: `Peers needs sminos ${PEERS_SMINOS_FLOOR} or newer.` });
    rmSync(join(plugin, '.claude-plugin', 'plugin.json'));
    expect(await make().fresh()).toMatchObject({ ok: false, why: 'too-old' });
    expect(() => heard()).toThrow(); // nothing ran
  });

  it('answers failed with a fixed reason for a non-zero exit, and logs only its exit code and how much it said', async () => {
    knobs({ code: 2, stderr: 'line one\nsminos: no project at /somewhere/private\n' });
    expect(await make().listing()).toEqual({ ok: false, why: 'failed', detail: 'sminos could not list the sessions (exit 2).' });
    expect(logged).toEqual(['peers: `sminos list --org --json` failed: exit 2, 50 bytes on stderr']);
  });

  it('reads the rows a real S1 sminos printed, every one with its `by_machine`', async () => {
    knobs({ stdout: JSON.stringify(RECORDED.live) });
    const read = await make().listing();
    expect(read.ok && read.rows.length).toBe(RECORDED.live.length);
  });

  it('answers too-old for a sminos of S1’s version whose rows lack `by_machine`: it is not S1’s listing', async () => {
    const unredacted: Record<string, unknown> = { ...SEAT };
    delete unredacted.by_machine;
    knobs({ stdout: JSON.stringify([SEAT, unredacted]) });
    expect(await make().listing()).toEqual({ ok: false, why: 'too-old', detail: `This sminos does not print the listing Peers reads; Peers needs sminos ${PEERS_SMINOS_FLOOR} or newer as released.` });
    expect(await make().history()).toMatchObject({ ok: false, why: 'too-old' });
  });

  it('starts no command for a signalled read whose last hold was let go before the spawn, and still runs a fresh read with none', async () => {
    const service = make();
    const release = service.hold('window');
    service.dirty('asked'); // a read admitted while held, its command not yet started
    release();
    expect(await service.fresh()).toMatchObject({ ok: true }); // behind the signalled one: it has ended
    expect(heard()).toHaveLength(1);
  });

  it('still runs a signalled read an ask has joined, after the last hold is let go', async () => {
    const service = make();
    const release = service.hold('window');
    service.dirty('asked');
    const asked = service.listing(); // joins the read the signal started
    release();
    expect(await asked).toMatchObject({ ok: true, rows: [] });
    expect(heard()).toHaveLength(1);
  });

  it('answers unreadable for a listing that is not a JSON array', async () => {
    knobs({ stdout: '{"rows": []}' });
    expect(await make().listing()).toMatchObject({ ok: false, why: 'unreadable' });
    knobs({ stdout: 'not json' });
    expect(await make().fresh()).toMatchObject({ ok: false, why: 'unreadable' });
  });

  it('answers timeout for a run past its bound', async () => {
    knobs({ sleepMs: 5_000 });
    expect(await make(command, 500).listing()).toMatchObject({ ok: false, why: 'timeout' });
  });
});
