// The message kind's journal (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS3, MS4 and MS6; M2's
// "What it proves"): the endpoint's own record of sminos's `host` messages, kept by stream in the state directory, read
// back the same after a restart, holding each number's first message and its notice as decided when it was taken; and
// the state layer's removal of it.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isStoreRecord, streamWriter, type MemberId } from 'org-protocol';
import { HIGH_KEPT_MS, journalFileName, MessageJournal, type HostMessage, type ReplyTaken } from '../../src/endpoint/message/journal';
import { removeFile, syncDirectory, syncFile, writeAtomic } from '../../src/endpoint/state/files';
import { EndpointState } from '../../src/endpoint/state/store';
import { MESSAGE_KEPT_MAX, MESSAGE_KEPT_MS, ReplyBodySchema, replyRecord, type JournaledMessage, type JournaledReply } from '../../src/shared/message-store/records';
import { enrolledState, ENROLLED, scratch } from './store-rig';

// A notice reading that throws, as one that met a text it cannot read would
const noticeFault = vi.hoisted(() => ({ throws: false }));
vi.mock('@shared/message-store/notice', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/shared/message-store/notice')>();
  return {
    ...real,
    messageNotice: (text: string) => {
      if (noticeFault.throws) throw new RangeError('Maximum call stack size exceeded');
      return real.messageNotice(text);
    },
  };
});

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

const T0 = Date.parse('2026-12-06T10:00:00.000Z');
const DAY = 86_400_000;
const PROJECT = '7a1d2c3b-2222-4222-8222-222222222222';
const OTHER_PROJECT = '9c3e4d5f-3333-4333-8333-333333333333';
const SESSION = '5e0c1f2a-1111-4111-8111-111111111111';
const SECOND = '6f1d2e3b-4444-4444-8444-444444444444';
const writer = (session: string) => `mini/${session}`;
const ASK = 'Tests pass. ***Can I push to main?*** The diff is small.';
const NEWS = { news: true, private: false };

function host(seq: number, over: Partial<Record<string, unknown>> = {}, session: unknown = SESSION, project = PROJECT): HostMessage {
  const event: Record<string, unknown> = { kind: 'message', writer: writer(typeof session === 'string' ? session : SESSION), seq, text: `Message ${seq}.`, from: 'release-train', ts: new Date(T0 - 60_000).toISOString(), src: `toolu_${seq}`, ...over };
  return { project, session, event };
}

async function world() {
  const dir = join(scratch(cleanups, 'maws-message-journal-'), 'endpoint');
  await enrolledState(dir, ENROLLED);
  const logs: string[] = [];
  const state = EndpointState.open(dir, { log: (line) => void logs.push(line) });
  const journalDir = state.messageJournalDir(state.storeOf()!);
  // `syncs`: fsyncs to fail, counted down. `whole` and `remove`: the next whole write or removal fails before it touches
  // anything, or after its rename or unlink is done (its directory's fsync failing)
  const faults = { syncs: 0, whole: null as 'before' | 'after' | null, remove: null as 'before' | 'after' | null };
  const failing = (fault: 'whole' | 'remove', run: () => void) => {
    const when = faults[fault];
    faults[fault] = null;
    if (when === 'before') throw Object.assign(new Error('the disk is full'), { code: 'ENOSPC' });
    run();
    if (when === 'after') throw Object.assign(new Error('the disk failed'), { code: 'EIO' });
  };
  // `dirFaults.syncs`: directory fsyncs to fail, counted down; `dirSynced`: each directory fsynced, in order
  const dirFaults = { syncs: 0 };
  const dirSynced: string[] = [];
  const open = () =>
    new MessageJournal({
      dir: journalDir,
      log: (line) => void logs.push(line),
      files: {
        syncDirectory: (path) => {
          if (dirFaults.syncs > 0) {
            dirFaults.syncs--;
            throw Object.assign(new Error('the disk failed'), { code: 'EIO' });
          }
          dirSynced.push(path);
          syncDirectory(path);
        },
        sync: (path) => {
          if (faults.syncs > 0) {
            faults.syncs--;
            throw Object.assign(new Error('the disk failed'), { code: 'EIO' });
          }
          syncFile(path);
        },
        writeAtomic: (into, name, text) => failing('whole', () => writeAtomic(into, name, text)),
        removeFile: (into, name) => failing('remove', () => removeFile(into, name)),
      },
    });
  return { dir, state, journalDir, logs, faults, dirFaults, dirSynced, open, journal: open() };
}

const MEMBER = '0a1b2c3d4e5f60718293a4b5c6d7e8f9' as MemberId;
const OTHER_MEMBER = '9f8e7d6c5b4a39281706f5e4d3c2b1a0' as MemberId;
/** A reply the door applied to SESSION, by MEMBER unless `over` says otherwise, pressed at T0. */
const reply = (key: string, over: Partial<ReplyTaken> = {}): ReplyTaken => ({ project: PROJECT, session: SESSION, writer: writer(SESSION), member: MEMBER, key, at: new Date(T0).toISOString(), text: 'Yes, push it.', ...over });
/** Each reply stream as `[project, writer, [key, seq]...]`. */
const replies = (journal: MessageJournal) => journal.replyStreams().map((s) => [s.project, s.writer, s.replies.map((r) => [r.key, r.seq])]);

const seqs = (journal: MessageJournal) => journal.streams().map((s) => [s.project, s.writer, s.messages.map((m) => m.seq)]);

