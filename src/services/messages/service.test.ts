// The Messages page's read state (docs/doperpowers/specs/2026-12-24-messages-page-design.md) over a real index: what
// counts as unread, and what a mark made on the page does to the record every surface of the app reads.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sheetSrc } from '@shared/ipc/schema/channel';
import type { AppSessionId } from '@shared/graph/ids';
import { PERSON_FACTS_VERSION, type PersonFacts } from '@shared/triage/facts';
import { coversOf, isAway, placeInputOf, placeOf } from '@shared/triage/place';
import { sessionIdFor, summary, tempDir } from '../../../test/support/index-fixture';
import { Index } from '../index/index';
import type { SendOutcome } from '../peers/send';
import { InboxHeadSchema, InboxTextSchema, wordsIn } from '@shared/inbox-store/records';
import { relayedWords } from '@shared/owner/relayed';
import { nameOf } from './inbox';
import { createMessagesService, type MessagesService } from './service';

const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
const P = 'project-1';

let dir: ReturnType<typeof tempDir>;
let index: Index;
let service: MessagesService;
let show: ReturnType<typeof vi.fn<(id: AppSessionId) => void>>;
let send: ReturnType<typeof vi.fn<(session: string, text: string) => Promise<SendOutcome>>>;
let seq: number;
let later: number; // how far the clock is past NOW

const open = () => {
  index = new Index(join(dir.path, 'index.sqlite'));
  service = createMessagesService({ index, show, send, now: () => NOW + later });
};
beforeEach(() => {
  dir = tempDir('maws-messages-');
  show = vi.fn();
  send = vi.fn(async () => ({ outcome: 'pending' as const, words: 'sent to helper', id: 'ab12cd34' }));
  seq = 0;
  later = 0;
  open();
});
afterEach(() => {
  index.close();
  dir.dispose();
});

// A session as its transcript tells it: the person's newest prompt, and its newest word to them
const session = (n: number, person: Partial<PersonFacts> = {}, lastRecordAt = at(-1)) =>
  index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(n), lastRecordAt, person: { v: PERSON_FACTS_VERSION, promptAt: at(-120), presentAt: null, addressed: null, error: null, unsure: null, script: false, ...person } })).record.appId;
// The transcript's words to the person, each at its own time
const words = (...told: [id: string, minutes: number][]) => ({ words: told.map(([id, minutes]) => ({ id, at: at(minutes) })), addressed: { uuid: 'u' as never, at: at(told.at(-1)![1]) } });
// The app's own reading: when the newest word they have not read was said, if it was after they last met the session
const unreadInApp = (id: AppSessionId) => {
  const { addressedAt, lookAt, promptAt } = placeInputOf({ record: index.sessions.get(id)!, items: [], running: false, activeAt: null, triage: null });
  return addressedAt !== null && addressedAt > (lookAt ?? '') && addressedAt > (promptAt ?? '') ? addressedAt : null;
};
const said = (n: number, minutes: number, over: { kind?: 'message' | 'question' | 'answered'; call?: string; src?: string; text?: string; project?: string } = {}) => {
  const call = over.src === undefined ? (over.call ?? `toolu_${seq}`) : undefined;
  const entry = index.channel.record({ project: over.project ?? P, appSessionId: null, engineSessionId: sessionIdFor(n), lane: 'A', kind: over.kind ?? 'message', text: over.text ?? `said ${seq}`, at: at(minutes), src: over.src ?? `${P}/w/${seq++}`, ...(call && { call }) }, NOW);
  return entry!.id;
};
const unread = () => service.overview().projects[0]?.unread;
const page = (only = true) => service.project(P, { unread: only, before: null }).messages;

it('counts what a session said since the person’s last word to it, but nothing of one they put away or left silent for three days', () => {
  session(1);
  said(1, -130); // before the prompt
  const kept = said(1, -10);
  const archived = session(2);
  index.sessions.update(archived, { archived: true });
  said(2, -10);
  session(3, { promptAt: null }, at(-4 * 24 * 60));
  said(3, -4 * 24 * 60);
  session(4, { promptAt: null });
  const old = said(4, -5 * 24 * 60); // said long ago, and the session goes on
  expect(unread()).toBe(2);
  expect(page().map((message) => message.id)).toEqual([kept, old]);
  expect(page(false)).toHaveLength(5);
});

