// Board 951 (perf-under-load M14's confirming review): the keystroke's speculative `session.acquire` goes only to a
// machine whose reader knows `speculative`, this Mac's daemon by its welcome's minor, another machine by its handshake's
// capability; a reader that does not is never sent it (a tolerant one would drop the flag, a strict one refuse it).
import { describe, expect, it } from 'vitest';
import type { ClientRef } from '@shared/ipc/client';
import { INTEREST_ATTENDED_MINOR } from '@shared/ipc/schema/host';
import { SPECULATIVE_ACQUIRE_CAPABILITY, SPECULATIVE_ACQUIRE_MINOR } from '@shared/ipc/schema/session';
import type { WirePeer } from '@shared/ipc/wire';
import { localSpeculativeAcquire, refuseUnservedSpeculative } from './speculative-acquire-peer';

const peer = (minor: number): WirePeer => ({ major: 3, minor, build: 'theirs', capabilities: [] });
const client = { id: 'page-1' } as unknown as ClientRef;

describe('this Mac’s machine and the speculative acquisition', () => {
  it('serves it when its daemon’s wire is the minor that brought it or later; unknown before its welcome', () => {
    expect(localSpeculativeAcquire(peer(SPECULATIVE_ACQUIRE_MINOR))).toEqual([SPECULATIVE_ACQUIRE_CAPABILITY]);
    expect(localSpeculativeAcquire(peer(SPECULATIVE_ACQUIRE_MINOR - 1))).toEqual([]);
    expect(localSpeculativeAcquire(null)).toBeNull();
  });

  it('is M14’s own minor, so a daemon of any minor shipped before M14 never gets it', () => {
    expect(SPECULATIVE_ACQUIRE_MINOR).toBe(INTEREST_ATTENDED_MINOR); // both M14's: they move together when it renumbers
    for (const shipped of [74, 77, 78]) expect(localSpeculativeAcquire(peer(shipped)), `a daemon at ${shipped}`).toEqual([]); // C8, Landing 3, the Peers spec's M4
  });

  it('refuses `not-offered`, unsent, a speculative acquisition a daemon that predates it would misread; any other goes', async () => {
    let current: WirePeer | null = peer(SPECULATIVE_ACQUIRE_MINOR - 1);
    const hook = refuseUnservedSpeculative(() => current, 'This Mac');
    const speculative = { appSessionId: 'a', reason: 'send', options: { requireEmptyMessage: true, speculative: true } };
    expect(await hook('session.acquire', speculative, client)).toMatchObject({ ok: false, error: { issues: { refusal: 'not-offered' } } });
    expect(await hook('session.acquire', { appSessionId: 'a', reason: 'send' }, client), 'Send').toBeUndefined();
    current = peer(SPECULATIVE_ACQUIRE_MINOR);
    expect(await hook('session.acquire', speculative, client)).toBeUndefined();
    current = null;
    expect(await hook('session.acquire', speculative, client)).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    expect(await hook('session.acquire', { appSessionId: 'a', reason: 'send' }, client), 'Send goes as before').toBeUndefined();
  });
});