describe('taking a message', () => {
  it('journals it by stream, in rising number, its body as MS4 reads it', async () => {
    const w = await world();
    expect(w.journal.readable()).toBe(true);
    expect(fs.existsSync(w.journalDir)).toBe(false);
    expect(w.journal.take(host(5), NEWS, T0)).toBe(true);
    expect(w.journal.take(host(3), NEWS, T0)).toBe(true);
    expect(w.journal.take(host(1, {}, SECOND), NEWS, T0)).toBe(true);
    expect(w.journal.take(host(2, {}, SESSION, OTHER_PROJECT), NEWS, T0)).toBe(true);
    expect(seqs(w.journal)).toEqual([
      [PROJECT, writer(SESSION), [3, 5]],
      [PROJECT, writer(SECOND), [1]],
      [OTHER_PROJECT, writer(SESSION), [2]],
    ]);
    const stream = w.journal.streams().find((s) => s.project === PROJECT && s.writer === writer(SESSION))!;
    expect(stream.session).toBe(SESSION);
    expect(stream.messages[0]).toEqual<JournaledMessage>({
      project: PROJECT,
      writer: writer(SESSION),
      seq: 3,
      session: SESSION,
      from: 'release-train',
      text: 'Message 3.',
      at: new Date(T0 - 60_000).toISOString(),
      src: 'toolu_3',
      journaled: new Date(T0).toISOString(),
      notice: null,
    });
    expect((fs.statSync(w.journalDir).mode & 0o777).toString(8)).toBe('700');
    expect((fs.statSync(join(w.journalDir, journalFileName(PROJECT))).mode & 0o777).toString(8)).toBe('600');
  });

  it("takes a time ahead of the machine's clock, or none that reads, as the moment it is journaled", async () => {
    const w = await world();
    w.journal.take(host(1, { ts: new Date(T0 + 60_000).toISOString() }), NEWS, T0);
    w.journal.take(host(2, { ts: 'yesterday-ish' }), NEWS, T0);
    w.journal.take(host(3, { ts: undefined, from: 7, src: { id: 1 } }), NEWS, T0);
    const [one, two, three] = w.journal.streams()[0]!.messages;
    expect([one!.at, two!.at, three!.at]).toEqual([new Date(T0).toISOString(), new Date(T0).toISOString(), new Date(T0).toISOString()]);
    expect([three!.from, three!.src]).toEqual(['', null]);
  });

  it('cuts a `from` before its 64th unit where that is half a surrogate pair', async () => {
    const w = await world();
    w.journal.take(host(1, { from: `${'a'.repeat(63)}😀b`, text: ASK }), NEWS, T0);
    const [message] = w.journal.streams()[0]!.messages;
    expect(message!.from).toBe('a'.repeat(63));
    expect(message!.notice).toEqual({ line: 'Can I push to main?', alias: 'a'.repeat(63) });
  });

  it.each<[string, HostMessage]>([
    ['a session that is not its writer’s', host(1, { writer: writer(SECOND) })],
    ['a seq of 0', host(0)],
    ['a seq that is no integer', host(1.5)],
    ['a session of 129 characters', host(1, {}, 's'.repeat(129))],
    ['an empty text', host(1, { text: '' })],
    ['a text that is no string', host(1, { text: ['a'] })],
    ['an id past the bound', host(10, {}, 's'.repeat(128), 'p'.repeat(64))],
    ['a project that is no store name', host(1, {}, SESSION, 'a project')],
    ['an event of another kind', host(1, { kind: 'question' })],
    ['a text with a lone surrogate', host(1, { text: 'half \ud83d a pair' })],
    ['a from with a lone surrogate', host(1, { from: 'alias\udc00' })],
    ['a src with a lone surrogate', host(1, { src: '\ud800toolu' })],
  ])('passes by %s, says so once, and takes a valid message beside it', async (_name, bad) => {
    const w = await world();
    const mark = w.journal.mark();
    expect(w.journal.take(bad, NEWS, T0)).toBe(false);
    expect(w.journal.take(bad, NEWS, T0)).toBe(false);
    expect(w.journal.mark()).toBe(mark);
    expect(w.logs.filter((line) => line.includes('passes by'))).toHaveLength(1);
    expect(w.journal.take(host(2), NEWS, T0)).toBe(true);
    expect(seqs(w.journal)).toEqual([[PROJECT, writer(SESSION), [2]]]);
  });

  it('does not keep a message whose thirty days have passed when it arrives', async () => {
    const w = await world();
    expect(w.journal.take(host(1, { ts: new Date(T0 - MESSAGE_KEPT_MS).toISOString() }), NEWS, T0)).toBe(false);
    expect(w.journal.take(host(2, { ts: new Date(T0 - MESSAGE_KEPT_MS + 1).toISOString() }), NEWS, T0)).toBe(true);
    expect(seqs(w.journal)).toEqual([[PROJECT, writer(SESSION), [2]]]);
  });
});

describe('what is logged', () => {
  it('names a stream only once its names are the store’s, and says another once under a key of its own', async () => {
    const w = await world();
    const bad = (project: string) => host(1, {}, SESSION, project);
    w.journal.take(bad('evil\nproject: INJECTED'), NEWS, T0);
    w.journal.take(bad('evil\nproject: INJECTED'), NEWS, T0);
    w.journal.take(bad('other\rINJECTED'), NEWS, T0);
    w.journal.take(host(1, { writer: 'mini/x\nINJECTED' }), NEWS, T0);
    const passed = w.logs.filter((line) => line.includes('passes by'));
    expect(passed).toHaveLength(3);
    for (const line of passed) {
      expect(line).toContain('a stream that is no store name');
      expect(line).not.toMatch(/INJECTED|[\n\r]/);
    }
  });

  it('names no entry it found in a directory it cannot read', async () => {
    const w = await world();
    w.journal.take(host(1), NEWS, T0);
    fs.writeFileSync(join(w.journalDir, 'notes\nINJECTED.txt'), 'x', { mode: 0o600 });
    expect(w.open().readable()).toBe(false);
    const line = w.logs.find((l) => l.includes('cannot be read'))!;
    expect(line).toContain('(an entry that is no journal file)');
    expect(line).not.toMatch(/INJECTED|[\n\r]/);
  });
});

