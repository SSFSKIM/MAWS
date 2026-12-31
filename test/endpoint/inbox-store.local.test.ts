// The hosted Messages page's Mac side on the hub's local runtime (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md,
// acceptance 6 to 11, and 2026-12-31-hosted-page-whole-design.md's 7): built `mawsd` daemons with `MAWS_INBOX_STORE=1`, their own index and Messages service behind the
// kind, enrolled on desk-hub's Worker in Miniflare as the `message` kind's scenes are (message-store.local.test.ts), with
// the stand-in for sminos, which logs each run of its words door. A press is made by the page's own maker and signed by a
// signed-in browser; what the Mac shows is asked over machine.sock as the app asks it. Skipped without a build.
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { storeIndexPath, storeRecordsPath, type PressFate, type StoreIndex, type StoreRead } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFailed, vi } from 'vitest';
import { PEER_CAPABILITIES } from '@shared/host/socket-protocol';
import { FILE_KEPT_MS, MESSAGE_FILE_KIND, MessageFileBodySchema } from '@shared/inbox-store/file';
import { filePress, readIn, readPresses, replyPress, type InboxPress } from '@shared/inbox-store/press';
import { INBOX_KEPT_MS, INBOX_KIND, InboxHeadSchema, InboxTextSchema, inboxSort, wordsIn, type InboxHead, type InboxMessage, type InboxText } from '@shared/inbox-store/records';
import type { MessageReplied, MessagesList } from '@shared/messages/model';
import { PERSON_FACTS_VERSION } from '@shared/triage/facts';
import type { LocalHub } from '../../apps/desk-hub/test/support/local';
import { TestOrg } from '../../apps/desk-hub/test/support/rl1';
import { StoreMember } from '../../apps/desk-hub/test/support/store-member';
import { Index } from '../../src/services/index/index';
import { summary } from '../support/index-fixture';
import { RawApp } from '../support/mawsd-scene';
import { MAWSD, sleep, until, writeFakeTailnet, type HeldMember } from './fleet-machine';
import { MessageMachine } from './message-machine';
import { startMiniflareHub } from './miniflare-hub';

vi.setConfig({ testTimeout: 6 * 60_000, hookTimeout: 180_000 });

const PROJECT = '5a1e2d3c-4b5a-4c6d-8e7f-0a1b2c3d4e5f';
const PRINT_OPEN = 'print-open';
/** The app's own replies go by `sminos send`, which the fleet's stand-in does not answer. */
const SENDS = `if [ "$1" = send ]; then printf 'sent to seat\\nid: c376b053\\n'; exit 0; fi\n`;

let scratch: string;
let preload: string;
let hub: LocalHub;
let stopHub: () => Promise<void>;
let org: TestOrg;
let owner: StoreMember;
let second: StoreMember;
let other: StoreMember;
const machines: MessageMachine[] = [];
const apps: RawApp[] = [];

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'maws-inbox-store-'));
  preload = join(scratch, 'fake-tailnet.cjs');
  writeFakeTailnet(preload);
  if (!existsSync(MAWSD)) return;
  ({ hub, stop: stopHub } = await startMiniflareHub({ store: { sites: ['site.test'] } }));
  org = await TestOrg.root(hub);
  owner = await StoreMember.owner(org);
  second = await StoreMember.join(org, 'second@example.test');
  other = await StoreMember.join(org, 'other@example.test');
  for (const member of [owner, second, other]) expect((await member.signIn()).status).toBe(200);
});
afterEach(async () => {
  for (const app of apps.splice(0)) app.destroy();
  for (const m of machines.splice(0)) await m.fleet.dispose();
});
afterAll(async () => {
  await stopHub?.();
  rmSync(scratch, { recursive: true, force: true });
});

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const session = (n: number) => `5eed0000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const held = (id: string, fields: Partial<HeldMember> = {}): HeldMember => ({ session: id, alias: `seat-${id.slice(-4)}`, owners: ['@machine'], ...fields });

/** A machine that carries the inbox alone, its sessions known to MAWS and last prompted two hours ago. */
async function machine(name: string, members: HeldMember[], owners: string[]): Promise<MessageMachine> {
  const m = await MessageMachine.create(scratch, preload, hub, name, { project: PROJECT, relay: true, launch: SENDS, printOpen: PRINT_OPEN, env: { MAWS_MESSAGE_STORE: undefined, MAWS_INBOX_STORE: '1' } });
  machines.push(m);
  onTestFailed(() => void process.stdout.write(`--- ${name}'s mawsd log\n${m.log()}\n`));
  writeFileSync(join(m.fleet.files, PRINT_OPEN), '');
  known(m, members);
  for (const member of members) m.fleet.put(member);
  await m.fleet.start();
  await m.fleet.enroll(org, owners);
  return m;
}
/** The machine's index knows these sessions, as it does once it has read their transcripts; the daemon must be stopped. */
function known(m: MessageMachine, members: readonly HeldMember[]): void {
  const index = new Index(join(m.fleet.profile, 'index.sqlite'));
  try {
    for (const { session: sessionId } of members)
      index.sessions.upsertFromSummary(summary({ sessionId: sessionId as never, lastRecordAt: minutesAgo(1), person: { v: PERSON_FACTS_VERSION, promptAt: minutesAgo(120), presentAt: null, addressed: null, error: null, unsure: null, script: false } }));
  } finally {
    index.close();
  }
}

