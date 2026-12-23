// Reading records on the machine that holds them (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md §C,
// M1): the sessions of every record under a home (G1.c), each record read as a verified pair of `state.json` and the
// inbox's tail, and nothing read from a name that is not a session's or a directory that is not the record's own.
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { modelOf } from '@shared/sheet/read';
import { SheetStateSchema } from '@shared/sheet/model';
import { UNREADABLE, listRecords, readRecord, recordIo, sheetRoot, type RecordIo } from './reader';
import { readerModel, seedRecord } from '../../../test/support/sheet-records';

const FIXTURES = join(__dirname, '../../../test/fixtures/sheet/set/fixtures');
const CASES = readdirSync(FIXTURES).sort();
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));
const sessionOf = (name: string): string => (readJson(join(FIXTURES, name, 'case.json')) as { session: string }).session;

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-sheet-'));
  scratch.push(dir);
  return dir;
};
// A scratch home holding one side of a fixture, as sminos's own suite makes one (its `home`).
const homeOf = (name: string, side: 'before' | 'after'): string => {
  const home = tempDir();
  cpSync(join(FIXTURES, name, side), home, { recursive: true });
  return home;
};

const A = '5eed0000-0000-4000-8000-0000000000a1';
const B = '5eed0000-0000-4000-8000-0000000000b2';

describe('listRecords', () => {
  // A side holds its case's record; a moved conversation's case may hold the stepping session's own beside it (`as`: the
  // set at version 3's `fallback-asked`, whose successor asked on a record of its own, which is why it falls back).
  it('lists the session of every record under each side of every fixture of the pin', async () => {
    for (const name of CASES) {
      const as = (readJson(join(FIXTURES, name, 'case.json')) as { as?: string }).as;
      for (const side of ['before', 'after'] as const) {
        const home = join(FIXTURES, name, side);
        const held = [sessionOf(name), ...(as === undefined ? [] : [as])].filter((session) => existsSync(join(home, 'sheet', session))).sort();
        expect(await listRecords(home), `${name} ${side}`).toEqual(existsSync(home) ? held : []);
        if (existsSync(home)) expect(held, `${name} ${side}: its case's record`).toContain(sessionOf(name));
      }
    }
  });

  it('skips what is not a record: the surfaces, the staging, the locks, a name that is no session id, a link, a directory with no state', async () => {
    const home = tempDir();
    const root = sheetRoot(home);
    for (const session of [B, A]) {
      mkdirSync(join(root, session), { recursive: true });
      writeFileSync(join(root, session, 'state.json'), '{}');
      writeFileSync(join(root, `${session}.lock`), '');
    }
    for (const name of ['surfaces', '.staging', 'not-a-session', A.toUpperCase().replace('A1', 'C3')]) {
      mkdirSync(join(root, name), { recursive: true });
      writeFileSync(join(root, name, 'state.json'), '{}');
    }
    mkdirSync(join(root, '5eed0000-0000-4000-8000-0000000000d4')); // no state.json
    const elsewhere = tempDir();
    writeFileSync(join(elsewhere, 'state.json'), '{}');
    symlinkSync(elsewhere, join(root, '5eed0000-0000-4000-8000-0000000000e5'));
    writeFileSync(join(root, '5eed0000-0000-4000-8000-0000000000f6'), '{}'); // a file, not a directory
    expect(await listRecords(home)).toEqual([A, B]);
  });

  it('lists nothing under a home with no sheet', async () => {
    expect(await listRecords(tempDir())).toEqual([]);
    expect(await listRecords(join(tempDir(), 'missing'))).toEqual([]);
  });
});

