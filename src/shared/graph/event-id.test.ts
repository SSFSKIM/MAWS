// The one reading of a live event's id (UX wave U3b, decision 35, Interfaces §P): what the engine host's normaliser mints
// reads back as its launch, row and place; every other id form a session's events carry reads as none.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { AppSessionId } from './ids';
import { liveEventIdOf } from './event-id';
import { Normalizer } from '../../engine-host/normalizer';
import { mintLaunchId } from '../../engine-host/launch';
import { loadJournal } from '../../../test/support/fixtures';

describe('liveEventIdOf', () => {
  it('reads the launch, row and place of every event the real normaliser mints', () => {
    const appSessionId = randomUUID() as AppSessionId;
    const launchId = mintLaunchId();
    const normalizer = new Normalizer({ appSessionId, launchId, sessionId: null });
    const events = loadJournal('pass1', 'subagent').flatMap((row) => normalizer.push(row)).filter((event) => event.seq !== null);
    expect(events.length).toBeGreaterThan(3);
    for (const event of events) expect(liveEventIdOf(event.id)).toEqual({ launchId, seq: event.seq, n: expect.any(Number) });
  });

  it('reads the same behind a prefix, as a row id that names its event does, and from the right whatever the app id is', () => {
    expect(liveEventIdOf('boundary:app-1:L7Q2:41:0')).toEqual({ launchId: 'L7Q2', seq: 41, n: 0 });
    expect(liveEventIdOf('m1/0f0e0d0c-0000-4000-8000-00000000f0c5:L7Q2:3:2')).toEqual({ launchId: 'L7Q2', seq: 3, n: 2 });
  });

  it('reads none for a transcript file’s ids, main’s own, and anything else of another form', () => {
    for (const id of ['7a3326c0-1111-4222-8333-444455556666', '7a3326c0-1111-4222-8333-444455556666#1', 'session:abc:started', 'session:abc:agent:a1:started', 'boundary:7a3326c0-1111-4222-8333-444455556666', 'replay:journal:x:0', 'app::4:0', 'a:b:c'])
      expect(liveEventIdOf(id), id).toBeNull();
  });
});
