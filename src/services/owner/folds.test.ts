// The one place MAWS opens the to-human mod's file of fold summaries (the UX wave, U2b: Interfaces §M, "The file: a
// contract, and its reader"; M4's sequences for the summary). The reader takes a session, never a path: the file's name
// is the session's engine session id as the index records it, under the engine's configuration directory. Whatever it
// cannot read answers `runs: null`; no file, and no engine session id yet, answer an empty list. Every file is invented.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { open as openFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { storedFolds, type StoredFoldsDeps } from './folds';

const APP = 'app-folds' as AppSessionId;
const ENGINE = '3c9d1e2f-4a5b-4c6d-8e7f-90a1b2c3d4e5';
const shape2 = (runs: [string, string, string][]) => JSON.stringify({ shape: 2, runs });

describe('storedFolds', () => {
  let root: string;
  let configHome: string;
  let engineSessionId: string | null;
  let continuedFrom: string[] | undefined;
  let opened: string[];
  const folds = () => join(configHome, 'to-human', 'folds');
  const put = (text: string, name = `${ENGINE}.json`) => {
    mkdirSync(folds(), { recursive: true });
    writeFileSync(join(folds(), name), text);
  };
  const deps = (): StoredFoldsDeps => ({
    sessions: { get: (id) => (id === APP ? ({ appId: APP, engineSessionId, ...(continuedFrom && { continuedFrom }) } as unknown as SessionRecord) : null) },
    configHome: async () => configHome,
    open: async (path) => {
      opened.push(path);
      return openFile(path, 'r');
    },
  });

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-owner-folds-')));
    configHome = join(root, 'engine-config');
    engineSessionId = ENGINE;
    continuedFrom = undefined;
    opened = [];
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('answers the runs of a shape 2 file, opening that one name and nothing beside it', async () => {
    put(shape2([['toolu_1', 'toolu_4', 'Fixed the date parser; 212 tests pass']]));
    put('{"shape":2,"runs":[["x","y","A temporary"]]}', `${ENGINE}.json.k3j2.tmp`); // a writer's temporary, never read
    expect(await storedFolds(deps(), APP)).toEqual({ runs: [{ first: 'toolu_1', last: 'toolu_4', summary: 'Fixed the date parser; 212 tests pass' }] });
    expect(opened).toEqual([join(folds(), `${ENGINE}.json`)]);
  });

  it('answers an empty list with no file, and with no engine session id yet (nothing opened)', async () => {
    expect(await storedFolds(deps(), APP)).toEqual({ runs: [] });
    engineSessionId = null;
    opened = [];
    expect(await storedFolds(deps(), APP)).toEqual({ runs: [] });
    expect(opened).toEqual([]);
  });

  // Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §3): a continued session's folds are read
  // from its current engine session's file, then each earlier one's, and answered oldest first
  describe('a continued session', () => {
    const OLDEST = '11111111-1111-4111-8111-111111111111';
    const EARLIER = '22222222-2222-4222-8222-222222222222';

    it('keeps a remote read to its authorized conversation, and answers unchanged without the runs', async () => {
      continuedFrom = [EARLIER];
      put(shape2([['secret', 'secret', 'Private conversation']]), `${EARLIER}.json`);
      put(shape2([['a', 'b', 'Read the notes']]));
      const read = await storedFolds(deps(), APP, { conversation: ENGINE });
      expect(read.runs).toEqual([{ first: 'a', last: 'b', summary: 'Read the notes' }]);
      expect(read.version).toBeTruthy();
      expect(await storedFolds(deps(), APP, { conversation: ENGINE, known: read.version })).toEqual({ runs: null, version: read.version });
      put(shape2([['a', 'b', 'The file changed']]));
      expect((await storedFolds(deps(), APP, { conversation: ENGINE, known: read.version })).runs?.[0].summary).toBe('The file changed');
      engineSessionId = EARLIER;
      expect((await storedFolds(deps(), APP, { conversation: ENGINE })).runs).toEqual([]);
      expect(opened).toEqual(Array(3).fill(join(folds(), `${ENGINE}.json`)));
    });

    it('reads the current id\'s file, then each earlier one\'s, newest first, and answers the runs oldest first', async () => {
      continuedFrom = [OLDEST, EARLIER];
      put(shape2([['a1', 'a2', 'Before the first move']]), `${OLDEST}.json`);
      put(shape2([['b1', 'b2', 'Before the second move']]), `${EARLIER}.json`);
      put(shape2([['c1', 'c2', 'After the moves']]));
      expect(await storedFolds(deps(), APP)).toEqual({
        runs: [
          { first: 'a1', last: 'a2', summary: 'Before the first move' },
          { first: 'b1', last: 'b2', summary: 'Before the second move' },
          { first: 'c1', last: 'c2', summary: 'After the moves' },
        ],
      });
      expect(opened).toEqual([join(folds(), `${ENGINE}.json`), join(folds(), `${EARLIER}.json`), join(folds(), `${OLDEST}.json`)]);
    });

    it('answers the earlier runs while the current id has no file, a run restated later once, and null when one cannot be read', async () => {
      continuedFrom = [EARLIER];
      put(shape2([['b1', 'b2', 'Before the move'], ['b3', 'b4', 'Restated after it']]), `${EARLIER}.json`);
      expect(await storedFolds(deps(), APP)).toEqual({ runs: [{ first: 'b1', last: 'b2', summary: 'Before the move' }, { first: 'b3', last: 'b4', summary: 'Restated after it' }] });
      put(shape2([['b3', 'b4', 'Restated after it']]));
      expect((await storedFolds(deps(), APP)).runs).toHaveLength(2);
      put('not json', `${EARLIER}.json`);
      expect(await storedFolds(deps(), APP)).toEqual({ runs: null });
    });
  });
});