it('takes the transcript’s time over sminos’s, and counts a message of a transcript not read that far', () => {
  const id = session(1, words(['toolu_0', -10]));
  index.sessions.markSeen(id, { messageUuid: null, at: at(-9) });
  said(1, -8); // read live in the app at -10, and written down after they left
  expect(unread()).toBe(0);
  said(1, -7);
  expect(unread()).toBe(1);
});

it('marks one message read on both surfaces and leaves the rest, across a restart', () => {
  const id = session(1, words(['toolu_0', -30], ['answer', -25], ['toolu_1', -20], ['toolu_2', -10]));
  const [a, b, c] = [said(1, -30), said(1, -20), said(1, -10)];
  service.read({ project: P, ids: [c] });
  expect(unreadInApp(id)).toBe(at(-20));
  index.close();
  open();
  expect(page().map((message) => message.id)).toEqual([b, a]);
  service.read({ project: P, ids: [a, b] });
  expect(unread()).toBe(0);
  expect(unreadInApp(id)).toBe(at(-25)); // the turn's own answer, which the page never showed
  index.sessions.markSeen(id, { messageUuid: null, at: at(0) });
  expect(unreadInApp(id)).toBeNull();
});

it('keeps a session read on the page where it stood, when it is opened in the app and when it is put away there', () => {
  const id = session(1, words(['toolu_0', -20], ['toolu_1', -10]));
  const [older, newer] = [said(1, -20), said(1, -10)];
  const input = () => placeInputOf({ record: index.sessions.get(id)!, items: [], running: false, activeAt: NOW, triage: null });
  service.read({ project: P, ids: [newer] });
  const completed = { state: 'completed' as const, until: null, at: at(-5), covers: coversOf(input()) };
  const away = () => isAway(completed, index.sessions.get(id)!.person, NOW, [], undefined, index.sessions.get(id)!.readAhead);
  expect(away()).toBe(true);
  service.read({ project: P, ids: [older] });
  const { lookAt, addressedAt } = input();
  index.sessions.markSeen(id, { messageUuid: null, at: at(0) });
  expect(placeOf({ ...input(), shown: { at: NOW, lookAt, addressedAt } }, NOW).place).toBe('working');
  expect(away()).toBe(true);
});

it('marks two messages of one reply apart, and the reply read in the app once both are', () => {
  const id = session(1, words(['uuid', -10]));
  const [first, second] = [said(1, -10, { call: 'uuid#0' }), said(1, -10, { call: 'uuid#1' })];
  service.read({ project: P, ids: [first] });
  expect(page().map((message) => message.id)).toEqual([second]);
  expect(unreadInApp(id)).toBe(at(-10));
  service.read({ project: P, ids: [second] });
  expect(unread()).toBe(0);
  expect(unreadInApp(id)).toBeNull();
});

it('marks a project read up to what the tab knew, and nothing said since', () => {
  session(1);
  said(1, -10);
  session(2);
  said(2, -9);
  said(1, -1);
  service.read({ project: P, through: at(-9) });
  expect(page().map((message) => message.at)).toEqual([at(-1)]);
});

it('holds a MAWS-run session’s message, which both lanes tell, once', () => {
  const id = session(1);
  index.channel.record({ project: P, appSessionId: id, engineSessionId: sessionIdFor(1), lane: 'B', kind: 'message', text: 'said 0', at: at(-10), src: `${P}/lane-b/x`, call: 'toolu_0' }, NOW);
  said(1, -9.9);
  expect(page()).toHaveLength(1);
  service.read({ project: P, ids: [page()[0]!.id] });
  expect(unread()).toBe(0);
});

