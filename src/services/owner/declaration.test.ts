// The one reader of an installation's declaration (the UX wave, U2b: Interfaces §A, decision 2; §I, item 2): the file
// `maws-surface.json` at the installation's root says the installation's view draws on a client's surface from the
// number it names. A missing, unreadable or otherwise shaped file does not declare, whatever the installation's version.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TO_HUMAN_DECLARATION } from '@shared/owner/contract';
import { declarationOf, readDeclaration } from './declaration';

// The tracker's reading after a reload (§A, table B: the declaration yes, no, or failed): a file missing from an
// installation directory that is present, and one that does not parse to the declaring shape, are a confirmed "no" (an
// installation's path names its release, so a present directory holds what the engine loaded from it); a directory
// that is gone, or any other I/O error, is a failed read, unknown, which the tracker reads as declaring. The launch's
// reading (`readDeclaration`) takes anything but "yes" as not declaring.
describe('declarationOf', () => {
  let root: string;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-owner-declaration-of-')));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const installation = (file: string | null) => {
    const path = join(root, 'to-human', '0.9.0');
    mkdirSync(path, { recursive: true });
    if (file !== null) writeFileSync(join(path, TO_HUMAN_DECLARATION), file);
    return path;
  };

  it('yes: the declaring file', async () => {
    expect(await declarationOf(installation('{ "toHumanView": { "drawsFrom": 9 } }'))).toBe(true);
  });
  it('B6 · no: the file missing from a present directory, another shape, a text that does not parse, a file past its bound', async () => {
    expect(await declarationOf(installation(null))).toBe(false);
    rmSync(join(root, 'to-human'), { recursive: true });
    expect(await declarationOf(installation('{ "drawsFrom": 9 }'))).toBe(false);
    rmSync(join(root, 'to-human'), { recursive: true });
    expect(await declarationOf(installation('{ "toHumanView": '))).toBe(false);
    rmSync(join(root, 'to-human'), { recursive: true });
    expect(await declarationOf(installation(`{ "toHumanView": { "drawsFrom": 9 } }${' '.repeat(70_000)}`))).toBe(false);
  });
  it('B5 · failed (null): the installation directory gone (removed after the load, or never there); the launch reads it as no', async () => {
    const path = installation('{ "toHumanView": { "drawsFrom": 9 } }');
    expect(await declarationOf(path)).toBe(true);
    rmSync(path, { recursive: true });
    expect(await declarationOf(path)).toBeNull();
    expect(await declarationOf(join(root, 'nowhere'))).toBeNull();
    expect(await readDeclaration(path)).toBe(false);
    writeFileSync(path, 'a file where the directory was');
    expect(await declarationOf(path)).toBeNull();
  });
});