describe('a message never changes', () => {
  it('the same event again changes nothing, and another event at a held number is passed by and said once', async () => {
    const w = await world();
    const changes: number[] = [];
    w.journal.onChange(() => changes.push(1));
    expect(w.journal.take(host(4, { text: ASK }), NEWS, T0)).toBe(true);
    const mark = w.journal.mark();
    expect(w.journal.take(host(4, { text: ASK }), NEWS, T0 + 1000)).toBe(false);
    expect(w.logs.some((line) => line.includes('another message'))).toBe(false);
    expect(w.journal.take(host(4, { text: 'Rewritten.' }), NEWS, T0)).toBe(false);
    expect(w.journal.take(host(4, { text: 'Rewritten again.' }), NEWS, T0)).toBe(false);
    expect(w.logs.filter((line) => line.includes('another message'))).toHaveLength(1);
    expect(w.journal.mark()).toBe(mark);
    expect(changes).toHaveLength(1);
    expect(w.journal.streams()[0]!.messages[0]!.text).toBe(ASK);
  });
});

describe('the notice, decided once', () => {
  it('is kept where the message is news, public and bold-italic, with its alias, and read back the same', async () => {
    const w = await world();
    w.journal.take(host(1, { text: ASK }), NEWS, T0);
    w.journal.take(host(2, { text: ASK, from: '' }), NEWS, T0);
    w.journal.take(host(3, { text: 'No ask here, **bold** only.' }), NEWS, T0);
    const notices = () => w.journal.streams()[0]!.messages.map((m) => m.notice);
    expect(notices()).toEqual([{ line: 'Can I push to main?', alias: 'release-train' }, { line: 'Can I push to main?' }, null]);
    expect(w.open().streams()[0]!.messages.map((m) => m.notice)).toEqual(notices());
  });

  it('is none for a message taken as not news, or under a private session, and stays none after a restart', async () => {
    const w = await world();
    w.journal.take(host(1, { text: ASK }), { news: false, private: false }, T0);
    w.journal.take(host(2, { text: ASK }), { news: true, private: true }, T0);
    expect(w.journal.streams()[0]!.messages.map((m) => m.notice)).toEqual([null, null]);
    w.journal.take(host(2, { text: ASK }), NEWS, T0);
    expect(w.open().streams()[0]!.messages.map((m) => m.notice)).toEqual([null, null]);
  });
});

describe('the mark', () => {
  it('is the same for the same content, and read back the same after the process ended', async () => {
    const w = await world();
    const empty = w.journal.mark();
    expect(empty).toMatch(/^[0-9a-f]{64}$/);
    w.journal.take(host(2), NEWS, T0);
    w.journal.take(host(1), NEWS, T0);
    const mark = w.journal.mark();
    expect(mark).not.toBe(empty);
    expect(w.open().mark()).toBe(mark);
    const other = await world();
    other.journal.take(host(1, { text: 'Other words, same number.' }), NEWS, T0 + DAY);
    other.journal.take(host(2), NEWS, T0);
    expect(other.journal.mark()).toBe(mark);
  });

  it('does not count a message appended and not yet synced, and leaves nothing of it for a reopen to count', async () => {
    const w = await world();
    w.journal.take(host(1), NEWS, T0);
    const mark = w.journal.mark();
    const changes: number[] = [];
    w.journal.onChange(() => changes.push(1));
    w.faults.syncs = 1;
    expect(w.journal.take(host(2, { text: ASK }), NEWS, T0)).toBe(false);
    expect(w.journal.mark()).toBe(mark);
    expect(changes).toEqual([]);
    expect(w.logs.some((line) => line.includes('could not be written (EIO)'))).toBe(true);
    // another append syncs the file: the failed line is not in it
    expect(w.journal.take(host(3), NEWS, T0)).toBe(true);
    expect(w.open().mark()).toBe(w.journal.mark());
    expect(seqs(w.open())).toEqual([[PROJECT, writer(SESSION), [1, 3]]]);
    // sminos's resend brings it again, by then not news: taken once, with no notice, the same in memory and on disk
    expect(w.journal.take(host(2, { text: ASK }), { news: false, private: false }, T0)).toBe(true);
    const live = w.journal.streams()[0]!.messages;
    const reopened = w.open().streams()[0]!.messages;
    expect(reopened).toEqual(live);
    expect(live.map((m) => m.notice)).toEqual([null, null, null]);
    expect(w.open().mark()).toBe(w.journal.mark());
  });

  it('finishes, at the next take, the directory fsyncs a first creation left owed', async () => {
    const w = await world();
    const messages = join(w.dir, 'messages');
    w.dirFaults.syncs = 1;
    expect(w.journal.take(host(1), NEWS, T0)).toBe(false);
    expect(fs.existsSync(w.journalDir)).toBe(true); // made, its entry not yet known to be on disk
    expect(w.journal.mark()).toBe(w.open().mark());
    w.dirSynced.length = 0;
    expect(w.journal.take(host(1), NEWS, T0)).toBe(true);
    expect(w.dirSynced).toEqual(expect.arrayContaining([w.dir, messages, w.journalDir]));
    expect(seqs(w.journal)).toEqual([[PROJECT, writer(SESSION), [1]]]);
  });

  it("finishes, at the next take, the directory fsync a new project's file left owed", async () => {
    const w = await world();
    w.journal.take(host(1), NEWS, T0);
    const mark = w.journal.mark();
    w.dirFaults.syncs = 1; // the new file is made; the fsync of its directory fails
    expect(w.journal.take(host(1, {}, SESSION, OTHER_PROJECT), NEWS, T0)).toBe(false);
    expect(fs.existsSync(join(w.journalDir, journalFileName(OTHER_PROJECT)))).toBe(true);
    expect(w.journal.mark()).toBe(mark);
    w.dirSynced.length = 0;
    expect(w.journal.take(host(1, {}, SESSION, OTHER_PROJECT), NEWS, T0)).toBe(true);
    expect(w.dirSynced).toContain(w.journalDir);
    expect(w.open().mark()).toBe(w.journal.mark());
  });

  it('reads the files again where a failed append cannot be cut back, and gives a mark only once they agree with memory', async () => {
    const w = await world();
    w.journal.take(host(1), NEWS, T0);
    const mark = w.journal.mark();
    w.faults.syncs = 3; // the append's fsync, the cut's, and the next read's
    expect(w.journal.take(host(2), NEWS, T0)).toBe(false);
    expect(w.logs.some((line) => line.includes('could not cut back a failed write (EIO)'))).toBe(true);
    expect(w.journal.mark()).toBeNull();
    expect(w.journal.readable()).toBe(true);
    expect(w.journal.mark()).toBe(mark);
    expect(w.open().mark()).toBe(mark);
  });

  it('reads the files again where a whole write fails after its rename, so memory is what they hold', async () => {
    const w = await world();
    w.journal.take(host(1), NEWS, T0);
    const line = (seq: number): JournaledMessage => ({
      project: PROJECT,
      writer: writer(SESSION),
      seq,
      session: SESSION,
      from: '',
      text: `Message ${seq}.`,
      at: new Date(T0 - DAY + seq * 1000).toISOString(),
      src: null,
      journaled: new Date(T0).toISOString(),
      notice: null,
    });
    fs.writeFileSync(join(w.journalDir, journalFileName(PROJECT)), Array.from({ length: MESSAGE_KEPT_MAX }, (_, i) => `${JSON.stringify({ v: 1, ...line(i + 1) })}\n`).join(''), { mode: 0o600 });
    const journal = w.open();
    w.faults.whole = 'after';
    expect(journal.take(host(9001), NEWS, T0)).toBe(false);
    expect(journal.mark()).toBe(w.open().mark());
    expect(journal.streams()[0]!.messages.at(-1)!.seq).toBe(9001);
  });

  it('keeps a message whose text cannot be read for its notice, with none', async () => {
    const w = await world();
    noticeFault.throws = true;
    try {
      expect(w.journal.take(host(1, { text: ASK }), NEWS, T0)).toBe(true);
    } finally {
      noticeFault.throws = false;
    }
    expect(w.journal.streams()[0]!.messages[0]!.notice).toBeNull();
    expect(w.logs.filter((line) => line.includes('could not read a text for its notice (error)'))).toHaveLength(1);
    expect(w.journal.take(host(2, { text: ASK }), NEWS, T0)).toBe(true);
    expect(w.journal.streams()[0]!.messages[1]!.notice).toEqual({ line: 'Can I push to main?', alias: 'release-train' });
  });
});

