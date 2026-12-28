// The hosted store's H8, T1 (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 5, "A copy left behind is
// not shown"): the kinds a daemon's settings have it send, listed in the `h2` a device reads over the live link, by
// `mawsd`'s own seams from the daemon's environment and a started endpoint (sub-harness.ts). A kind that is off
// or whose board is off is not listed; and the list is otherwise the one of a daemon with no kind.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { questionExtras } from '../../src/mawsd/question-seam';
import { taskExtras } from '../../src/mawsd/task-store-seam';
import { makeOrg, openRemote, startEndpoint, stopAll, type Fixture, type Org } from './sub-harness';

vi.setConfig({ testTimeout: 30_000 }); // a case starts up to three endpoints, each with a real handshake

const TASK = 'rl2.store-task';
const QUESTION = 'rl2.store-question';

let org: Org;
const started: Fixture[] = [];
beforeAll(async () => {
  org = await makeOrg();
});
afterEach(async () => {
  await stopAll(started);
});
afterAll(() => stopAll(started));

/** The `h2` list of a daemon started with `env`, its board's own switch `boardOn`. */
async function listed(env: Record<string, string>, { boardOn = true }: { boardOn?: boolean } = {}): Promise<string[]> {
  const spine = { ensure: () => Promise.reject(new Error('no spine in this suite')) };
  const home = async () => null;
  const store = {
    ...taskExtras(spine, { home, boardOn: async () => boardOn, wakeOn: async () => false }, env, () => {}),
    ...questionExtras(spine, { home }, env, () => {}),
  };
  const f = await startEndpoint(org, started, { store });
  return (await openRemote(f, org.a1, org.A)).channel.peer.capabilities;
}
const kinds = (capabilities: string[]) => capabilities.filter((c) => c.startsWith('rl2.store-'));

describe('the kinds a daemon sends, on the live link', () => {
  it('lists each kind but one switched off', async () => {
    expect(kinds(await listed({}))).toEqual([TASK, QUESTION]);
    expect(kinds(await listed({ MAWS_QUESTION_STORE: '0' }))).toEqual([TASK]);
    expect(kinds(await listed({ MAWS_STORE_TASKS: '0' }))).toEqual([QUESTION]);
  });

  it('lists no tasks where the board itself is off', async () => {
    expect(kinds(await listed({}, { boardOn: false }))).toEqual([QUESTION]);
  });
});
