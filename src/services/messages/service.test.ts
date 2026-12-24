// The Messages page's read state (docs/doperpowers/specs/2026-12-24-messages-page-design.md) over a real index: what
// counts as unread, and what a mark made on the page does to the record every surface of the app reads.
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sheetSrc } from '@shared/ipc/schema/channel';
import type { AppSessionId } from '@shared/graph/ids';
import { lastWord, type PersonFacts } from '@shared/triage/facts';
import { metAt } from '@shared/messages/model';
import { sessionIdFor, summary, tempDir } from '../../../test/support/index-fixture';
import { Index } from '../index/index';
import { createMessagesService, type MessagesService } from './service';

const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
const P = 'project-1';

let dir: ReturnType<typeof tempDir>;
let index: Index;
let service: MessagesService;
let show: ReturnType<typeof vi.fn<(id: AppSessionId) => void>>;
let seq: number;

const open = () => {
  index = new Index(join(dir.path, 'index.sqlite'));
  service = createMessagesService({ index, show, now: () => NOW });
};
beforeEach(() => {
  dir = tempDir('maws-messages-');
  show = vi.fn();
  seq = 0;
  open();
});
afterEach(() => {
  index.close();
  dir.dispose();
});

// A session as its transcript tells it: the person's newest prompt, and its newest word to them
const session = (n: number, person: Partial<PersonFacts> = {}) =>
  index.sessions.upsertFromSummary(summary({ sessionId: sessionIdFor(n), person: { v: 5, promptAt: at(-120), presentAt: null, addressed: null, error: null, unsure: null, script: false, ...person } })).record.appId;
const word = (minutes: number) => ({ addressed: { uuid: 'u' as never, at: at(minutes) } });
const said = (n: number, minutes: number, over: { kind?: 'message' | 'question' | 'answered'; call?: string; src?: string; text?: string; project?: string } = {}) => {
  const call = over.src === undefined ? (over.call ?? `toolu_${seq}`) : undefined;
  const entry = index.channel.record({ project: over.project ?? P, appSessionId: null, engineSessionId: sessionIdFor(n), lane: 'A', kind: over.kind ?? 'message', text: over.text ?? `said ${seq}`, at: at(minutes), src: over.src ?? `${P}/w/${seq++}`, ...(call && { call }) }, NOW);
  return entry!.id;
};
const unread = () => service.overview().projects[0]?.unread;
const page = (only = true) => service.project(P, { unread: only, before: null }).messages;

it('counts what a session said since the person’s last word to it, in the last three days, and nothing of an archived one', () => {
  session(1, word(-10));
  const archived = session(2, word(-10));
  index.sessions.update(archived, { archived: true });
  said(1, -130); // before the prompt
  const kept = said(1, -10);
  said(2, -10);
  session(3, { promptAt: null, ...word(-10) });
  said(3, -4 * 24 * 60);
  expect(unread()).toBe(1);
  expect(page().map((message) => message.id)).toEqual([kept]);
  expect(page(false)).toHaveLength(4);
});

it('holds a message read that the app showed live, though sminos wrote it down after the look', () => {
  const id = session(1, word(-10));
  index.sessions.markSeen(id, { messageUuid: null, at: at(-9.9) });
  said(1, -9);
  expect(unread()).toBe(0);
});

it('keeps the older ones unread when the newest is read, across a restart, and moves the app’s look once none is left', () => {
  const id = session(1, word(-10));
  index.sessions.setUnread(id, true);
  const [a, b, c] = [said(1, -30), said(1, -20), said(1, -10)];
  service.read({ project: P, ids: [c] });
  expect(index.sessions.get(id)).toMatchObject({ lastSeen: { at: null }, unread: true, readAhead: ['toolu_2'] });
  index.close();
  open();
  expect(page().map((message) => message.id)).toEqual([b, a]);
  service.read({ project: P, ids: [a, b] });
  const record = index.sessions.get(id)!;
  expect(record).toMatchObject({ lastSeen: { at: at(-10) }, unread: false });
  expect(record.readAhead).toBeUndefined();
  expect(metAt(record)).toBeGreaterThanOrEqual(Date.parse(lastWord(record.person)!.at)); // the app holds it read
  expect(unread()).toBe(0);
});

it('leaves a session unread in the app for a word the page does not hold', () => {
  const id = session(1, word(-5)); // a turn's own answer, five minutes after the message
  index.sessions.setUnread(id, true);
  service.read({ project: P, ids: [said(1, -10)] });
  expect(index.sessions.get(id)).toMatchObject({ lastSeen: { at: at(-10) }, unread: true });
});

it('marks a project read up to what the tab knew, and nothing said since', () => {
  session(1, word(-1));
  said(1, -10);
  session(2, word(-10));
  said(2, -9);
  said(1, -1);
  service.read({ project: P, through: at(-9) });
  expect(page().map((message) => message.at)).toEqual([at(-1)]);
});

it('does not move the look past an unread message of the same session in another project', () => {
  const id = session(1, word(-10));
  said(1, -20, { project: 'project-2' });
  service.read({ project: P, ids: [said(1, -10)] });
  expect(index.sessions.get(id)!.lastSeen.at).toBeNull();
});

it('tells a question’s answer, and where one still waits', () => {
  session(1);
  const src = (kind: 'question' | 'answered', id: string) => sheetSrc(P, sessionIdFor(1), id, kind);
  said(1, -30, { kind: 'question', call: 'toolu_q' });
  said(1, -29, { kind: 'answered', call: 'toolu_q', text: 'The user answered: "Which?"="This one". Read the answers carefully — they may request changes.' });
  said(1, -20, { kind: 'question', src: src('question', 'q1') });
  said(1, -10, { kind: 'question', src: src('question', 'q2') });
  said(1, -9, { kind: 'answered', src: src('answered', 'q2'), text: 'Dismissed' });
  expect(page(false).map(({ answer, open, unread }) => ({ answer, open, unread }))).toEqual([
    { answer: 'Dismissed', open: null, unread: false },
    { answer: null, open: 'sheet', unread: true },
    { answer: '"Which?"="This one"', open: null, unread: false },
  ]);
});

it('pages through the older ones, and shows a session it has a record of', () => {
  const id = session(1, { promptAt: null, ...word(0) });
  const ids = Array.from({ length: 50 }, (_, i) => said(1, i - 60));
  const first = service.project(P, { unread: true, before: null });
  const rest = service.project(P, { unread: true, before: first.messages.at(-1)!.id });
  expect([...first.messages, ...rest.messages].map((message) => message.id)).toEqual([...ids].reverse());
  expect([first.more, rest.more]).toEqual([true, false]);
  expect(service.open(id)).toBe(true);
  expect(show).toHaveBeenCalledWith(id);
  expect(service.open('none')).toBe(false);
});