it('tells a question’s answer, and where one still waits', () => {
  session(1);
  const src = (kind: 'question' | 'answered', id: string) => sheetSrc(P, sessionIdFor(1), id, kind);
  said(1, -30, { kind: 'question', call: 'toolu_q', text: 'Which?' });
  said(1, -29, { kind: 'answered', call: 'toolu_q', text: 'The user answered: "Which?"="This one". Read the answers carefully — they may request changes.' });
  said(1, -20, { kind: 'question', src: src('question', 'q1') });
  said(1, -10, { kind: 'question', src: src('question', 'q2') });
  said(1, -9, { kind: 'answered', src: src('answered', 'q2'), text: 'Dismissed' });
  said(1, -8, { kind: 'question', call: 'toolu_two', text: 'Which?\n\nAnd when?' });
  said(1, -7, { kind: 'answered', call: 'toolu_two', text: 'Your questions have been answered: "Which?"="The red one", "And when?"="Now". You can now continue with these answers in mind.' });
  expect(page(false).map(({ answer, open, unread }) => ({ answer, open, unread }))).toEqual([
    { answer: 'The red one\nNow', open: null, unread: false },
    { answer: 'Dismissed', open: null, unread: false },
    { answer: null, open: 'sheet', unread: true },
    { answer: 'This one', open: null, unread: false },
  ]);
});

it('joins an answer to the question MAWS itself asked, which sminos does not tell', () => {
  session(1);
  const src = (...anchor: string[]) => [P, 'lane-b', 'app-1', ...anchor].join('/');
  said(1, -30, { kind: 'question', src: src('ask', 'a1', 'q1') });
  said(1, -29, { kind: 'answered', src: src('ask', 'a1', 'q1', 'answered'), text: 'Blue' });
  said(1, -20, { kind: 'question', src: src('text', 'uuid', '0', 'q4') });
  said(1, -19, { kind: 'answered', src: src('answer', 'uuid', '0', 'q4', 'then'), text: 'Red' });
  said(1, -10, { kind: 'question', src: src('question', 'r1', 'digest') });
  expect(page(false).map(({ answer, open, unread }) => ({ answer, open, unread }))).toEqual([
    { answer: null, open: 'session', unread: true },
    { answer: 'Red', open: null, unread: false },
    { answer: 'Blue', open: null, unread: false },
  ]);
});

it('pages through the older ones, and shows a session it has a record of', () => {
  const id = session(1);
  const ids = Array.from({ length: 50 }, (_, i) => said(1, i - 60));
  const first = service.project(P, { unread: true, before: null });
  const rest = service.project(P, { unread: true, before: first.messages.at(-1)!.id });
  expect([...first.messages, ...rest.messages].map((message) => message.id)).toEqual([...ids].reverse());
  expect([first.more, rest.more]).toEqual([true, false]);
  expect(service.open(id)).toBe(true);
  expect(show).toHaveBeenCalledWith(id);
  expect(service.open('none')).toBe(false);
});

it('lists every project’s unread messages as one, then those read, and marks a list of projects up to a moment', () => {
  for (const n of [1, 2, 3]) session(n);
  for (let n = 0; n < 45; n += 1) said(1 + (n % 3), -100 + n, { project: `project-${1 + (n % 3)}` });
  const first = service.list({ projects: null, of: 'unread', before: null });
  const second = service.list({ projects: null, of: 'unread', before: first.messages.at(-1)!.id });
  const all = [...first.messages, ...second.messages];
  expect([first.more, second.more, all.length]).toEqual([true, false, 45]);
  expect(all.map((message) => message.at)).toEqual(all.map((message) => message.at).sort().reverse());
  expect(service.list({ projects: null, of: 'read', before: null }).messages).toEqual([]);

  service.read({ projects: ['project-1', 'project-2'].map((id) => ({ id, through: at(-60) })) });
  const left = service.list({ projects: null, of: 'unread', before: null }).messages;
  expect(left.filter((message) => message.project !== 'project-3').every((message) => message.at > at(-60))).toBe(true);
  expect(left.filter((message) => message.project === 'project-3')).toHaveLength(15);
  const read = service.list({ projects: ['project-1'], of: 'read', before: null }).messages;
  expect(read.length + left.filter((message) => message.project === 'project-1').length).toBe(15);
  // a page of what is unread goes on from a message read meanwhile
  service.read({ ids: [left[0]!.id] });
  expect(service.list({ projects: null, of: 'unread', before: left[0]!.id }).messages.map((message) => message.id)).toEqual(left.slice(1).map((message) => message.id));
});

