// The adapter from what this tab did about a channel card (the client's normalized `Outcome`, M4) to the state the card
// draws (P5 O13 M5): one table, so a `done` envelope carrying a failure is never drawn as sent, an uncertain answer keeps
// its Retry and takes no new answer, and a card the snapshot no longer carries is closed.
import type { Digest } from 'desk-hub/protocol';
import { describe, expect, it } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import type { Answer, Operation, Outcome } from './answers';
import type { Card } from './cards';
import { channelCardState, type Attempt, type ChannelCardState } from './card-state';

const digest = (input = 'h1'): Digest => ({ session: 'app-1', request: 'rq-1', tool: 'Bash', input_sha256: input });
const laneA = (launch = 'L1'): Card => ({ lane: 'A', raised: { request: 'toolu_1', session: 'la-1', tool: 'Bash', input: { command: 'pnpm test' } }, launch, digest: { ...digest(), session: 'la-1', request: 'toolu_1' } });
const laneB = (fields: { engineSessionId?: string | null; endpoint?: Digest | null } = {}): Card => ({
  lane: 'B',
  item: { id: 'item-1', appSessionId: 'app-1', request: { requestId: 'rq-1' } } as unknown as AttentionItem,
  request: { kind: 'permission.requested', requestId: 'rq-1', toolName: 'Bash', input: { command: 'pnpm test' } } as unknown as SessionEvent,
  context: { launchId: 'launch-1', engineSessionId: fields.engineSessionId === undefined ? 'eng-1' : fields.engineSessionId },
  digest: digest(),
  endpointDigest: fields.endpoint === undefined ? digest() : fields.endpoint,
});

const allow: Answer = { kind: 'decision', decision: 'allow' };
const operation = { opId: 'op-1' } as Operation;
const asking: Attempt = { phase: 'asking', answer: allow, card: laneB(), operation: null };
const ended = (outcome: Outcome, sent: Operation = operation): Attempt => ({ phase: 'outcome', answer: allow, card: laneB(), operation: sent, outcome });
/** The operation an answer to `card` built: its request digest and context are the card's. */
const sentFor = (card: Card): Operation =>
  ({
    opId: 'op-1',
    requestDigest: card.digest,
    context: card.lane === 'A' ? { lane: 'A', session: card.raised.session, launch: card.launch } : { lane: 'B', ...card.context },
  }) as Operation;

type Row = [string, { card: Card | null; attempt: Attempt | null; connected?: boolean }, ChannelCardState];

const rows: Row[] = [
  ['no answer yet: open', { card: laneB(), attempt: null }, { kind: 'open', window: false }],
  ['the gesture asked for: sending', { card: laneB(), attempt: asking }, { kind: 'sending' }],
  ['done: sent', { card: laneB(), attempt: ended({ state: 'done', result: { outcome: 'delivered' } }) }, { kind: 'sent' }],
  ['done, and the snapshot no longer carries it: closed', { card: null, attempt: ended({ state: 'done', result: {} }) }, { kind: 'closed' }],
  ['a done envelope carrying a failure: failed by its code, answerable anew', { card: laneB(), attempt: ended({ state: 'failed', error: { code: 'not_pending', message: 'the engine’s words' } }) }, { kind: 'failed', code: 'not_pending', message: 'the engine’s words' }],
  ['the executor refused it (tombstoned): failed by its reason', { card: laneB(), attempt: ended({ state: 'refused', reason: 'tombstoned' }) }, { kind: 'failed', code: 'tombstoned', message: 'the session ended before the answer ran' }],
  ['refused digest-mismatch: the request changed', { card: laneB(), attempt: ended({ state: 'refused', reason: 'digest-mismatch' }, sentFor(laneB())) }, { kind: 'changed' }],
  ['refused digest-mismatch, the card drawn anew since over another input: open', { card: { ...laneA(), digest: { ...digest(), session: 'la-1', request: 'toolu_1', input_sha256: 'h2' } } as Card, attempt: ended({ state: 'refused', reason: 'digest-mismatch' }, sentFor(laneA())) }, { kind: 'open', window: false }],
  ['refused context, the session relaunched since: open', { card: laneA('L2'), attempt: ended({ state: 'refused', reason: 'context' }, sentFor(laneA())) }, { kind: 'open', window: false }],
  ['no ack: uncertain with Retry', { card: laneB(), attempt: ended({ state: 'uncertain', why: 'no-ack' }) }, { kind: 'uncertain', offline: false }],
  ['uncertain with the channel down: its Retry waits for the channel', { card: laneB(), attempt: ended({ state: 'uncertain', why: 'no-ack' }), connected: false }, { kind: 'uncertain', offline: true }],
  ['uncertain on a card whose request changed: still its Retry', { card: laneB({ endpoint: digest('h2') }), attempt: ended({ state: 'uncertain', why: 'unknown' }) }, { kind: 'uncertain', offline: false }],
  ['the channel down: disconnected', { card: laneB(), attempt: null, connected: false }, { kind: 'disconnected' }],
  ['a lane B session not prompted: not yet actionable', { card: laneB({ engineSessionId: null }), attempt: null }, { kind: 'not-actionable', why: 'not-prompted', text: "this session hasn't been prompted locally yet" }],
  ['the endpoint’s digest differs from the phone’s: the request changed', { card: laneB({ endpoint: digest('h2') }), attempt: null }, { kind: 'changed' }],
];

describe('a channel card’s state', () => {
  it.each(rows)('%s', (_, input, expected) => {
    expect(channelCardState({ connected: true, ...input })).toEqual(expected);
  });
});
