// @vitest-environment happy-dom
// Whose usage limits a session's card may state (./Trouble.tsx): only those the session is known to spend.
import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { record } from '../../../../../test/support/builders';
import { at, OTHER_MACHINE } from '../../../../../test/support/machine';
import { addressOf } from '@shared/machine/address';
import { spends } from './Trouble';

const gateway = (routed: boolean | null) => ({ ...record('app-a').gateway, routed });
const here = (routed: boolean | null) => record(at('app-a' as AppSessionId), { gateway: gateway(routed) });
const there = (routed: boolean | null) => record(addressOf(OTHER_MACHINE, 'app-b') as AppSessionId, { gateway: gateway(routed) });

describe('the limits a session spends', () => {
  it('the relay’s next account only where the session is known to go through the relay, never for one nobody verified', () => {
    expect([spends('drain', here(true), null), spends('drain', here(null), null)]).toEqual([true, false]);
  });
  it('the account it is pinned to, and its own direct one', () => {
    expect([spends('pinned', here(null), null), spends('direct', here(false), null)]).toEqual([true, true]);
  });
  it('never this Mac’s accounts for a session of another machine', () => {
    expect([spends('drain', there(true), null), spends('pinned', there(true), null), spends('direct', there(false), null)]).toEqual([false, false, true]);
  });
});
