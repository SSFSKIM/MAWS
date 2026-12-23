// The agent's browser across machines through a real link against a real endpoint (P5 O17 M9a;
// docs/doperpowers/plans/2026-11-01-p5-o17-browser.md, M9, Interfaces §K): main's RL2 link (`createRemoteLink`, under the
// profile's real device keys, endorsed on the org's head) to the endpoint's own harness on its direct listener, its feed
// seam the suite's fake browser. The seam M9b's bridge consumes, end to end: the session's `browser.inventory` feed through
// `RemoteLink.subscribe`, a screencast through `openBrowserStream` (a maximum frame whole within the opening credit, frame
// credit only by `ack`). O10's pins are test/endpoint/browser-screencast.test.ts's, and an endpoint that offers neither
// src/main/machines/remote/browser-stream.test.ts's and subs.test.ts's.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { memoryOrgView, SCREENCAST_JPEG_MAX, type SignedOrgState } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { BrowserFrame, BrowserInventory } from '@shared/browser/screencast';
import type { MachineRef } from '@shared/machine/ref';
import { loadDeviceKeys } from '../../src/main/device/keys';
import { createStepUp } from '../../src/main/device/step-up';
import { openBrowserStream, type BrowserStreamSink } from '../../src/main/machines/remote/browser-stream';
import { DEVICE_CAPABILITIES } from '../../src/main/machines/remote/capabilities';
import { dialDirect } from '../../src/main/machines/remote/carriers';
import { createRemoteLink, type RemoteLink, type SubscriptionSink } from '../../src/main/machines/remote/link';
import { heldOrgSession, watchedView, type SignedIn } from '../../src/main/org/session';
import { fakeBrowser } from '../endpoint/fake-services';
import { endorsed, iso, successor } from '../endpoint/org-fixtures';
import { makeOrg, openRemote, ORG, startEndpoint, stopAll, until, type Fixture, type Org } from '../endpoint/sub-harness';

let org: Org;
const started: Fixture[] = [];
const cleanups: Array<() => void> = [];

beforeAll(async () => {
  org = await makeOrg();
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  await stopAll(started);
});
afterAll(() => stopAll(started));

const OPEN = { perSource: { burst: 1000, perMinute: 60_000 }, overall: { burst: 1000, perMinute: 60_000 } };
const TAB = 'b_000000000001';
const OTHER = 'b_000000000002';

type Lab = { f: Fixture; browser: ReturnType<typeof fakeBrowser>; chain: SignedOrgState[] };

/** The endpoint with the suite's fake browser, and `app-1`, owned by the machine's owners. */
async function lab(): Promise<Lab> {
  const f = await startEndpoint(org, started, { limits: OPEN });
  const s = f.host.add('app-1');
  f.spine.set('app-1', s.engineSessionId);
  f.records.set({ lane: 'B', session: s.engineSessionId!, owners: ['@machine'], access: 'private' }, 'app-1');
  return { f, browser: fakeBrowser(f.services), chain: [...f.chain] };
}

/** The session's agent tabs. */
const tabs = (l: Lab): BrowserInventory =>
  l.browser.set('app-1', {
    epoch: 'ep-1',
    selected: TAB,
    tabs: [
      { tabId: TAB, title: 'dev server', url: 'http://127.0.0.1:5173/', control: 'agent' },
      { tabId: OTHER, title: 'docs', url: 'http://127.0.0.1:8080/', control: 'idle' },
    ],
  });