it('parts the messages of teams’ members before a page is cut, so that none stands before a lead’s, and marks one part alone', () => {
  const [lead, member] = [session(1), session(2)];
  const older = said(1, -115);
  for (let n = 0; n < 51; n += 1) said(2, -100 + n);
  const members = { sessions: [member], listed: true };
  const others = { sessions: [member], listed: false };
  expect(service.list({ projects: null, of: 'unread', before: null, within: others })).toMatchObject({ messages: [{ id: older }], more: false });
  const first = service.list({ projects: null, of: 'unread', before: null, within: members });
  const second = service.list({ projects: null, of: 'unread', before: first.messages.at(-1)!.id, within: members });
  expect([first.more, first.messages.length + second.messages.length, second.more]).toEqual([true, 51, false]);
  expect(service.filed()).toMatchObject({ projects: [{ unread: 52 }], sessions: [{ app: lead, unread: 1, through: at(-115) }, { app: member, unread: 51, through: at(-50) }] });

  service.read({ projects: service.filed().projects.map(({ id, lastAt }) => ({ id, through: lastAt })), within: others });
  expect(service.filed().sessions).toEqual([expect.objectContaining({ app: member, unread: 51 })]);
  // what no session here said is with the others, and in the count of no session
  index.channel.record({ project: P, appSessionId: null, engineSessionId: sessionIdFor(9), lane: 'A', kind: 'message', text: 'from elsewhere', at: at(-1), src: `${P}/w/99` }, NOW);
  expect(service.list({ projects: null, of: 'read', before: null, within: others }).messages.map(({ text }) => text)).toContain('from elsewhere');
});

it('files for the Inbox the messages of folders sminos has one project for by each session’s own folder', () => {
  const folders = ['one', 'two'].map((name) => {
    const directory = join(dir.path, name);
    mkdirSync(directory);
    return index.projects.add(directory);
  });
  folders.forEach(({ directory }, i) => {
    index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(i + 1), directory, lastRecordAt: at(-1), person: { v: PERSON_FACTS_VERSION, promptAt: at(-120), presentAt: null, addressed: null, error: null, unsure: null, script: false } }));
    said(i + 1, -20 + i);
  });
  expect(service.overview().projects.map(({ id, unread }) => [id, unread]), 'the Messages page keeps sminos’s').toEqual([[P, 2]]);
  const { projects } = service.filed();
  expect(projects.map(({ folder, name, unread }) => [folder, name, unread])).toEqual([[folders[1]!.id, 'two', 1], [folders[0]!.id, 'one', 1]]);
  expect(service.list({ projects: [projects[1]!.id], of: 'unread', before: null }).messages.map(({ project }) => project)).toEqual([projects[1]!.id]);
  service.read({ projects: [{ id: projects[1]!.id, through: projects[1]!.lastAt }] });
  expect(service.filed().projects.map(({ unread }) => unread)).toEqual([1, 0]);
});

it('answers a question in each project of one list from that project’s own words', () => {
  session(1);
  session(2);
  const ask = (n: number, project: string, answer: string) => {
    said(n, -20, { project, kind: 'question', src: sheetSrc(project, sessionIdFor(n), 'q1', 'question') });
    said(n, -10, { project, kind: 'answered', src: sheetSrc(project, sessionIdFor(n), 'q1', 'answered'), text: answer });
  };
  ask(1, 'project-1', 'one');
  ask(2, 'project-2', 'two');
  expect(service.list({ projects: null, of: 'read', before: null }).messages.map(({ project, answer }) => [project, answer]).sort()).toEqual([['project-1', 'one'], ['project-2', 'two']]);
});

// A paired browser may read what a session showed the person, and no other file of the Mac's
it('opens a file only where the message itself links it, by its bytes’ kind, and says a folder and a file gone', async () => {
  session(1);
  const file = (name: string) => join(dir.path, name);
  writeFileSync(file('plan with spaces.md'), '# The plan\n');
  writeFileSync(file('page.html'), '<script>alert(1)</script>');
  writeFileSync(file('photo.txt'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]));
  writeFileSync(file('secret'), 'x');
  mkdirSync(file('folder'));
  const id = String(said(1, -5, { text: `See [the plan](<${file('plan with spaces.md')}>), [line 3](${file('page.html')}#L3), ![shot](${file('photo.txt')}), [it](${file('folder')}), [old](${file('gone')}). Not \`${file('secret')}\`.` }));
  const other = String(said(1, -4, { text: 'No link here.' }));
  const asked = async (message: string, path: string) => {
    const found = await service.file(message, path);
    if (!found.ok) return found.why;
    const { name, kind, bytes, read } = found.file;
    const text = (await read(0, bytes))!.toString();
    return [name, kind, text.slice(0, 10)];
  };
  expect(await asked(id, file('plan with spaces.md'))).toEqual(['plan with spaces.md', 'text/plain', '# The plan']);
  expect(await asked(id, file('page.html'))).toEqual(['page.html', 'text/plain', '<script>al']);
  expect((await asked(id, file('photo.txt')))[1]).toBe('image/png');
  expect(await asked(id, file('folder'))).toBe('folder');
  for (const [message, path] of [[id, file('gone')], [id, file('secret')], [id, `${file('folder')}/../secret`], [other, file('page.html')], ['999', file('page.html')]] as const) expect(await asked(message, path), path).toBe('gone');
});

