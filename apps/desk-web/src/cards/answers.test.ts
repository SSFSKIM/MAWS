// An answer from the phone (P5 O13 M4, §D; RL4, RL §5.10): lane A's forms, and an answer's `ack` and `done` read into the
// client's `Outcome` (a `done` is an envelope, never a success by itself). Lane B's forms, a question's decline, the seal
// the endpoint verifies and the Retry of a lost acknowledgement are cards.local.test.ts's, against the real endpoint.
import { base64urlEncode, generateSigningKey, type Action, type DeviceIdentity } from 'org-protocol';
import { SoftwareAuthenticator } from 'org-protocol/test-support';
import { beforeAll, describe, expect, it } from 'vitest';
import { inputSha256 } from 'desk-hub/protocol';
import { FakeChannel } from '../../test/channel';
import { answer, operationFor, outcomeOf, type Assert } from './answers';
import { laneACard } from './cards';

const ORIGIN = 'https://desk.example';
const MACHINE = 'AAAAAAAAAAAAAAAAAAAAAA';
let identity: DeviceIdentity;
let assert: Assert;

beforeAll(async () => {
  identity = { org: 'org-cards', member: 'f'.repeat(32), device: 'phone-1', clientClass: 'web-cards', channelKey: await generateSigningKey(), build: 'desk-web/test', capabilities: [] };
  const authenticator = new SoftwareAuthenticator(await generateSigningKey(), base64urlEncode(crypto.getRandomValues(new Uint8Array(16))), 'desk.example');
  assert = (challenge) => authenticator.assert(challenge, ORIGIN);
});

const RAISED = { request: 'toolu_1', session: 'la-1', tool: 'Bash', input: { command: 'pnpm test' } };
const ASKED = { request: 'toolu_2', session: 'la-1', tool: 'AskUserQuestion', input: { questions: [{ question: 'Which way?', options: [{ label: 'left' }] }] } };

const NOW = Date.parse('2026-10-28T09:00:00.000Z');
const at = new Date(NOW).toISOString();

/** The operation's fields but the ones minted per operation, for comparing shapes. */
const shape = (op: Record<string, unknown>) => {
  const kept = { ...op };
  expect(kept.opId).toMatch(/^[A-Za-z0-9_-]{22}$/);
  delete kept.opId;
  return kept;
};

describe('the forms an answer takes', () => {
  it('lane A: a question is `sminos.answer`, a permission `sminos.decide`, each with the session’s launch and the digest twice', async () => {
    const asked = await laneACard(ASKED, 'L1');
    const raised = await laneACard(RAISED, 'L1');
    const qDigest = { session: 'la-1', request: 'toolu_2', tool: 'AskUserQuestion', input_sha256: await inputSha256(ASKED.input) };
    const pDigest = { session: 'la-1', request: 'toolu_1', tool: 'Bash', input_sha256: await inputSha256(RAISED.input) };
    const common = { v: 1, org: 'org-cards', machine: MACHINE, device: 'phone-1', opCreated: at, session: 'la-1', context: { lane: 'A', session: 'la-1', launch: 'L1' } };
    expect(shape(operationFor(identity, MACHINE, asked, { kind: 'question', answers: { 'Which way?': 'left' } }, NOW))).toEqual({ ...common, action: 'sminos.answer', args: { session: 'la-1', answers: { 'Which way?': 'left' }, digest: qDigest }, requestDigest: qDigest });
    for (const decision of ['allow', 'deny'] as const) {
      expect(shape(operationFor(identity, MACHINE, raised, { kind: 'decision', decision }, NOW))).toEqual({ ...common, action: 'sminos.decide', args: { session: 'la-1', decision, digest: pDigest }, requestDigest: pDigest });
    }
    // The ask mod's async question, raised under its MCP name, is answered as a question.
    const ASYNC = { ...ASKED, tool: 'mcp__sminos__AskUserQuestion' };
    const aDigest = { ...qDigest, tool: 'mcp__sminos__AskUserQuestion' };
    expect(shape(operationFor(identity, MACHINE, await laneACard(ASYNC, 'L1'), { kind: 'question', answers: { 'Which way?': 'left' } }, NOW))).toEqual({ ...common, action: 'sminos.answer', args: { session: 'la-1', answers: { 'Which way?': 'left' }, digest: aDigest }, requestDigest: aDigest });
  });
});

