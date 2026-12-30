import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { AgentId, AppSessionId, ParentToolUseId, SessionId } from '@shared/graph/ids';
import type { SessionEvent } from '@shared/graph/events';
import { lightOf } from '@shared/graph/light-event';
import { parseTranscriptRecord } from '@shared/wire/transcript';
import { createBackfillContext, recordToEvents } from '../../../../engine-host/fs/backfill';
import { setAgentWorkClient } from './client';
import { RELAY_ADDRESS_REFUSED, relayText, restoreDraft, type PeerTarget } from './model/relay';
import { createRelayStore, GAP_RETRY_MS, relayKey } from './relay-store';
import { peerRelayKey } from './relay-store'; // E7
import type { PartLaunch } from '../../lane-b/open-launch';
import { useSessions } from '../../stores/sessions';
import { useTranscriptStore } from '../../stores/transcript';
import { event, recordedReceiptRecord, REPLAY_LAUNCH, replayed } from '../../../../../test/support/agents-events';
import { status } from '../../../../../test/support/builders';
import { fakeAgentWorkClient, type FakeAgentWorkClient } from './fake-work-client';

const A = 'A' as AppSessionId;
const recorded = replayed('pass3', 'relay-to-child');
const between = (from: number, to: number) => recorded.filter((e) => e.seq !== null && e.seq > from && e.seq <= to);
const LOOPER = { agentId: 'a7aea42f9bed9b3ea' as AgentId, name: null }; // the idle case: steer at 150 (uuid 2fb7478b…), SendMessage at 196
const WALKER = { agentId: 'accea5ba03e220b64' as AgentId, name: null }; // the foreground case: steer at 454 (uuid e58f0d75…), ended 517, SendMessage 543, resumed 548
const IDLE_UUID = '2fb7478b-2a11-4ae1-8e85-588fd92bd1d3';
const FOREGROUND_UUID = 'e58f0d75-f2f8-428b-b42d-c725406929a5';

let fake: FakeAgentWorkClient;
let relays: ReturnType<typeof createRelayStore>;
const relayOf = (agent: { agentId: AgentId }) => relays.getState().relays.get(relayKey(A, agent.agentId));
const stateOf = (agent: { agentId: AgentId }) => relayOf(agent)?.state;
const send = async (agent: { agentId: AgentId; name: string | null }, text: string, uuid: string, parentTurnOpen = false) => {
  const sent = relays.getState().send(A, agent, text, parentTurnOpen);
  await fake.answer('steer', { messageUuid: uuid });
  await sent;
};
const batch = (events: SessionEvent[]) => fake.batch('A', events);

beforeEach(() => {
  fake = fakeAgentWorkClient();
  setAgentWorkClient(fake.client);
  relays = createRelayStore();
});

afterEach(() => setAgentWorkClient(null));

