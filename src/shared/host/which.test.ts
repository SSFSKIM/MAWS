import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findExecutable } from './which';

let root: string;
const dir = (name: string) => {
  const path = join(root, name);
  mkdirSync(path, { recursive: true });
  return path;
};
const program = (directory: string, name: string, mode = 0o755) => {
  const path = join(directory, name);
  writeFileSync(path, '#!/bin/sh\n');
  chmodSync(path, mode);
  return path;
};

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-which-')));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('scm program resolution on the remote environment PATH', () => {
  it('skips a file without the execute bit, a directory and a dangling link', async () => {
    const plain = dir('plain');
    program(plain, 'gh', 0o644);
    const directories = dir('dirs');
    mkdirSync(join(directories, 'gh'));
    const dangling = dir('dangling');
    symlinkSync(join(root, 'nowhere'), join(dangling, 'gh'));
    const last = dir('last');
    program(last, 'gh');
    expect(await findExecutable('gh', [plain, directories, dangling, last].join(':'))).toBe(join(last, 'gh'));
  });

  it('never resolves through an empty or relative entry (the checkout must not choose the program)', async () => {
    const rel = relative(process.cwd(), dir('rel')); // resolvable from the process's cwd, as a shell would resolve it
    program(join(root, 'rel'), 'gh');
    expect(await findExecutable('gh', `:${rel}:./${rel}:.`)).toBeNull();
  });
});
