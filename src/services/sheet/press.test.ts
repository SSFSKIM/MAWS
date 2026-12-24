// A Send pressed elsewhere, as the sheet's side of the machine runs it (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md,
// M4; QS10 to QS13): the door's version asked of the door and kept by the installed sminos's token, the session's start,
// one run of the door with a press's lines returned uninterpreted, the named upload, and what a verified read holds of a
// press's keys. The stand-in door (test/support/fake-sminos-cli.mjs) is run through the same `execFile` path the real one
// takes, named in MAWS_SMINOS_CLI; no test here reaches an installed sminos.
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SheetModelSchema, type SheetModel } from '@shared/sheet/model';
import { FAKE_SMINOS, readerModel, rewriteState, seedRecord } from '../../../test/support/sheet-records';
import { UPLOAD_MAX_BYTES } from './files';
import { createSheetPresses, keysOf } from './press';
import { knownShell } from '../../../test/support/known-shell';

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-sheet-press-'));
  scratch.push(dir);
  return dir;
};

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('a picture of a cat')]);
const OTHER_PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('a picture of a dog')]);
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const DIGEST = 'bb55896ab2269549a8aaeec2e412ff12cc7907ddcb0c7629d5474131ecbd507f'; // press-answer-applied's q1, as its case binds it

type Run = { args: string[]; stdin: string };

/** The presses over a scratch home, the stand-in named as the command (or `cli`), with a door file and a log of runs. */
function presses(options: { cli?: string | null; probeMs?: number; putMs?: number; shell?: Record<string, string> } = {}) {
  const root = tempDir();
  const home = join(root, 'home');
  mkdirSync(home);
  const log = join(root, 'runs.jsonl');
  const knobs = join(root, 'door.json');
  const env: Record<string, string> = options.cli === null ? {} : { MAWS_SMINOS_CLI: options.cli ?? FAKE_SMINOS };
  const made = createSheetPresses({
    home: Promise.resolve(home),
    shell: knownShell({ PATH: process.env.PATH ?? '', FAKE_SMINOS_LOG: log, FAKE_SMINOS_DOOR: knobs, ...options.shell }),
    env,
    configHome: Promise.resolve(join(root, 'config')),
    timing: { probeMs: options.probeMs ?? 5_000, putMs: options.putMs ?? 10_000 },
  });
  const runs = (): Run[] => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Run) : []);
  const door = (fields: Record<string, unknown>) => writeFileSync(knobs, JSON.stringify(fields));
  return { root, home, presses: made, runs, door };
}

const pressLine = (key: string, fields: Record<string, unknown> = {}) => ({ v: 1, key, kind: 'answer', id: 'q1', revision: 1, picks: ['Maybe'], by: 'desk', press: { at: '2026-11-23T09:50:00.000Z' }, bound: { id: 'q1', revision: 1, digest: DIGEST }, ...fields });
const pressFile = (home: string, session: string) => {
  const path = join(home, 'sheet', session, 'press.jsonl');
  return existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>) : [];
};
/** A `press-answer-applied` record before its step, with no press file yet and an empty `uploads/`: q1 open at revision 1, kept by itself. */
/** The pair a record that no move touched names: its storage session at generation 0. */
const own = (session: string) => ({ keeper: session, keeperGen: 0 });
const K = '5eed0000-0000-4000-8000-0000000000e1'; // a session a record moved to
const pressable = (home: string): string => {
  const session = seedRecord(home, 'press-answer-applied');
  rmSync(join(home, 'sheet', session, 'press.jsonl'), { force: true });
  mkdirSync(join(home, 'sheet', session, 'uploads'), { recursive: true, mode: 0o700 });
  return session;
};