describe('relay store', () => {
  it('moves to forwarded on the recorded SendMessage with the parent rounds counted per message, and rests there with no receipt (O3)', async () => {
    await send(LOOPER, 'Say PING in your next inbox line', IDLE_UUID);
    batch(between(150, 200));
    expect(stateOf(LOOPER)).toMatchObject({ kind: 'forwarded', toolUseId: 'toolu_01Qaxf8jouoxCCBVYbapoat5', forwardedAt: '2026-09-29T15:47:32.278Z', parentRounds: 2, childEndedAt: null });
    batch(between(200, 290)); // the child's next rounds: it acted on the message (seq 225) but no receipt reaches the wire
    expect(stateOf(LOOPER)?.kind).toBe('forwarded');
    expect(fake.listeners()).toBe(1);
  });

  // Debt wave 4: the recorded receipt (R1's queued_command attachment in the looping child's transcript, seq 232 and
  // 351) through C4's backfill, as the child's follower delivers it.
  describe('a live child’s receipt from its transcript', () => {
    const receipt = (kase: 'idle' | 'busy') => {
      const record = recordedReceiptRecord(kase);
      const ctx = createBackfillContext({ sessionId: 'sess-1' as SessionId, agent: { agentId: LOOPER.agentId, parentToolUseId: 'toolu_019WWfE6Ry9diHmJymKAtX7Q' as ParentToolUseId } });
      return recordToEvents(parseTranscriptRecord(record), ctx);
    };

    it('follows the child once forwarded, and delivers on the attachment arriving on the batches', async () => {
      await send(LOOPER, 'Say PING in your next inbox line', IDLE_UUID);
      expect(fake.inputs.agentEvents).toEqual([]);
      batch(between(150, 200));
      expect(stateOf(LOOPER)?.kind).toBe('forwarded');
      expect(fake.inputs.agentEvents).toEqual([['A', LOOPER.agentId]]);
      await fake.answer('agentEvents', []); // nothing written yet: the child's next tool round writes it
      expect(stateOf(LOOPER)?.kind).toBe('forwarded');
      batch(receipt('idle'));
      expect(stateOf(LOOPER)).toEqual({ kind: 'delivered', deliveredAt: '2026-09-29T15:47:33.186Z' });
      expect(fake.listeners()).toBe(0);
    });

    it('delivers from the follow’s answer when the attachment was written before it', async () => {
      await send(LOOPER, 'Say PONG in your next inbox line', 'be019ba5-e49d-4ce6-8116-9a893ac8520f', true);
      batch(between(285, 320));
      expect(stateOf(LOOPER)?.kind).toBe('forwarded');
      await fake.answer('agentEvents', [...receipt('idle'), ...receipt('busy')]); // the earlier PING receipt does not match
      expect(stateOf(LOOPER)).toEqual({ kind: 'delivered', deliveredAt: '2026-09-29T15:48:46.208Z' });
      expect(fake.listeners()).toBe(0);
    });

    it('the same text relayed again is not delivered by the earlier relay’s receipt already in the transcript', async () => {
      await send(LOOPER, 'Say PING in your next inbox line', IDLE_UUID);
      batch(between(150, 200));
      await fake.answer('agentEvents', []);
      batch(receipt('idle'));
      expect(stateOf(LOOPER)?.kind).toBe('delivered');
      // the same words again, forwarded by the busy case's SendMessage (15:48:4x): the follow answers the whole transcript
      await send(LOOPER, 'Say PING in your next inbox line', 'be019ba5-e49d-4ce6-8116-9a893ac8520f', true);
      batch(between(285, 320));
      expect(stateOf(LOOPER)?.kind).toBe('forwarded');
      await fake.answer('agentEvents', receipt('idle')); // written 15:47:33, before this forward
      expect(stateOf(LOOPER)?.kind).toBe('forwarded');
      batch(receipt('idle')); // a follower's re-delivery of the old record changes nothing either
      expect(stateOf(LOOPER)?.kind).toBe('forwarded');
    });

    const unfollows = () => fake.calls.filter((c) => c.startsWith('unfollow '));

    it('releases the follow once delivered, or once the child ends, and not while its drill-in holds the transcript', async () => {
      await send(LOOPER, 'Say PING in your next inbox line', IDLE_UUID);
      batch(between(150, 200));
      await fake.answer('agentEvents', []);
      expect(unfollows()).toEqual([]);
      batch(receipt('idle'));
      expect(unfollows()).toEqual([`unfollow A ${LOOPER.agentId}`]);

      await send(LOOPER, 'Say PONG in your next inbox line', 'be019ba5-e49d-4ce6-8116-9a893ac8520f', true);
      batch(between(285, 320));
      await fake.answer('agentEvents', []);
      batch([event('subagent.finished', { taskId: LOOPER.agentId, agentId: LOOPER.agentId }, { seq: 321 })]);
      expect(relayOf(LOOPER)).toBeUndefined();
      expect(unfollows()).toHaveLength(2);

      useTranscriptStore.setState((s) => ({ entries: { ...s.entries, [relayKey(A, LOOPER.agentId)]: {} as never } }));
      try {
        await send(LOOPER, 'Say PING in your next inbox line', 'third', true);
        batch(between(150, 200).map((e) => ({ ...e, seq: e.seq! + 1000 })));
        await fake.answer('agentEvents', []);
        batch([event('subagent.finished', { taskId: LOOPER.agentId, agentId: LOOPER.agentId }, { seq: 1300 })]);
        expect(relayOf(LOOPER)).toBeUndefined();
        expect(unfollows()).toHaveLength(2); // the drill-in's entry keeps the shared follower
      } finally {
        useTranscriptStore.getState().drop(relayKey(A, LOOPER.agentId));
      }
    });

    it('a follow the host refuses leaves the relay forwarded; a relay forwarded to an ended child follows nothing', async () => {
      await send(LOOPER, 'Say PING in your next inbox line', IDLE_UUID);
      batch(between(150, 200));
      await fake.fail('agentEvents', 'agent meta not yet available');
      expect(stateOf(LOOPER)?.kind).toBe('forwarded');
      await send(WALKER, 'Say PANG in your next inbox line', FOREGROUND_UUID, true);
      batch(between(454, 547));
      expect(stateOf(WALKER)).toMatchObject({ kind: 'forwarded', childEndedAt: '2026-09-29T15:49:19.672Z' });
      expect(fake.inputs.agentEvents).toEqual([['A', LOOPER.agentId]]);
      batch([event('subagent.finished', { taskId: LOOPER.agentId, agentId: LOOPER.agentId }, { seq: 548 })]);
      expect(relayOf(LOOPER)).toBeUndefined();
      expect(unfollows()).toEqual([]); // the refused follow has nothing to release
    });
  });

  it('keeps an asked relay whose agent ended with childEndedAt, forwards it on the SendMessage, and delivers it on the resume start (seq 548)', async () => {
    await send(WALKER, 'Say PANG in your next inbox line', FOREGROUND_UUID, true);
    batch(between(454, 520));
    expect(stateOf(WALKER)).toMatchObject({ kind: 'asked', childEndedAt: '2026-09-29T15:49:19.672Z' });
    batch(between(520, 547));
    expect(stateOf(WALKER)).toMatchObject({ kind: 'forwarded', toolUseId: 'toolu_01LhBx8vFkJpnjJqTP5YyNyn', parentRounds: 1, childEndedAt: '2026-09-29T15:49:19.672Z' });
    batch([event('subagent.finished', { taskId: WALKER.agentId, agentId: WALKER.agentId }, { seq: 547 })]); // not dismissed: it was forwarded to an ended agent
    expect(stateOf(WALKER)?.kind).toBe('forwarded');
    batch(between(547, 548));
    expect(stateOf(WALKER)).toEqual({ kind: 'delivered', deliveredAt: '2026-09-29T15:49:21.222Z' });
  });

  describe('the engine dropping the steer before starting it (O1)', () => {
    it('not once the engine started it', async () => {
      await send(LOOPER, 'Say PING', IDLE_UUID);
      batch([event('command.lifecycle', { commandUuid: IDLE_UUID, state: 'started' }, { seq: 153 }), event('command.lifecycle', { commandUuid: IDLE_UUID, state: 'cancelled' }, { seq: 160 })]);
      expect(stateOf(LOOPER)?.kind).toBe('asked');
    });

    it('the text returns to an empty box and never over a draft typed since', async () => {
      await send(LOOPER, 'Say PING', IDLE_UUID);
      batch([event('command.lifecycle', { commandUuid: IDLE_UUID, state: 'discarded' }, { seq: 153 })]);
      expect(restoreDraft('', relayOf(LOOPER))).toBe('Say PING');
      expect(restoreDraft('  ', relayOf(LOOPER))).toBe('Say PING');
      expect(restoreDraft('a new thought', relayOf(LOOPER))).toBe('a new thought');
      expect(restoreDraft('', undefined)).toBe('');
    });
  });

  it('dismisses every pending relay of the session, asked or forwarded, on the parent’s process.exited, and not on a child’s', async () => {
    await send(LOOPER, 'Say PING', IDLE_UUID);
    batch(between(150, 200));
    await send(WALKER, 'Say PANG', FOREGROUND_UUID);
    batch([event('process.exited', { agentId: WALKER.agentId }, { seq: 201 })]);
    expect(stateOf(LOOPER)?.kind).toBe('forwarded');
    expect(stateOf(WALKER)?.kind).toBe('asked');
    batch([event('process.exited', {}, { seq: 202 })]);
    expect(relays.getState().relays.size).toBe(0);
    expect(fake.listeners()).toBe(0);
  });

  it('refuses a second send while the steer is in flight or asked, and replaces a forwarded relay with the next send', async () => {
    const first = relays.getState().send(A, LOOPER, 'one', false);
    await relays.getState().send(A, LOOPER, 'two', false);
    expect(fake.inputs.steer).toHaveLength(1);
    await fake.answer('steer', { messageUuid: IDLE_UUID });
    await first;
    await relays.getState().send(A, LOOPER, 'three', false);
    expect(fake.inputs.steer).toHaveLength(1);
    expect(relayOf(LOOPER)).toMatchObject({ text: 'one', state: { kind: 'asked' } });
    batch(between(150, 200)); // the parent's SendMessage: forwarded, where 2.1.283 leaves it
    expect(stateOf(LOOPER)?.kind).toBe('forwarded');
    const second = relays.getState().send(A, LOOPER, 'four', false);
    expect(fake.inputs.steer).toHaveLength(2);
    await fake.answer('steer', { messageUuid: 'second-uuid' });
    await second;
    expect(relayOf(LOOPER)).toMatchObject({ text: 'four', state: { kind: 'asked', messageUuid: 'second-uuid' } });
    expect(fake.listeners()).toBe(1);
  });

  it('applies what arrived while the steer was in flight', async () => {
    const sent = relays.getState().send(A, LOOPER, 'Say PING in your next inbox line', false);
    batch(between(150, 200)); // the SendMessage beat the steer's answer
    await fake.answer('steer', { messageUuid: IDLE_UUID });
    await sent;
    expect(stateOf(LOOPER)).toMatchObject({ kind: 'forwarded', parentRounds: 2 });
  });
});

