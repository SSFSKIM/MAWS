import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectId } from '@shared/graph/ids';
import { goneFolders } from './folders';

let root: string;
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), 'maws-folders-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));
const at = (directory: string) => ({ id: directory as ProjectId, directory });

describe('which projects have lost their folder', () => {
  it('names the ones with no folder at their path', async () => {
    mkdirSync(join(root, 'code/kept'), { recursive: true });
    writeFileSync(join(root, 'code/file'), '');
    expect(await goneFolders([at('/code/kept'), at('/code/removed'), at('/code/file'), at('/code/file/inside')], { root })).toEqual(['/code/removed', '/code/file', '/code/file/inside']);
  });

  it('does not take an unmounted volume’s folder for a gone one', async () => {
    mkdirSync(join(root, 'Volumes/Here'), { recursive: true });
    expect(await goneFolders([at('/Volumes/Away/code'), at('/Volumes/Here/code')], { root })).toEqual(['/Volumes/Here/code']);
  });
});
