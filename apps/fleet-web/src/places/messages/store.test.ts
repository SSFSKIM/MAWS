// What the hosted Messages page makes of what the copy holds (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md,
// sections 2 and 3), where a scripted machine does not reach (e2e/messages.spec.ts): the ends of a `read` press and of a
// reply, a session gone on while the owner writes to it, and a reply's words held back told apart from words not read yet.
import { expect, it, vi } from 'vitest';
import type { StoreRead } from 'org-protocol';
import { INBOX_KIND } from '@shared/inbox-store/records';
import { readPresses, replyPress } from '@shared/inbox-store/press';
import type { CopiedPress, MachineCopy } from '@shared/store-client/copy';
import { createHostedMessages, MARK_AFTER_MS, unsent, type HostedDeps } from './store';

const AT = '2026-12-27T10:00:00.000Z';
const MAC = 'm-0123456789abcdef';
const names = ['a', 'b', 'c', 'd'].map((letter) => `m${letter.repeat(21)}`);

const answered = { key: 'press', state: 'answered', at: AT } as const;
const receipt = (read: string[]) => ({ ...answered, receipt: { v: 1, key: 'k', act: 'read', read }, verdicts: {} });

/** The page over one machine, whose hub holds `now` and whose copy here holds `held`. */
function page(now: StoreRead[], held: () => StoreRead[], press = vi.fn<HostedDeps['acts']['press']>(async () => ({ sent: 'recorded', press: 'sent' })), cancelPress = vi.fn<HostedDeps['acts']['cancelPress']>()) {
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
  const messages = createHostedMessages({ copy, acts: { press, again: () => {}, cancelPress } });
  return { messages, press, cancelPress, move: (next: CopiedPress[] = []) => ((presses = next), changed()) };
}
const record = (id: string, body: Record<string, unknown>, digest = 'a') => ({ envelope: { v: 1, kind: INBOX_KIND, id, whose: { of: 'machine' }, lapses: null, bytes: [] }, body, digest: digest.repeat(64) }) as StoreRead;
const uuid = (n: number) => `5eed0000-0000-4000-8000-00000000000${n}`;
const text = (digest = 'a') => record('text/1', { v: 1, is: 'text', day: '2026-12-27', words: [{ name: names[0], text: 'Told.' }] }, digest);
const head = (messages: Record<string, unknown>[], session: string | null = null) =>
  record('head/1', { v: 1, is: 'head', day: '2026-12-27', project: { id: 'p', name: 'P' }, sessions: [{ id: session, title: '' }], messages: messages.map((message) => ({ session: 0, kind: 'message', at: AT, unread: true, answered: false, open: null, words: ['text/1'], ...message })) });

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
  const heads = head([{ name: names[0], replies: [{ key: uuid(1), at: AT, state: 'sent', why: null }] }]);
  let held = [heads, text('a')]; // read before the reply was made
  const { messages, move } = page([heads, text('b')], () => held);
  messages.show('p');
  const settled = () => messages.state().shown!.messages!.map((message) => [message.coming, message.settled]);
  expect(settled()).toEqual([[false, false]]);
  held = [heads, text('b')];
  move();
  expect(settled()).toEqual([[false, true]]);
});

it('a mark that did not take is sent again at the next look at its message, and not during the same one', async () => {
  vi.useFakeTimers();
  const heads = [head([{ name: names[0] }]), text()];
  const { messages, press, move } = page(heads, () => heads);
  messages.show('p');
  const id = `${MAC}/${names[0]}`;
  const look = async () => {
    messages.seen([id]);
    await vi.advanceTimersByTimeAsync(MARK_AFTER_MS);
    move([{ key: 'press-0000', record: null, recorded: AT, lines: null, standing: { ...answered, refusal: 'read-only' } }]);
    return press.mock.calls.length;
  };
  expect(await look()).toBe(1);
  expect(messages.state().projects![0]!.unread).toBe(1);
  expect(await look()).toBe(1);
  messages.left(id);
  expect(await look()).toBe(2);
  messages.show(null);
  messages.show('p');
  expect(await look()).toBe(3);
  vi.useRealTimers();
});

it('signs only the person’s words for the session shown when they began writing', async () => {
  let held = [head([{ name: names[0] }], uuid(1)), text()];
  const { messages, press, move } = page(held, () => held);
  messages.show('p');
  const id = `${MAC}/${names[0]}`;
  messages.replies.begin(id);
  expect(messages.state().shown!.messages![0]!.replyMax).toBe(20_000);
  messages.replies.write(id, 'Good.\n');
  held = [head([{ name: names[0] }], uuid(2)), text()];
  move();
  expect(messages.state().shown!.messages![0]).toMatchObject({ session: { id: uuid(2) }, writingTo: { moved: true } });
  messages.replies.send(id);
  await vi.waitFor(() => expect(messages.replies.draft(id)).toBeNull());
  expect(press.mock.calls[0]![0]).toMatchObject({ machine: MAC, record: names[0], lines: [{ session: uuid(1), text: 'Good.' }] });
});

