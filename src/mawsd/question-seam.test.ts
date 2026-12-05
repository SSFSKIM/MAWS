// mawsd's side of the `question` kind (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, QS2, QS9 and M3's
// "The seam"): QS2's switch; a listing that tells a root with no record from one that cannot be listed; a reference's file
// found only as a regular file under no link; and the read, which reads each record listed by its storage session
// exactly, through the real service where two records share an address, and lists the root itself rather than the
// service's inventory.
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SheetModelSchema, type SheetModel } from '@shared/sheet/model';
import { fixtureSession, readerModel, rewriteState, seedRecord, asked, type StoredState } from '../../test/support/sheet-records';
import { createSheetService, type SheetService, type SheetStoreCalls, type StoredRead } from '../services/sheet/service';
import type { SpineRoot } from '../services/spine-root';
import { listSheets, QUESTION_STORE_DEFAULT_ON, questionExtras, questionSource, readSheets, refIn, sheetStamps, type SheetReads } from './question-seam';

const dirs: string[] = [];
const services: SheetService[] = [];
afterEach(() => {
  for (const service of services.splice(0)) service.stop();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
const scratchHome = () => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'maws-question-seam-'));
  dirs.push(dir);
  return dir;
};

const S = fixtureSession('references');
const A = fixtureSession('answer-applied');
const B = '5eed0000-0000-4000-8000-0000000000d2'; // a keeper with no record of its own
const keptBy = (session: string) => (state: StoredState): StoredState => ({ ...state, keeper: session, keeperGen: 1 });
const model = (name: string, side: 'before' | 'after' = 'before'): SheetModel => SheetModelSchema.parse(readerModel(name, side));

/** The sheet service as `readSheets` asks it: each record by its storage session, as `stored` says (none where it names none). */
function service(stored: Record<string, StoredRead> = {}) {
  const readStored = vi.fn(async (storage: string): Promise<StoredRead> => stored[storage] ?? { fresh: true, is: 'none' });
  return { readStored } satisfies SheetReads;
}

/** The real sheet service over `home`, which reads again only when asked: no poll or watch moves it within a test. */
function realService(home: string): SheetService & SheetStoreCalls {
  const sheet = createSheetService({
    home: Promise.resolve(home),
    shell: Promise.resolve({}),
    env: {},
    configHome: Promise.resolve(join(home, 'no-config')),
    sessionOf: () => null,
    onSessionsChanged: () => () => {},
    emit: () => {},
    timing: { pollMs: 600_000, debounceMs: 600_000 },
  });
  services.push(sheet);
  return sheet;
}

describe('questionExtras (QS2)', () => {
  const spine = { ensure: vi.fn() };
  const home = async () => null;

  it('gives nothing while the switch is unset, the default being off', () => {
    expect(QUESTION_STORE_DEFAULT_ON).toBe(false);
    const lines: string[] = [];
    expect(questionExtras(spine, home, {}, (line) => void lines.push(line))).toEqual({});
    expect(lines).toEqual([]);
  });

  it('gives the kind on at 1 and built and off at 0', () => {
    expect(questionExtras(spine, home, { MAWS_QUESTION_STORE: '1' }, () => {}).question).toMatchObject({ on: true });
    expect(questionExtras(spine, home, { MAWS_QUESTION_STORE: '0' }, () => {}).question).toMatchObject({ on: false });
  });

  it('takes any other value as unset, and says so once', () => {
    const lines: string[] = [];
    expect(questionExtras(spine, home, { MAWS_QUESTION_STORE: 'yes' }, (line) => void lines.push(line))).toEqual({});
    expect(lines).toHaveLength(1);
    expect(spine.ensure).not.toHaveBeenCalled();
  });
});