it('opens a file for the hosted page by the message’s name, also once a new index gave it another number, and only while the message is shown', async () => {
  session(1);
  const link = join(dir.path, 'plan.md');
  writeFileSync(link, '# The plan\n');
  const src = 'project-1/w/told';
  said(1, -5, { text: 'No link.' });
  const at = Number(said(1, -4, { src, text: `See [the plan](${link}).` }));
  const name = nameOf(src);
  const asked = async (message: string, path = link) => {
    const found = await service.inbox.file(message, path);
    return found.ok ? found.file.name : found.why;
  };
  expect(await asked(name)).toBe('plan.md');
  expect(await asked(name, join(dir.path, 'index.sqlite'))).toBe('gone'); // there, and not linked

  index.close();
  rmSync(join(dir.path, 'index.sqlite'));
  open();
  session(1);
  expect(Number(said(1, -4, { src, text: `See [the plan](${link}).` }))).not.toBe(at);
  expect(await asked(name)).toBe('plan.md');
  later = 30 * DAY * 60_000;
  expect(await asked(name)).toBe('gone');
});

const KEY = '5eed0000-0000-4000-8000-0000000000f1';

it('sends only the person’s words, and reads only the message they answered once the session’s transcript holds the reply', async () => {
  const told = words(['toolu_0', -30], ['toolu_1', -20], ['toolu_2', -10]);
  const id = session(1, told);
  const [a, b, c] = [said(1, -30), said(1, -20, { text: '**The import is done.**\n\nMore below.' }), said(1, -10)];
  service.read({ project: P, ids: [a] });
  await service.reply({ message: b, key: KEY, text: 'Ship it.\n' });
  expect(send).toHaveBeenCalledExactlyOnceWith(sessionIdFor(1), 'Ship it.');
  // the reply is the session's newest prompt now, and what it had said before is settled there
  session(1, { promptAt: at(0), repliedAfter: at(-120) });
  expect(page().map((message) => message.id)).toEqual([c]);
  expect(unreadInApp(id)).toBeNull();
  index.close();
  open();
  service.read({ project: P, ids: [c] }); // which lets no earlier mark go
  expect(unread()).toBe(0);
  expect(page(false).find((message) => message.id === b)!.replies).toEqual([{ key: KEY, at: at(0), text: 'Ship it.', state: 'sent', why: null }]);
  const next = said(1, -5);
  expect(page().map((message) => message.id)).toEqual([next]);
  session(1, { promptAt: at(1), repliedAfter: null }); // a reading that did not reach the prompt before the reply
  expect(page().map((message) => message.id)).toEqual([next]);
  session(1, { promptAt: at(1) }); // typed in the session itself: that reads all before it
  expect(unread()).toBe(0);
});

it('sends only the person’s words even for a subagent’s message', async () => {
  session(1);
  const message = said(1, -10, { text: relayedWords({ direction: 'from_child', task: 'Count the "gauges"', text: 'Two are off.\n\nMore below.' }) });
  await service.reply({ message, key: KEY, text: 'Fix both.' });
  expect(send).toHaveBeenCalledExactlyOnceWith(sessionIdFor(1), 'Fix both.');
});