describe('readRecord', () => {
  // H4: as a reader of the set's version 4 reads it, the press file with the rest
  it('reads every side of every fixture of the pin as its show.*.json, in place', async () => {
    for (const name of CASES) {
      for (const side of ['before', 'after'] as const) {
        const want = readerModel(name, side);
        const got = await readRecord(join(FIXTURES, name, side), sessionOf(name));
        expect(got, `${name} ${side}`).toStrictEqual(want === null ? null : { model: want, mark: null });
      }
    }
  });

  it('says a record this build cannot read is unreadable, and reads no record where there is none', async () => {
    const home = homeOf('references', 'before');
    const session = sessionOf('references');
    const path = join(sheetRoot(home), session, 'state.json');
    const state = readJson(path) as Record<string, unknown>;
    // the C6 recomposition (A-F1): a state of version 1 naming this record's session still names its keeper (here
    // none, so its own session, at generation 0); a state of another version names none
    const own = { keeper: session, keeperGen: 0 };
    writeFileSync(path, JSON.stringify({ ...state, v: 2 }));
    expect(await readRecord(home, session)).toEqual({ unreadable: expect.any(String) });
    writeFileSync(path, '{"v": 1, "session"');
    expect(await readRecord(home, session)).toEqual({ unreadable: expect.any(String) });
    writeFileSync(path, JSON.stringify({ ...state, questions: 'none' }));
    expect(await readRecord(home, session)).toEqual({ unreadable: expect.any(String), kept: own });
    rmSync(path);
    expect(await readRecord(home, session)).toBeNull();
    expect(await readRecord(tempDir(), session)).toBeNull();
  });

  it('says why in a fixed sentence that echoes nothing of the record and names no path', async () => {
    const home = homeOf('references', 'before');
    const session = sessionOf('references');
    const path = join(sheetRoot(home), session, 'state.json');
    const state = readJson(path) as Record<string, unknown>;
    const secret = '/Users/me/work/proj/private-plan.md';
    const cases: [string | Uint8Array, string][] = [
      [JSON.stringify({ ...state, v: secret }), UNREADABLE.version],
      [`{"v": 1, "session": "${secret}`, UNREADABLE.json],
      [`${secret} {`, UNREADABLE.json],
      [JSON.stringify({ ...state, questions: secret }), UNREADABLE.schema],
      // verdicts is a map: neither a list nor a list of key and verdict pairs reads as one
      [JSON.stringify({ ...state, verdicts: [] }), UNREADABLE.schema],
      [JSON.stringify({ ...state, verdicts: [['page-00000001', { verdict: 'applied', kind: 'dismiss', at: '2026-11-23T10:00:00.000Z', id: 'q1' }]] }), UNREADABLE.schema],
      [JSON.stringify({ ...state, verdicts: secret }), UNREADABLE.schema],
      [JSON.stringify({ ...state, verdicts: null }), UNREADABLE.schema],
      [JSON.stringify({ ...state, session: '5eed0000-0000-4000-8000-0000000000ff' }), UNREADABLE.session],
      [JSON.stringify({ ...state, session: secret }), UNREADABLE.session],
      // invalid bytes inside a JSON string: the pinned Python reader refuses them, so does this one
      [new Uint8Array([...new TextEncoder().encode(`{"v": 1, "session": "${secret}`), 0xff, 0xfe, ...new TextEncoder().encode('"}')]), UNREADABLE.utf8],
      [new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(JSON.stringify(state))]), UNREADABLE.json], // a byte order mark
    ];
    for (const [content, reason] of cases) {
      writeFileSync(path, content);
      const read = await readRecord(home, session);
      // A-F1: a state of version 1 naming this record's session still names its keeper
      const named = reason === UNREADABLE.schema;
      expect(read, reason).toEqual({ unreadable: reason, ...(named ? { kept: { keeper: session, keeperGen: 0 } } : {}) });
      expect(JSON.stringify(read)).not.toContain('private-plan');
    }
    expect(Object.values(UNREADABLE).every((reason) => !reason.includes('/'))).toBe(true);
  });

  // The C6 recomposition (A-F1): the endpoint judges a record it cannot read on the keeper its state still names
  it('names the keeper a state it cannot read still names, and none where the state names no keeper of this record', async () => {
    const home = homeOf('references', 'before');
    const session = sessionOf('references');
    const path = join(sheetRoot(home), session, 'state.json');
    const state = readJson(path) as Record<string, unknown>;
    // a closing of a kind this build does not read, as a newer sminos may write one
    const newer = { closed: { q9: { how: 'expired', at: '2026-12-03T10:00:00.000Z', revision: 1, asker: 'main' } } };
    const write = (value: unknown) => writeFileSync(path, JSON.stringify(value));
    write({ ...state, ...newer });
    expect(await readRecord(home, session)).toEqual({ unreadable: UNREADABLE.schema, kept: { keeper: session, keeperGen: 0 } });
    write({ ...state, ...newer, keeper: A, keeperGen: 2, formerKeepers: [B], fallback: { successor: B, at: '2026-12-03T10:00:00.000Z', why: 'later' } });
    expect(await readRecord(home, session)).toEqual({ unreadable: UNREADABLE.schema, kept: { keeper: A, keeperGen: 2, formerKeepers: [B], fellBack: true } });
    // the branch review: a keeper and its generation come as a pair, of version 1, or nothing names a keeper
    const malformed = [
      { keeper: 'not-a-session', keeperGen: 1 },
      { keeper: A, keeperGen: -1 },
      { keeper: A, keeperGen: 1.5 },
      { keeper: A, keeperGen: 0 },
      { keeper: A }, // no generation
      { keeperGen: 2 }, // a generation, and no keeper
      { formerKeepers: [B] }, // former keepers, and no keeper
      { keeper: A, keeperGen: 1, formerKeepers: 'none' },
      { keeper: A, keeperGen: 1, formerKeepers: [B] }, // history at generation 1, which has none (C8, §T1)
      { keeper: A, keeperGen: 2, formerKeepers: [B, session] }, // more keepers before than generations
      { keeper: A, keeperGen: 2, formerKeepers: ['not-a-session'] },
      { session: A },
    ];
    for (const named of malformed) {
      write({ ...state, ...newer, ...named });
      expect(await readRecord(home, session), JSON.stringify(named)).toEqual({ unreadable: UNREADABLE.schema });
    }
    write({ ...state, ...newer, keeper: A, keeperGen: 1, v: 2 }); // of a version this build does not know
    expect(await readRecord(home, session)).toEqual({ unreadable: UNREADABLE.version });
    write([state]);
    expect(await readRecord(home, session)).toEqual({ unreadable: UNREADABLE.version });
  });

  it('reads a record whose directory cannot be looked at as unreadable, never as gone', async () => {
    const home = homeOf('references', 'before');
    const session = sessionOf('references');
    const denied = Object.assign(new Error('EACCES: permission denied, lstat'), { code: 'EACCES' });
    const io: RecordIo = { ...recordIo, entry: async () => Promise.reject(denied) };
    expect(await readRecord(home, session, io)).toEqual({ unreadable: UNREADABLE.record });
    // Only a missing path is absence: nothing there, or a part of the path that is no directory.
    expect(await recordIo.entry(join(home, 'missing'))).toBeNull();
    writeFileSync(join(home, 'a-file'), '');
    expect(await recordIo.entry(join(home, 'a-file', 'deeper'))).toBeNull();
  });

  it('reads an inbox that is missing, or shorter than the offset, as no tail', async () => {
    const home = homeOf('references', 'before');
    const session = sessionOf('references');
    const record = join(sheetRoot(home), session);
    const state = readJson(join(record, 'state.json')) as { inbox: { offset: number } };
    writeFileSync(join(record, 'state.json'), JSON.stringify({ ...state, inbox: { ...state.inbox, offset: 4096 } }));
    const short = await readRecord(home, session);
    expect(short !== null && 'model' in short && short.model.sent).toEqual([]);
    rmSync(join(record, 'inbox.jsonl'));
    const none = await readRecord(home, session);
    expect(none !== null && 'model' in none && none.model.sent).toEqual([]);
  });

  it('reads nothing, and touches no path, for a name that is not a session id', async () => {
    const touched: string[] = [];
    const spy: RecordIo = {
      entry: async (path) => (touched.push(path), recordIo.entry(path)),
      readState: async (path) => (touched.push(path), recordIo.readState(path)),
      readTail: async (path, offset) => (touched.push(path), recordIo.readTail(path, offset)),
      stat: async (path) => (touched.push(path), recordIo.stat(path)),
      identity: async (path) => (touched.push(path), recordIo.identity(path)),
      size: async (path) => (touched.push(path), recordIo.size(path)),
    };
    const home = homeOf('references', 'before');
    for (const name of ['..', '.', '', `${sessionOf('references')}/../${sessionOf('references')}`, 'a/b', sessionOf('references').toUpperCase(), `${sessionOf('references')}\n`]) {
      expect(await readRecord(home, name, spy), JSON.stringify(name)).toBeNull();
    }
    expect(touched).toEqual([]);
  });

  it('reads no record through a link, nor a state or an inbox that is a link', async () => {
    const home = tempDir();
    const elsewhere = homeOf('references', 'before');
    const session = sessionOf('references');
    mkdirSync(sheetRoot(home));
    symlinkSync(join(sheetRoot(elsewhere), session), join(sheetRoot(home), session));
    expect(await readRecord(home, session)).toBeNull();
    expect(await listRecords(home)).toEqual([]);

    const record = join(sheetRoot(elsewhere), session);
    const real = join(elsewhere, 'state.json');
    cpSync(join(record, 'state.json'), real);
    rmSync(join(record, 'state.json'));
    symlinkSync(real, join(record, 'state.json'));
    const read = await readRecord(elsewhere, session);
    expect(read).toEqual({ unreadable: UNREADABLE.notFile });
    expect(JSON.stringify(read)).not.toContain(elsewhere); // a reason a window may show names no path

    rmSync(join(record, 'state.json'));
    cpSync(real, join(record, 'state.json'));
    const inbox = join(elsewhere, 'inbox.jsonl');
    cpSync(join(record, 'inbox.jsonl'), inbox);
    rmSync(join(record, 'inbox.jsonl'));
    symlinkSync(inbox, join(record, 'inbox.jsonl'));
    // the C6 recomposition (A-F1): the state itself was read, so the keeper it names is known
    expect(await readRecord(elsewhere, session)).toEqual({ unreadable: UNREADABLE.notFile, kept: { keeper: session, keeperGen: 0 } });
  });

  it('marks a reference changed by its file’s size and modification time, to the millisecond', async () => {
    const home = homeOf('references', 'before');
    const session = sessionOf('references');
    const path = join(sheetRoot(home), session, 'state.json');
    const state = readJson(path) as { questions: { references: Record<string, unknown>[] }[] };
    const file = join(home, 'here.ts');
    writeFileSync(file, 'x\n');
    const st = statSync(file, { bigint: true });
    Object.assign(state.questions[0].references[0], { abs: file, size: Number(st.size), mtimeMs: Number(st.mtimeNs / 1_000_000n) });
    writeFileSync(path, JSON.stringify(state));
    const changes = async () => {
      const read = await readRecord(home, session);
      if (read === null || !('model' in read)) throw new Error('the record was read');
      return read.model.open[0].references.map((reference) => reference.changed);
    };
    expect(await changes()).toEqual([false, true, true]);
    writeFileSync(file, 'y\n', { flag: 'a' });
    expect((await changes())[0]).toBe(true);
    rmSync(file);
    expect((await changes())[0]).toBe(true);
  });
});

