// The wake's send (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §9, §10; M4's Decisions, its outcome
// table and floor): one guarded `sminos send` as the spine runs it, over a scripted command named in MAWS_SMINOS_CLI,
// laid out as an installed plugin, with a scratch SMINOS_HOME; and the receipt read off the peer's transcript in a
// scratch config home. The scripted answers are M0's fourth question's, verbatim but for the machine, alias and ids
// (.doperpowers/sde/2026-12-04-peer-sessions-design/m0-q4.md), and the held line ticket 711's sminos prints.
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classifySend, createPeersSender, SEND_TEXT_MAX_BYTES, type PeersSender } from './send';
import { PEERS_SEND_FLOOR } from './version';

let root: string;
let plugin: string;
let command: string;
let logged: string[] = [];

const SCRIPT = `#!/usr/bin/env node
const fs = require('node:fs');
const knobs = JSON.parse(fs.readFileSync(process.env.PEERS_KNOBS, 'utf8'));
fs.appendFileSync(process.env.PEERS_HEARD, JSON.stringify({ argv: process.argv.slice(2), home: process.env.SMINOS_HOME, parent: process.env.CLAUDE_CODE_SESSION_ID ?? null }) + '\\n');
if (knobs.stdout) process.stdout.write(knobs.stdout);
if (knobs.sleepMs) { setTimeout(() => {}, knobs.sleepMs); return; }
if (knobs.stderr) process.stderr.write(knobs.stderr);
process.exitCode = knobs.code ?? 0;
`;

const SESSION = '6d000000-0000-4000-8000-000000000002';
const SLUG = '-Users-someone-work';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-peers-send-'));
  plugin = join(root, 'plugin');
  command = join(plugin, 'bin', 'sminos');
  mkdirSync(join(plugin, 'bin'), { recursive: true });
  mkdirSync(join(plugin, '.claude-plugin'), { recursive: true });
  mkdirSync(join(root, 'sminos'), { recursive: true });
  mkdirSync(join(root, 'claude', 'projects', SLUG), { recursive: true });
  writeFileSync(command, SCRIPT);
  chmodSync(command, 0o755);
  version(PEERS_SEND_FLOOR);
  knobs({});
  logged = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const version = (v: string) => writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'sminos', version: v }));
