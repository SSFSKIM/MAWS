// RW1/RW5 regression probe, separate from the priced 32,768-row journey.
// A new path can be listed before its already-open follower has read a byte.
// A null seam then tells the window that no earlier messages exist.
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { describe, expect, test } from 'vitest';
import type { AppSessionId, MessageUuid, SessionId } from '@shared/graph/ids';
import type { EventPayload } from '@shared/ipc/schema';
import { FsFileReader, SEAM_READING, SNAPSHOT_WAIT_MS } from '../../../src/engine-host/fs/follow';
import { FsService } from '../../../src/engine-host/fs/service';
import { StoreFixture } from '../store-fixture';

describe.runIf(process.env.RW_HISTORY_CONTINUATION === '1')('RW1: a newly listed transcript', () => {
  test.each(['history', 'events'])('the %s follower must distinguish still reading from no ancestors', async mode => {
    const fixture = await StoreFixture.create();
    const sessionId = randomUUID() as SessionId;
    const appSessionId = randomUUID() as AppSessionId;
    const previous = randomUUID() as MessageUuid, live = randomUUID() as MessageUuid;
    const journal = async () => [live];
    const row = (uuid: string, parentUuid: string | null, content: string) => JSON.stringify({
      type: 'user', uuid, parentUuid, sessionId, cwd: '/fixture', timestamp: '2026-12-20T01:00:00.000Z', message: { role: 'user', content },
    });
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let reading = false, listed = false;
    const service = new FsService({
      paths: fixture.paths,
      watch: () => Object.assign(new EventEmitter(), { close() {} }), // discovery by explicit scan, not OS scheduling
      emit(name, payload) {
        if (name === 'fs.sessionChanged') {
          const event = payload as EventPayload<'fs.sessionChanged'>;
          if (event.appSessionId === appSessionId && event.summary.sessionId === sessionId && event.summary.leafUuid === live) listed = true;
        }
        return true;
      },
      openReader(locate) {
        const file = new FsFileReader(locate);
        return {
          get path() { return file.path; },
          stat: () => file.stat(),
          async read(offset, length) { reading = true; await held; return file.read(offset, length); },
        };
      },
    });
    try {
      await service.start();
      await service.scan([]);
      await service.bind([{ sessionId, appSessionId }]);
      if (mode === 'events') await service.eventsSnapshot(appSessionId, null);
      else await service.historySeam(appSessionId, journal);
      await fixture.addTranscript('/fixture', sessionId, [row(previous, null, 'ancestor'), row(live, previous, 'live')]);
      await service.scan([]);
      await expect.poll(() => listed && reading, { timeout: 5_000 }).toBe(true);

      // Accept either a continuation while reading or waiting for the real
      // cursor. Hold past the normal backfill wait so a timeout mistaken for
      // “no ancestors” still fails. Elapsed time is not a pass condition.
      const timer = setTimeout(release, SNAPSHOT_WAIT_MS + 500);
      const first = await service.historySeam(appSessionId, journal).finally(() => { clearTimeout(timer); release(); });
      const settled = () => service.historySeam(appSessionId, journal);
      await expect.poll(async () => (await settled())?.startsWith('history-seam:'), { timeout: 5_000 }).toBe(true);
      const before = await settled();
      if (!before || before === SEAM_READING) throw new Error('settled history cursor disappeared');
      const page = await service.eventsSnapshot(appSessionId, null, { before }, true);
      expect(page.events.flatMap(e => e.kind === 'user.message' ? [e.content] : [])).toEqual(['ancestor']);
      expect(first === SEAM_READING || first === before, 'the first answer must not strand an existing ancestor').toBe(true);
    } finally {
      release();
      service.stop();
      await fixture.dispose();
    }
  }, 20_000);
});