describe('readRecord’s verified pair', () => {
  const name = 'retract-unseen-late';

  it('answers busy after eight reads of the state when seq moves at every read, and returns no model', async () => {
    const home = homeOf(name, 'before');
    let reads = 0;
    const moving: RecordIo = {
      ...recordIo,
      readState: async (path) => {
        const state = (await recordIo.readState(path)) as Record<string, unknown>;
        reads += 1;
        return { ...state, seq: reads };
      },
    };
    expect(await readRecord(home, sessionOf(name), moving)).toEqual({ busy: true });
    expect(reads).toBe(8); // state, inbox, state again, four times
  });

  it('reads the pair that stood, and nothing of the tail read under the state that moved', async () => {
    const home = homeOf('references', 'before');
    const session = sessionOf('references');
    const record = join(sheetRoot(home), session);
    const before = readJson(join(record, 'state.json')) as { seq: number; inbox: { offset: number } };
    const length = statSync(join(record, 'inbox.jsonl')).size;
    expect(before.inbox.offset).toBeLessThan(length); // a queued answer stands in the first tail
    const after = { ...before, seq: before.seq + 1, inbox: { ...before.inbox, offset: length } };
    const states = [before];
    const tails: number[] = [];
    const io: RecordIo = {
      ...recordIo,
      readState: async () => structuredClone(states.shift() ?? after),
      readTail: async (path, offset) => (tails.push(offset), recordIo.readTail(path, offset)),
    };
    const read = await readRecord(home, session, io);
    expect(tails).toEqual([before.inbox.offset, length]);
    expect(read).toEqual({ model: modelOf(SheetStateSchema.parse(after), new Uint8Array(), () => true), mark: null });
    expect(read !== null && 'model' in read && read.model.sent.filter((entry) => entry.state === 'queued')).toEqual([]);
  });
});

