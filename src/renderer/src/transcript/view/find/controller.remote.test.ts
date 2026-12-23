// UX wave U3b, landing 2 (M9's fix wave; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md,
// decision 33, acceptance 21): find over another machine's session, its pager the plane transcript itself (lane A's
// store, which tells its listeners). A page the link cannot carry ends "Search earlier messages" at once, the count and
// the steps standing on what the store holds; a page that brings no row (the plane's answer when every row of it is
// held already) ends the walk when none remains, though no source changed.
// The rows' module graph loads as the app loads it, before the find chunk (controller.test.ts says why).
import '../rows/Row';
import type { JsonObject, SessionMessage } from 'desk-hub/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { remoteRow } from '../../../../../../test/support/builders';
import { fakeClient } from '../../../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../../test/support/machine';
import { holdRemoteTranscript, remoteTranscriptOf, resetRemoteTranscripts } from '../../../lane-a/remote-source';
import { Chain, SESSION } from '../../../lane-a/test-support/chain-rows';
import { mount } from '../../../lane-a/test-support/fake-plane';
import { resetLaneAWatches } from '../../../lane-a/watches';
import { useAttention } from '../../../stores/attention';
import { resetLaneAStore } from '../../../stores/lane-a';
import { useSessions } from '../../../stores/sessions';
import { useTranscriptStore } from '../../../stores/transcript';
import { Disclosures } from '../context';
import { createFindController, QUERY_QUIET_MS } from './controller';

const APP = addressOf(OTHER_MACHINE, SESSION as AppSessionId);

let n = 0;
const envelope = (kind: string, body: unknown): SessionMessage =>
  ({ project: 'p', machine: OTHER_MACHINE, session: SESSION, kind, sub: 'up-1', n: kind === 'snapshot' ? 0 : ++n, body }) as SessionMessage;
const snapshot = (rows: JsonObject[], more: boolean) => envelope('snapshot', { rows: [...rows].reverse(), more, subagents: [], presence: { record: { status: 'idle' }, bridge: true, launch: 'L1' }, streaming: [] });

beforeEach(() => {
  n = 0;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  resetLaneAStore();
  resetLaneAWatches();
  resetRemoteTranscripts();
  useAttention.getState().applySnapshot([], TEST_MACHINE);
  useTranscriptStore.setState({ entries: {} });
  useSessions.setState({ records: new Map(), listed: new Map([[APP, { ...remoteRow(OTHER_MACHINE, SESSION, { lane: 'A', availability: 'foreign_held' }), appId: APP }]]) });
});
afterEach(() => {
  resetRemoteTranscripts();
  resetLaneAWatches();
  vi.useRealTimers();
});

const tasks = async (count = 5) => {
  for (let i = 0; i < count; i += 1) await vi.advanceTimersByTimeAsync(0);
};

// The reads of older rows: the watch also asks the engine's context reading after a snapshot (lane-a/watches.ts).
const rowReads = (fake: ReturnType<typeof fakeClient>) => fake.invoked('laneA.read').filter((input) => (input as { kind: string }).kind === 'rows');

// A session whose prompt and two answers match, older rows on the machine, and find over it
async function opened(read: unknown) {
  const c = new Chain('c4a1f000', 'sminos');
  c.prompt('Read the gauge.');
  c.answer('The gauge reads north.');
  c.prompt('And again?');
  c.answer('The gauge still reads north.');
  const fake = fakeClient({ 'laneA.watch': { watch: 'w1' }, 'laneA.read': read });
  const transcript = remoteTranscriptOf(APP, fake.client);
  const release = holdRemoteTranscript(APP, transcript);
  const unmount = mount(transcript, useTranscriptStore);
  await tasks();
  const plane = (messages: SessionMessage[]) => fake.event('laneA.plane', { appSessionId: APP, watch: 'w1', messages }, OTHER_MACHINE);
  plane([snapshot(c.rows, true)]);
  await tasks();
  const controller = createFindController({
    storeKey: APP,
    store: useTranscriptStore,
    disclosures: new Disclosures(),
    list: () => null,
    drawn: () => useTranscriptStore.getState().entries[APP]?.rows ?? [],
    mounted: () => null,
    pages: () => transcript,
    queueOnly: () => false,
    clock: { now: () => 0, yield: () => Promise.resolve() },
    frame: () => Promise.resolve(),
    reveal: () => Promise.resolve(),
  });
  controller.open();
  controller.setQuery('gauge');
  await vi.advanceTimersByTimeAsync(QUERY_QUIET_MS);
  return { c, fake, plane, transcript, controller, close: () => (controller.close(), unmount(), release()) };
}

describe('find over another machine’s session (decision 33; acceptance 21)', () => {
  it('counts and steps through what the store holds, and "Search earlier messages" ends at the page the link could not carry', async () => {
    const { fake, transcript, controller, close } = await opened({ ok: false, code: 'failed', message: 'mini isn’t reachable' });
    expect(controller.state()).toMatchObject({ phase: 'ready', total: 3, current: 1, earlier: true });
    controller.step(1);
    expect(controller.state().current).toBe(2);
    controller.searchEarlier();
    expect(controller.state().phase).toBe('walking');
    await tasks(); // the read's answer, then the pager's failure: no look of find's waits for it
    expect(rowReads(fake)).toHaveLength(1);
    expect(transcript.state.getState().olderFailed).toBe('mini isn’t reachable');
    expect(controller.state()).toMatchObject({ phase: 'ready', total: 3, current: 2, earlier: true });
    close();
  });

  it('ends the walk at a page that brings no row when none remains, though no source changed', async () => {
    const { c, fake, plane, controller, close } = await opened({ ok: true, result: { requested: true } });
    controller.searchEarlier();
    await tasks();
    expect(rowReads(fake)).toHaveLength(1);
    plane([envelope('rows', { rows: [], before: c.rows[0].uuid, more: false })]);
    await tasks();
    expect(controller.state()).toMatchObject({ phase: 'ready', total: 3, current: 1, earlier: false });
    close();
  });
});