describe('the bounds', () => {
  it('drops what is past its thirty days, moving the mark and telling only where it dropped something', async () => {
    const w = await world();
    w.journal.take(host(1, { ts: new Date(T0 - 10 * DAY).toISOString() }), NEWS, T0);
    w.journal.take(host(2, { ts: new Date(T0 - DAY).toISOString() }), NEWS, T0);
    const changes: number[] = [];
    w.journal.onChange(() => changes.push(1));
    const mark = w.journal.mark();
    w.journal.prune(T0 + 19 * DAY);
    expect(w.journal.mark()).toBe(mark);
    expect(changes).toEqual([]);
    w.journal.prune(T0 + 20 * DAY);
    expect(w.journal.mark()).not.toBe(mark);
    expect(changes).toEqual([1]);
    expect(seqs(w.journal)).toEqual([[PROJECT, writer(SESSION), [2]]]);
    expect(seqs(w.open())).toEqual([[PROJECT, writer(SESSION), [2]]]);
    w.journal.prune(T0 + 29 * DAY);
    expect(w.journal.streams()).toEqual([]);
    expect(fs.existsSync(join(w.journalDir, journalFileName(PROJECT)))).toBe(false);
    expect(w.open().streams()).toEqual([]);
  });

  it(`keeps at most ${MESSAGE_KEPT_MAX} a project, the oldest dropped, and moves the mark only where it drops one`, async () => {
    const w = await world();
    w.journal.take(host(1), NEWS, T0); // makes the directory
    const line = (seq: number): JournaledMessage => ({
      project: PROJECT,
      writer: writer(SESSION),
      seq,
      session: SESSION,
      from: '',
      text: `Message ${seq}.`,
      at: new Date(T0 - DAY + seq * 1000).toISOString(),
      src: null,
      journaled: new Date(T0).toISOString(),
      notice: null,
    });
    const seeded = Array.from({ length: MESSAGE_KEPT_MAX }, (_, i) => `${JSON.stringify({ v: 1, ...line(i + 1) })}\n`).join('');
    fs.writeFileSync(join(w.journalDir, journalFileName(PROJECT)), seeded, { mode: 0o600 });
    const journal = w.open();
    journal.take(host(1, {}, SESSION, OTHER_PROJECT), NEWS, T0); // another project's bound is its own
    const mark = journal.mark();
    // older than every message held: not kept
    expect(journal.take(host(9000, { ts: new Date(T0 - 2 * DAY).toISOString() }), NEWS, T0)).toBe(false);
    expect(journal.mark()).toBe(mark);
    // newer: kept, and the oldest goes
    expect(journal.take(host(9001), NEWS, T0)).toBe(true);
    expect(journal.mark()).not.toBe(mark);
    const held = journal.streams().find((s) => s.writer === writer(SESSION))!.messages.map((m) => m.seq);
    expect(held).toHaveLength(MESSAGE_KEPT_MAX);
    expect(held[0]).toBe(2);
    expect(held.at(-1)).toBe(9001);
    expect(w.open().mark()).toBe(journal.mark());
  });
});

