// UX wave U4a (docs/doperpowers/plans/2026-11-12-ux-wave-U4a-composer.md, M1; Interfaces B; decisions 32 and 34): what
// the normaliser makes of a message sent now, over the three probe passes' recorded sessions
// (spikes/protocol-probe/fixtures/uxwave/u4p1-*, u4p2-*, u4p3-*). An end is marked `endedForMessage` by what the frames
// show, never by an interrupt having been asked; several waiting messages the engine writes as one are forwarded as
// that one message, with `joined`; a replay that is an echo of the host's own frame emits nothing.
import { describe, expect, it } from 'vitest';
import { SessionEventSchema, type SessionEvent } from '@shared/graph/events';
import type { AppSessionId, MessageUuid } from '@shared/graph/ids';
import type { JournalRow } from '@shared/wire/journal';
import { consentMessage } from '@shared/engine/arrival';
import { loadUxwaveJournal } from '../../test/support/fixtures';
import { Normalizer } from './normalizer';

type Message = Extract<SessionEvent, { kind: 'user.message' }>;

/** A journal's events through a fresh normaliser, each valid X1. */
function live(rows: JournalRow[]): SessionEvent[] {
  const n = new Normalizer({ appSessionId: 'app-u4' as AppSessionId, launchId: 'L1', sessionId: null });
  const events = rows.flatMap((row) => n.push(row));
  for (const event of events) SessionEventSchema.parse(event);
  return events;
}

const eventsOf = new Map<string, SessionEvent[]>();
const events = (name: string): SessionEvent[] => {
  if (!eventsOf.has(name)) eventsOf.set(name, live(loadUxwaveJournal(name)));
  return eventsOf.get(name)!;
};
/** The main lane's `turn.ended` at the `result` row's seq. */
const endAt = (name: string, seq: number) => {
  const end = events(name).find((event) => event.kind === 'turn.ended' && event.seq === seq && event.parentToolUseId === null);
  expect(end, `${name}: no turn.ended at seq ${seq}`).toBeDefined();
  return end as Extract<SessionEvent, { kind: 'turn.ended' }>;
};
const uuidAt = (name: string, seq: number) => (loadUxwaveJournal(name).find((row) => row.seq === seq)!.frame as { uuid: MessageUuid }).uuid;
const humanMessages = (name: string, seq: number) => events(name).filter((event): event is Message => event.kind === 'user.message' && event.seq === seq && event.origin === 'human');

describe('a marked end: the turn a sent-now message ended (Interfaces B)', () => {
  // [fixture, the result's seq, marked]: one case per way an end is marked or not, from the three tables of Interfaces B
  const cases: [string, number, boolean][] = [
    ['u4p1-a-seeded-1', 46, true], // send-now behind a command: success, aborted_tools
    ['u4p1-c-seeded-1', 134, true], // send-now while the model writes: error_during_execution, aborted_streaming
    ['u4p1-f-seeded-1', 46, true], // a `now` frame
    ['u4p1-c0-seeded-1', 140, false], // a Stop
    ['u4p1-h-seeded-2', 45, true], // the send-now's end
    ['u4p1-h-seeded-2', 61, false], // then a Stop after the sent message had started
    ['u4p2-k-mcp-1', 132, false], // an MCP call moved, the message read in the same turn: completed
    ['u4p2-stop-inflight-1', 48, false], // a plain interrupt that holds nothing, before the move
  ];

  it.each(cases)('%s: the end at seq %i is marked: %s', (name, seq, marked) => {
    const end = endAt(name, seq);
    if (marked) expect(end.endedForMessage).toBe(true);
    else expect(end).not.toHaveProperty('endedForMessage');
  });
});

