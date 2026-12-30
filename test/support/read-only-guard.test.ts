import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { findWriteApis, scanFilesystemService, scanWriterImports } from './read-only-guard';

it('the sources under src/engine-host/fs reach no write API and no spawn but the allowlisted /bin/ps', () => {
  const { files, violations } = scanFilesystemService();
  expect(files).toContain('service.ts');
  expect(violations).toEqual([]);
});

// Stored index (SB-11): the service's one write-capable import is the index store under userData
it('the sources under src/engine-host/fs import no write-capable module but the index store', () => {
  expect(scanWriterImports()).toEqual([]);
});

// The two scans above answer [] as well when the scanner reads nothing. These hold it to seeing a write.
it("fails on open(…, 'w' | 'a') and on an open whose flags it cannot read", () => {
  const apis = (source: string) => findWriteApis(source).map((v) => v.api);
  expect(apis(`import { open } from 'node:fs/promises';\nawait open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);`)).toEqual([]);
  expect(apis(`import { open } from 'node:fs/promises';\nawait open(path, constants.O_NOFOLLOW | constants.O_TRUNC);`)).toEqual(['open(…, constants.O_NOFOLLOW | constants.O_TRUNC)']);
  expect(apis(`import { open } from 'node:fs/promises';\nawait open(join(dir, name), 'w');`)).toEqual(["open(…, 'w')"]);
  expect(apis(`import { openSync } from 'node:fs';\nopenSync(path, flags);`)).toEqual(['open(…, flags)']);
  expect(apis(`import * as fs from 'node:fs/promises';\nawait fs.open(path, 'r+');`)).toEqual(["open(…, 'r+')"]);
  expect(apis(`import { open } from 'node:fs/promises';\nawait open(path, constants.O_RDONLY | constants.O_CREAT);`)).toEqual(['open(…, constants.O_RDONLY | constants.O_CREAT)']);
});

it('fails on another writer, imported directly, through an alias, or reached through a module it imports', () => {
  const root = mkdtempSync(join(tmpdir(), 'maws-guard-writers-'));
  const files = {
    'src/engine-host/writer.ts': `import { writeFile } from 'node:fs/promises';\nexport const save = () => writeFile('x', '');\n`,
    'src/shared/relay.ts': `export { save } from '../engine-host/writer';\n`,
    'src/engine-host/fs/a.ts': `import { save } from '../writer';\n`,
    'src/engine-host/fs/b.ts': `import { save } from '@shared/relay';\n`,
  };
  try {
    for (const [name, source] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), source);
    }
    const found = scanWriterImports(join(root, 'src/engine-host/fs'), root).map((v) => `${v.file}:${v.imported}`);
    expect(found.sort()).toEqual(['a.ts:src/engine-host/writer.ts', 'b.ts:src/shared/relay.ts']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
