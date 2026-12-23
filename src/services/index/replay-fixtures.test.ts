import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from '../../../test/support/index-fixture';
import { Index } from './index';
import { seedReplayFixtures } from './replay-fixtures';

describe('replay fixtures in the index', () => {
  let dir: ReturnType<typeof tempDir>;
  let index: Index;
  beforeEach(() => {
    dir = tempDir();
    index = new Index(join(dir.path, 'index.sqlite'));
  });
  afterEach(() => {
    index.close();
    dir.dispose();
  });

  it('classifies a probe-tree file by its physical first line: a corrupt line 1 is not a journal, whatever follows', async () => {
    const probe = join(dir.path, 'checkout/spikes/protocol-probe/fixtures');
    mkdirSync(probe, { recursive: true });
    const row = (seq: number) => JSON.stringify({ seq, direction: 'in', at: '2026-09-28T10:00:00.000Z', frame: { type: 'system', session_id: 'S' } });
    writeFileSync(join(probe, 'corrupt-first.jsonl'), `{"seq":1,"direction":"in","at":\n${row(2)}\n${row(3)}\n`);
    writeFileSync(join(probe, 'blank-first.jsonl'), `\n${row(1)}\n`); // launch skips blank lines, so this one plays
    await seedReplayFixtures(index.fixtures, join(dir.path, 'checkout'));
    expect(index.fixtures.list().map((f) => f.name)).toEqual(['blank-first']);
  });

  // The daemon that seeds answers its clients meanwhile: each file's read is its own turn of the loop, so a seed of the
  // whole tree never holds a client's hello behind it.
  it('lets the event loop turn while it reads the trees', async () => {
    const probe = join(dir.path, 'checkout/spikes/protocol-probe/fixtures');
    mkdirSync(probe, { recursive: true });
    const row = JSON.stringify({ seq: 1, direction: 'in', at: '2026-09-28T10:00:00.000Z', frame: { type: 'system', session_id: 'S' } });
    for (const name of ['a', 'b', 'c']) writeFileSync(join(probe, `${name}.jsonl`), `${row}\n`);
    let seeded = false;
    const seeding = seedReplayFixtures(index.fixtures, join(dir.path, 'checkout')).then(() => void (seeded = true));
    await new Promise((turned) => setImmediate(turned));
    expect(seeded).toBe(false);
    await seeding;
    expect(index.fixtures.list().map((f) => f.name)).toEqual(['a', 'b', 'c']);
  });
});
