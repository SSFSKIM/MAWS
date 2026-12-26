// What the engine host tells the load probe of a status it sent (e2e:load-counts judges each idle session's by it).
import { afterEach, expect, it } from 'vitest';
import { holdProbe, readProbe } from '@shared/perf/load-probe';
import { countStatusOut } from './load-counts';

let release: (() => void) | null = null;
afterEach(() => {
  release?.();
  release = null;
});

const status = (over: Record<string, unknown>) => JSON.stringify({ lastUsedAt: 't0', memory: { rssKiB: 100, treeRssKiB: 120, sampledAt: 'a' }, lastEventSeq: 0, ...over });

it('a status sent is counted, and its entry names the fields that moved and the memory figures before and after', () => {
  release = holdProbe();
  countStatusOut('app-1', '', status({}));
  countStatusOut('app-1', status({}), status({ memory: { rssKiB: 100, treeRssKiB: 120, sampledAt: 'b' } }));
  countStatusOut('app-1', status({}), status({ memory: { rssKiB: 90, treeRssKiB: 110, sampledAt: 'b' }, turn: { id: 't' } }));
  const reading = readProbe()!;
  expect(reading.counters['status.out#app-1']).toMatchObject({ n: 3 });
  expect(reading.fields.statuses).toEqual([
    { session: 'app-1', at: expect.any(Number), moved: ['lastUsedAt', 'memory', 'lastEventSeq'], rssKiB: [null, 100], treeRssKiB: [null, 120] },
    { session: 'app-1', at: expect.any(Number), moved: ['memory'], rssKiB: [100, 100], treeRssKiB: [120, 120] },
    { session: 'app-1', at: expect.any(Number), moved: ['memory', 'turn'], rssKiB: [100, 90], treeRssKiB: [120, 110] },
  ]);
});
