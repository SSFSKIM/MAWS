// What the hosted Messages page counts as read (docs/doperpowers/specs/2026-12-27-hosted-messages-design.md, section 3):
// a head's word, less what the owner's own `read` presses name as long as those stand. Waiting and applied in a browser
// are e2e/messages.spec.ts's; here, the ends a scripted Mac does not reach.
import { expect, it } from 'vitest';
import type { StoreRead } from 'org-protocol';
import { INBOX_KIND } from '@shared/inbox-store/records';
import { readPresses } from '@shared/inbox-store/press';
import type { CopiedPress, MachineCopy } from '@shared/store-client/copy';
import { createHostedMessages, type HostedDeps } from './store';

const AT = '2026-12-27T10:00:00.000Z';
const MAC = 'm-0123456789abcdef';
const names = ['a', 'b', 'c', 'd'].map((letter) => `m${letter.repeat(21)}`);

it('a mark counts while its press waits, is handed or is applied; one refused, cancelled or expired takes back its own alone', () => {
  const head = {
    v: 1,
    is: 'head',
    day: '2026-12-27',
    project: { id: 'p', name: 'P' },
    sessions: [{ id: null, title: '' }],
    messages: names.map((name) => ({ name, session: 0, kind: 'message', at: AT, unread: true, answered: false, open: null, words: ['text/1'] })),
  };
  const record = { envelope: { v: 1, kind: INBOX_KIND, id: 'head/1', whose: { of: 'machine' }, lapses: null, bytes: [] }, body: head, digest: 'a'.repeat(64) } as StoreRead;
  const mac: MachineCopy = {
    ref: MAC,
    name: 'studio',
    store: true,
    indexed: true,
    heard: AT,
    silent: false,
    kinds: [{ kind: INBOX_KIND, form: 'whole', records: [], listed: AT, status: { on: true, readOnly: false, set: null }, private: 0 }],
    presses: [],
  };
  let presses: CopiedPress[] = [];
  let changed = () => {};
  const copy: HostedDeps['copy'] = {
    machines: () => [mac],
    rostered: () => true,
    records: () => [record],
    read: () => true,
    pressed: () => true,
    ask: () => {},
    presses: () => presses,
    subscribe: (listener) => ((changed = listener), () => {}),
    live: () => true,
    feedDown: () => false,
  };
  const messages = createHostedMessages({ copy, acts: {} as HostedDeps['acts'] });
  const unreadWith = (...standings: CopiedPress['standing'][]) => {
    presses = standings.map((standing, n) => ({ key: `press-000${n}`, record: null, recorded: AT, lines: readPresses([names[n]!])[0]!.lines, standing }));
    changed();
    return messages.state().projects![0]!.unread;
  };
  const answered = { key: 'press', state: 'answered', at: AT } as const;
  expect(unreadWith()).toBe(4);
  expect(unreadWith({ state: 'waiting' }, { state: 'handed' }, { ...answered, receipt: { v: 1, key: 'k', act: 'read', read: [names[2]!] }, verdicts: {} })).toBe(1);
  expect(unreadWith({ state: 'waiting' }, { ...answered, refusal: 'read-only' }, { ...answered, end: 'cancelled' }, { ...answered, end: 'expired' })).toBe(3);
});
