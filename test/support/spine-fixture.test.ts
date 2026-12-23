// The spine's profile-sized fixture with transcripts (P5 O3-C, D19; P5 O3-D M6): the store on disk matches the index it
// writes, the facts of the person included, so an engine host's first scan reads no transcript again and a measured
// launch over the fixture measures no re-index.
import { mkdirSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { PersonFactsReader } from '../../src/engine-host/fs/person-facts';
import { Index } from '../../src/services/index/index';
import { tempDir } from './index-fixture';
import { writeSpineFixture } from './spine-fixture';

it('with transcripts, writes each session’s transcript under the engine config, the row its stat, its text stamped ready and its person’s facts read', async () => {
  const dir = tempDir('maws-spine-fixture-');
  try {
    const profile = join(dir.path, 'ud');
    mkdirSync(profile);
    const config = join(dir.path, 'claude-config');
    const counts = { sessions: 60, projects: 5, attention: 12, pending: 4, library: 20, drafts: 6, history: 30 };
    await writeSpineFixture({ profile, folders: join(dir.path, 'projects'), counts, transcripts: config });
    const index = new Index(join(profile, 'index.sqlite'));
    try {
      const bindings = index.sessions.bindings();
      expect(bindings).toHaveLength(counts.sessions);
      expect(bindings.filter((each) => !each.facts), 'the person’s facts read: no transcript read again').toEqual([]);
      const reader = new PersonFactsReader();
      for (const { sessionId, appSessionId, size, mtimeMs } of bindings) {
        const transcriptPath = index.sessions.summaryOf(appSessionId)!.transcriptPath;
        expect(transcriptPath.startsWith(join(config, 'projects'))).toBe(true);
        const stat = statSync(transcriptPath);
        expect({ size, mtimeMs }, transcriptPath).toEqual({ size: stat.size, mtimeMs: stat.mtimeMs });
        expect(index.sessionSearch.current(appSessionId, sessionId, stat.size, stat.mtimeMs), 'its text indexed: no re-index').toBe(true);
        const file = await open(transcriptPath);
        const whole = await file.readFile();
        const read = await reader.read(file, { path: transcriptPath, size: stat.size, mtimeMs: stat.mtimeMs, dev: stat.dev, ino: stat.ino, entrypoint: null, root: null }, whole, whole).finally(() => file.close());
        expect(index.sessions.get(appSessionId)!.person, 'the facts the engine host reads in it').toEqual(read);
      }
    } finally {
      index.close();
    }
  } finally {
    dir.dispose();
  }
});