// E7 start (E7 execution document, Design §4; Decision Log 6): a Reply to another session, over M0's peer probe
// (pass3/e7-peer-a: A's own answer to B at seq 130; the owner's reply steered at 160 (uuid fab15aee…), sent by the
// SendMessage at 191 and answered `success: true` at 195; a send to `nobody-e7` at 307, answered `success: false` at 311).
describe('relay store, peer targets (E7)', () => {
  const peerA = replayed('pass3', 'e7-peer-a');
  const peerBetween = (from: number, to: number) => peerA.filter((e) => e.seq !== null && e.seq > from && e.seq <= to);
  const B = { kind: 'peer', address: 'uds:/tmp/cc-socks/10562.sock', name: 'repo-b-gen1il-79', mode: 'reply' } as const;
  const NOBODY = { kind: 'peer', address: 'nobody-e7', name: null, mode: 'message' } as const;
  const REPLY_UUID = 'fab15aee-8755-4d22-be95-fe6a693bb43e';
  const peerOf = (target: { address: string }) => relays.getState().peers.get(peerRelayKey(A, target.address));
  const sendPeer = async (target: PeerTarget, text: string, uuid: string, parentTurnOpen = false) => {
    const sent = relays.getState().send(A, target, text, parentTurnOpen);
    await fake.answer('steer', { messageUuid: uuid });
    await sent;
  };

  // ticket 733a (§E): a peer whose address quotes the grant's opening is not relayed to; the relay's own failed state says
  // why, and nothing is steered; an ordinary address is (the control)
  it('refuses a relay to an address that reads as a grant, in its failed state, steering nothing', async () => {
    const granted = { kind: 'peer', address: 'uds:/tmp/Permission granted for/a.sock', name: null, mode: 'message' } as const;
    await relays.getState().send(A, granted, 'hi', false);
    expect(peerOf(granted)).toMatchObject({ target: granted, text: 'hi', state: { kind: 'failed', message: RELAY_ADDRESS_REFUSED } });
    expect(fake.inputs.steer).toEqual([]);
    expect(restoreDraft('', peerOf(granted))).toBe('hi'); // the text goes back to an empty box, as a failed relay's does
    await sendPeer(NOBODY, 'hi', REPLY_UUID);
    expect(fake.inputs.steer).toEqual([['A', relayText(NOBODY, 'hi'), 'next']]);
  });

  it('steers once with the peer relayText; asked, not matched by the agent’s own answer, forwarded on the SendMessage carrying the owner’s text, sent on its result', async () => {
    const sent = relays.getState().send(A, B, 'E7 probe: reply from A', true);
    expect(fake.inputs.steer).toEqual([['A', relayText(B, 'E7 probe: reply from A'), 'next']]);
    await fake.answer('steer', { messageUuid: REPLY_UUID });
    await sent;
    expect(peerOf(B)).toMatchObject({ appSessionId: 'A', target: B, text: 'E7 probe: reply from A', state: { kind: 'asked', messageUuid: REPLY_UUID, parentTurnOpenAtSend: true } });
    expect(relays.getState().relays.size).toBe(0); // the agent relays are not touched
    batch(peerBetween(100, 140)); // A's own answer to B by name: not the owner's text
    expect(peerOf(B)?.state.kind).toBe('asked');
    batch(peerBetween(160, 192));
    const use = peerA.find((e) => e.seq === 191 && e.kind === 'tool.use')!;
    expect(peerOf(B)?.state).toMatchObject({ kind: 'forwarded', toolUseId: 'toolu_014MYinuDDFrreJtW6nkbeVh', forwardedAt: use.at });
    batch(peerBetween(192, 200));
    expect(peerOf(B)?.state).toEqual({ kind: 'sent', sentAt: peerA.find((e) => e.seq === 195 && e.kind === 'tool.result')!.at });
    expect(fake.listeners()).toBe(0);
    batch(peerBetween(200, 220)); // the steer's own turn ends after the reply (command_lifecycle completed, seq 216): still sent
    expect(peerOf(B)?.state.kind).toBe('sent');
  });

  // E11 W-D (tracker row E7 "paraphrased peer reply reads notSent"): a send to the address in the steer's own turn that
  // carries other words is the session's reply in its own words: sent when it went, failed with the send's own words
  it('reads a send to the address in other words as sent reworded when the steer’s own turn ends', async () => {
    await sendPeer(B, 'the owner’s words, which the session paraphrased', REPLY_UUID);
    batch(peerBetween(100, 140)); // A's own answer to B before the steer started: not this relay's
    batch(peerBetween(140, 200)); // the steer's turn sends to B (seq 191) other words, answered success at 195
    expect(peerOf(B)?.state.kind).toBe('asked');
    batch(peerBetween(200, 220)); // command_lifecycle completed for the steer's uuid, seq 216
    expect(peerOf(B)?.state).toEqual({ kind: 'sent', sentAt: peerA.find((e) => e.seq === 195 && e.kind === 'tool.result')!.at, reworded: true });
    expect(fake.listeners()).toBe(0);
  });

  // RW5: a turn a lost link held back comes with its long texts cut
  it('reads a send whose words came cut as sent when the steer’s own turn ends, so the box is free again', async () => {
    const text = `${'a long message '.repeat(40)}and its end`;
    await sendPeer(B, text, REPLY_UUID);
    batch(peerBetween(140, 200).map((e) => (e.seq !== 191 || e.kind !== 'tool.use' ? e : lightOf({ ...e, input: { ...(e.input as object), message: `Here is what he says: ${text}` } }))) as SessionEvent[]);
    batch(peerBetween(200, 220));
    expect(peerOf(B)?.state).toEqual({ kind: 'sent', sentAt: peerA.find((e) => e.seq === 195 && e.kind === 'tool.result')!.at });
  });

  // RW5: another machine's launch told whole, before the watch heard anything
  it('settles by what came since the send where the launch is told whole, and goes with its process where another is', async () => {
    useSessions.setState({ engine: new Map([[A, { ...status(A), launchId: REPLAY_LAUNCH, lastEventSeq: 160 }]]) } as never);
    onTestFinished(() => useSessions.setState({ engine: new Map() }));
    await sendPeer(B, 'E7 probe: reply from A', REPLY_UUID);
    const stale = { ...peerA.find((e) => e.seq === 191 && e.kind === 'tool.use')!, id: `app:${REPLAY_LAUNCH}:150:0`, seq: 150, toolUseId: 'before' } as SessionEvent;
    fake.whole(A, REPLAY_LAUNCH, [stale, ...peerBetween(160, 200)]);
    expect(peerOf(B)?.state).toEqual({ kind: 'sent', sentAt: peerA.find((e) => e.seq === 195 && e.kind === 'tool.result')!.at });

    await sendPeer(B, 'once more', 'again');
    fake.whole(A, 'the next', [event('turn.started', {}, { launch: 'the next' })]);
    expect(peerOf(B)).toBeUndefined();
    expect(fake.listeners()).toBe(0);
  });

  // RW10 G13: a launch told from a place on, past what this watch heard
  describe('while what came since isn’t all known', () => {
    const part = (events: SessionEvent[], beginning = false) => ({ launchId: REPLAY_LAUNCH, from: { launchId: REPLAY_LAUNCH, seq: events[0]!.seq!, idx: 0 }, beginning, events }) as unknown as PartLaunch;
    const sentAt = peerA.find((e) => e.seq === 195 && e.kind === 'tool.result')!.at;
    beforeEach(async () => {
      vi.useFakeTimers();
      await sendPeer(B, 'E7 probe: reply from A', REPLY_UUID);
      batch(peerBetween(140, 165)); // the steer started
    });
    afterEach(() => vi.useRealTimers());

    it('takes no step by what comes after the gap, and all of them in order once it is read', async () => {
      fake.part(A, part(peerBetween(196, 200)));
      batch(peerBetween(200, 220)); // the steer's turn completes: the send before it isn't known here
      expect(peerOf(B)?.state.kind).toBe('asked');
      expect(fake.calls.filter((c) => c.startsWith('backTo'))).toEqual(['backTo A 165']);
      fake.part(A, part(peerBetween(180, 220)), 'more'); // half way
      expect(peerOf(B)?.state.kind).toBe('asked');
      fake.part(A, part(peerBetween(160, 220)), 'more');
      expect(peerOf(B)?.state).toEqual({ kind: 'sent', sentAt });
      await fake.answer('backTo', true);
      expect(fake.listeners()).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('doesn’t take a read that failed for nothing having happened, and asks again', async () => {
      fake.part(A, part(peerBetween(196, 200)));
      await fake.answer('backTo', false);
      batch(peerBetween(200, 220));
      expect(peerOf(B)?.state.kind).toBe('asked');
      await vi.advanceTimersByTimeAsync(GAP_RETRY_MS);
      await fake.answer('backTo', { events: peerBetween(164, 200) });
      expect(peerOf(B)?.state).toEqual({ kind: 'sent', sentAt });
    });

    it('reads what it missed where the window lost its place, and stops asking once nothing waits', async () => {
      fake.lost(A);
      batch(peerBetween(200, 220));
      expect(peerOf(B)?.state.kind).toBe('asked');
      await fake.answer('backTo', false);
      relays.getState().dismiss(peerRelayKey(A, B.address));
      expect([fake.listeners(), vi.getTimerCount()]).toEqual([0, 0]);
    });
  });

  it('reads failed when the steer’s own turn ends with no SendMessage to the address', async () => {
    await sendPeer(B, 'a text the session never sends', 'c762441a-e67e-4d7d-bf40-f40a32c465ec');
    batch(peerBetween(281, 340)); // the turn sends only to nobody-e7, then completes
    expect(peerOf(B)?.state).toEqual({ kind: 'failed', message: 'the session ended that turn without sending it' });
    expect(restoreDraft('', peerOf(B))).toBe('a text the session never sends');
    expect(fake.listeners()).toBe(0);
  });

  it('reads failed with the engine’s message when the send answers `success: false`', async () => {
    await sendPeer(NOBODY, 'E7 probe: nobody', 'c762441a-e67e-4d7d-bf40-f40a32c465ec');
    batch(peerBetween(281, 340));
    expect(peerOf(NOBODY)?.state).toEqual({ kind: 'failed', message: "No agent named 'nobody-e7' is reachable.\nUse ListAgents to see everyone you can message." });
    expect(fake.listeners()).toBe(0);
  });

  // RW10 G7: written on this machine for a session on another is not "sent", and its text is not handed back for a second send
  it('rests at what is known of a reply only written here, in the owner’s words and in the session’s', async () => {
    const PLANNER = { kind: 'peer', address: '@planner', name: 'planner', mode: 'reply' } as const;
    const use = (id: string, message: string, seq: number) => event('tool.use', { toolUseId: id, toolName: 'MessageAgent', input: { to: ['@planner'], message } }, { seq });
    const result = (id: string, seq: number) => event('tool.result', { toolUseId: id, content: 'recorded 77d0e1b2:12 in acme\nplanner: recorded (on mini)', structured: null, isError: false, denial: null }, { seq });
    await sendPeer(PLANNER, 'on it', 'c1');
    batch([use('m1', 'on it', 10), result('m1', 11)]);
    const kept = { kind: 'recorded', step: 'kept', machine: 'mini', why: null, refs: [{ project: 'acme', ref: '77d0e1b2:12' }] };
    expect(peerOf(PLANNER)?.state).toEqual({ ...kept, sentAt: expect.any(String) });
    expect(restoreDraft('', peerOf(PLANNER))).toBe('');
    expect(fake.listeners()).toBe(0);

    await sendPeer(PLANNER, 'on it', 'c2');
    batch([event('command.lifecycle', { commandUuid: 'c2', state: 'started' }, { seq: 20 }), use('m2', 'Will do', 21), result('m2', 22)]);
    expect(peerOf(PLANNER)?.state.kind).toBe('asked');
    batch([event('command.lifecycle', { commandUuid: 'c2', state: 'completed' }, { seq: 23 })]);
    expect(peerOf(PLANNER)?.state).toEqual({ ...kept, sentAt: expect.any(String), reworded: true });
  });

  it('takes the last reply back from the conversation where this run knows of none, and not once it was put away or another was asked for', async () => {
    const PLANNER = { kind: 'peer', address: '@planner', name: 'planner', mode: 'reply' } as const;
    const turns = [{
      state: 'closed' as const,
      events: [
        event('user.message', { messageUuid: 'u1', content: relayText(PLANNER, 'on it'), origin: 'human' }, { seq: 1 }),
        event('tool.use', { toolUseId: 'm1', toolName: 'MessageAgent', input: { to: ['@planner'], message: 'on it' } }, { seq: 2 }),
        event('tool.result', { toolUseId: 'm1', content: 'recorded 77d0e1b2:12 in acme\nplanner: recorded (on mini)', structured: null, isError: false, denial: null }, { seq: 3 }),
      ] as SessionEvent[],
    }];
    relays.getState().recall(A, PLANNER, []);
    expect(peerOf(PLANNER)).toBeUndefined();
    relays.getState().recall(A, PLANNER, turns);
    expect(peerOf(PLANNER)).toMatchObject({ appSessionId: A, target: PLANNER, text: 'on it', state: { kind: 'recorded', step: 'kept', refs: [{ project: 'acme', ref: '77d0e1b2:12' }] } });
    expect(fake.listeners()).toBe(0);
    relays.getState().dismiss(peerRelayKey(A, '@planner'));
    relays.getState().recall(A, PLANNER, turns);
    expect(peerOf(PLANNER)).toBeUndefined();

    relays = createRelayStore();
    await sendPeer(PLANNER, 'another', 'c1');
    relays.getState().recall(A, PLANNER, turns);
    expect(peerOf(PLANNER)).toMatchObject({ text: 'another', state: { kind: 'asked' } });
  });
});
// E7 end