describe('outcomes', () => {
  it('reads a `done` envelope by its inner state: only `done` is done, `in-progress` and `unknown` uncertain', () => {
    expect(outcomeOf({ state: 'done', result: { outcome: 'delivered' } })).toEqual({ state: 'done', result: { outcome: 'delivered' } });
    expect(outcomeOf({ state: 'failed', error: { code: 'not_pending' } })).toEqual({ state: 'failed', error: { code: 'not_pending' } });
    expect(outcomeOf({ state: 'refused', reason: 'digest-mismatch' })).toEqual({ state: 'refused', reason: 'digest-mismatch' });
    expect(outcomeOf({ state: 'in-progress' })).toEqual({ state: 'uncertain', why: 'in-progress' });
    expect(outcomeOf({ state: 'unknown', reason: 'host_unavailable' })).toEqual({ state: 'uncertain', why: 'unknown' });
    for (const odd of [null, 'done', { state: 'weird' }, { state: 'refused' }]) expect(outcomeOf(odd), JSON.stringify(odd)).toEqual({ state: 'uncertain', why: 'unknown' });
  });
});

/** A channel answering each `act` as `reply` says (nothing by default). */
function channelReplying(reply: (action: Action, channel: FakeChannel) => void = () => {}): FakeChannel {
  const channel = new FakeChannel(MACHINE);
  channel.respond = (message) => {
    if (message.t === 'act') queueMicrotask(() => reply(message.action as Action, channel));
  };
  return channel;
}

const accepted = (action: Action, channel: FakeChannel, outcome: unknown) => {
  channel.deliver({ t: 'ack', opId: action.opId, state: 'accepted' });
  channel.deliver({ t: 'done', opId: action.opId, outcome });
};

describe('answer', () => {
  it('is uncertain with no `ack` in time, with an `ack` and no `done` in time, and when the channel ends first', async () => {
    const card = await laneACard(RAISED, 'L1');
    const decide = { kind: 'decision', decision: 'allow' } as const;
    expect((await answer(channelReplying(), identity, card, decide, assert, { ackMs: 20, doneMs: 1000 })).outcome).toEqual({ state: 'uncertain', why: 'no-ack' });
    const acked = channelReplying((action, c) => c.deliver({ t: 'ack', opId: action.opId, state: 'accepted' }));
    expect((await answer(acked, identity, card, decide, assert, { ackMs: 1000, doneMs: 20 })).outcome).toEqual({ state: 'uncertain', why: 'no-done' });
    const cut = channelReplying((_, c) => c.close('app-gone'));
    expect((await answer(cut, identity, card, decide, assert)).outcome).toEqual({ state: 'uncertain', why: 'no-ack' });
    const cutAfter = channelReplying((action, c) => {
      c.deliver({ t: 'ack', opId: action.opId, state: 'accepted' });
      c.close('app-gone');
    });
    expect((await answer(cutAfter, identity, card, decide, assert)).outcome).toEqual({ state: 'uncertain', why: 'no-done' });
    const closed = channelReplying();
    closed.close();
    expect((await answer(closed, identity, card, decide, assert)).outcome).toEqual({ state: 'uncertain', why: 'no-ack' });
  });

  it('reads only its own operation’s `ack` and `done`', async () => {
    const channel = channelReplying((action, c) => {
      c.deliver({ t: 'ack', opId: 'another-operation-00', state: 'refused', reason: 'class' });
      accepted(action, c, { state: 'done', result: 1 });
    });
    expect((await answer(channel, identity, await laneACard(RAISED, 'L1'), { kind: 'decision', decision: 'allow' }, assert)).outcome).toEqual({ state: 'done', result: 1 });
  });
});