describe('doorSet (QS12)', () => {
  it('reads a door of set 4 from `sheet version`, and asks it no more while the installed sminos is the one asked', async () => {
    const t = presses();
    const first = await t.presses.doorSet();
    expect(first).toEqual({ is: 'set', set: 4, token: expect.any(String) });
    expect(await t.presses.doorSet()).toEqual(first);
    expect(t.runs().map((run) => run.args)).toEqual([['sheet', 'version']]);
  });

  it('reads exit 2 with nothing printed as an earlier door, kept as a definite answer', async () => {
    const t = presses();
    t.door({ version: 'earlier' });
    expect(await t.presses.doorSet()).toEqual({ is: 'earlier', token: expect.any(String) });
    expect(await t.presses.doorSet()).toEqual({ is: 'earlier', token: expect.any(String) });
    expect(t.runs()).toHaveLength(1);
  });

  it('reads a probe that does not answer, a set below 4, and no command as unknown, kept for none', async () => {
    const t = presses({ probeMs: 300 });
    t.door({ version: 'silent' });
    expect(await t.presses.doorSet()).toEqual({ is: 'unknown' });
    t.door({ version: 3 });
    expect(await t.presses.doorSet()).toEqual({ is: 'unknown' });
    t.door({});
    expect(await t.presses.doorSet()).toEqual({ is: 'set', set: 4, token: expect.any(String) });
    expect(t.runs()).toHaveLength(3);
    expect(await presses({ cli: null }).presses.doorSet()).toEqual({ is: 'unknown' });
  });

  it('asks again once the installed sminos is another, and names it by another token', async () => {
    const root = tempDir();
    const cli = join(root, 'sminos');
    writeFileSync(cli, readFileSync(FAKE_SMINOS));
    chmodSync(cli, 0o755);
    const t = presses({ cli });
    const first = await t.presses.doorSet();
    expect(first.is).toBe('set');
    utimesSync(cli, new Date(), new Date(Date.now() + 60_000));
    const second = await t.presses.doorSet();
    expect(second.is).toBe('set');
    expect((second as { token: string }).token).not.toBe((first as { token: string }).token);
    expect(t.runs()).toHaveLength(2);
  });
});

describe('start (QS13)', () => {
  it('says whether the keeper’s process runs and what its last start’s step knew, for any address of the record', async () => {
    const t = presses();
    const session = pressable(t.home);
    t.door({ running: true, startSet: 3 });
    expect(await t.presses.start(session)).toEqual({ keeper: session, running: true, startSet: 3 });
    t.door({ running: false, startSet: null });
    expect(await t.presses.start(session)).toEqual({ keeper: session, running: false, startSet: null });
    expect(t.runs().at(-1)!.args).toEqual(['sheet', 'version', '--session', session]);
  });

  it('answers null for a session with no record, a door that does not answer, and an earlier door', async () => {
    const t = presses({ probeMs: 300 });
    expect(await t.presses.start('5eed0000-0000-4000-8000-0000000000aa')).toBeNull();
    const session = pressable(t.home);
    t.door({ version: 'silent' });
    expect(await t.presses.start(session)).toBeNull();
    t.door({ version: 'earlier' });
    expect(await t.presses.start(session)).toBeNull();
  });
});

