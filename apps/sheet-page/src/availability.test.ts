// What stands in Send's place on the page (§P; T14, the 35-second rule).
import { describe, expect, it } from 'vitest';
import { BEING_SENT_MS, sendUnavailable } from './availability';
import { SEND } from './copy';

const base = { connection: 'connected' as const, fresh: true, door: { known: true as const, available: true as const }, elsewhereSince: null, now: 100_000 };

describe('Send’s place', () => {
  it('says the same sentence until the read after the snapshot has been applied, then the door’s reason', () => {
    expect(sendUnavailable({ ...base, fresh: false }).text).toBe(SEND.notReachable);
    expect(sendUnavailable({ ...base, door: { known: true, available: false, reason: 'sminos was not found on this Mac.' } }).text).toBe('sminos was not found on this Mac.');
  });

  it('says a Send of another window is being sent while it is younger than 35 seconds, and stands aside after', () => {
    expect(sendUnavailable({ ...base, elsewhereSince: base.now - 1_000 })).toEqual({ text: SEND.beingSent, until: base.now - 1_000 + BEING_SENT_MS });
    expect(sendUnavailable({ ...base, elsewhereSince: base.now - BEING_SENT_MS })).toEqual({ text: null, until: null });
  });
});