describe('listSheets and sheetStamps (QS9)', () => {
  it('lists nothing for a root not there under a home that is, and cannot list where the home is not, or the root is no directory', async () => {
    const home = scratchHome();
    expect(await listSheets(home)).toEqual([]);
    expect(await sheetStamps(home)).toEqual([]);
    expect(await listSheets(join(home, 'absent'))).toBeNull();
    fs.writeFileSync(join(home, 'a-file'), '');
    expect(await listSheets(join(home, 'a-file'))).toBeNull();
    fs.writeFileSync(join(home, 'sheet'), 'no directory');
    expect(await listSheets(home)).toBeNull();
    expect(await sheetStamps(home)).toBeNull();
    // a root that is a link to nothing is no absent root
    fs.rmSync(join(home, 'sheet'));
    fs.symlinkSync(join(home, 'nowhere'), join(home, 'sheet'));
    expect(await listSheets(home)).toBeNull();
    expect(await sheetStamps(home)).toBeNull();
  });

  it('lists each record with its files’ stamp, the press file among them', async () => {
    const home = scratchHome();
    seedRecord(home, 'references');
    const [storage, stamp] = (await sheetStamps(home))![0]!;
    expect(storage).toBe(S);
    expect(stamp.split('|')).toHaveLength(3);
    fs.writeFileSync(join(home, 'sheet', S, 'press.jsonl'), '{}\n');
    expect((await sheetStamps(home))![0]![1]).not.toBe(stamp);
  });
});

describe('refIn', () => {
  it('finds a reference’s body as a regular file of a record listed, never through a link, and nothing for a name that is no hash', async () => {
    const home = scratchHome();
    seedRecord(home, 'references');
    const sha = model('references').open[0]!.references[0]!.sha256;
    expect(await refIn(home, sha)).toBe(join(home, 'sheet', S, 'refs', sha));
    expect(await refIn(home, '../state.json')).toBeNull();
    expect(await refIn(home, 'f'.repeat(64))).toBeNull();
    const file = join(home, 'sheet', S, 'refs', sha);
    const elsewhere = join(home, 'elsewhere');
    fs.renameSync(file, elsewhere);
    fs.symlinkSync(elsewhere, file);
    expect(await refIn(home, sha)).toBeNull();
    // a `refs` that is a link to a directory holding the file is no record's own
    fs.rmSync(join(home, 'sheet', S, 'refs'), { recursive: true });
    fs.mkdirSync(join(home, 'refs-elsewhere'));
    fs.copyFileSync(elsewhere, join(home, 'refs-elsewhere', sha));
    fs.symlinkSync(join(home, 'refs-elsewhere'), join(home, 'sheet', S, 'refs'));
    expect(await refIn(home, sha)).toBeNull();
  });

  it('finds nothing under a root that is a link, which still lists', async () => {
    const home = scratchHome();
    const elsewhere = join(home, 'elsewhere');
    seedRecord(elsewhere, 'references');
    fs.symlinkSync(join(elsewhere, 'sheet'), join(home, 'sheet'));
    const sha = model('references').open[0]!.references[0]!.sha256;
    expect(await listSheets(home)).toEqual([S]);
    expect(await refIn(elsewhere, sha)).not.toBeNull(); // the control: the same record under a root of its own
    expect(await refIn(home, sha)).toBeNull();
  });
});