describe('put: one run of the door with a press’s lines, uninterpreted', () => {
  it('runs `sheet put` judged on the pair, the lines as compact JSON a line, at the token that was asked', async () => {
    const t = presses();
    const session = pressable(t.home);
    const set = await t.presses.doorSet();
    const lines = [pressLine('desk-d0000014')];
    const ran = await t.presses.put(session, lines, { keeper: session, keeperGen: 0 }, (set as { token: string }).token, () => true);
    expect(ran).toEqual({ started: true, timedOut: false, code: 0, stdout: expect.any(String) });
    expect(JSON.parse((ran as { stdout: string }).stdout)).toEqual({ session, results: [{ key: 'desk-d0000014', state: 'queued' }] });
    expect(t.runs().at(-1)).toEqual({ args: ['sheet', 'put', '--session', session, '--keeper', session, '--keeper-gen', '0'], stdin: `${JSON.stringify(lines[0])}\n` });
    expect(pressFile(t.home, session)).toEqual([{ ...lines[0], at: expect.any(String) }]);
  });

  it('runs nothing where the installed sminos is not the one whose token is given', async () => {
    const t = presses();
    const session = pressable(t.home);
    expect(await t.presses.put(session, [pressLine('desk-d0000014')], { keeper: session, keeperGen: 0 }, 'another sminos', () => true)).toEqual({ started: false });
    expect(t.runs()).toEqual([]);
    expect(await presses({ cli: null }).presses.put(session, [pressLine('desk-d0000014')], { keeper: session, keeperGen: 0 }, 'any', () => true)).toEqual({ started: false });
  });

  it('runs nothing where the caller’s launch look, asked once the command is found, says no (MAWS #1074)', async () => {
    const t = presses();
    const session = pressable(t.home);
    const { token } = (await t.presses.doorSet()) as { token: string };
    const before = t.runs().length;
    let asked = 0;
    expect(await t.presses.put(session, [pressLine('desk-d0000014')], { keeper: session, keeperGen: 0 }, token, () => (asked += 1) < 0)).toEqual({ started: false });
    expect(asked).toBe(1);
    expect(t.runs()).toHaveLength(before);
    expect(pressFile(t.home, session)).toEqual([]);
  });

  it('returns the exit and what was printed as they are, a timeout as such', async () => {
    const t = presses({ putMs: 1_500 });
    const session = pressable(t.home);
    const { token } = (await t.presses.doorSet()) as { token: string };
    t.door({ put: { exit: 6, stdout: '{"session":"x"}\n' } });
    expect(await t.presses.put(session, [pressLine('desk-d0000014')], { keeper: session, keeperGen: 0 }, token, () => true)).toEqual({ started: true, timedOut: false, code: 6, stdout: '{"session":"x"}\n' });
    t.door({});
    const barrier = join(t.root, 'print');
    const held = presses({ putMs: 1_500, shell: { FAKE_SMINOS_PRINT_BARRIER: barrier } });
    const other = pressable(held.home);
    const heldToken = ((await held.presses.doorSet()) as { token: string }).token;
    expect(await held.presses.put(other, [pressLine('desk-d0000015')], { keeper: other, keeperGen: 0 }, heldToken, () => true)).toEqual({ started: true, timedOut: true, code: null, stdout: '' });
    expect(pressFile(held.home, other).map((line) => line.key)).toEqual(['desk-d0000015']); // appended before it was cut off
  });

  it('runs the door without the parent session’s variables', async () => {
    const root = tempDir();
    const mark = join(root, 'kept');
    const cli = join(root, 'sminos');
    writeFileSync(cli, `#!/bin/sh\n[ -n "$CLAUDE_CODE_SESSION_ID$CLAUDECODE" ] && echo kept >> "${mark}"\nexec "${FAKE_SMINOS}" "$@"\n`);
    chmodSync(cli, 0o755);
    const t = presses({ cli, shell: { CLAUDE_CODE_SESSION_ID: 'a-session', CLAUDECODE: '1' } });
    const session = pressable(t.home);
    const { token } = (await t.presses.doorSet()) as { token: string };
    expect((await t.presses.put(session, [pressLine('desk-d0000014')], { keeper: session, keeperGen: 0 }, token, () => true)).started).toBe(true);
    expect(await t.presses.start(session)).not.toBeNull();
    expect(existsSync(mark)).toBe(false);
  });
});