it('sends one press once, and one that was refused not at all', async () => {
  session(1);
  const message = said(1, -10);
  send.mockResolvedValueOnce({ outcome: 'refused', words: 'x: helper has ended (it stopped and was not reopened); nothing was recorded for it', id: null });
  expect(await service.reply({ message, key: KEY, text: 'Go on' })).toEqual({ ok: false, why: 'This session has ended.' });
  expect(page(false)[0]!.replies).toBeUndefined();
  expect(unread()).toBe(1);
  let arrive: (outcome: SendOutcome) => void = () => {};
  send.mockImplementationOnce(() => new Promise((resolve) => (arrive = resolve)));
  const [first, again] = [service.reply({ message, key: KEY, text: 'Go on' }), service.reply({ message, key: KEY, text: 'Go on' })];
  arrive({ outcome: 'unknown', words: '', id: null });
  expect(await first).toMatchObject({ ok: true, reply: { state: 'unsure' } });
  expect(await again).toEqual(await first);
  expect(await service.reply({ message, key: KEY, text: 'Go on' })).toEqual(await first);
  expect(send).toHaveBeenCalledTimes(2);
});

it('keeps an answered message read when the reply starts a session that had been silent for days', async () => {
  const DAYS = 24 * 60;
  session(1, { promptAt: at(-6 * DAYS) }, at(-4 * DAYS));
  const message = said(1, -4 * DAYS);
  await service.reply({ message, key: KEY, text: 'Go on' });
  session(1, { promptAt: at(0), repliedAfter: at(-6 * DAYS) }, at(0));
  expect(unread()).toBe(0);
});

it('answers no question that still waits', async () => {
  session(1);
  const question = said(1, -10, { kind: 'question', call: 'toolu_q' });
  expect(await service.reply({ message: question, key: KEY, text: 'The second' })).toMatchObject({ ok: false });
  expect(send).not.toHaveBeenCalled();
});

// ---- the hosted page's records (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md) -------------------------------

const DAY = 24 * 60;
const inbox = (repliesFrom = 0) => {
  const { records, mark } = service.inbox.read({ repliesFrom });
  const heads = records.flatMap((record) => (record.body.is === 'head' ? [InboxHeadSchema.parse(record.body)] : []));
  const texts = records.filter((record) => record.body.is === 'text');
  return { mark, records, texts, messages: heads.flatMap((head) => head.messages.map((message) => ({ ...message, session: head.sessions[message.session]!, project: head.project }))), words: texts.map((record) => InboxTextSchema.parse(record.body)) };
};
const nameAt = (minutes: number) => inbox().messages.find((message) => message.at === at(minutes))!.name;
const door = (message: string, text = 'Ship it.') => ({ key: KEY, message, session: sessionIdFor(1), text, state: 'sent' as const, why: null });

it('marks what the hosted page names, though its session was put away meanwhile, and after the index was made again', () => {
  const tell = () => [-30, -20, -10].forEach((minutes, i) => said(1, minutes, { src: `${P}/w/${i}` }));
  session(1, words([`${P}/w/0`, -30], [`${P}/w/1`, -20], [`${P}/w/2`, -10]));
  tell();
  const [older, newest] = [nameAt(-20), nameAt(-10)];
  index.close();
  dir.dispose();
  dir = tempDir('maws-messages-');
  open();
  said(2, -60, { src: 'another' }); // the numbers start again, and not at the same message
  const id = session(1, words([`${P}/w/0`, -30], [`${P}/w/1`, -20], [`${P}/w/2`, -10]));
  tell();
  service.inbox.saw([newest]);
  expect(page().map((message) => message.at)).toEqual([at(-20), at(-30)]);
  expect(unreadInApp(id)).toBe(at(-20));
  expect(inbox().messages.filter(({ unread }) => unread).map((message) => message.at)).toEqual([at(-30), at(-20)]);

  later = 4 * DAY * 60_000; // silent for four days, so nothing of it is unread
  service.inbox.saw([older]);
  session(1, words([`${P}/w/0`, -30], [`${P}/w/1`, -20], [`${P}/w/2`, -10]), at(4 * DAY - 1));
  expect(page().map((message) => message.at)).toEqual([at(-30)]);
});