describe('a drop that fails', () => {
  it.each<['whole' | 'remove', 'before' | 'after']>([
    ['whole', 'before'],
    ['whole', 'after'],
    ['remove', 'before'],
    ['remove', 'after'],
  ])('a %s that fails %s it touches the file gives no mark until the drop is made', async (fault, when) => {
    const w = await world();
    w.journal.take(host(1, { ts: new Date(T0 - 10 * DAY).toISOString() }), NEWS, T0);
    if (fault === 'whole') w.journal.take(host(2, { ts: new Date(T0 - DAY).toISOString() }), NEWS, T0);
    w.faults[fault] = when;
    w.journal.prune(T0 + 20 * DAY);
    expect(w.logs.some((line) => /could not drop what lapsed \((ENOSPC|EIO)\)/.test(line))).toBe(true);
    // the failed drop's own ask gave no mark; the next ask makes the drop, and the mark it gives is the files'
    const expected = fault === 'whole' ? [[PROJECT, writer(SESSION), [2]]] : [];
    expect(w.journal.mark()).not.toBeNull();
    expect(seqs(w.journal)).toEqual(expected);
    expect(w.open().mark()).toBe(w.journal.mark());
  });

  it('gives no mark, takes nothing and lists nothing while the drop keeps failing', async () => {
    const w = await world();
    w.journal.take(host(1, { ts: new Date(T0 - 10 * DAY).toISOString() }), NEWS, T0);
    w.journal.take(host(2, { ts: new Date(T0 - DAY).toISOString() }), NEWS, T0);
    let failures = 4;
    const journal = new MessageJournal({
      dir: w.journalDir,
      log: () => {},
      files: {
        writeAtomic: (into, name, text) => {
          if (failures-- > 0) throw Object.assign(new Error('the disk is full'), { code: 'ENOSPC' });
          writeAtomic(into, name, text);
        },
      },
    });
    journal.prune(T0 + 20 * DAY);
    expect(journal.mark()).toBeNull();
    expect(journal.readable()).toBe(false);
    expect(journal.streams()).toEqual([]);
    expect(journal.take(host(3), NEWS, T0 + 20 * DAY)).toBe(false);
    expect(journal.readable()).toBe(true); // the fifth try
    expect(seqs(journal)).toEqual([[PROJECT, writer(SESSION), [2]]]);
  });

  it('says what memory holds with nothing read, dropped or tried (`held`): none while a drop is owed, and the earliest lapse', async () => {
    const w = await world();
    w.journal.take(host(1, { ts: new Date(T0 - 10 * DAY).toISOString() }), NEWS, T0);
    w.journal.take(host(2, { ts: new Date(T0 - DAY).toISOString() }), NEWS, T0);
    expect(w.journal.held()).toEqual({ mark: w.journal.mark(), nextLapse: T0 - 10 * DAY + MESSAGE_KEPT_MS });
    const failing = { on: true };
    const journal = new MessageJournal({
      dir: w.journalDir,
      log: () => {},
      files: {
        writeAtomic: (into, name, text) => {
          if (failing.on) throw Object.assign(new Error('the disk is full'), { code: 'ENOSPC' });
          writeAtomic(into, name, text);
        },
      },
    });
    const before = journal.held();
    journal.prune(T0 + 20 * DAY); // the drop fails: owed
    failing.on = false;
    expect(journal.held()).toBeNull(); // and is not tried by `held`
    expect(seqs(journal)).toEqual([]);
    expect(journal.readable()).toBe(true); // tried here, and made
    expect(journal.held()).toEqual({ mark: journal.mark(), nextLapse: T0 - DAY + MESSAGE_KEPT_MS });
    expect(journal.held()!.mark).not.toBe(before!.mark);
  });
});

