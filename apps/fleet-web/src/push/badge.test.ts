// The app's badge while the page is open (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md,
// G4): the member's count written under the draw lock, and nothing written for a null answer, for a copy that stopped,
// or once a retirement raised the epoch the copy's session began under, here or in another tab.
import { describe, expect, it } from 'vitest';
import { keepBadge, type BadgeDeps } from './badge';

function rig(answers: Array<number | null>) {
  const set: number[] = [];
  const state = { epoch: 1, live: true };
  let asked = 0;
  const deps: BadgeDeps = {
    client: { waiting: async () => ({ v: 1, waiting: answers[Math.min((asked += 1) - 1, answers.length - 1)]! }) },
    env: { drawing: (work) => work(), setBadge: async (count) => void set.push(count) },
    grants: { epoch: async () => state.epoch },
    live: () => state.live,
    log: () => {},
  };
  return { set, state, keeper: keepBadge(deps) };
}

describe('the badge keeper', () => {
  it('writes the member’s count, and nothing for a null answer', async () => {
    const { set, keeper } = rig([3, null]);
    keeper.read();
    await keeper.settled();
    keeper.read();
    await keeper.settled();
    expect(set).toEqual([3]);
  });

  it('writes nothing once the copy has stopped', async () => {
    const { set, state, keeper } = rig([3]);
    state.live = false;
    keeper.read();
    await keeper.settled();
    expect(set).toEqual([]);
  });

  it('writes nothing after a retirement raised the epoch, the later reads included', async () => {
    const { set, state, keeper } = rig([3, 4]);
    keeper.read();
    await keeper.settled();
    state.epoch = 2; // another tab signed out
    keeper.read();
    await keeper.settled();
    expect(set).toEqual([3]);
  });
});