describe('the messages the engine joins are forwarded as the one message it wrote (decision 32 b)', () => {
  it('u4p2-two-1-1: nothing at the first’s replay (53, an echo); at 60 the second’s uuid, both texts, joined naming the first', () => {
    const first = uuidAt('u4p2-two-1-1', 37);
    const second = uuidAt('u4p2-two-1-1', 40);
    expect(humanMessages('u4p2-two-1-1', 53)).toEqual([]);
    expect(humanMessages('u4p2-two-1-1', 60)).toEqual([
      expect.objectContaining({
        messageUuid: second, isReplay: true, isSynthetic: false, origin: 'human', bash: null, joined: [first],
        content: 'Reply with the single word PINEAPPLE, then carry on with what you were doing.\nReply with the single word MANGO, then carry on with what you were doing.',
      }),
    ]);
  });

  it('a turn’s ordinary end joins too: u4p3-end2-1 at 685, u4p3-end3-1 at 517 naming the first two, their own echoes emitting nothing', () => {
    expect(humanMessages('u4p3-end2-1', 679)).toEqual([]);
    expect(humanMessages('u4p3-end2-1', 685)).toMatchObject([{ messageUuid: uuidAt('u4p3-end2-1', 513), joined: [uuidAt('u4p3-end2-1', 510)] }]);
    expect([...humanMessages('u4p3-end3-1', 509), ...humanMessages('u4p3-end3-1', 510)]).toEqual([]);
    expect(humanMessages('u4p3-end3-1', 517)).toMatchObject([{ messageUuid: uuidAt('u4p3-end3-1', 123), joined: [uuidAt('u4p3-end3-1', 117), uuidAt('u4p3-end3-1', 120)] }]);
  });

  it('no message the host wrote is drawn twice: every other replay of its own frames is an echo', () => {
    for (const name of ['u4p1-a-seeded-1', 'u4p2-a-1', 'u4p2-k-text-1', 'u4p2-stop-moved-1', 'u4p3-mirror-1']) {
      const forwarded = events(name).filter((event): event is Message => event.kind === 'user.message' && event.isReplay && event.origin === 'human');
      expect(forwarded, name).toEqual([]);
    }
  });
});

// UX wave U1c, M1 (docs/doperpowers/plans/2026-11-15-ux-wave-U1c-approve-and-retry.md, Design 2 and Interfaces §C, 4;
// Acceptance 14): an approval survives the engine's joining of waiting messages on the live route. Probe B's recordings
// (findings-uxwave-u1c-during-turn.txt): mid-turn the waiting messages are not joined, each its own frame's message; at
// the turn's end the first uuid is replayed with its own text, an echo, and the second with the joined text, which
// carries the marks the host put on each frame it wrote, in the joined order.
describe('a joined message carries the consent marks of the frames the host wrote (U1c)', () => {
  const GRANT = (n: string) => ({ class: 'consent', kind: 'command', subject: `curl -s -o marker-${n}.txt "https://example.com/?maws-probe-marker-${n}"` });
  const OTHER = 'Also say the word EXTRA when done.';

  it('u1c-b-joinend-grant-first-1: nothing at the grant’s own replay (345); at 350 the second’s uuid, the joined text, joined naming the grant, and the grant’s mark', () => {
    const [grant, other] = [uuidAt('u1c-b-joinend-grant-first-1', 166), uuidAt('u1c-b-joinend-grant-first-1', 168)];
    expect(humanMessages('u1c-b-joinend-grant-first-1', 345)).toEqual([]);
    expect(humanMessages('u1c-b-joinend-grant-first-1', 350)).toEqual([
      expect.objectContaining({ messageUuid: other, isReplay: true, joined: [grant], content: `${consentMessage('command', GRANT('1').subject)}\n${OTHER}`, arrival: [GRANT('1')] }),
    ]);
  });

  it('u1c-b-twoend-1: two grants joined at 405 carry both marks, the members’ own, in the joined order', () => {
    const [a, b] = [uuidAt('u1c-b-twoend-1', 260), uuidAt('u1c-b-twoend-1', 262)];
    expect(humanMessages('u1c-b-twoend-1', 400)).toEqual([]);
    expect(humanMessages('u1c-b-twoend-1', 405)).toEqual([expect.objectContaining({ messageUuid: b, joined: [a], arrival: [GRANT('1a'), GRANT('1b')] })]);
  });
});