// The hosted store's H8 (Q1): the mark is of the snapshot itself
describe('a read’s mark', () => {
  it('is the nonce, the seq and how far the two files were read, moved with the attempt that verified; null for no nonce or one that is none', async () => {
    const home = tempDir();
    const session = seedRecord(home, 'answer-applied');
    const record = join(home, 'sheet', session);
    const markOf = async (io?: RecordIo) => {
      const read = await readRecord(home, session, io);
      if (read === null || !('model' in read)) throw new Error('no model');
      return { mark: read.mark, seq: read.model.seq };
    };
    expect((await markOf()).mark).toBeNull();
    writeFileSync(join(record, '.incarnation'), 'not a nonce');
    expect((await markOf()).mark).toBeNull();
    const nonce = 'e'.repeat(32);
    writeFileSync(join(record, '.incarnation'), `${nonce}\n`);
    writeFileSync(join(record, 'press.jsonl'), 'a line\n');
    const inbox = statSync(join(record, 'inbox.jsonl')).size;
    const { mark, seq } = await markOf();
    expect(mark).toEqual({ nonce, seq, bytes: inbox + 7 });
    // the inbox grows between the two looks of the first attempt: the mark is the second attempt's, with the line in it
    let looks = 0;
    const io: RecordIo = {
      ...recordIo,
      async size(path) {
        if ((looks += 1) === 1) appendFileSync(path, 'another line\n');
        return recordIo.size(path);
      },
    };
    expect((await markOf(io)).mark).toEqual({ nonce, seq, bytes: inbox + 7 + 13 });
  });
});