describe('readSheets (QS9)', () => {
  it('reads each record listed by its storage session, and leaves out a calm one and one gone since the listing', async () => {
    const home = scratchHome();
    seedRecord(home, 'references');
    seedRecord(home, 'answer-applied');
    const calm: SheetModel = { ...model('references'), open: [], hidden: [], sent: [], pending: [] };
    const s = service({ [S]: { fresh: true, is: 'model', model: calm }, [A]: { fresh: true, is: 'model', model: model('answer-applied') } });
    expect((await readSheets(home, s))!.map((r) => [r.storage, r.is])).toEqual([[A, 'model']]);
    expect(s.readStored.mock.calls).toEqual([[A], [S]]);
    expect(await readSheets(home, service())).toEqual([]); // both gone between the listing and the read
  });

  it('answers a record it cannot read with the keeper its own state names, and null for a record that cannot be paired or a root that cannot be listed', async () => {
    const home = scratchHome();
    seedRecord(home, 'references');
    seedRecord(home, 'answer-applied');
    const kept = { keeper: B, keeperGen: 2 };
    expect(await readSheets(home, service({ [A]: { fresh: true, is: 'unreadable', kept }, [S]: { fresh: true, is: 'unreadable', kept: null } }))).toEqual([
      { storage: A, is: 'unreadable', keeper: B, keeperGen: 2 },
      { storage: S, is: 'unreadable', keeper: null, keeperGen: 0 },
    ]);
    expect(await readSheets(home, service({ [S]: { fresh: false } }))).toBeNull();
    fs.rmSync(join(home, 'sheet'), { recursive: true });
    fs.writeFileSync(join(home, 'sheet'), 'no directory');
    expect(await readSheets(home, service())).toBeNull();
  });

  it('reads, through the real service, each directory’s own record where another record names its storage session as its keeper', async () => {
    // S's conversation moved to A, which has a record of its own: A's address resolves to S's record
    const home = scratchHome();
    seedRecord(home, 'references', 'before', undefined, keptBy(A));
    seedRecord(home, 'answer-applied');
    const sheet = realService(home);
    await sheet.ready;
    expect(sheet.resolve(A)?.storage).toBe(S);
    // A's files move after the service's last read of them: its model is read anew, from A's directory
    rewriteState(home, A, asked('A third?', '2026-12-05T10:00:00.000Z', 'call-3'));
    const read = (await readSheets(home, sheet))!;
    expect(read.map((r) => r.storage)).toEqual([A, S]);
    const [a, s] = read.map((r) => (r.is === 'model' ? r.model : null));
    expect(a?.session).toBe(A);
    expect(a?.open.map((q) => q.question)).toContain('A third?');
    expect(s?.session).toBe(S);
    expect(s?.keeper).toBe(A);
  });

  it('answers, through the real service, a record it cannot read with the keeper its own state names where another record names its storage session as its keeper', async () => {
    const home = scratchHome();
    seedRecord(home, 'references', 'before', undefined, keptBy(A));
    seedRecord(home, 'answer-applied', 'before', undefined, (state) => ({ ...keptBy(B)(state), questions: 'not a list' }) as unknown as StoredState);
    const sheet = realService(home);
    await sheet.ready;
    expect(sheet.resolve(A)?.storage).toBe(S);
    expect((await readSheets(home, sheet))!.find((r) => r.storage === A)).toEqual({ storage: A, is: 'unreadable', keeper: B, keeperGen: 1 });
  });
});

describe('questionSource', () => {
  it('loads the spine as an event for a read alone, and answers null where it cannot be loaded or no home is found', async () => {
    const home = scratchHome();
    seedRecord(home, 'references');
    const sheet = service({ [S]: { fresh: true, is: 'model', model: model('references') } });
    const ensure = vi.fn(async (reason: string) => {
      void reason;
      return { sheet } as unknown as SpineRoot;
    });
    const source = questionSource({ ensure }, async () => home);
    expect((await source.stamps())!.map(([s]) => s)).toEqual([S]);
    expect(await source.ref(model('references').open[0]!.references[0]!.sha256)).not.toBeNull();
    expect(ensure).not.toHaveBeenCalled();
    expect((await source.read())!.map((r) => r.storage)).toEqual([S]);
    expect(ensure.mock.calls).toEqual([['event']]);
    expect(await questionSource({ ensure: () => Promise.reject(new Error('refused')) }, async () => home).read()).toBeNull();
    const homeless = questionSource({ ensure }, async () => null);
    expect(await homeless.stamps()).toBeNull();
    expect(await homeless.read()).toBeNull();
    homeless.watch(() => {})();
  });
});
