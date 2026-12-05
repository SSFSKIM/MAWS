// mawsd's side of the `question` kind (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, QS2, QS9 and M3's
// "The seam"): QS2's switch; a listing that tells a root with no record from one that cannot be listed; a reference's file
// found only as a regular file; and the read, which takes the service's last verified model where the files have not
// moved, reads the rest, and lists the root itself rather than the service's inventory.
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SheetModelSchema, type SheetModel } from '@shared/sheet/model';
import { fixtureSession, readerModel, seedRecord } from '../../test/support/sheet-records';
import type { SpineRoot } from '../services/spine-root';
import { listSheets, QUESTION_STORE_DEFAULT_ON, questionExtras, questionSource, readSheets, refIn, sheetStamps, type SheetReads } from './question-seam';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
const scratchHome = () => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'maws-question-seam-'));
  dirs.push(dir);
  return dir;
};

const S = fixtureSession('references');
const A = fixtureSession('answer-applied');
const model = (name: string, side: 'before' | 'after' = 'before'): SheetModel => SheetModelSchema.parse(readerModel(name, side));

/** The sheet service as `readSheets` asks it: what it holds by storage session, each with whether its files moved. */
function service(heldModels: Record<string, { model: SheetModel | null; stale?: boolean; unreadable?: boolean; keeper?: string }>, reads: Record<string, { fresh: true; model: SheetModel | null } | { fresh: false }> = {}) {
  const readVerified = vi.fn(async (session: string) => reads[session] ?? { fresh: true as const, model: null });
  const sheet: SheetReads = {
    ready: Promise.resolve(),
    resolve: (session) => {
      const held = heldModels[session];
      if (held === undefined) return null;
      return { storage: session, keeper: held.keeper ?? session, keeperGen: 0, role: 'keeper' };
    },
    summary: (session) => (heldModels[session] === undefined ? null : ({ session, unreadable: heldModels[session]!.unreadable === true } as never)),
    stale: (session) => heldModels[session]?.stale === true,
    held: () => ({ complete: true, records: new Map() }),
    verified: (session) => heldModels[session]?.model ?? null,
    readVerified,
  };
  return { ...sheet, readVerified };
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
});

describe('readSheets (QS9)', () => {
  it('takes the service’s last verified model where the files have not moved, and reads the one that moved', async () => {
    const home = scratchHome();
    seedRecord(home, 'references');
    seedRecord(home, 'answer-applied');
    const moved = model('answer-applied');
    const s = service({ [S]: { model: model('references') }, [A]: { model: model('answer-applied'), stale: true } }, { [A]: { fresh: true, model: moved } });
    const read = (await readSheets(home, s))!;
    expect(read.map((r) => [r.storage, r.is])).toEqual([
      [A, 'model'],
      [S, 'model'],
    ]);
    expect(s.readVerified.mock.calls).toEqual([[A]]);
    expect(read[0]!.is === 'model' && read[0]!.model).toBe(moved);
  });

  it('reads a record made on disk a moment ago that the service’s inventory does not hold yet', async () => {
    const home = scratchHome();
    seedRecord(home, 'references');
    const s = service({}, { [S]: { fresh: true, model: model('references') } });
    expect((await readSheets(home, s))!.map((r) => r.storage)).toEqual([S]);
    expect(s.readVerified).toHaveBeenCalledWith(S);
  });

  it('answers null for a record that cannot be paired, and for a root that cannot be listed', async () => {
    const home = scratchHome();
    seedRecord(home, 'references');
    expect(await readSheets(home, service({}, { [S]: { fresh: false } }))).toBeNull();
    fs.rmSync(join(home, 'sheet'), { recursive: true });
    fs.writeFileSync(join(home, 'sheet'), 'no directory');
    expect(await readSheets(home, service({}))).toBeNull();
  });

  it('leaves out a calm record and one gone since the listing, and answers an unreadable one with the keeper its state names', async () => {
    const home = scratchHome();
    seedRecord(home, 'references');
    seedRecord(home, 'answer-applied');
    const calm: SheetModel = { ...model('references'), open: [], hidden: [], sent: [], pending: [] };
    const s = service({ [S]: { model: calm }, [A]: { model: null, unreadable: true } });
    expect(await readSheets(home, s)).toEqual([{ storage: A, is: 'unreadable', keeper: A, keeperGen: 0 }]);
    expect(await readSheets(home, service({}))).toEqual([]); // both gone between the listing and the read
  });
});

describe('questionSource', () => {
  it('loads the spine as an event for a read alone, and answers null where it cannot be loaded or no home is found', async () => {
    const home = scratchHome();
    seedRecord(home, 'references');
    const sheet = service({ [S]: { model: model('references') } });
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
