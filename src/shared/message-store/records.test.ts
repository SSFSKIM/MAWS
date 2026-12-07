// A message's record in the hosted store (docs/doperpowers/plans/2026-12-06-hosted-store-h5-messages.md, MS4 and MS6;
// M2's "What it proves"): its envelope and body as the journal keeps the message, its notice carried for a day from the
// journaling, and the stub a page is given for one too large to send.
import { describe, expect, it } from 'vitest';
import { isStoreRecord, isStoreStub, STORE_KINDS, type StoreWhose } from 'org-protocol';
import { MESSAGE_KEPT_MS, MESSAGE_KIND, MESSAGE_NOTICE_ID, MESSAGE_NOTICE_MS, MessageBodySchema, messageId, messageRecord, messageStub, ReplyBodySchema, replyRecord, type JournaledMessage, type JournaledReply } from './records';

const PROJECT = '7a1d2c3b-2222-4222-8222-222222222222';
const SESSION = '5e0c1f2a-1111-4111-8111-111111111111';
const WRITER = `mini/${SESSION}`;
const OWNER = 'a'.repeat(32);
const whose: StoreWhose = { of: 'session', session: SESSION, project: PROJECT, owners: [OWNER] };
const JOURNALED = Date.parse('2026-12-06T10:00:00.000Z');
const HOUR = 3_600_000;

const message = (over: Partial<JournaledMessage> = {}): JournaledMessage => ({
  project: PROJECT,
  writer: WRITER,
  seq: 41,
  session: SESSION,
  from: 'release-train',
  text: 'Tests pass. ***Can I push to main?*** The diff is small.',
  at: '2026-12-06T09:59:58.000Z',
  src: 'toolu_01',
  journaled: new Date(JOURNALED).toISOString(),
  notice: { line: 'Can I push to main?', alias: 'release-train' },
  ...over,
});

describe('messageRecord', () => {
  it('is the envelope and body MS4 names, and passes the store’s guard', () => {
    const record = messageRecord(message(), whose, JOURNALED + HOUR);
    expect(isStoreRecord(record)).toBe(true);
    expect(record.envelope).toEqual({
      v: 1,
      kind: STORE_KINDS.message,
      id: `${PROJECT}/${WRITER}/41`,
      stream: { project: PROJECT, writer: WRITER, seq: 41 },
      whose,
      lapses: new Date(Date.parse('2026-12-06T09:59:58.000Z') + MESSAGE_KEPT_MS).toISOString(),
      bytes: [],
      notice: { id: MESSAGE_NOTICE_ID, line: 'Can I push to main?', alias: 'release-train' },
    });
    expect(record.body).toEqual({ v: 1, project: PROJECT, session: SESSION, from: 'release-train', text: message().text, at: '2026-12-06T09:59:58.000Z', src: 'toolu_01' });
    expect(MessageBodySchema.parse(record.body)).toEqual(record.body);
    expect(MESSAGE_KIND).toBe(STORE_KINDS.message);
  });

  it('carries its notice at twenty-three hours from the journaling and none at twenty-five', () => {
    expect(messageRecord(message(), whose, JOURNALED + 23 * HOUR).envelope.notice).toBeDefined();
    expect(messageRecord(message(), whose, JOURNALED + 25 * HOUR).envelope.notice).toBeUndefined();
    expect(messageRecord(message(), whose, JOURNALED + MESSAGE_NOTICE_MS).envelope.notice).toBeUndefined();
  });

  it('carries no alias where the message had none, and no notice where it was journaled with none', () => {
    const noAlias = messageRecord(message({ from: '', notice: { line: 'Can I push to main?' } }), whose, JOURNALED);
    expect(noAlias.envelope.notice).toEqual({ id: MESSAGE_NOTICE_ID, line: 'Can I push to main?' });
    expect(isStoreRecord(noAlias)).toBe(true);
    expect(messageRecord(message({ notice: null }), whose, JOURNALED).envelope.notice).toBeUndefined();
  });

  it('keeps a null src', () => {
    const record = messageRecord(message({ src: null }), whose, JOURNALED);
    expect(record.body.src).toBeNull();
    expect(MessageBodySchema.safeParse(record.body).success).toBe(true);
  });

  it('is the same record at two moments of one side of the day', () => {
    expect(messageRecord(message(), whose, JOURNALED + HOUR)).toEqual(messageRecord(message(), whose, JOURNALED + 2 * HOUR));
  });
});

describe('MessageBodySchema', () => {
  it('is closed', () => {
    const body = messageRecord(message(), whose, JOURNALED).body;
    expect(MessageBodySchema.safeParse({ ...body, extra: 1 }).success).toBe(false);
    expect(MessageBodySchema.safeParse({ ...body, text: '' }).success).toBe(false);
    expect(MessageBodySchema.safeParse({ ...body, v: 2 }).success).toBe(false);
  });
});

describe('a kept reply (MS17)', () => {
  const reply: JournaledReply = { project: PROJECT, writer: `${WRITER}~${'b'.repeat(64)}`, seq: 1, session: SESSION, member: OWNER as JournaledReply['member'], key: 'reply-key-1', at: '2026-12-06T09:59:58.000Z', text: 'Yes.\nPush it.', journaled: new Date(JOURNALED).toISOString() };

  it('has a closed body, told from a message’s', () => {
    const body = replyRecord(reply).body;
    expect(ReplyBodySchema.safeParse(body).success).toBe(true);
    expect(MessageBodySchema.safeParse(body).success).toBe(false);
    expect(ReplyBodySchema.safeParse({ ...body, from: 'release-train' }).success).toBe(false);
    expect(ReplyBodySchema.safeParse({ ...body, reply: { ...(body.reply as object), notice: 'x' } }).success).toBe(false);
    expect(ReplyBodySchema.safeParse(messageRecord(message(), whose, JOURNALED).body).success).toBe(false);
  });

  it('carries no notice, and its stub is its text’s first line', () => {
    const record = replyRecord(reply);
    expect(record.envelope.notice).toBeUndefined();
    expect(messageStub(record).title).toBe('Yes.');
  });
});

describe('messageId', () => {
  it('is <project>/<writer>/<seq>', () => {
    expect(messageId({ project: PROJECT, writer: WRITER, seq: 7 })).toBe(`${PROJECT}/${WRITER}/7`);
  });
});

describe('messageStub', () => {
  const stubOf = (over: Partial<JournaledMessage>, now = JOURNALED) => {
    const stub = messageStub(messageRecord(message(over), whose, now));
    expect(isStoreStub({ stub: 'too-large', ...stub })).toBe(true);
    return stub;
  };

  it("is the notice's line where the record carries one", () => {
    expect(stubOf({})).toEqual({ title: 'Can I push to main?', state: 'message' });
  });

  it('is the first line that is not blank, cut as a line is, where it carries none', () => {
    expect(stubOf({ notice: null, text: '\n  \n  The build is green.  \nMore.' })).toEqual({ title: 'The build is green.', state: 'message' });
    expect(stubOf({}, JOURNALED + 25 * HOUR).title).toBe('Tests pass. ***Can I push to main?*** The diff is small.');
    expect(stubOf({ notice: null, text: `${'a'.repeat(239)}😀` }).title).toBe('a'.repeat(239));
  });

  it('is `Message` where every line is blank', () => {
    expect(stubOf({ notice: null, text: ' \n\t\n' })).toEqual({ title: 'Message', state: 'message' });
  });
});