describe('a reply kept (MS17)', () => {
  it('keeps one entry a press key on the session’s stream for its replier, numbered by its recorded time, its record MS17’s', async () => {
    const w = await world();
    const stream = streamWriter(writer(SESSION), [MEMBER]);
    expect(w.journal.takeReply(reply('reply-key-1'), T0)).toBe(true);
    expect(w.journal.takeReply(reply('reply-key-2', { text: 'Then tag it.' }), T0 + 1)).toBe(true);
    expect(w.journal.takeReply(reply('reply-key-3', { member: OTHER_MEMBER }), T0 + 2)).toBe(true);
    expect(replies(w.journal)).toEqual(
      [
        [PROJECT, stream, [['reply-key-1', T0], ['reply-key-2', T0 + 1]]],
        [PROJECT, streamWriter(writer(SESSION), [OTHER_MEMBER]), [['reply-key-3', T0]]],
      ].sort((a, b) => ((a[1] as string) < (b[1] as string) ? -1 : 1)),
    );
    // a reply is no message: the message streams name none
    expect(w.journal.streams()).toEqual([]);
    const kept = w.journal.replyStreams().find((s) => s.writer === stream)!;
    expect(kept.session).toBe(SESSION);
    expect(kept.member).toBe(MEMBER);
    expect(kept.replies[0]).toEqual<JournaledReply>({ project: PROJECT, writer: stream, seq: T0, session: SESSION, member: MEMBER, key: 'reply-key-1', at: new Date(T0).toISOString(), text: 'Yes, push it.', journaled: new Date(T0).toISOString() });
    const record = replyRecord(kept.replies[0]!);
    expect(isStoreRecord(record)).toBe(true);
    expect(ReplyBodySchema.safeParse(record.body).success).toBe(true);
    expect(record.envelope).toEqual({
      v: 1,
      kind: 'message',
      id: `${PROJECT}/${stream}/${T0}`,
      stream: { project: PROJECT, writer: stream, seq: T0 },
      whose: { of: 'session', session: SESSION, project: PROJECT, owners: [MEMBER] },
      lapses: new Date(T0 + MESSAGE_KEPT_MS).toISOString(),
      bytes: [],
    });
    expect(record.body).toEqual({ v: 1, project: PROJECT, session: SESSION, reply: { key: 'reply-key-1', at: new Date(T0).toISOString(), text: 'Yes, push it.' } });
  });

  it('changes nothing for the same key again, before a restart or after it, and numbers a key of the same millisecond above what it keeps', async () => {
    const w = await world();
    expect(w.journal.takeReply(reply('reply-key-1'), T0)).toBe(true);
    const mark = w.journal.mark();
    const changes: number[] = [];
    w.journal.onChange(() => changes.push(1));
    expect(w.journal.takeReply(reply('reply-key-1', { text: 'Another text.' }), T0 + 5)).toBe(true);
    expect(w.journal.mark()).toBe(mark);
    expect(changes).toEqual([]);
    const reopened = w.open();
    expect(reopened.mark()).toBe(mark);
    expect(reopened.takeReply(reply('reply-key-1'), T0 + 10)).toBe(true);
    expect(reopened.mark()).toBe(mark);
    expect(reopened.takeReply(reply('reply-key-2'), T0 + 10)).toBe(true);
    expect(replies(reopened)).toEqual([[PROJECT, streamWriter(writer(SESSION), [MEMBER]), [['reply-key-1', T0], ['reply-key-2', T0 + 1]]]]);
    expect(reopened.replyStreams()[0]!.replies[0]!.text).toBe('Yes, push it.');
    expect(fs.readFileSync(join(w.journalDir, journalFileName(PROJECT)), 'utf8').trim().split('\n')).toHaveLength(2);
  });

  it('holds a reply’s strings to MS4 and the set’s bound, counted in code points', async () => {
    const w = await world();
    expect(w.journal.takeReply(reply('reply-key-1', { text: 'Half \uD800 a pair.' }), T0)).toBe(false);
    expect(w.journal.takeReply(reply('reply-key-2', { text: 'x'.repeat(20_001) }), T0)).toBe(false);
    expect(w.journal.takeReply(reply('reply-key-3', { member: 'not-a-member' as MemberId }), T0)).toBe(false);
    expect(w.journal.takeReply(reply('reply-key-4', { writer: writer(SECOND) }), T0)).toBe(false);
    expect(w.journal.takeReply(reply('short', {}), T0)).toBe(false);
    expect(w.journal.replyStreams()).toEqual([]);
    expect(w.journal.takeReply(reply('reply-key-5', { text: '\u{1F680}'.repeat(20_000) }), T0)).toBe(true);
    expect(w.logs.join('\n')).not.toContain('\uD800');
  });

  it('keeps a message and a reply apart: no message on a stream for an audience, and each line held to its own shape', async () => {
    const w = await world();
    expect(w.journal.take(host(1, { writer: streamWriter(writer(SESSION), [MEMBER]) }), NEWS, T0)).toBe(false);
    expect(w.journal.takeReply(reply('reply-key-1'), T0)).toBe(true);
    expect(w.journal.take(host(1), NEWS, T0)).toBe(true);
    expect(w.open().readable()).toBe(true);
    const path = join(w.journalDir, journalFileName(PROJECT));
    const line = JSON.parse(fs.readFileSync(path, 'utf8').split('\n')[0]!) as Record<string, unknown>;
    fs.appendFileSync(path, `${JSON.stringify({ ...line, key: 'reply-key-2', seq: 2, from: 'release-train' })}\n`);
    expect(w.open().readable()).toBe(false);
  });

  it('drops no reply by the project’s bound, which counts messages alone, so no number a reply holds is given again', async () => {
    const w = await world();
    const stream = streamWriter(writer(SESSION), [MEMBER]);
    const at = (ms: number) => new Date(ms).toISOString();
    // a reply recorded at T0 journaled first, and one recorded earlier, at T0 - 2, journaled on a retry: above it
    expect(w.journal.takeReply(reply('reply-key-1', { at: at(T0) }), T0)).toBe(true);
    expect(w.journal.takeReply(reply('reply-key-2', { at: at(T0 - 2) }), T0 + 1)).toBe(true);
    expect(replies(w.journal)).toEqual([[PROJECT, stream, [['reply-key-1', T0], ['reply-key-2', T0 + 1]]]]);
    // the project fills to its bound with another session's messages, newer than both replies
    const line = (seq: number) => JSON.stringify({ v: 1, project: PROJECT, writer: writer(SECOND), seq, session: SECOND, from: '', text: `Message ${seq}.`, at: at(T0 + 10), src: null, journaled: at(T0 + 10), notice: null });
    fs.appendFileSync(join(w.journalDir, journalFileName(PROJECT)), Array.from({ length: MESSAGE_KEPT_MAX - 1 }, (_, i) => `${line(i + 1)}\n`).join(''));
    const journal = w.open();
    expect(journal.take(host(MESSAGE_KEPT_MAX, { ts: at(T0 + 10) }, SECOND), NEWS, T0 + 11)).toBe(true);
    // past it, the oldest message goes, and neither reply
    expect(journal.take(host(MESSAGE_KEPT_MAX + 1, { ts: at(T0 + 11) }, SECOND), NEWS, T0 + 12)).toBe(true);
    expect(seqs(journal)[0]![2]).toHaveLength(MESSAGE_KEPT_MAX);
    expect(replies(journal)).toEqual([[PROJECT, stream, [['reply-key-1', T0], ['reply-key-2', T0 + 1]]]]);
    // a full project still takes a reply, recorded between the two, and numbers it above both
    expect(journal.takeReply(reply('reply-key-3', { at: at(T0 - 1) }), T0 + 13)).toBe(true);
    expect(replies(journal)).toEqual([[PROJECT, stream, [['reply-key-1', T0], ['reply-key-2', T0 + 1], ['reply-key-3', T0 + 2]]]]);
    expect(seqs(journal)[0]![2]).toHaveLength(MESSAGE_KEPT_MAX);
    expect(replies(w.open())).toEqual(replies(journal));
  });

  it('drops replies by their thirty days alone, earliest-recorded first, and a later press numbers above every number the stream held', async () => {
    const w = await world();
    const stream = streamWriter(writer(SESSION), [MEMBER]);
    const at = (ms: number) => new Date(ms).toISOString();
    w.journal.takeReply(reply('reply-key-1', { at: at(T0) }), T0);
    w.journal.takeReply(reply('reply-key-2', { at: at(T0 - 2) }), T0 + 1); // numbered T0 + 1, recorded earliest
    w.journal.prune(T0 - 2 + MESSAGE_KEPT_MS);
    expect(replies(w.journal)).toEqual([[PROJECT, stream, [['reply-key-1', T0]]]]);
    w.journal.prune(T0 + MESSAGE_KEPT_MS);
    expect(w.journal.replyStreams()).toEqual([]);
    const later = T0 + 1 + MESSAGE_KEPT_MS;
    expect(w.journal.takeReply(reply('reply-key-3', { at: at(later) }), later)).toBe(true);
    expect(replies(w.journal)).toEqual([[PROJECT, stream, [['reply-key-3', later]]]]);
  });

  it('numbers a delayed retry after a partial lapse above the stream’s high-water, kept across a restart and never in the mark', async () => {
    const w = await world();
    const stream = streamWriter(writer(SESSION), [MEMBER]);
    const at = (ms: number) => new Date(ms).toISOString();
    const t = T0;
    w.journal.takeReply(reply('reply-key-1', { at: at(t) }), t);
    w.journal.takeReply(reply('reply-key-2', { at: at(t - 20 * DAY) }), t + 1); // a retry: numbered t + 1, lapses first
    const before = w.journal.mark();
    w.journal.prune(t - 20 * DAY + MESSAGE_KEPT_MS);
    expect(replies(w.journal)).toEqual([[PROJECT, stream, [['reply-key-1', t]]]]);
    // the marker is the file's, its own closed shape
    const file = join(w.journalDir, journalFileName(PROJECT));
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.filter((l) => 'high' in l)).toEqual([{ v: 1, project: PROJECT, writer: stream, high: t + 1 }]);
    // the mark digests what is sent: the dropped reply moved it, the marker adds nothing
    const mark = w.journal.mark();
    expect(mark).not.toBe(before);
    const reopened = w.open();
    expect(reopened.mark()).toBe(mark);
    expect(reopened.replyStreams()).toEqual(w.journal.replyStreams());
    // a press recorded ten days before the first, retried now, after a restart: above the high-water, not at t + 1
    const retry = t - 20 * DAY + MESSAGE_KEPT_MS + 1;
    expect(reopened.takeReply(reply('reply-key-3', { at: at(t - 10 * DAY) }), retry)).toBe(true);
    expect(replies(reopened)).toEqual([[PROJECT, stream, [['reply-key-1', t], ['reply-key-3', t + 2]]]]);
  });

  it('drops a high-water only once its stream has held no reply until thirty-one days past its number', async () => {
    const w = await world();
    const stream = streamWriter(writer(SESSION), [MEMBER]);
    const at = (ms: number) => new Date(ms).toISOString();
    const file = join(w.journalDir, journalFileName(PROJECT));
    const markers = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter((l) => l.includes('"high"')) : []);
    w.journal.takeReply(reply('reply-key-1', { at: at(T0) }), T0);
    w.journal.takeReply(reply('reply-key-2', { at: at(T0) }), T0); // numbered T0 + 1
    w.journal.prune(T0 + MESSAGE_KEPT_MS); // both lapse: the stream holds none, its high-water T0 + 1
    expect(w.journal.replyStreams()).toEqual([]);
    expect(markers()).toEqual([JSON.stringify({ v: 1, project: PROJECT, writer: stream, high: T0 + 1 })]);
    // a message of the project lapsing between the thirtieth day and the thirty-first rewrites the file: the marker stays
    expect(w.journal.take(host(1, { ts: at(T0 + DAY / 2) }), NEWS, T0 + MESSAGE_KEPT_MS)).toBe(true);
    w.journal.prune(T0 + DAY / 2 + MESSAGE_KEPT_MS);
    expect(w.journal.streams()).toEqual([]);
    expect(markers()).toHaveLength(1);
    const mark = w.journal.mark();
    w.journal.prune(T0 + 1 + HIGH_KEPT_MS - 1);
    expect(markers()).toHaveLength(1);
    expect(w.open().replyStreams()).toEqual([]); // read back, the marker alone
    w.journal.prune(T0 + 1 + HIGH_KEPT_MS);
    expect(markers()).toEqual([]);
    expect(fs.existsSync(file)).toBe(false);
    expect(w.journal.mark()).toBe(mark);
    // every press still live by then was recorded after it, and numbers above it by its time alone
    const later = T0 + 1 + HIGH_KEPT_MS;
    const journal = w.open();
    expect(journal.takeReply(reply('reply-key-4', { at: at(later - 29 * DAY) }), later)).toBe(true);
    expect(replies(journal)).toEqual([[PROJECT, stream, [['reply-key-4', later - 29 * DAY]]]]);
  });

  it('is unreadable where a marker line is out of shape', async () => {
    const w = await world();
    w.journal.takeReply(reply('reply-key-1'), T0);
    const file = join(w.journalDir, journalFileName(PROJECT));
    fs.appendFileSync(file, `${JSON.stringify({ v: 1, project: PROJECT, writer: streamWriter(writer(SESSION), [MEMBER]), high: T0 + 5, extra: 1 })}\n`);
    expect(w.open().readable()).toBe(false);
    fs.writeFileSync(file, `${JSON.stringify({ v: 1, project: PROJECT, writer: writer(SESSION), high: T0 })}\n`, { mode: 0o600 }); // a stream for no audience
    expect(w.open().readable()).toBe(false);
  });

  it('drops a reply thirty days after its press, and keeps none pressed that long ago', async () => {
    const w = await world();
    w.journal.takeReply(reply('reply-key-1'), T0);
    w.journal.prune(T0 + MESSAGE_KEPT_MS - 1);
    expect(replies(w.journal)).toHaveLength(1);
    w.journal.prune(T0 + MESSAGE_KEPT_MS);
    expect(w.journal.replyStreams()).toEqual([]);
    expect(w.open().replyStreams()).toEqual([]);
    expect(w.journal.takeReply(reply('reply-key-2'), T0 + MESSAGE_KEPT_MS)).toBe(false);
  });

  it('is emptied with the journal, as a kind that is off empties it, and a key is then new', async () => {
    const w = await world();
    w.journal.takeReply(reply('reply-key-1'), T0);
    w.state.removeMessages();
    const journal = w.open();
    expect(journal.replyStreams()).toEqual([]);
    expect(journal.takeReply(reply('reply-key-1'), T0)).toBe(true);
    expect(replies(journal)).toEqual([[PROJECT, streamWriter(writer(SESSION), [MEMBER]), [['reply-key-1', T0]]]]);
  });

  it('takes nothing from a journal that cannot be read', async () => {
    const w = await world();
    w.journal.take(host(1), NEWS, T0);
    fs.appendFileSync(join(w.journalDir, journalFileName(PROJECT)), `${JSON.stringify({ v: 1, project: PROJECT, seq: 2 })}\n`);
    expect(w.open().takeReply(reply('reply-key-1'), T0)).toBe(false);
  });
});