let srcs = 0;
/** sminos sends a message of `id` at `seq`, said `minutes` ago. */
function say(m: MessageMachine, id: string, seq: number, text: string, minutes: number): void {
  m.fleet.host(id, seq, { text, from: `seat-${id.slice(-4)}`, ts: minutesAgo(minutes), src: `toolu_01Inbox${String(++srcs).padStart(4, '0')}` });
}

interface Copy { heads: InboxHead[]; texts: InboxText[]; reads: StoreRead[]; messages: InboxMessage[] }
/** What `member` reads of the machine's inbox at the hub; null where a list arrived between the two reads, or they may read nothing of it. */
async function readCopy(m: MessageMachine, member: StoreMember): Promise<Copy | null> {
  const answer = await member.appFetch(storeIndexPath(m.ref));
  if (answer.status !== 200) return null;
  const kind = (answer.body as StoreIndex).kinds.find((k) => k.kind === INBOX_KIND);
  const ids = kind?.form === 'whole' ? kind.records.map((r) => r.id) : [];
  if (ids.length === 0) return { heads: [], texts: [], reads: [], messages: [] };
  const read = await member.appFetch(storeRecordsPath(m.ref), { body: { v: 1, kind: INBOX_KIND, ids } });
  if (read.status !== 200) return null;
  const reads = (read.body as { records: StoreRead[] }).records;
  if (reads.length !== ids.length) return null;
  const of = (sort: 'head' | 'text') => reads.filter((r) => inboxSort(r.envelope.id) === sort).map((r) => r.body);
  const heads = of('head').map((body) => InboxHeadSchema.parse(body));
  return { heads, texts: of('text').map((body) => InboxTextSchema.parse(body)), reads, messages: heads.flatMap((head) => head.messages) };
}
const copyWhen = (m: MessageMachine, check: (copy: Copy) => boolean, what: string) => until(async () => ((copy) => (copy !== null && check(copy) ? copy : null))(await readCopy(m, owner)), what);
const wordsOf = (copy: Copy, message: InboxMessage) => wordsIn(copy.texts, message.name)!;
const named = (copy: Copy, text: string) => copy.messages.find((message) => wordsIn(copy.texts, message.name)?.text === text)!;
const unreadIn = (copy: Copy) => copy.messages.filter((message) => message.unread).map((message) => message.name);

async function press(member: StoreMember, m: MessageMachine, act: InboxPress): Promise<string> {
  const signed = await member.press('browser', m.ref, act as never);
  const sent = await member.send('browser', signed);
  if (sent.status !== 201) throw new Error(`the press: ${sent.status} ${JSON.stringify(sent.body)}`);
  return signed.key;
}
const fateOf = async (member: StoreMember, m: MessageMachine, key: string) => ((await member.fate('browser', m.ref, key)).body as { fate: PressFate }).fate;
const answered = (member: StoreMember, m: MessageMachine, key: string) => until(async () => ((fate) => ('receipt' in fate || 'refusal' in fate || 'end' in fate ? fate : null))(await fateOf(member, m, key)), `press ${key} answered`, 120_000);
const receiptOf = (fate: PressFate) => ('receipt' in fate ? (fate.receipt as Record<string, unknown>) : null);
/** The ids of the records whose bodies were uploaded from the `from`th captured body on. */
const uploaded = (m: MessageMachine, from: number) =>
  m.proxy.bodies.slice(from).flatMap(({ path, body }) => (path.startsWith('/machine/store/records') ? (JSON.parse(body) as { records: Array<{ envelope: { id: string } }> }).records.map((r) => r.envelope.id) : []));

