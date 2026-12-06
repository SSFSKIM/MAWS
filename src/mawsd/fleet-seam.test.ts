// mawsd's side of Fleet View's reader (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, M1's Decisions,
// "The seam loads the spine as an event"): each of the source's calls loads the spine as an event, asks the listing only
// for a fresh read, and answers a failure, never a throw, while the spine cannot be loaded.
import { describe, expect, it, vi } from 'vitest';
import type { PeersListingService } from '../services/peers/service';
import type { ChannelsService } from '../services/channels/service';
import type { SpineRoot } from '../services/spine-root';
import { FLEET_STORE_DEFAULT_ON, fleetExtras, fleetSource } from './fleet-seam';

const ROW = { session: 's1', machine: 'testhost.test', local: true, state: 'idle' };

function spineOf(parts: { peers?: Partial<PeersListingService>; channels?: Partial<ChannelsService> } | 'refused') {
  const ensure = vi.fn((reason: string) => {
    void reason;
    return parts === 'refused' ? Promise.reject(new Error('refused')) : Promise.resolve(parts as unknown as SpineRoot);
  });
  return { ensure };
}

describe('fleetSource', () => {
  it('asks the listing for a fresh read alone, as an event, and hands on its rows', async () => {
    const listing = vi.fn();
    const fresh = vi.fn(async () => ({ ok: true as const, readAt: '2026-12-04T10:00:00.000Z', sminos: '1.84.0', rows: [ROW] }));
    const spine = spineOf({ peers: { fresh, listing } });
    expect(await fleetSource(spine).fresh()).toEqual({ ok: true, readAt: '2026-12-04T10:00:00.000Z', rows: [ROW] });
    expect(fresh).toHaveBeenCalledTimes(1);
    expect(listing).not.toHaveBeenCalled();
    expect(spine.ensure.mock.calls).toEqual([['event']]);
  });

  it('hands on the listing service’s word for a failure', async () => {
    const spine = spineOf({ peers: { fresh: async () => ({ ok: false as const, why: 'too-old' as const, detail: 'x' }) } });
    expect(await fleetSource(spine).fresh()).toEqual({ ok: false, why: 'too-old' });
  });

  it('hands the channels service’s answers on as they are', async () => {
    const channels = {
      show: vi.fn(async () => ({ ok: true as const, shown: { id: 'c1' } })),
      act: vi.fn(async () => ({ started: true as const, timedOut: false, code: 3, stdout: '' })),
      doorSet: vi.fn(async () => ({ is: 'set' as const, set: 2, acts: ['add'], token: 't' })),
    };
    const spine = spineOf({ channels });
    const source = fleetSource(spine);
    expect(await source.channel('c1')).toEqual({ ok: true, shown: { id: 'c1' } });
    const stands = () => true;
    expect(await source.act('{"v":1}', 't', stands)).toEqual({ started: true, timedOut: false, code: 3, stdout: '' });
    expect(await source.doorSet()).toEqual({ is: 'set', set: 2, acts: ['add'], token: 't' });
    expect(channels.show).toHaveBeenCalledWith('c1');
    expect(channels.act).toHaveBeenCalledWith('{"v":1}', 't', stands);
    expect(spine.ensure.mock.calls).toEqual([['event'], ['event'], ['event']]);
  });

  it('answers a failure, never a throw, while the spine cannot be loaded or lacks the service', async () => {
    for (const spine of [spineOf('refused'), spineOf({})]) {
      const source = fleetSource(spine);
      expect(await source.fresh()).toMatchObject({ ok: false, why: expect.any(String) });
      expect(await source.channel('c1')).toEqual({ ok: false });
      expect(await source.act('{}', 't', () => true)).toEqual({ started: false });
      expect(await source.doorSet()).toEqual({ is: 'unknown' });
    }
  });

  it('answers a failure where a service throws', async () => {
    const boom = async () => {
      throw new Error('boom');
    };
    const source = fleetSource(spineOf({ peers: { fresh: boom }, channels: { show: boom, act: boom, doorSet: boom } }));
    expect(await source.fresh()).toMatchObject({ ok: false });
    expect(await source.channel('c1')).toEqual({ ok: false });
    expect(await source.act('{}', 't', () => true)).toEqual({ started: false });
    expect(await source.doorSet()).toEqual({ is: 'unknown' });
  });
});

// F2: the switch, read once where the daemon builds the endpoint's extras.
describe('fleetExtras', () => {
  const spine = () => spineOf({});

  it('gives the endpoint nothing where MAWS_FLEET_STORE is unset, while the default is off, and loads nothing', () => {
    expect(FLEET_STORE_DEFAULT_ON).toBe(false);
    const s = spine();
    const lines: string[] = [];
    expect(fleetExtras(s, {}, (line) => void lines.push(line))).toEqual({});
    expect(s.ensure).not.toHaveBeenCalled();
    expect(lines).toEqual([]);
  });

  it('gives both kinds on at `1`, and built but off at `0`, loading nothing until a kind asks', () => {
    const s = spine();
    expect(fleetExtras(s, { MAWS_FLEET_STORE: '1' }, () => {}).fleet).toMatchObject({ on: true });
    expect(fleetExtras(s, { MAWS_FLEET_STORE: '0' }, () => {}).fleet).toMatchObject({ on: false });
    expect(s.ensure).not.toHaveBeenCalled();
  });

  it('takes any other value as unset, and says so once', () => {
    const lines: string[] = [];
    expect(fleetExtras(spine(), { MAWS_FLEET_STORE: 'yes' }, (line) => void lines.push(line))).toEqual({});
    expect(lines).toHaveLength(1);
  });
});