describe('a journal that cannot be read', () => {
  it('takes nothing and gives no mark where a line does not hold its shape, and leaves the file as it was', async () => {
    const w = await world();
    w.journal.take(host(1), NEWS, T0);
    const path = join(w.journalDir, journalFileName(PROJECT));
    fs.appendFileSync(path, `${JSON.stringify({ v: 1, project: PROJECT, seq: 2 })}\n`);
    const before = fs.readFileSync(path, 'utf8');
    const journal = w.open();
    expect(journal.readable()).toBe(false);
    expect(journal.mark()).toBeNull();
    expect(journal.take(host(3), NEWS, T0)).toBe(false);
    expect(journal.streams()).toEqual([]);
    journal.prune(T0 + 40 * DAY);
    expect(journal.readable()).toBe(false);
    expect(fs.readFileSync(path, 'utf8')).toBe(before);
    expect(w.logs.filter((line) => line.includes('cannot be read'))).toHaveLength(1);
  });

  it('is unreadable where a file there is not private, or is no journal file', async () => {
    const w = await world();
    w.journal.take(host(1), NEWS, T0);
    const path = join(w.journalDir, journalFileName(PROJECT));
    fs.chmodSync(path, 0o644);
    expect(w.open().readable()).toBe(false);
    fs.chmodSync(path, 0o600);
    expect(w.open().readable()).toBe(true);
    fs.writeFileSync(join(w.journalDir, 'notes.txt'), 'x', { mode: 0o600 });
    expect(w.open().readable()).toBe(false);
  });

  it('reads a torn last write as nothing, and is readable', async () => {
    const w = await world();
    w.journal.take(host(1), NEWS, T0);
    fs.appendFileSync(join(w.journalDir, journalFileName(PROJECT)), '{"v":1,"proj');
    const journal = w.open();
    expect(journal.readable()).toBe(true);
    expect(seqs(journal)).toEqual([[PROJECT, writer(SESSION), [1]]]);
    expect(journal.take(host(2), NEWS, T0)).toBe(true);
    expect(seqs(w.open())).toEqual([[PROJECT, writer(SESSION), [1, 2]]]);
  });

  it('is read again once the owner removed it, and is then a new, empty one', async () => {
    const w = await world();
    w.journal.take(host(1), NEWS, T0);
    fs.appendFileSync(join(w.journalDir, journalFileName(PROJECT)), 'not json\n');
    const journal = w.open();
    expect(journal.readable()).toBe(false);
    fs.rmSync(w.journalDir, { recursive: true });
    expect(journal.readable()).toBe(true);
    expect(journal.take(host(2), NEWS, T0)).toBe(true);
    expect(seqs(journal)).toEqual([[PROJECT, writer(SESSION), [2]]]);
  });
});

