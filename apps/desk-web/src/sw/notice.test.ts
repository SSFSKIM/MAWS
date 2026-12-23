import { describe, expect, it } from 'vitest';
import type { OwnerNotice } from 'desk-hub/protocol';
import { describeNotice, landingOf, noticeUrl, parseNotice, type Notice } from './notice';

const PROJECT = 'b6d0c2a4-5e1f-4a3b-9c8d-7e6f5a4b3c2d';
const SESSION = '67646a1b-2f5e-4c1d-8a3b-9c0d1e2f3a4b';
const question: Notice = { v: 1, project: PROJECT, session: SESSION, alias: 'maws-45', kind: 'question', request: 'toolu_01ABC' };
const permission: Notice = { ...question, kind: 'permission', request: 'toolu_02DEF' };
const message: Notice = { v: 1, project: PROJECT, session: SESSION, alias: 'maws-45', kind: 'message', event: { writer: `mini/${SESSION}`, seq: 42 } };
// A question the hub pushed from the log's `question` event (MAWS's async ask, which nothing raises): its event, no request.
const asked: Notice = { v: 1, project: PROJECT, session: SESSION, alias: 'maws-45', kind: 'question', event: { writer: `mini/${SESSION}`, seq: 43 } };

describe('parseNotice', () => {
  it('takes the three kinds the hub sends', () => {
    expect(parseNotice(question)).toEqual(question);
    expect(parseNotice(permission)).toEqual(permission);
    expect(parseNotice(message)).toEqual(message);
  });

  it('takes a question that points to its log event instead of a request; a permission still needs its request', () => {
    expect(parseNotice(asked)).toEqual(asked);
    expect(parseNotice({ ...asked, kind: 'permission' })).toBeNull();
    expect(parseNotice({ ...asked, event: { writer: `mini/${SESSION}`, seq: 0 } })).toBeNull();
  });

  it('refuses what does not point to a card', () => {
    const refused: unknown[] = [
      null,
      'text',
      { ...question, v: 2 },
      { ...question, project: '' },
      { ...question, session: 3 },
      { ...question, kind: 'other' },
      { ...question, request: undefined },
      { ...question, alias: 7 },
      { ...message, event: undefined },
      { ...message, event: { writer: 'mini/x', seq: 0 } },
      { ...message, event: { writer: 'mini/x', seq: 1.5 } },
      { ...message, event: { writer: '', seq: 3 } },
    ];
    for (const value of refused) expect(parseNotice(value), JSON.stringify(value)).toBeNull();
  });
});

describe('noticeUrl and landingOf', () => {
  it("opens a message in its session's channel by its writer and seq", () => {
    const url = noticeUrl(message);
    const parsed = new URL(url, 'https://desk.example');
    expect(parsed.pathname).toBe(`/p/${PROJECT}/s/${SESSION}`);
    expect(landingOf(parsed.search)).toEqual({ kind: 'event', writer: `mini/${SESSION}`, seq: 42 });
  });

  it('encodes ids that are not URL-safe and reads them back', () => {
    const odd: Notice = { ...question, project: 'a/b c', session: 's?1', request: 'r&x=1#y' };
    const parsed = new URL(noticeUrl(odd), 'https://desk.example');
    expect(parsed.pathname).toBe('/p/a%2Fb%20c/s/s%3F1');
    expect(landingOf(parsed.search)).toEqual({ kind: 'request', request: 'r&x=1#y' });
  });
});

describe('describeNotice', () => {
  it('tags one notification per card, so a repeat replaces it', () => {
    expect(describeNotice(question).options.tag).toBe(`${PROJECT}/request/toolu_01ABC`);
    expect(describeNotice(message).options.tag).toBe(`${PROJECT}/event/mini/${SESSION}/42`);
    expect(describeNotice(asked).options.tag).toBe(`${PROJECT}/event/mini/${SESSION}/43`);
  });
});

// The hub's v2 push (RL §7.4, `Registry.notify`'s `OwnerNotice`, pinned by desk-hub's `push-owners.test.ts`): no `v`, no
// alias, no name, no count; `machine` is the machine's ref.
describe('the v2 notice', () => {
  const MACHINE = 'm_8f3a2c1d9e7b6a54';
  const wrote: OwnerNotice = { project: PROJECT, machine: MACHINE, session: SESSION, kind: 'wrote' };

  it('draws a session that wrote as a pointer to MAWS, landing on the cards list', () => {
    const shown = describeNotice(parseNotice(wrote));
    expect(shown.title).toBe('A session sent you a message');
    expect(shown.options.body).toBe('Open MAWS to read it');
    expect(shown.options.tag).toBe(`wrote/${MACHINE}/${SESSION}`);
    expect(shown.options.data).toEqual({ url: '/cards' });
  });
});
