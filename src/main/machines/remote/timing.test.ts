// The link's timing against the endpoint's own constants (P5 O7 M1, Interfaces §G): the direct bucket mirrors the
// listener's per-source handshake limit, the resume window its interest's RESUME_MS, the subscription cap its MAX_SUBS.
import { FRESH_MS } from 'org-protocol';
import { describe, expect, it } from 'vitest';
import { HANDSHAKE_LIMITS } from '../../../endpoint/direct-listener';
import { PING_MS } from '../../../endpoint/channels';
import { RESUME_MS } from '../../../endpoint/interest';
import { MAX_SUBS as ENDPOINT_MAX_SUBS } from '../../../endpoint/subscriptions';
import { WAKE_DROP_MS } from '../../net/wake';
import { MAX_SUBS, REMOTE_TIMING } from './timing';

describe('the link’s timing', () => {
  it('mirrors the endpoint’s constants', () => {
    expect(REMOTE_TIMING.DIRECT_BUCKET).toEqual(HANDSHAKE_LIMITS.perSource);
    expect(REMOTE_TIMING.RESUME_WINDOW_MS).toBe(RESUME_MS);
    expect(REMOTE_TIMING.PING_SILENCE_MS).toEqual(PING_MS);
    expect(REMOTE_TIMING.ACT_FRESH_MS).toBe(FRESH_MS);
    expect(MAX_SUBS).toBe(ENDPOINT_MAX_SUBS);
  });

  it('drops a channel at a wake of twice the endpoint’s shortest ping period (P5 O15 M2b §D)', () => {
    expect(WAKE_DROP_MS).toBe(2 * PING_MS[0]);
  });
});