describe("the state layer's removal", () => {
  it('takes the files of a journal it made, and every enrollment’s', async () => {
    const w = await world();
    w.journal.take(host(1), NEWS, T0);
    const stray = join(w.dir, 'messages', 'f'.repeat(32));
    fs.mkdirSync(stray, { mode: 0o700 });
    w.state.removeMessages();
    expect(fs.existsSync(join(w.dir, 'messages'))).toBe(false);
    expect(w.logs.some((line) => line.includes('the message journal was removed'))).toBe(true);
  });

  it('makes no directory where there is none', async () => {
    const w = await world();
    w.state.removeMessages();
    expect(fs.existsSync(join(w.dir, 'messages'))).toBe(false);
    expect(fs.existsSync(w.journalDir)).toBe(false);
  });

  it('leaves a link alone, and what it points at', async () => {
    const w = await world();
    const elsewhere = join(w.dir, '..', 'elsewhere');
    fs.mkdirSync(elsewhere, { mode: 0o700 });
    fs.writeFileSync(join(elsewhere, 'kept.txt'), 'kept', { mode: 0o600 });
    fs.symlinkSync(elsewhere, join(w.dir, 'messages'));
    w.state.removeMessages();
    expect(fs.lstatSync(join(w.dir, 'messages')).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(join(elsewhere, 'kept.txt'), 'utf8')).toBe('kept');
    expect(w.logs.some((line) => line.includes('left as it is'))).toBe(true);
    // and a journal under it neither reads nor writes through it
    expect(w.open().readable()).toBe(false);
    expect(w.journal.take(host(1), NEWS, T0)).toBe(false);
    expect(fs.readdirSync(elsewhere)).toEqual(['kept.txt']);
  });

  it('removes a journal that cannot be read as it removes any other', async () => {
    const w = await world();
    w.journal.take(host(1), NEWS, T0);
    fs.appendFileSync(join(w.journalDir, journalFileName(PROJECT)), 'not json\n');
    w.state.removeMessages();
    expect(fs.existsSync(join(w.dir, 'messages'))).toBe(false);
  });

  it('destroys the journal at an unenrollment, setting nothing of it aside, and at a claim under another authority', async () => {
    const w = await world();
    w.journal.take(host(1), NEWS, T0);
    const { aside } = await w.state.unenroll(T0);
    expect(fs.existsSync(join(w.dir, 'messages'))).toBe(false);
    expect(fs.existsSync(join(aside, 'messages'))).toBe(false);
    const again = await world();
    again.journal.take(host(1), NEWS, T0);
    again.state.claimRecords({ org: 'org-next', hub: ENROLLED.hub, recoveryPub: 'recovery-two' }, T0);
    expect(fs.existsSync(join(again.dir, 'messages'))).toBe(false);
  });

  it('names the enrollment in the journal’s directory', async () => {
    const w = await world();
    const of = w.state.storeOf()!;
    expect(w.state.messageJournalDir({ ...of, ref: 'mref-store-0000002' })).not.toBe(w.journalDir);
    expect(w.state.messageJournalDir({ ...of })).toBe(w.journalDir);
  });
});
