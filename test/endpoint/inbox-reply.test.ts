// A hosted Messages reply, from the page's press through the words door to what the Messages service keeps.
import type { Press } from 'org-protocol';
import { expect, it } from 'vitest';
import { replyPress } from '@shared/inbox-store/press';
import type { DoorReply } from '@shared/inbox-store/source';
import { InboxKind } from '../../src/endpoint/inbox/kind';

const message = `m${'a'.repeat(21)}`;
const session = '5eed0000-0000-4000-8000-0000000000a1';
const recorded = '2026-12-31T10:00:00.000Z';

it.each<[number, string, string, string]>([
  [1, 'lane', 'released for memory', 'sent'],
  [1, 'cwd', 'its directory is gone', 'held'],
  [2, 'lane', 'released for memory', 'sent'],
  [2, 'app-stop', 'stopped by its person', 'held'],
  [2, 'app-fault', 'its engine failed', 'held'],
  [2, 'app', 'its engine is not running', 'held'],
])('words set %i: %s (%s) is kept as %s', async (set, hold, words, state) => {
  const press: Press = { v: 1, key: 'press-1', org: 'org-1', machine: 'machine-1', member: 'owner', device: 'device-1', signed: recorded, sig: { kid: 'k1', value: 'AAAA' }, ...replyPress(message, session, 'go on') };
  const key = press.lines[0]!.key;
  const verdict = { v: 1, key, act: 'reply', verdict: 'applied', delivery: 'held', hold, words };
  const kept: DoorReply[] = [];
  const { kind } = new InboxKind({
    on: true,
    now: () => Date.parse(recorded),
    log: () => {},
    filesPlace: () => null,
    machineOwners: () => ({ owners: Promise.resolve(['owner']), stands: () => true }),
    source: {
      mark: () => '1', watch: () => () => {}, read: async () => null, saw: async () => null, file: async () => null,
      async replied(reply) {
        kept.push(reply);
        return true;
      },
    },
    door: {
      doorSet: async () => ({ is: 'set', set, acts: ['reply'], token: 'installed' }),
      act: async () => ({ started: true, timedOut: false, code: 0, stdout: JSON.stringify(verdict) }),
    },
  });
  expect(await kind.admit(press)).toMatchObject({ ok: true, target: { of: 'converse', session, machine: true } });
  expect(await kind.door(press, { recorded, files: new Map(), holds: () => true })).toEqual({ is: 'receipt', receipt: verdict });
  expect(kept).toEqual([{ key, message, session, text: 'go on', state, why: state === 'held' ? words : null }]);
});
