// The app's badge while the page is open (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md,
// G4): the member's count, and nothing written once a retirement raised the epoch the copy's session began under, here
// or in another tab.
import { describe, expect, it } from 'vitest';
import { keepBadge, type BadgeDeps } from './badge';

function rig(answers: number[]) {
  const set: number[] = [];
  const state = { epoch: 1 };
  let asked = 0;
  const deps: BadgeDeps = {
    client: { waiting: async () => ({ v: 1, waiting: answers[Math.min((asked += 1) - 1, answers.length - 1)]! }) },
    env: { drawing: (work) => work(), setBadge: async (count) => void set.push(count) },
    grants: { epoch: async () => state.epoch },
    live: () => true,
    log: () => {},
  };
  return { set, state, keeper: keepBadge(deps) };
}

describe('the badge keeper', () => {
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