const knobs = (k: Record<string, unknown>) => writeFileSync(join(root, 'knobs.json'), JSON.stringify(k));
const heard = (): { argv: string[]; home: string; parent: string | null }[] => {
  try {
    return readFileSync(join(root, 'heard.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { argv: string[]; home: string; parent: string | null });
  } catch {
    return [];
  }
};
const transcriptPath = () => join(root, 'claude', 'projects', SLUG, `${SESSION}.jsonl`);
const writeRow = (row: Record<string, unknown>) => appendFileSync(transcriptPath(), `${JSON.stringify(row)}\n`);
const woken = (id: string, words = 'are you there?') => ({ type: 'user', uuid: `u-${id}`, origin: { kind: 'human' }, promptSource: 'queued', queueSkipSlashCommands: true, message: { role: 'user', content: `[sminos message from human id=${id}]\n${words}` } });

function make(named: string | null = command, sendMs?: number): PeersSender {
  return createPeersSender({
    home: Promise.resolve(join(root, 'sminos')),
    shell: Promise.resolve({ PATH: process.env.PATH ?? '/usr/bin:/bin', PEERS_KNOBS: join(root, 'knobs.json'), PEERS_HEARD: join(root, 'heard.jsonl'), CLAUDE_CODE_SESSION_ID: '6d000000-0000-4000-8000-0000000000ee' }),
    env: named === null ? {} : { MAWS_SMINOS_CLI: named },
    configHome: Promise.resolve(join(root, 'claude')),
    locate: { underTest: true },
    log: (line) => void logged.push(line),
    ...(sendMs === undefined ? {} : { timing: { sendMs } }),
  });
}

const ENDPOINT = 'recorded thismac/human:13 for helper; the endpoint decides its delivery\nid: ebd5fd84\n';
const WOKEN = 'sent to work/helper (woken)\nid: 2f039e9b\n';
const LIVE = 'sent to work/helper\nid: c376b053\n';
const STARTING = 'recorded thismac/human:14 for helper: recorded: its process is starting, and the daemon delivers it\nid: 1a2b3c4d\n';
const HELD_LANE = 'recorded thismac/human:16 for helper: recorded and held (held:lane): MAWS stopped the session to save memory; it gets this once MAWS runs it again\nid: 9e8d7c6b\n';
const HELD_OTHER = 'recorded thismac/human:17 for helper: recorded and held: the session is stopped and is not woken: its directory is gone; it is pushed when a process of it runs again before it ends (three days stopped, or a retire), else it stays in the log\nid: 0f0e0d0c\n';
const NO_FILL = 'sminos: no send: session 6d000000 does not fill seat work/helper, which holds 6d000000; nothing was recorded\n';

describe('one guarded send', () => {
  it('runs `send --session <id> -- <id> <text>` with the scratch home, without the parent session’s variables, and no --wait', async () => {
    knobs({ stdout: ENDPOINT });
    expect(await make().send(SESSION, '-v please, carry on')).toEqual({ outcome: 'pending', words: 'recorded thismac/human:13 for helper; the endpoint decides its delivery', id: 'ebd5fd84' });
    expect(heard()).toEqual([{ argv: ['send', '--session', SESSION, '--', SESSION, '-v please, carry on'], home: join(root, 'sminos'), parent: null }]);
  });

  it('runs nothing below the guarded send’s floor, and says sminos needs an update', async () => {
    version('1.83.0'); // the listing's floor: it lists, and its send takes no --session
    expect(await make().send(SESSION, 'hello')).toEqual({ outcome: 'refused', words: `Waking it needs sminos ${PEERS_SEND_FLOOR} or newer; nothing was sent.`, id: null });
    rmSync(join(plugin, '.claude-plugin', 'plugin.json'));
    expect(await make().send(SESSION, 'hello')).toMatchObject({ outcome: 'refused', id: null });
    expect(heard()).toEqual([]);
  });

  it('runs nothing with no command, and for a message longer than sminos takes', async () => {
    expect(await make(null).send(SESSION, 'hello')).toMatchObject({ outcome: 'refused', id: null });
    expect(await make().send(SESSION, 'é'.repeat(SEND_TEXT_MAX_BYTES / 2 + 1))).toEqual({ outcome: 'refused', words: 'The message is longer than sminos takes (64 KiB); nothing was sent.', id: null });
    expect(heard()).toEqual([]);
  });

  it('gives a command that records and then runs past its bound as unknown, and never runs it again', async () => {
    knobs({ stdout: 'recorded thismac/human:13 for helper; the endpoint decides its delivery\n', sleepMs: 5_000 });
    const sender = make(command, 400);
    expect(await sender.send(SESSION, 'hello')).toEqual({ outcome: 'unknown', words: 'sminos did not answer in time; the message may already be recorded.', id: null });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(heard()).toHaveLength(1);
  });

  it('makes one send to a session at a time: a second while the first runs is refused and runs nothing', async () => {
    knobs({ stdout: ENDPOINT, sleepMs: 300 });
    const sender = make();
    const first = sender.send(SESSION, 'one');
    expect(await sender.send(SESSION, 'two')).toEqual({ outcome: 'refused', words: 'A message to it is already on its way through sminos; this one was not sent.', id: null });
    await first;
    expect(heard().map((call) => call.argv.at(-1))).toEqual(['one']);
  });

  it('logs a usage refusal as MAWS’s own defect, with no word of what sminos said or what was typed', async () => {
    knobs({ code: 2, stderr: 'sminos: send --session takes a whole session id, not \'secret words\'\n' });
    expect(await make().send(SESSION, 'secret words')).toEqual({ outcome: 'refused', words: 'sminos refused MAWS’s call as a usage error; nothing was sent.', id: null });
    expect(logged).toEqual([expect.stringMatching(/^peers: `sminos send` refused MAWS’s call as a usage error \(exit 2, \d+ bytes on stderr\): a defect of MAWS’s$/)]);
    expect(logged.join('\n')).not.toContain('secret');
  });
});

describe('the outcome, by M0’s table (token, never the whole sentence)', () => {
  const ran = (code: number | null, stdout = '', stderr = '') => ({ started: true as const, code, timedOut: false, overflowed: false, stdout, stderr });

  it('is pending with the message’s id for the endpoint’s line, a woken or live send, and a delivery the daemon makes', () => {
    expect(classifySend(ran(0, ENDPOINT))).toEqual({ outcome: 'pending', words: 'recorded thismac/human:13 for helper; the endpoint decides its delivery', id: 'ebd5fd84' });
    expect(classifySend(ran(0, WOKEN))).toEqual({ outcome: 'pending', words: 'sent to work/helper (woken)', id: '2f039e9b' });
    expect(classifySend(ran(0, LIVE))).toEqual({ outcome: 'pending', words: 'sent to work/helper', id: 'c376b053' });
    expect(classifySend(ran(0, STARTING))).toMatchObject({ outcome: 'pending', id: '1a2b3c4d' });
  });

  it('is held, never sent, for the held:lane line and sminos’s other held line, with sminos’s reason', () => {
    expect(classifySend(ran(0, HELD_LANE))).toEqual({ outcome: 'held', words: 'MAWS stopped the session to save memory; it gets this once MAWS runs it again', id: '9e8d7c6b' });
    expect(classifySend(ran(0, HELD_OTHER))).toEqual({ outcome: 'held', words: 'the session is stopped and is not woken: its directory is gone; it is pushed when a process of it runs again before it ends (three days stopped, or a retire), else it stays in the log', id: '0f0e0d0c' });
  });

  it('is refused in sminos’s words for its guard’s refusal, a migration line before it included', () => {
    expect(classifySend(ran(4, '', NO_FILL))).toEqual({ outcome: 'refused', words: 'no send: session 6d000000 does not fill seat work/helper, which holds 6d000000; nothing was recorded', id: null });
    expect(classifySend(ran(4, '', `sminos: migrated: tightened the root to 0700\n${NO_FILL}`))).toMatchObject({ outcome: 'refused', words: expect.stringMatching(/^no send: session/) });
  });

  // The status is read apart from the recipient's name, which sminos prints before it (`recorded <ref> for <alias>`,
  // `sent to <alias>`): a name is never a held line.
  it('reads the status apart from the name sminos prints before it', () => {
    expect(classifySend(ran(0, 'recorded thismac/human:13 for held:lane; the endpoint decides its delivery\nid: ebd5fd84\n'))).toMatchObject({ outcome: 'pending', id: 'ebd5fd84' });
    expect(classifySend(ran(0, 'sent to work/recorded-and-held:lane (woken)\nid: 2f039e9b\n'))).toMatchObject({ outcome: 'pending', id: '2f039e9b' });
    expect(classifySend(ran(0, 'recorded thismac/human:14 for held:lane: recorded: its process is starting, and the daemon delivers it\nid: 1a2b3c4d\n'))).toMatchObject({ outcome: 'pending' });
    expect(classifySend(ran(0, 'recorded thismac/human:16 for the-daemon-delivers-it: recorded and held (held:lane): MAWS stopped the session to save memory\nid: 9e8d7c6b\n'))).toEqual({ outcome: 'held', words: 'MAWS stopped the session to save memory', id: '9e8d7c6b' });
  });

  // A seatless thread's name is its harness's, printed as it is: spaces, and a `: ` or `; ` of its own, included.
  it('reads the status after a name with spaces, or with a colon of its own', () => {
    expect(classifySend(ran(0, 'recorded thismac/human:13 for my helper; the endpoint decides its delivery\nid: ebd5fd84\n'))).toEqual({ outcome: 'pending', words: 'recorded thismac/human:13 for my helper; the endpoint decides its delivery', id: 'ebd5fd84' });
    expect(classifySend(ran(0, 'sent to my helper (woken)\nid: 2f039e9b\n'))).toMatchObject({ outcome: 'pending', id: '2f039e9b' });
    expect(classifySend(ran(0, 'recorded thismac/human:16 for notes: draft two: recorded and held (held:lane): MAWS stopped the session to save memory\nid: 9e8d7c6b\n'))).toEqual({ outcome: 'held', words: 'MAWS stopped the session to save memory', id: '9e8d7c6b' });
    expect(classifySend(ran(0, 'recorded thismac/human:14 for a; b: recorded: its process is starting, and the daemon delivers it\nid: 1a2b3c4d\n'))).toMatchObject({ outcome: 'pending', id: '1a2b3c4d' });
  });

  // A seat retired (or emptied) after the listing was read: sminos refuses before it records, exit 4, and prints no id.
  it('is refused in sminos’s words for a seat it finds retired, vacant or gone before recording, and never with an id printed', () => {
    const retired = 'sminos: seat work/helper is retired — a fill returns it: sminos fill work/helper --resume "<task>" continues its session, sminos fill work/helper "<task>" starts a fresh one\n';
    expect(classifySend(ran(4, '', retired))).toEqual({ outcome: 'refused', words: retired.slice('sminos: '.length, -1), id: null });
    expect(classifySend(ran(4, '', 'sminos: seat work/helper is vacant — fill it with: sminos fill work/helper "<task>"\n'))).toMatchObject({ outcome: 'refused' });
    expect(classifySend(ran(4, '', `sminos: ${SESSION} is retired — fill it\n`))).toMatchObject({ outcome: 'refused' });
    expect(classifySend(ran(4, 'id: ebd5fd84\n', retired))).toMatchObject({ outcome: 'unknown' }); // recorded first: it may arrive
    expect(classifySend(ran(4, 'id: ebd5fd84\n', NO_FILL))).toMatchObject({ outcome: 'unknown' });
    expect(classifySend(ran(4, '', 'sminos: warning: helper is retired; re-fill it to reach it\n'))).toMatchObject({ outcome: 'unknown' });
  });

  // `deliver_sent`: a send recorded behind an earlier message of its writer still owed to the session; sminos delivers it
  // after that one, so it is pending with its id, its receipt followed as any other's.
  it('is pending with the message’s id where sminos records it behind an earlier message', () => {
    const owed = 'recorded thismac/human:15 for helper: owed behind an earlier message (pending)';
    expect(classifySend(ran(0, `${owed}\nid: 5e6f7a8b\n`))).toEqual({ outcome: 'pending', words: owed, id: '5e6f7a8b' });
    expect(classifySend(ran(0, 'recorded thismac/human:15 for helper: owed behind an earlier message (woken?)\nid: 5e6f7a8b\n'))).toMatchObject({ outcome: 'pending', id: '5e6f7a8b' });
  });

  it('is unknown for anything the table does not name', () => {
    expect(classifySend(ran(0, 'recorded thismac/human:13 for helper; the endpoint decides its delivery\n'))).toMatchObject({ outcome: 'unknown', id: null }); // no id line
    expect(classifySend(ran(0, 'something new\nid: ebd5fd84\n'))).toMatchObject({ outcome: 'unknown' });
    expect(classifySend(ran(4, '', 'sminos: codex queue failed\n'))).toMatchObject({ outcome: 'unknown' });
    expect(classifySend(ran(1, '', 'sminos: the log cannot hold it\n'))).toMatchObject({ outcome: 'unknown' });
    expect(classifySend(ran(null))).toMatchObject({ outcome: 'unknown' });
    expect(classifySend({ started: true, code: null, timedOut: true, overflowed: false, stdout: '', stderr: '' })).toMatchObject({ outcome: 'unknown' });
    expect(classifySend({ started: false })).toMatchObject({ outcome: 'refused' }); // it never started: nothing was recorded
  });
});

describe('the receipt', () => {
  it('is seen once a row carrying the message’s id is in the transcript after the send, and not for another message’s id', async () => {
    writeRow(woken('ebd5fd84', 'an earlier send of the same id never counts')); // before the send: not this message
    knobs({ stdout: ENDPOINT });
    const sender = make();
    expect(await sender.send(SESSION, 'are you there?')).toMatchObject({ outcome: 'pending', id: 'ebd5fd84' });
    expect(await sender.seen(SESSION, 'ebd5fd84')).toBe(false);
    writeRow(woken('aaaabbbb')); // another message: settles nothing
    expect(await sender.seen(SESSION, 'ebd5fd84')).toBe(false);
    writeRow({ type: 'attachment', uuid: 'n1', attachment: { type: 'plugin_note', plugin: 'sminos', sentAs: 'system', content: ['[sminos message from human id=ebd5fd84]\nare you there?'] } });
    expect(await sender.seen(SESSION, 'ebd5fd84')).toBe(true);
  });

  // A row longer than one check reads holds no message (a delivered row is the message and its frame): the checks go on
  // past it, a read at a time, to the rows after it.
  it('goes on past a row longer than one check reads, to the receipt after it', async () => {
    knobs({ stdout: ENDPOINT });
    const sender = make();
    await sender.send(SESSION, 'are you there?');
    writeRow({ type: 'user', uuid: 'big', message: { role: 'user', content: 'x'.repeat(17 * 1024 * 1024) } });
    writeRow(woken('ebd5fd84'));
    const answers: boolean[] = [];
    for (let check = 0; check < 3; check++) answers.push(await sender.seen(SESSION, 'ebd5fd84'));
    expect(answers).toContain(true);
  });

  // The cursor is the transcript's as it was at the send: a file put in its place since (another inode), regrown past the
  // cursor, is read as a file of its own, so a receipt early in it is not passed over.
  it('reads a transcript replaced since the send as another file, its receipt before the old cursor included', async () => {
    for (let row = 0; row < 4; row++) writeRow({ type: 'user', uuid: `old-${row}`, message: { role: 'user', content: 'o'.repeat(2000) } });
    knobs({ stdout: ENDPOINT });
    const sender = make();
    await sender.send(SESSION, 'are you there?');
    const fresh = `${transcriptPath()}.new`;
    writeFileSync(fresh, [woken('ebd5fd84'), ...Array.from({ length: 6 }, (_, row) => ({ type: 'user', uuid: `new-${row}`, message: { role: 'user', content: 'n'.repeat(2000) } }))].map((row) => `${JSON.stringify(row)}\n`).join(''));
    renameSync(fresh, transcriptPath());
    expect(await sender.seen(SESSION, 'ebd5fd84')).toBe(true);
  });

  it('reads the transcript’s end for an id it did not send (a daemon started since), and answers false where there is no transcript', async () => {
    writeRow(woken('c376b053'));
    expect(await make().seen(SESSION, 'c376b053')).toBe(true);
    expect(await make().seen('6d000000-0000-4000-8000-000000000009', 'c376b053')).toBe(false);
  });
});