/** The app, attached as MAWS attaches; what it shows is what the local page shows, by the same service. */
async function appOf(m: MessageMachine): Promise<RawApp> {
  const dir = join(m.fleet.profile, 'mawsd');
  const app = await RawApp.connect(join(dir, 'machine.sock'), readFileSync(join(dir, 'mawsd.token'), 'utf8').trim(), { capabilities: [...PEER_CAPABILITIES.app] });
  if (!app.welcomed()) throw new Error(`the app was not welcomed: ${JSON.stringify(app.first)}`);
  apps.push(app);
  app.ready();
  return app;
}
async function ask<T>(app: RawApp, name: string, input: unknown): Promise<T> {
  const answer = (await app.request(name, input, 30_000)) as { ok: boolean; value?: unknown; error?: unknown };
  if (!answer.ok) throw new Error(`${name}: ${JSON.stringify(answer.error)}`);
  return answer.value as T;
}
const listOf = async (app: RawApp, of: 'unread' | 'read') => (await ask<MessagesList>(app, 'messages.list', { projects: null, of, before: null })).messages;
const textsOf = async (app: RawApp, of: 'unread' | 'read') => (await listOf(app, of)).map(({ text }) => text).sort();

describe.skipIf(!existsSync(MAWSD))('the hosted Messages page’s Mac on the hub’s local runtime', () => {
  it('6 and 10: a press reads the message it names and no other, across a restart; what the app reads and sends shows at the hub', async () => {
    const T = session(0x601);
    const m = await machine('inbox-read', [held(T)], [owner.id]);
    say(m, T, 1, 'The first is done.', 30);
    say(m, T, 2, 'The second is done.', 20);
    say(m, T, 3, 'The third is done.', 10);
    const first = await copyWhen(m, (copy) => unreadIn(copy).length === 3 && copy.messages.every((message) => wordsIn(copy.texts, message.name) !== null), 'three unread messages at the hub');
    // the hub serves no record past its envelope's `lapses`, the Mac on or off
    // (a record is of one UTC day, so it goes by the oldest message in it, not by the oldest of all)
    for (const read of first.reads) {
      expect(read.envelope.whose).toEqual({ of: 'machine' });
      const body = read.body as { messages?: { name: string }[]; words?: { name: string }[] };
      const said = (body.messages ?? body.words)!.map(({ name }) => Date.parse(first.messages.find((message) => message.name === name)!.at));
      expect(Date.parse(read.envelope.lapses!)).toBeLessThanOrEqual(Math.min(...said) + INBOX_KEPT_MS);
    }
    await sleep(3_000);

    let from = m.proxy.bodies.length;
    const newest = named(first, 'The third is done.').name;
    const key = await press(owner, m, readPresses([newest])[0]!);
    expect(readIn(receiptOf(await answered(owner, m, key))!)).toEqual([newest]);
    const read = await copyWhen(m, (copy) => unreadIn(copy).length === 2, 'the read at the hub');
    expect(unreadIn(read)).not.toContain(newest);
    const sent = uploaded(m, from);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.filter((id) => inboxSort(id) !== 'head')).toEqual([]); // no words with a mark

    const OTHERS = ['The first is done.', 'The second is done.'];
    expect(await textsOf(await appOf(m), 'unread')).toEqual(OTHERS);
    apps.pop()!.destroy();
    await m.fleet.stop();
    await m.fleet.start();
    const app = await appOf(m);
    expect(await textsOf(app, 'unread')).toEqual(OTHERS);
    expect(await textsOf(app, 'read')).toEqual(['The third is done.']);

    const unread = await listOf(app, 'unread');
    const idOf = (text: string) => unread.find((message) => message.text === text)!.id;
    await ask(app, 'messages.read', { ids: [idOf('The first is done.')] });
    await copyWhen(m, (copy) => unreadIn(copy).join() === named(copy, 'The second is done.').name, 'the app’s mark at the hub');
    expect(await ask<MessageReplied>(app, 'messages.reply', { message: idOf('The second is done.'), key: crypto.randomUUID(), text: 'Good.' })).toMatchObject({ ok: true });
    const replied = await copyWhen(m, (copy) => named(copy, 'The second is done.').replies?.length === 1 && wordsOf(copy, named(copy, 'The second is done.')).replies.size === 1, 'the app’s reply at the hub');
    expect(unreadIn(replied)).toEqual([]);
    expect([...wordsOf(replied, named(replied, 'The second is done.')).replies.values()]).toEqual(['Good.']);

    // it works on and says nothing
    await sleep(6_000);
    from = m.proxy.bodies.length;
    for (const state of ['working', 'idle', 'working']) {
      m.fleet.put(held(T, { state }));
      await sleep(2_500);
    }
    expect(m.proxy.bodies.slice(from).filter(({ body }) => body.includes(`"${INBOX_KIND}"`))).toEqual([]);
  });

  it('7: a reply whose daemon died between the door and its receipt, handed again to one with a new index, is at the door under one key and once under its message', async () => {
    const T = session(0x701);
    const m = await machine('inbox-reply', [held(T)], [owner.id]);
    say(m, T, 1, 'Shall I push it?', 10);
    const copy = await copyWhen(m, (c) => c.messages.length === 1 && c.texts.length === 1, 'the message at the hub');
    const message = copy.messages[0]!;
    const act = replyPress(message.name, copy.heads[0]!.sessions[message.session]!.id!, 'Yes, push it.');

    rmSync(join(m.fleet.files, PRINT_OPEN)); // the door keeps the reply and prints nothing yet
    const key = await press(owner, m, act);
    await until(() => Object.keys(m.kept()).length === 1, 'the door to keep the reply');
    await m.fleet.kill();
    expect('receipt' in (await fateOf(owner, m, key))).toBe(false);
    for (const end of ['', '-wal', '-shm']) rmSync(join(m.fleet.profile, `index.sqlite${end}`), { force: true });
    known(m, [held(T)]);
    await m.fleet.start();
    const app = await appOf(m);
    await until(async () => (await listOf(app, 'unread')).length === 1, 'the message in the new index');
    writeFileSync(join(m.fleet.files, PRINT_OPEN), '');

    const line = act.lines[0] as { key: string };
    expect(receiptOf(await answered(owner, m, key))).toEqual(m.kept()[line.key]!.verdict);
    expect(Object.keys(m.kept())).toEqual([line.key]);
    expect(new Set(m.runs().map((run) => (JSON.parse(run.stdin) as { key: string }).key))).toEqual(new Set([line.key]));
    expect(m.runs().length).toBeGreaterThan(1);
    const after = await copyWhen(m, (c) => (c.messages[0]?.replies?.length ?? 0) > 0 && wordsOf(c, c.messages[0]!).replies.size > 0, 'the reply under its message');
    expect(after.messages[0]).toMatchObject({ name: message.name, unread: false, replies: [{ key: line.key, state: 'sent' }] });
    expect([...wordsOf(after, after.messages[0]!).replies]).toEqual([[line.key, 'Yes, push it.']]);
    expect((await listOf(app, 'read')).map(({ replies }) => replies?.map(({ text }) => text))).toEqual([['Yes, push it.']]);
  });

  it('a file a message links is at the hub only once its owner asks for it, as it is then; one no message links and one another member asks for never are', async () => {
    const T = session(0xa01);
    const m = await machine('inbox-files', [held(T)], [owner.id]);
    const [plan, secret] = [join(m.fleet.files, 'plan.md'), join(m.fleet.files, 'secret.md')];
    writeFileSync(plan, '# As it was told');
    writeFileSync(secret, '# Not linked');
    say(m, T, 1, `Read [the plan](${plan}).`, 10);
    const copy = await copyWhen(m, (c) => c.messages.length === 1, 'the message at the hub');
    const { name } = copy.messages[0]!;
    const sent = async (member: StoreMember) => {
      const answer = await member.appFetch(storeIndexPath(m.ref));
      const kind = answer.status === 200 ? (answer.body as StoreIndex).kinds.find((k) => k.kind === MESSAGE_FILE_KIND) : undefined;
      return kind?.form === 'whole' ? kind.records.map((r) => r.id) : null;
    };
    await until(async () => (await sent(owner)) !== null, 'the kind at the hub');
    expect(await sent(owner)).toEqual([]);

    const unlinked = await press(owner, m, filePress(name, secret));
    expect(receiptOf(await answered(owner, m, unlinked))).toMatchObject({ why: 'gone' });
    const theirs = await other.press('browser', m.ref, filePress(name, plan) as never);
    if ((await other.send('browser', theirs)).status === 201) expect(receiptOf(await answered(other, m, theirs.key))).toBeNull();
    expect(await sent(owner)).toEqual([]);

    writeFileSync(plan, '# As it is now');
    const asked = Date.now();
    const key = await press(owner, m, filePress(name, plan));
    const { record } = receiptOf(await answered(owner, m, key)) as { record: string };
    await until(async () => (await sent(owner))?.includes(record), 'the file at the hub', 30_000);
    const read = ((await owner.appFetch(storeRecordsPath(m.ref), { body: { v: 1, kind: MESSAGE_FILE_KIND, ids: [record] } })).body as { records: StoreRead[] }).records[0]!;
    expect(MessageFileBodySchema.parse(read.body)).toMatchObject({ name: 'plan.md', kind: 'text/plain' });
    expect(Date.parse(read.envelope.lapses!)).toBeLessThanOrEqual(Date.now() + FILE_KEPT_MS);
    expect(Date.parse(read.envelope.lapses!)).toBeGreaterThan(asked);
    expect(read.envelope.bytes[0]!.sha256).toBe(createHash('sha256').update('# As it is now').digest('hex'));
    expect(await sent(other)).toBeNull();
  });

  it('8, 9 and 11: who may read and press; two owners’ replies go without their words; switched off, the hub holds nothing', async () => {
    const T = session(0x801);
    const PRIVATE = session(0x802); // the other member's, who may see this machine and does not own it
    const m = await machine('inbox-owners', [held(T), held(PRIVATE, { owners: [other.id], access: 'private' })], [owner.id, second.id]);
    say(m, T, 1, 'Ready when you are.', 10);
    say(m, PRIVATE, 1, 'A word of the other member’s session.', 5);
    const copy = await copyWhen(m, (c) => c.messages.length === 2 && named(c, 'Ready when you are.') !== undefined, 'the messages at the hub');
    const { name } = named(copy, 'Ready when you are.');
    const theirs = await readCopy(m, other);
    expect(theirs?.reads ?? []).toEqual([]);

    // a machine's owner who may not converse with the session, and a session's owner who does not own the machine
    const refused = async (member: StoreMember, act: InboxPress) => {
      const signed = await member.press('browser', m.ref, act as never);
      if ((await member.send('browser', signed)).status !== 201) return; // the hub took none
      expect(receiptOf(await answered(member, m, signed.key))).toBeNull();
    };
    await refused(owner, replyPress(name, PRIVATE, 'Not mine to say.'));
    await refused(other, replyPress(name, PRIVATE, 'Not my machine.'));
    await refused(other, readPresses([name])[0]!);
    expect(m.runs()).toEqual([]);

    const key = await press(owner, m, replyPress(name, T, 'Go ahead, quietly.'));
    expect(receiptOf(await answered(owner, m, key))).toMatchObject({ verdict: 'applied' });
    const told = await copyWhen(m, (c) => (named(c, 'Ready when you are.').replies?.length ?? 0) === 1, 'the reply’s fate at the hub');
    expect(JSON.stringify(told.reads)).not.toContain('Go ahead, quietly.');
    expect(unreadIn(told)).toEqual([named(told, 'A word of the other member’s session.').name]);

    await m.fleet.stop();
    m.fleet.env.MAWS_INBOX_STORE = '0';
    await m.fleet.start();
    await copyWhen(m, (c) => c.reads.length === 0, 'the hub to hold nothing');
  });
});