describe('stage: the named upload', () => {
  const NAME = (bytes: Buffer, ext = 'png') => `uploads/store-${sha(bytes)}.${ext}`;
  const fetched = (root: string, bytes: Buffer) => {
    const path = join(root, `fetched-${sha(bytes).slice(0, 8)}`);
    writeFileSync(path, bytes);
    return path;
  };
  const uploads = (home: string, session: string) => readdirSync(join(home, 'sheet', session, 'uploads')).sort();

  it('saves the fetched picture under its name, at 0600, and keeps it there when staged again', async () => {
    const t = presses();
    const session = pressable(t.home);
    const name = NAME(PNG);
    expect(await t.presses.stage(session, name, fetched(t.root, PNG), own(session))).toBe('staged');
    const path = join(t.home, 'sheet', session, name);
    expect(readFileSync(path).equals(PNG)).toBe(true);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const before = statSync(path).ino;
    expect(await t.presses.stage(session, name, fetched(t.root, PNG), own(session))).toBe('staged');
    expect(statSync(path).ino).toBe(before);
    expect(uploads(t.home, session).filter((file) => file.startsWith('store-'))).toEqual([name.slice('uploads/'.length)]);
    expect(uploads(t.home, session).some((file) => file.startsWith('.'))).toBe(false); // nothing left under a temporary name
  });

  it('replaces another file under the name, a picture of the same length or a link, never writing through the link', async () => {
    const t = presses();
    const session = pressable(t.home);
    const name = NAME(PNG);
    const path = join(t.home, 'sheet', session, name);
    writeFileSync(path, OTHER_PNG);
    expect(OTHER_PNG.length).toBe(PNG.length);
    expect(await t.presses.stage(session, name, fetched(t.root, PNG), own(session))).toBe('staged');
    expect(readFileSync(path).equals(PNG)).toBe(true);
    rmSync(path);
    const outside = join(t.root, 'outside.png');
    writeFileSync(outside, OTHER_PNG);
    symlinkSync(outside, path);
    expect(await t.presses.stage(session, name, fetched(t.root, PNG), own(session))).toBe('staged');
    expect(lstatSync(path).isFile()).toBe(true);
    expect(readFileSync(path).equals(PNG)).toBe(true);
    expect(readFileSync(outside).equals(OTHER_PNG)).toBe(true);
  });

  it('makes the record’s uploads/ where it has none', async () => {
    const t = presses();
    const session = pressable(t.home);
    rmSync(join(t.home, 'sheet', session, 'uploads'), { recursive: true, force: true });
    expect(await t.presses.stage(session, NAME(PNG), fetched(t.root, PNG), own(session))).toBe('staged');
    expect(statSync(join(t.home, 'sheet', session, 'uploads')).mode & 0o777).toBe(0o700);
  });

  it('refuses bytes that are not the type the name says, past the bound, and a name of another form; stages nothing', async () => {
    const t = presses();
    const session = pressable(t.home);
    const text = Buffer.from('not a picture');
    expect(await t.presses.stage(session, NAME(text), fetched(t.root, text), own(session))).toBe('refused');
    expect(await t.presses.stage(session, NAME(PNG, 'jpg'), fetched(t.root, PNG), own(session))).toBe('refused');
    const large = Buffer.concat([PNG, Buffer.alloc(UPLOAD_MAX_BYTES)]);
    expect(await t.presses.stage(session, NAME(large), fetched(t.root, large), own(session))).toBe('refused');
    expect(await t.presses.stage(session, `uploads/maws-${sha(PNG)}.png`, fetched(t.root, PNG), own(session))).toBe('refused');
    expect(await t.presses.stage(session, `uploads/../store-${sha(PNG)}.png`, fetched(t.root, PNG), own(session))).toBe('refused');
    expect(uploads(t.home, session).filter((file) => file.startsWith('store-') || file.startsWith('.'))).toEqual([]);
  });

  it('answers no-record for a record that is not there, and fails for a fetched file that is not the name’s', async () => {
    const t = presses();
    expect(await t.presses.stage('5eed0000-0000-4000-8000-0000000000aa', NAME(PNG), fetched(t.root, PNG), own('5eed0000-0000-4000-8000-0000000000aa'))).toBe('no-record');
    const session = pressable(t.home);
    expect(await t.presses.stage(session, NAME(PNG), fetched(t.root, OTHER_PNG), own(session))).toBe('failed');
    expect(await t.presses.stage(session, NAME(PNG), join(t.root, 'not-fetched'), own(session))).toBe('failed');
    expect(uploads(t.home, session).filter((file) => file.startsWith('store-'))).toEqual([]);
  });

  it('answers moved, writing nothing, where the record’s state on the disk names another keeper or generation than the one judged', async () => {
    const t = presses();
    const session = pressable(t.home);
    rewriteState(t.home, session, (state) => ({ ...state, keeper: K, keeperGen: 1 }));
    expect(await t.presses.stage(session, NAME(PNG), fetched(t.root, PNG), own(session))).toBe('moved');
    expect(await t.presses.stage(session, NAME(PNG), fetched(t.root, PNG), { keeper: K, keeperGen: 2 })).toBe('moved');
    expect(uploads(t.home, session)).toEqual([]); // no picture, and no temporary file left
    expect(await t.presses.stage(session, NAME(PNG), fetched(t.root, PNG), { keeper: K, keeperGen: 1 })).toBe('staged');
  });

  it('stages under a state past any window’s body bound whose keeper is the one judged, read as the reader reads a state', async () => {
    const t = presses();
    const session = pressable(t.home);
    rewriteState(t.home, session, (state) => ({ ...state, padding: 'x'.repeat(17 * 1024 * 1024) }));
    expect(await t.presses.stage(session, NAME(PNG), fetched(t.root, PNG), own(session))).toBe('staged');
    expect(await t.presses.stage(session, NAME(OTHER_PNG), fetched(t.root, OTHER_PNG), { keeper: K, keeperGen: 1 })).toBe('moved');
  });
});