/** A MAWS app of A's, the machine's owner: its device `mac1` listed, its link up. */
async function app(l: Lab): Promise<RemoteLink> {
  const profile = mkdtempSync(join(tmpdir(), 'maws-o17-browser-'));
  cleanups.push(() => rmSync(profile, { recursive: true, force: true }));
  const keys = await loadDeviceKeys(profile, { excludeFromBackup: async () => true });
  const mac = await endorsed(ORG, org.A, { device: { id: 'mac1', class: 'native-mac', keyStorage: 'software', channelPub: keys.channel.pub, stepUpPub: keys.stepUp.pub }, channel: keys.channel, stepUp: keys.stepUp }, org.a1);
  const listed = await successor(l.chain.at(-1)!, [org.a1], (st) => void st.members.find((m) => m.id === org.A)!.devices.push(mac.device));
  const admin = await openRemote(l.f, org.a1, org.A);
  await admin.channel.send({ t: 'state', states: [listed], transitions: [] });
  await until(() => (l.f.endpoint.status().stateVersion ?? 0) >= listed.state.version, 'the endpoint adopting the head');
  admin.channel.close('closed');
  l.chain.push(listed);
  const session = heldOrgSession();
  const signedIn: SignedIn = {
    identity: { org: ORG, member: org.A, device: 'mac1', clientClass: 'native-mac', channelKey: keys.channel, build: 'o17-m9a', capabilities: [...DEVICE_CAPABILITIES] },
    view: watchedView(memoryOrgView({ chain: [...l.chain] }), () => session.changed()),
    stepUp: createStepUp({ device: { org: ORG, device: 'mac1' }, key: keys.stepUp, confirm: async () => ({ ok: true }) }),
    hub: null,
  };
  session.set(signedIn);
  const link = createRemoteLink({
    machine: { ref: l.f.ref as MachineRef, name: 'mini' },
    session,
    records: { resolve: async () => ({ body: { org: ORG, machine: l.f.ref, addresses: ['ws://100.101.102.108:47830'], issued: iso(Date.now()) }, sig: { kid: 'k', alg: 'ES256', value: 'v' } }) as never, cached: async () => null },
    dialDirect: (_url, timeoutMs) => dialDirect(`ws://127.0.0.1:${l.f.port()}`, timeoutMs),
    openRelay: async () => {
      throw new Error('no hub');
    },
    timing: { DIRECT_BUCKET: OPEN.perSource },
    log: () => {},
  });
  cleanups.push(() => link.close());
  await until(() => link.state() === 'up', 'the link up', 10_000);
  return link;
}

/** A recording screencast sink, acknowledging nothing on its own. */
function viewer() {
  const heard: Array<[string, unknown]> = [];
  const sink: BrowserStreamSink = { opened: (view) => void heard.push(['opened', view]), frame: (frame) => void heard.push(['frame', frame]), closed: (reason) => void heard.push(['closed', reason]) };
  const frames = () => heard.filter(([kind]) => kind === 'frame').map(([, f]) => f as BrowserFrame);
  const opened = () => until(() => heard.find(([kind]) => kind === 'opened')?.[1] as { control: boolean } | undefined, 'the stream opened');
  return { sink, frames, opened };
}

/** A recording subscription sink. */
function feedSink() {
  const heard: Array<[string, ...unknown[]]> = [];
  const sink: SubscriptionSink = {
    subbed: (mode, at) => void heard.push(['subbed', mode, at]),
    snapshot: (_at, value) => void heard.push(['snapshot', value]),
    event: (_at, body) => void heard.push(['event', body]),
    paused: (reason) => void heard.push(['paused', reason]),
    resumed: () => void heard.push(['resumed']),
    ended: (reason) => void heard.push(['ended', reason]),
  };
  return { heard, sink };
}

describe('the agent’s browser over a real link', { timeout: 30_000 }, () => {
  it('follows the session’s tabs on its feed, and views one: a maximum frame whole within the opening credit, the next only after its `ack`', async () => {
    const l = await lab();
    const first = tabs(l);
    const link = await app(l);
    const feed = feedSink();
    link.subscribe({ session: { lane: 'B', id: 'app-1' }, feed: 'browser.inventory' }, feed.sink);
    await until(() => feed.heard.some(([kind]) => kind === 'snapshot') || undefined, 'the inventory');
    expect(feed.heard.find(([kind]) => kind === 'snapshot')).toEqual(['snapshot', first]);
    const second = l.browser.set('app-1', { selected: OTHER });
    await until(() => feed.heard.some(([kind]) => kind === 'event') || undefined, 'the change');
    expect(feed.heard.filter(([kind]) => kind === 'event')).toEqual([['event', second]]);

    const v = viewer();
    const stream = openBrowserStream(link, { appSessionId: 'app-1', epoch: 'ep-1', tabId: TAB }, v.sink);
    expect(await v.opened()).toEqual({ epoch: 'ep-1', tabId: TAB, control: false });
    const producer = l.browser.views.at(-1)!;
    const sent = producer.frame(1, SCREENCAST_JPEG_MAX);
    await until(() => v.frames().length === 1 || undefined, 'the maximum frame', 10_000);
    expect(v.frames()[0]).toEqual(sent);
    expect(producer.acks).toEqual([]);
    stream.ack(1);
    await until(() => producer.acks.length === 1 || undefined, 'the ack');
    producer.frame(2, 1000);
    await until(() => v.frames().length === 2 || undefined, 'the next frame');
    stream.close();
    await until(() => producer.closed || undefined, 'the subscription closed');
  });
});
