import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreFixture } from '../../../test/support/store-fixture';
import { readJsonWithRetry } from './sidecars';

describe('whole-file sidecars are parsed with retry', () => {
  let fixture: StoreFixture;
  beforeEach(async () => {
    fixture = await StoreFixture.create();
  });
  afterEach(async () => {
    await fixture.dispose();
  });

  const asTitle = (raw: unknown) => {
    const title = (raw as { customTitle?: unknown }).customTitle;
    if (typeof title !== 'string') throw new Error('no customTitle');
    return title;
  };

  // "At once" without a clock: the schedule waits only through setTimeout, so under fake timers a read that waits for
  // a later attempt schedules a timer that never fires. The read's answer arriving with no timer ever scheduled is the
  // proof, whatever the machine's load (no wall-clock bound to overrun); a scheduled timer fails the case at once.
  const withoutWaiting = async <T>(read: () => Promise<T>): Promise<T> => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      let answer: { value: T } | null = null;
      const reading = read().then((value) => { answer = { value }; });
      while (answer === null) {
        if (vi.getTimerCount() > 0) throw new Error('the read waited for a scheduled attempt');
        await new Promise((resolve) => setImmediate(resolve)); // the real fs read settles across event-loop turns
      }
      await reading;
      return (answer as { value: T }).value;
    } finally {
      vi.useRealTimers();
    }
  };

  it('keeps retrying a half-written file until the writer finishes', async () => {
    const path = join(fixture.configHome, 'title.json');
    await writeFile(path, '{"customTi');
    setTimeout(() => void writeFile(path, '{"customTitle":"Later"}'), 60);
    expect(await readJsonWithRetry(path, asTitle)).toEqual({ status: 'ok', value: 'Later' });
  });

  it('answers absent at once for a file that does not exist: a missing file is an answer, not a torn write', async () => {
    const read = () => readJsonWithRetry(join(fixture.configHome, 'absent.json'), asTitle);
    expect(await withoutWaiting(read)).toEqual({ status: 'absent' });
  });
});
