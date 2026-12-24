// The remote lane A adapter over a scripted link: what a terminal session's state says while its machine is reachable and
// its subscription is not (MAWS #1080, RW4). A restart of the machine's sminos ends every subscription there `unavailable`
// with the link up, so nothing the link says of itself shows it.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LaneAState } from '@shared/ipc/schema/lane-a';
import type { RemoteLink, SubscriptionSink } from '../machines/remote/link';
import { createRemoteLaneA } from './remote';

const S = 'la-1';
const snapshot = {
  project: 'p', machine: 'mini', session: S, kind: 'snapshot', sub: 'up-1', n: 0,
  body: {
    rows: [], more: false, subagents: [], streaming: [],
    presence: { record: { status: 'idle' }, bridge: true, launch: 'L1', capabilities: { sminos: '1.27.16', protocol: 1, engine: '2.1.312', ops: ['deliver', 'interrupt'], reads: [], routes: {}, controls: {} } },
  },
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('says a session’s updates stopped when its machine ended the subscription and is still reachable, until a snapshot comes', async () => {
  const sinks: SubscriptionSink[] = [];
  let down = false; // the machine's sminos: every subscription is ended as it opens
  const act = vi.fn(() => new Promise(() => {}));
  const link = {
    name: 'mini', machine: 'm-mini', state: () => 'up', refusal: () => null, carrier: () => 'direct',
    caps: () => ({ member: 'me', clientClass: 'app', machine: { grades: [] } }), onState: () => () => {}, onCaps: () => () => {},
    peerCapabilities: () => null, call: () => new Promise(() => {}), act,
    subscribe: (_input: unknown, sink: SubscriptionSink) => (sinks.push(sink), down && queueMicrotask(() => sink.ended('unavailable')), { close: () => {} }),
  } as unknown as RemoteLink;
  let state: LaneAState | null = null;
  const lane = createRemoteLaneA({ local: 'm-here' as never, log: () => {}, emit: (_machine, name, payload) => void (name === 'laneA.changed' && (state = (payload as { state: LaneAState | null }).state)) });
  const reason = () => state?.link?.reason ?? null;
  const ctx = { client: { onGone: () => () => {} } } as never;
  const snap = () => (sinks.at(-1)!.subbed('snapshot', null as never), sinks.at(-1)!.snapshot(null as never, snapshot as never));

  await lane.dispatch(link, 'laneA.watch', { appSessionId: S }, ctx);
  snap();
  expect(state).toMatchObject({ bridge: 'live' });
  expect(reason()).toBeNull();

  // a restart the first retry rides out says nothing
  sinks.at(-1)!.ended('unavailable');
  await vi.advanceTimersByTimeAsync(1_000);
  snap();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(reason()).toBeNull();

  // one that lasts: each retry is ended too
  down = true;
  sinks.at(-1)!.ended('unavailable');
  await vi.advanceTimersByTimeAsync(2_500);
  expect(reason()).toBe('mini stopped sending this session’s updates');
  expect(await lane.dispatch(link, 'laneA.interrupt', { appSessionId: S }, ctx)).toMatchObject({ ok: true, value: { state: 'refused', message: 'mini stopped sending this session’s updates' } });
  expect(act).not.toHaveBeenCalled();

  // back after a long outage: asked again within 5 s, so the controls are not held closed long after
  await vi.advanceTimersByTimeAsync(40_000);
  down = false;
  const asked = sinks.length;
  await vi.advanceTimersByTimeAsync(5_000);
  expect(sinks.length).toBe(asked + 1);
  snap();
  expect(reason()).toBeNull();
  lane.stop();
});
