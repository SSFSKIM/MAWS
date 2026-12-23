// A remote panel's subagent follow (P5 O7 M8, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, Decision Log "A
// subagent follow is owned by the client that started it"; Constraints: "the offer table is the only door, and each row
// is tested"). `fs.agentEvents` (offered since M4) starts a follow on the engine host under the channel's `ClientRef`,
// which ends with the channel, so the follow it started ends with it; `fs.unfollow` is offered for an agent the caller
// names, which the engine host lets go only of the caller's own hold (src/engine-host/fs/follow.test.ts proves the
// ownership itself). The session-wide form (`agentId: null`) stops every client's follow of the session, so no remote
// caller may send it. An engine host older than that ownership (one that does not list `host.followOwners`, which P5's
// retained older host may be) stops a named follow whoever asks, so the endpoint sends no remote `fs.unfollow` to it.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FOLLOW_OWNERS_CAPABILITY } from '@shared/host/socket-protocol';
import { fakeServices } from './fake-services';
import { makeOrg, openRemote, startEndpoint, stopAll, waitFor, type Fixture, type Msg, type Org, type Remote } from './sub-harness';

let org: Org;
const started: Fixture[] = [];

beforeAll(async () => {
  org = await makeOrg();
});
afterEach(() => stopAll(started));
afterAll(() => stopAll(started));

const APP = 'app-1';
const AGENT = 'a014f6be436bed86b';

async function call(r: Remote, name: string, input: unknown): Promise<Msg> {
  const id = `c${r.inbox.length}-${Math.random().toString(36).slice(2, 8)}`;
  await r.channel.send({ t: 'call', id, name, input });
  return waitFor(r, (m) => m.t === 'result' && m.id === id, `the result of ${name}`);
}

async function setup(options: { hostLists?: (capability: string) => boolean } = {}): Promise<{ f: Fixture; a: Remote }> {
  const services = fakeServices();
  if (options.hostLists) services.engineHostLists = options.hostLists;
  const f = await startEndpoint(org, started, { services });
  const s = f.host.add(APP);
  f.spine.set(APP, s.engineSessionId);
  f.records.set({ lane: 'B', session: s.engineSessionId!, owners: ['@machine'] }, APP);
  f.host.reads.set('fs.unfollow', () => undefined);
  return { f, a: await openRemote(f, org.a1, org.A) };
}

const reached = (f: Fixture, name: string, from = 0) => f.host.calls.slice(from).filter((c) => c.owner === 'engine-host' && c.name === name);

describe('a remote panel’s subagent follow', () => {
  it('lets go of an agent the caller names, on the engine host, as the caller’s channel', async () => {
    const { f, a } = await setup();
    const from = f.host.calls.length;
    expect(await call(a, 'fs.unfollow', { appSessionId: APP, agentId: AGENT })).toMatchObject({ ok: true });
    const [unfollow] = reached(f, 'fs.unfollow', from);
    expect(unfollow?.input).toEqual({ appSessionId: APP, agentId: AGENT });
    expect(unfollow?.client).toBeDefined();
  });

  it('refuses the session-wide form, which would stop every client’s follow of the session, and reaches nothing', async () => {
    const { f, a } = await setup();
    const from = f.host.calls.length;
    expect(await call(a, 'fs.unfollow', { appSessionId: APP, agentId: null })).toMatchObject({ ok: false, error: { code: 'malformed' } });
    expect(reached(f, 'fs.unfollow', from)).toEqual([]);
  });

  it('sends no remote unfollow to an engine host that predates follow ownership, so a client’s unfollow cannot stop another’s follow there', async () => {
    // an engine host of an older build: its welcome lacks `host.followOwners`, and its `fs.unfollow` stops the named
    // follow whoever asks, the machine's own app's included
    const { f, a } = await setup({ hostLists: (capability) => capability !== FOLLOW_OWNERS_CAPABILITY });
    const legacy = new Set<string>(['machine-app']); // the follow the machine's own app started there
    f.host.reads.set('fs.unfollow', () => void legacy.clear());
    const from = f.host.calls.length;
    expect(await call(a, 'fs.unfollow', { appSessionId: APP, agentId: AGENT })).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(reached(f, 'fs.unfollow', from)).toEqual([]);
    expect(legacy.has('machine-app')).toBe(true);
    expect(f.services.lines.some((line) => line.includes(FOLLOW_OWNERS_CAPABILITY))).toBe(true);
  });
});
