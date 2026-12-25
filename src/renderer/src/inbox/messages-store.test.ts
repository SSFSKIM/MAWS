// The window's messages: what stays where it is while it is read, and what becomes of a mark that did not arrive.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FiledMessage, MessagesList, MessagesMark, MessagesProject } from '@shared/messages/model';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { connectInboxMessages, EVERY_MS, MARK_AFTER_MS, openMessages, readAllMessages, SOON_MS, unreadIn, useInboxMessages, type MessageList } from './messages-store';

const at = (n: number) => new Date(Date.parse('2026-12-25T10:00:00.000Z') + n * 60_000).toISOString();
const PAGE = 3; // the messages one answer holds here

/** The service, as the store meets it: what was told, which of it is read, and whether it answers. */
let told: { id: number; project: string; unread: boolean }[];
let away: boolean;
let marks: MessagesMark[];
let fake: FakeClient;
let off: () => void;
let list: MessageList;
let release: () => void;

const message = ({ id, project, unread }: (typeof told)[number]): FiledMessage => ({ id: String(id), project, unread, kind: 'message', session: { id: `s${id}`, app: null, title: `Session ${id}` }, at: at(id), text: `Message ${id}`, choices: [], answer: null, open: null });
const overview = (): { projects: MessagesProject[] } => ({
  projects: [...new Set(told.map(({ project }) => project))].map((id) => {
    const own = told.filter(({ project }) => project === id);
    return { id, name: id, unread: own.filter(({ unread }) => unread).length, lastAt: at(Math.max(...own.map((one) => one.id))), stamp: JSON.stringify(own) };
  }),
});
const drawn = () => {
  const { unread, read } = list.getState();
  const one = (each: FiledMessage) => `${each.id}${each.unread ? '*' : ''}`;
  return [unread?.map(one) ?? null, read?.map(one) ?? null];
};
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(async () => {
  vi.useFakeTimers();
  told = [1, 2, 3, 4].map((id) => ({ id, project: id === 2 ? 'b' : 'a', unread: id > 2 }));
  away = false;
  marks = [];
  fake = fakeClient({
    'messages.overview': overview,
    'messages.list': ({ projects, of, before }: { projects: string[] | null; of: 'unread' | 'read'; before: string | null }): MessagesList => {
      const all = told.filter((one) => (projects === null || projects.includes(one.project)) && one.unread === (of === 'unread') && (before === null || one.id < Number(before))).sort((a, b) => b.id - a.id);
      return { messages: all.slice(0, PAGE).map(message), more: all.length > PAGE };
    },
    'messages.read': (mark: MessagesMark) => {
      marks.push(mark);
      for (const one of told) if ('ids' in mark ? mark.ids.includes(String(one.id)) : (mark.projects === null || mark.projects.includes(one.project)) && at(one.id) <= mark.through) one.unread = false;
      return overview();
    },
  });
  const { invoke } = fake.client;
  const orAway = ((name, input) => (away ? Promise.reject(new Error('away')) : (invoke as (name: string, input: unknown) => unknown)(name, input))) as typeof invoke;
  off = connectInboxMessages({ ...fake.client, invoke: orAway }, () => true);
  list = openMessages(null);
  release = list.hold();
  await pass(0);
});
afterEach(() => {
  release();
  off();
  vi.useRealTimers();
});

describe('the list', () => {
  it('has the unread, then the read, and keeps each where it was as it is read and as others come', async () => {
    expect(drawn()).toEqual([['4*', '3*'], ['2', '1']]);
    list.seen(['4']);
    expect(drawn(), 'at once, in its place').toEqual([['4', '3*'], ['2', '1']]);
    await pass(MARK_AFTER_MS);
    expect(marks).toEqual([{ ids: ['4'] }]);
    told.push({ id: 5, project: 'b', unread: true });
    told.find(({ id }) => id === 3)!.unread = false; // read elsewhere
    fake.event('messages.changed', {});
    await pass(SOON_MS);
    expect(drawn()).toEqual([['5*', '4', '3'], ['2', '1']]);
    expect(unreadIn(useInboxMessages.getState().projects)).toBe(1);
  });

  it('goes on to the older ones, unread first', async () => {
    told = Array.from({ length: 9 }, (_, i) => ({ id: i + 1, project: 'a', unread: i >= 4 }));
    fake.event('messages.changed', {});
    await pass(SOON_MS);
    const again = openMessages(null);
    const stop = again.hold();
    await pass(0);
    list = again;
    expect(drawn()).toEqual([['9*', '8*', '7*'], null]);
    again.older();
    await pass(0);
    expect(drawn()).toEqual([['9*', '8*', '7*', '6*', '5*'], ['4', '3', '2']]);
    again.older();
    await pass(0);
    expect(drawn()).toEqual([['9*', '8*', '7*', '6*', '5*'], ['4', '3', '2', '1']]);
    expect(again.getState().more).toBe(false);
    stop();
  });

  it('marks all read as far as the count told, and not what came meanwhile', async () => {
    told.push({ id: 6, project: 'a', unread: true });
    readAllMessages(['a']);
    await pass(0);
    expect(told.filter(({ unread }) => unread).map(({ id }) => id)).toEqual([6]);
    expect(drawn()[0]).toEqual(['6*', '4', '3']);
  });
});

describe('a service that does not answer', () => {
  it('is said, keeps what is known, and is handed the marks it missed once it is back', async () => {
    away = true;
    list.seen(['4']);
    await pass(MARK_AFTER_MS);
    expect(useInboxMessages.getState().trouble).toBe(true);
    expect(drawn()).toEqual([['4', '3*'], ['2', '1']]);
    away = false;
    await pass(EVERY_MS.listed);
    expect(useInboxMessages.getState().trouble).toBe(false);
    expect(marks).toEqual([{ ids: ['4'] }]);
    expect(drawn()[0], 'never unread again meanwhile').toEqual(['4', '3*']);
  });
});
