import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { answersTo } from './resolution-key';

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'maws-key-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('a module’s cache key moves when a file an import could resolve to comes, goes or is renamed, and for no other file', () => {
  const at = (name: string) => join(dir, name);
  writeFileSync(at('rows.ts'), '');
  const key = () => answersTo(at('view.ts'), "import { rows } from './rows';\nimport { a } from './deep/a.js';\nvi.mock(`./late`);");
  const before = key();
  writeFileSync(at('other.ts'), '');
  writeFileSync(at('rows.ts'), 'changed'); // its own text is its own entry's
  expect(key()).toBe(before);

  renameSync(at('rows.ts'), at('rows.tsx'));
  const renamed = key();
  expect(renamed).not.toBe(before);
  mkdirSync(at('rows'));
  writeFileSync(at('rows/index.ts'), '');
  expect(key()).not.toBe(renamed);

  const missing = key();
  writeFileSync(at('late.ts'), '');
  const late = key();
  expect(late).not.toBe(missing);
  mkdirSync(at('deep'));
  writeFileSync(at('deep/a.ts'), '');
  expect(key()).not.toBe(late);
});

it('an import of a folder by `.` or `..` moves the key with the folder’s index, and a module that globs has none', () => {
  mkdirSync(join(dir, 'kind/deep'), { recursive: true });
  writeFileSync(join(dir, 'kind/index.ts'), '');
  const here = () => answersTo(join(dir, 'kind/view.ts'), "import { a } from '.';");
  const above = () => answersTo(join(dir, 'kind/deep/view.ts'), "import { a } from '..';");
  const before = [here(), above()];
  renameSync(join(dir, 'kind/index.ts'), join(dir, 'kind/index.tsx'));
  expect(here()).not.toBe(before[0]);
  expect(above()).not.toBe(before[1]);

  expect(answersTo(join(dir, 'view.ts'), "const ALL = import.meta.glob<string>('./*.html', { eager: true });")).toBe(false);
});