it('a refused reply stands under a later one until it is dismissed or sent again from its words, and only the door’s refusal says it did not go', async () => {
  const heads = [head([{ name: names[0] }], uuid(1)), text()];
  const { messages, move } = page(heads, () => heads);
  messages.show('p');
  const reply = (n: number, standing: CopiedPress['standing']): CopiedPress => ({ key: `press-000${n}`, record: names[0]!, recorded: `2026-12-27T10:0${n}:00.000Z`, lines: replyPress(names[0]!, uuid(1), `Words ${n}`).lines, standing });
  const door = (n: number, verdict: Record<string, unknown>) => reply(n, { ...answered, receipt: { v: 1, key: uuid(n), act: 'reply', ...verdict }, verdicts: {} });
  move([door(1, { verdict: 'refused', words: 'This session has ended.' }), reply(2, { ...answered, refusal: 'read-only' }), door(3, { verdict: 'refused', words: 'This session has ended.' }), reply(4, { state: 'waiting' })]);
  const message = () => messages.state().shown!.messages![0]!;
  const sent = () => message().sent.map(({ press }) => press);
  expect(sent()).toEqual(['press-0001', 'press-0002', 'press-0003', 'press-0004']);
  expect(message().sent.filter(({ standing }) => unsent(standing)).map(({ press }) => press)).toEqual(['press-0001', 'press-0003']);
  messages.dismiss(message().sent[1]!);
  expect(sent()).toEqual(['press-0001', 'press-0003', 'press-0004']);
  messages.rewrite(message(), message().sent[0]!);
  const id = message().id;
  expect(messages.replies.draft(id)).toMatchObject({ text: 'Words 1' });
  messages.replies.send(id);
  await vi.waitFor(() => expect(sent()).toEqual(['press-0003', 'press-0004']));
});

it('a cancelled reply’s words go back to the box for the message as it was drawn, though its own words are on their way here again; with another in the box they stay under it', async () => {
  let held = [head([{ name: names[0] }], uuid(1)), text()];
  const { messages, press, cancelPress, move } = page(held, () => held);
  messages.show('p');
  const message = () => messages.state().shown!.messages![0]!;
  const reply = (key: string, words: string, standing: CopiedPress['standing']): CopiedPress => ({ key, record: names[0]!, recorded: AT, lines: replyPress(names[0]!, uuid(1), words).lines, standing });
  const cancelled = { ...answered, end: 'cancelled' } as const;
  const older = 'Reply to your message of 2026-12-26 09:00:\n> Told.\n\nOne.';
  move([reply('press-0001', older, { state: 'waiting' }), reply('press-0002', 'Two.', { state: 'waiting' })]);
  cancelPress.mockImplementation(async () => {
    held = [held[0]!];
    move([reply('press-0001', older, cancelled), reply('press-0002', 'Two.', { state: 'waiting' })]);
    return cancelled;
  });
  const { id, sent } = message();
  const [one, two] = sent;
  messages.cancel(message(), one!);
  await vi.waitFor(() => expect(messages.replies.draft(id)?.text).toBe('One.'));
  expect(message()).toMatchObject({ coming: true, writingTo: { moved: false } });
  expect(message().replyMax).toBeGreaterThan(0);

  cancelPress.mockImplementation(async () => (move([reply('press-0001', older, cancelled), reply('press-0002', 'Two.', cancelled)]), cancelled));
  messages.cancel(message(), two!);
  await vi.waitFor(() => expect(message().sent).toMatchObject([{ press: 'press-0002', text: 'Two.', standing: { is: 'cancelled' } }]));
  expect(messages.replies.draft(id)?.text).toBe('One.');
  messages.replies.send(id);
  await vi.waitFor(() => expect(press).toHaveBeenCalledOnce());
  expect(press.mock.calls[0]![0].lines).toMatchObject([{ session: uuid(1), text: 'One.' }]);
});

it('reading everything on screen of a project with more unread than two pages hold leaves it on screen', () => {
  const many = Array.from({ length: 100 }, (_, n) => ({ name: `m${String(n).padStart(21, '0')}`, at: new Date(Date.parse(AT) + n * 60_000).toISOString() }));
  const heads = [head(many), record('text/1', { v: 1, is: 'text', day: '2026-12-27', words: many.map(({ name }) => ({ name, text: 'Told.' })) })];
  const { messages } = page(heads, () => heads);
  messages.show('p');
  const read = messages.state().shown!.messages!.map(({ id }) => id);
  messages.seen(read);
  expect(messages.state().projects![0]!.unread).toBe(100 - read.length);
  expect(messages.state().shown!.messages!.map(({ id }) => id)).toEqual(expect.arrayContaining(read));
});
