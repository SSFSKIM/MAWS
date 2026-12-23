// The message kind's journal (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS3, MS4 and MS6; M2's
// "What it proves"): the endpoint's own record of sminos's `host` messages, kept by stream in the state directory, read
// back the same after a restart, holding each number's first message and its notice as decided when it was taken; and
// the state layer's removal of it.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isStoreRecord, streamWriter, type MemberId } from 'org-protocol';
import { journalFileName, MessageJournal, type HostMessage, type ReplyTaken } from '../../src/endpoint/message/journal';
import { syncFile, writeAtomic } from '../../src/endpoint/state/files';
import { EndpointState } from '../../src/endpoint/state/store';
import { MESSAGE_KEPT_MAX, MESSAGE_KEPT_MS, ReplyBodySchema, replyRecord, type JournaledMessage, type JournaledReply } from '../../src/shared/message-store/records';
import { enrolledState, ENROLLED, scratch } from './store-rig';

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
const NEWS = true;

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
  // `syncs`: fsyncs to fail, counted down
  const faults = { syncs: 0 };
  const open = () =>
    new MessageJournal({
      dir: journalDir,
      log: (line) => void logs.push(line),
      files: {
        sync: (path) => {
          if (faults.syncs > 0) {
            faults.syncs--;
            throw Object.assign(new Error('the disk failed'), { code: 'EIO' });
          }
          syncFile(path);
        },
      },
    });
  return { dir, state, journalDir, logs, faults, open, journal: open() };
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

  it.each<[string, HostMessage]>([
    ['a session that is not its writer’s', host(1, { writer: writer(SECOND) })],
    ['a seq of 0', host(0)],
    ['an id past the bound', host(10, {}, 's'.repeat(128), 'p'.repeat(64))],
    ['a text with a lone surrogate', host(1, { text: 'half \ud83d a pair' })],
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
  it('is kept where the message is news and bold-italic, with its alias, and read back the same', async () => {
    const w = await world();
    w.journal.take(host(1, { text: ASK }), NEWS, T0);
    w.journal.take(host(2, { text: ASK, from: '' }), NEWS, T0);
    w.journal.take(host(3, { text: 'No ask here, **bold** only.' }), NEWS, T0);
    const notices = () => w.journal.streams()[0]!.messages.map((m) => m.notice);
    expect(notices()).toEqual([{ line: 'Can I push to main?', alias: 'release-train' }, { line: 'Can I push to main?' }, null]);
    expect(w.open().streams()[0]!.messages.map((m) => m.notice)).toEqual(notices());
  });

  it('is none for a message taken as not news, and stays none when it comes again as news and after a restart', async () => {
    const w = await world();
    w.journal.take(host(1, { text: ASK }), false, T0);
    expect(w.journal.streams()[0]!.messages.map((m) => m.notice)).toEqual([null]);
    w.journal.take(host(1, { text: ASK }), NEWS, T0);
    expect(w.open().streams()[0]!.messages.map((m) => m.notice)).toEqual([null]);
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
    expect(w.journal.take(host(2, { text: ASK }), false, T0)).toBe(true);
    const live = w.journal.streams()[0]!.messages;
    const reopened = w.open().streams()[0]!.messages;
    expect(reopened).toEqual(live);
    expect(live.map((m) => m.notice)).toEqual([null, null, null]);
    expect(w.open().mark()).toBe(w.journal.mark());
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
});

describe("the state layer's removal", () => {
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
});