describe('keysOf: what one verified read holds of a press’s keys', () => {
  const model = (name: string, side: 'before' | 'after'): SheetModel => SheetModelSchema.parse(readerModel(name, side));

  it('lists a line the step has not judged as queued, and a judged one as the record’s verdict less its key and state', () => {
    const before = model('press-answer-applied', 'before');
    expect(keysOf({ fresh: true, is: 'model', model: before, mark: null }, ['desk-3001a001', 'desk-unknown1'])).toEqual({ is: 'read', keeper: before.session, empty: false, keys: { 'desk-3001a001': 'queued' } });
    const after = model('press-answer-applied', 'after');
    expect(keysOf({ fresh: true, is: 'model', model: after, mark: null }, ['desk-3001a001'])).toEqual({ is: 'read', keeper: after.session, empty: false, keys: { 'desk-3001a001': { at: '2026-11-23T10:00:00.000Z', id: 'q1', kind: 'answer', verdict: 'applied' } } });
  });

  it('reads a dismissal’s stale from laterVerdicts, which the wire leaves out', () => {
    const after = model('press-stale', 'after');
    const read = keysOf({ fresh: true, is: 'model', model: after, mark: null }, ['desk-3201d002']);
    expect(read).toEqual({ is: 'read', keeper: after.session, empty: false, keys: { 'desk-3201d002': { at: '2026-11-23T10:00:00.000Z', current: 2, id: 'q1', kind: 'dismiss', verdict: 'stale' } } });
  });

  it('says a record that holds nothing a press can land on is empty, and passes the other reads on', () => {
    const empty = model('empty', 'after');
    expect(keysOf({ fresh: true, is: 'model', model: empty, mark: null }, [])).toEqual({ is: 'read', keeper: empty.session, empty: true, keys: {} });
    expect(keysOf({ fresh: true, is: 'none' }, ['desk-3001a001'])).toEqual({ is: 'none' });
    expect(keysOf({ fresh: true, is: 'unreadable', kept: null }, ['desk-3001a001'])).toEqual({ is: 'unreadable' });
    expect(keysOf({ fresh: false }, ['desk-3001a001'])).toEqual({ is: 'busy' });
  });

  it('keeps a key named like an object’s own property as an entry of its own', () => {
    const before = model('press-answer-applied', 'before');
    const odd = { ...before, sent: [...before.sent, { key: '__proto__', state: 'queued' as const, kind: 'answer' as const, id: 'q1' }] };
    const read = keysOf({ fresh: true, is: 'model', model: odd, mark: null }, ['__proto__']);
    expect(read.is === 'read' && Object.hasOwn(read.keys, '__proto__')).toBe(true);
  });
});