it.each(['Ship it.', 'Reply to your message of 2026-12-26 09:00:\n> said\n\nShip it.'])('keeps the hosted page’s reply once under its message, which it alone reads, in the owner’s own words (%s)', (text) => {
  session(1, words(['toolu_0', -20], ['toolu_1', -10]));
  said(1, -20);
  said(1, -10);
  const name = nameAt(-10);
  service.inbox.replied(door(name, text));
  service.inbox.replied(door(name, text)); // its daemon died before the receipt
  expect(page().map((message) => message.at)).toEqual([at(-20)]);
  expect(page(false)[0]!.replies).toEqual([{ key: KEY, at: at(0), text: 'Ship it.', state: 'sent', why: null }]);
  const told = inbox();
  expect(told.messages.find((message) => message.name === name)!.replies).toEqual([{ key: KEY, at: at(0), state: 'sent', why: null }]);
  expect(wordsIn(told.words, name)!.replies.get(KEY)).toBe('Ship it.');
  expect(JSON.stringify(inbox(NOW + 1).records)).not.toContain('Ship it.'); // made before the machine's owner was its only one
  expect(JSON.stringify(told.records.filter(({ body }) => body.is === 'head'))).not.toMatch(/Ship it|said/);
});

it('keeps a reply whose message a new index does not hold yet, and says which messages it could mark', () => {
  session(1);
  said(1, -20, { src: 'one' });
  said(1, -10, { src: 'two' });
  const [marked, answered] = [nameAt(-20), nameAt(-10)];
  index.close();
  dir.dispose();
  dir = tempDir('maws-messages-');
  open();
  service.inbox.replied(door(answered));
  session(1);
  said(1, -20, { src: 'one' });
  expect(service.inbox.saw([marked, answered])).toEqual([marked]);
  said(1, -10, { src: 'two' });
  expect(inbox().messages.map(({ unread: is, replies }) => [is, replies?.map(({ key }) => key)])).toEqual([[false, undefined], [false, [KEY]]]);
});

it('names lane A’s entry by the origin the page was shown it under before that lane told it', () => {
  const id = session(1);
  index.channel.record({ project: P, appSessionId: id, engineSessionId: sessionIdFor(1), lane: 'B', kind: 'message', text: 'said 0', at: at(-10), src: `${P}/lane-b/x` }, NOW);
  const name = nameAt(-10);
  said(1, -9.9, { call: 'uuid#0' });
  service.inbox.saw([name]);
  expect(unread()).toBe(0);

  // the same words again: the read is the one's that was seen
  index.channel.record({ project: P, appSessionId: id, engineSessionId: sessionIdFor(1), lane: 'B', kind: 'message', text: 'said 0', at: at(-5), src: `${P}/lane-b/y` }, NOW);
  said(1, -4.9, { call: 'uuid#1', text: 'said 0' });
  said(1, -3, { call: 'uuid#2', text: 'said 0' });
  service.inbox.saw([nameOf(`${P}/lane-b/y`)]);
  expect(page().map((message) => message.at)).toEqual([at(-3)]);
});

it('rewrites a message’s own day alone, and its words only where they changed', () => {
  session(1);
  session(2);
  said(1, -DAY - 60, { text: 'yesterday' });
  said(2, -10, { text: 'of another session' });
  said(1, -5, { kind: 'question', call: 'toolu_q', text: 'Which?' });
  const before = inbox();
  const changed = (now: ReturnType<typeof inbox>) => now.records.filter((record) => !before.records.includes(record)).map((record) => record.envelope.id.split('/', 2).join(' ')).sort();
  expect(before.records).toHaveLength(5);

  service.inbox.saw([nameAt(-10)]);
  expect(changed(inbox())).toEqual(['head 2026-12-24']);
  const { mark } = service.inbox.now();
  session(1, { promptAt: at(-120) }, at(0)); // it works, and says nothing
  expect(service.inbox.now().mark).toBe(mark);
  said(1, -1, { kind: 'answered', call: 'toolu_q', text: 'The user answered: "Which?"="This one".' });
  const after = inbox();
  expect(changed(after)).toEqual(['head 2026-12-24', 'text 2026-12-24']);
  const question = after.messages.find((message) => message.kind === 'question')!;
  expect([question.answered, question.open, wordsIn(after.words, question.name)!.answer]).toEqual([true, null, 'This one']);
});

it('lets a message go before its thirty days, on the hour, and its record lapse by the oldest left', () => {
  session(1);
  for (const minutes of [-30 * DAY + 70, -30 * DAY + 200]) said(1, minutes);
  const lapses = () => inbox().records.map((record) => record.envelope.lapses);
  expect(lapses()).toEqual([at(200), at(200)]);
  const { mark, until } = service.inbox.now();
  expect(until).toBe(NOW + 3 * 60 * 60_000); // the hour before the other's last
  later = until - NOW - 1;
  expect(service.inbox.now().mark).toBe(mark);
  later = until - NOW;
  expect(inbox().records).toEqual([]);
});

