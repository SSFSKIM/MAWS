// What the hosted Messages page makes of what the copy holds (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md,
// sections 2 and 3), where a scripted machine does not reach (e2e/messages.spec.ts): the ends of a `read` press, and a
// reply's words held back told apart from words not read yet.
import { expect, it } from 'vitest';
import type { StoreRead } from 'org-protocol';
import { INBOX_KIND } from '@shared/inbox-store/records';
import { readPresses } from '@shared/inbox-store/press';
import type { CopiedPress, MachineCopy } from '@shared/store-client/copy';
import { createHostedMessages, type HostedDeps } from './store';

const AT = '2026-12-27T10:00:00.000Z';
const MAC = 'm-0123456789abcdef';
const names = ['a', 'b', 'c', 'd'].map((letter) => `m${letter.repeat(21)}`);

const answered = { key: 'press', state: 'answered', at: AT } as const;
const receipt = (read: string[]) => ({ ...answered, receipt: { v: 1, key: 'k', act: 'read', read }, verdicts: {} });

/** The page over one machine, whose hub holds `now` and whose copy here holds `held`. */
function page(now: StoreRead[], held: () => StoreRead[]) {
  const mac: MachineCopy = {
    ref: MAC,
    name: 'studio',
    store: true,
    indexed: true,
    heard: AT,
    silent: false,
    kinds: [{ kind: INBOX_KIND, form: 'whole', records: now.map(({ envelope, digest }) => ({ id: envelope.id, digest })), listed: AT, status: { on: true, readOnly: false, set: null }, private: 0 }],
    presses: [],
  };
  let presses: CopiedPress[] = [];
  let changed = () => {};
  const copy: HostedDeps['copy'] = {
    machines: () => [mac],
    rostered: () => true,
    records: held,
    read: () => true,
    pressed: () => true,
    ask: () => {},
    presses: () => presses,
    subscribe: (listener) => ((changed = listener), () => {}),
    live: () => true,
    feedDown: () => false,
  };
  const messages = createHostedMessages({ copy, acts: {} as HostedDeps['acts'] });
  return { messages, move: (next: CopiedPress[] = []) => ((presses = next), changed()) };
}
const record = (id: string, body: Record<string, unknown>, digest = 'a') => ({ envelope: { v: 1, kind: INBOX_KIND, id, whose: { of: 'machine' }, lapses: null, bytes: [] }, body, digest: digest.repeat(64) }) as StoreRead;
const head = (messages: Record<string, unknown>[]) =>
  record('head/1', { v: 1, is: 'head', day: '2026-12-27', project: { id: 'p', name: 'P' }, sessions: [{ id: null, title: '' }], messages: messages.map((message) => ({ session: 0, kind: 'message', at: AT, unread: true, answered: false, open: null, words: ['text/1'], ...message })) });

it('a mark counts while its press waits or is handed, then as its receipt says; one refused, cancelled or expired takes back its own alone', () => {
  const heads = [head(names.map((name) => ({ name })))];
  const { messages, move } = page(heads, () => heads);
  const unreadWith = (...standings: CopiedPress['standing'][]) => {
    move(standings.map((standing, n) => ({ key: `press-000${n}`, record: null, recorded: AT, lines: readPresses([names[n]!])[0]!.lines, standing })));
    return messages.state().projects![0]!.unread;
  };
  expect(unreadWith()).toBe(4);
  expect(unreadWith({ state: 'waiting' }, { state: 'handed' }, receipt([names[2]!]))).toBe(1);
  expect(unreadWith(receipt([]))).toBe(4); // a message its machine no longer has
  expect(unreadWith({ state: 'waiting' }, { ...answered, refusal: 'read-only' }, { ...answered, end: 'cancelled' }, { ...answered, end: 'expired' })).toBe(3);
});

it('a reply without its words is one its machine keeps back only once the record read is the one the hub has now', () => {
  const heads = head([{ name: names[0], replies: [{ key: '5eed0000-0000-4000-8000-000000000001', at: AT, state: 'sent', why: null }] }]);
  const text = (digest: string) => record('text/1', { v: 1, is: 'text', day: '2026-12-27', words: [{ name: names[0], text: 'Told.' }] }, digest);
  let held = [heads, text('a')]; // read before the reply was made
  const { messages, move } = page([heads, text('b')], () => held);
  messages.show('p');
  const settled = () => messages.state().shown!.messages!.map((message) => [message.coming, message.settled]);
  expect(settled()).toEqual([[false, false]]);
  held = [heads, text('b')];
  move();
  expect(settled()).toEqual([[false, true]]);
});