it('splits a day whose words are past a record, so that none is cut, and past a list leaves the oldest days out', () => {
  session(1);
  const long = '\u0001'.repeat(60_000); // six bytes each as the store writes them
  for (const minutes of [-3, -2, -1]) said(1, minutes, { text: `${long}${minutes}` });
  const { messages, words: held, texts } = inbox();
  expect(texts).toHaveLength(3);
  expect(messages.map(({ name }) => wordsIn(held, name)!.text.slice(60_000))).toEqual(['-3', '-2', '-1']);

  for (let n = 0; n < 2_500; n += 1) said(1_000 + n, -2 * DAY - n / 1_000, { project: `busy-${n % 2}` });
  said(1, -2 * DAY);
  said(1, -DAY);
  const { records } = inbox();
  expect(records.length).toBeLessThan(2_500);
  expect(records.flatMap(({ body }) => (body.is === 'head' ? [[body.day, body.older]] : []))).toEqual([['2026-12-24', undefined], ['2026-12-23', true]]);
});

// doperpowers#1050: sminos gave up on a reply the page had said was sent
it('says a reply never arrived once sminos lists it, unread again until it is seen or answered anew', async () => {
  const app = session(1);
  const message = String(said(1, -10));
  await service.reply({ message, key: KEY, text: 'Ship it.' });
  expect(unread()).toBe(0);
  service.undelivered([{ id: 'ffffffff', session: sessionIdFor(1), outcome: 'failed', at: at(0) }, { id: 'ab12cd34', session: sessionIdFor(2), outcome: 'failed', at: at(0) }]); // another's
  expect(unread()).toBe(0);
  index.sessions.update(app, { archived: true }); // wherever its session stands
  const listing = [{ id: 'ab12cd34', session: sessionIdFor(1), outcome: 'ended' as const, at: at(0) }];
  service.undelivered(listing);
  expect(page()).toMatchObject([{ id: message, unread: true, replies: [{ key: KEY, text: 'Ship it.', state: 'unsure', undelivered: true, why: 'The session ended first.' }] }]);
  const head = service.inbox.read({ repliesFrom: 0 }).records.map(({ body }) => InboxHeadSchema.safeParse(body)).find(({ success }) => success)!.data!;
  expect(head.messages[0]).toMatchObject({ unread: true, replies: [{ key: KEY, state: 'unsure', undelivered: true }] }); // a page of an earlier build reads `unsure`

  service.read({ project: P, ids: [message] });
  service.undelivered(listing); // listed still
  expect(unread()).toBe(0);
  index.close();
  open();
  expect(unread()).toBe(0);
  expect(page(false)[0]!.replies).toMatchObject([{ undelivered: true }]);
});

it('takes a reply sent again as the message’s answer, and one of the hosted page’s by its key', async () => {
  session(1);
  const message = String(said(1, -10));
  const src = index.channel.origins(NOW)[0]!.src;
  service.undelivered([{ key: KEY, session: sessionIdFor(1), outcome: 'failed', at: at(0) }]); // listed before the page's reply was kept here
  service.inbox.replied(door(nameOf(src)));
  expect(page()).toMatchObject([{ id: message, unread: true, replies: [{ undelivered: true }] }]);
  await service.reply({ message, key: KEY.replace(/^./, '9'), text: 'Ship it.' });
  expect(unread()).toBe(0);
  expect(page(false)[0]!.replies!.map(({ state, undelivered }) => [state, undelivered])).toEqual([['unsure', true], ['sent', undefined]]);
});

it('keeps a failure from a mark made before it was known, and from a reply handed over again', () => {
  session(1);
  said(1, -10);
  const name = nameOf(index.channel.origins(NOW)[0]!.src);
  service.inbox.replied(door(name));
  later = 60_000;
  service.undelivered([{ key: KEY, session: sessionIdFor(1), outcome: 'failed', at: at(1) }]);
  service.inbox.saw([name], NOW + 30_000); // pressed on the hosted page while this Mac was away
  service.inbox.replied(door(name));
  expect(unread()).toBe(1);
  service.inbox.saw([name], NOW + 90_000);
  expect(unread()).toBe(0);
});
