import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findWriteApis, scanFilesystemService, scanWriterImports, valueImports } from './read-only-guard';

const apis = (source: string) => findWriteApis(source).map((v) => v.api);

describe('filesystem service never imports a write API', () => {
  it.each(['writeFile', 'appendFile', 'rename', 'unlink', 'rm', 'mkdir', 'truncate', 'writeFileSync', 'createWriteStream', 'copyFile', 'chmod', 'utimes', 'symlink'])(
    'fails on a named import of %s',
    (api) => {
      expect(apis(`import { readFile, ${api} } from 'node:fs/promises';`)).toEqual([api]);
      expect(apis(`import { ${api} as quiet } from 'fs';`)).toEqual([api]);
    },
  );

  it('fails on a write API reached through a namespace, default or promises import', () => {
    expect(apis(`import * as fs from 'node:fs';\nfs.writeFileSync(p, 'x');`)).toEqual(['writeFileSync']);
    expect(apis(`import fs from 'fs';\nawait fs.promises.rename(a, b);`)).toEqual(['rename']);
    expect(apis(`import { promises as fsp } from 'node:fs';\nawait fsp.unlink(a);`)).toEqual(['unlink']);
  });

  it("fails on open(…, 'w' | 'a') and on an open whose flags it cannot read", () => {
    expect(apis(`import { open } from 'node:fs/promises';\nawait open(join(dir, name), 'w');`)).toEqual(["open(…, 'w')"]);
    expect(apis(`import { open } from 'node:fs/promises';\nawait open(path, "a+");`)).toEqual(["open(…, 'a+')"]);
    expect(apis(`import { openSync } from 'node:fs';\nopenSync(path, flags);`)).toEqual(['open(…, flags)']);
    expect(apis(`import * as fs from 'node:fs/promises';\nawait fs.open(path, 'r+');`)).toEqual(["open(…, 'r+')"]);
    expect(apis(`import { open } from 'node:fs/promises';\nawait open(path, constants.O_RDONLY | constants.O_CREAT);`)).toEqual(['open(…, constants.O_RDONLY | constants.O_CREAT)']);
    expect(apis(`import { open } from 'node:fs/promises';\nawait open(path, constants.O_WRONLY | constants.O_NONBLOCK);`)).toEqual(['open(…, constants.O_WRONLY | constants.O_NONBLOCK)']);
  });

  it('fails on a require or dynamic import of fs, which it cannot inspect', () => {
    expect(apis(`const fs = require('node:fs');`)).toEqual(['require(fs)']);
    expect(apis(`const fs = await import('fs/promises');`)).toEqual(['import(fs)']);
  });

  it("passes on reads, watches, open(…, 'r'), type imports and comments that name a write API", () => {
    const source = [
      `// never writeFile, rename or unlink here; open(p, 'w') is forbidden`,
      `/* fs.rm(dir) */`,
      `import { open, readdir, readFile, stat } from 'node:fs/promises';`,
      `import { watch } from 'node:fs';`,
      `import type { Stats } from 'node:fs';`,
      `const handle = await open(join(dir, name), 'r');`,
      `const again = await open(path);`,
      `const nonblocking = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);`, // board 940: a read that cannot stall
      `const label = 'rename';`,
    ].join('\n');
    expect(findWriteApis(source)).toEqual([]);
  });

  it('fails on a write API taken out of fs by destructuring', () => {
    expect(apis(`import * as fs from 'node:fs';\nconst { readFileSync, writeFileSync } = fs;`)).toEqual(['writeFileSync']);
    expect(apis(`import fs from 'fs';\nconst { unlink: drop } = fs.promises;\nawait drop(p);`)).toEqual(['unlink']);
    expect(apis(`import { promises } from 'node:fs';\nconst { rename, readFile } = promises;`)).toEqual(['rename']);
    expect(apis(`import * as fs from 'node:fs';\nconst { promises: p } = fs;\nawait p.rm(dir);`)).toEqual(['rm']);
    expect(apis(`import * as fsp from 'node:fs/promises';\nconst { open } = fsp;\nawait open(path, 'w');`)).toEqual(["open(…, 'w')"]);
    expect(apis(`import * as fs from 'node:fs';\nconst { stat, readdir } = fs.promises;\nconst { open } = fs.promises;\nawait open(p, 'r');`)).toEqual([]);
  });

  it('fails on fs members it cannot name (a computed access)', () => {
    expect(apis(`import * as fs from 'node:fs';\nfs[method](p);`)).toEqual(['fs[…]']);
  });

  it('fails on every child_process spawn, imported by name, namespace, destructuring, require or dynamic import', () => {
    expect(apis(`import { execFile } from 'node:child_process';\nexecFile('/bin/rm', ['-rf', dir]);`)).toEqual(['execFile']);
    expect(apis(`import { exec as run, spawnSync } from 'child_process';\nrun('touch x');\nspawnSync('mv', [a, b]);`)).toEqual(['exec', 'spawnSync']);
    expect(apis(`import * as cp from 'node:child_process';\ncp.spawn('cp', [a, b]);\ncp.execSync('rm x');\ncp.fork(script);`)).toEqual(['spawn', 'execSync', 'fork']);
    expect(apis(`import cp from 'node:child_process';\nconst { execFileSync } = cp;`)).toEqual(['execFileSync']);
    expect(apis(`import { execFile } from 'node:child_process';\nconst run = promisify(execFile);`)).toEqual(['execFile']);
    expect(apis(`const cp = require('child_process');`)).toEqual(['require(child_process)']);
    expect(apis(`const cp = await import('node:child_process');`)).toEqual(['import(child_process)']);
    expect(apis(`import type { ChildProcess } from 'node:child_process';`)).toEqual([]);
  });

  describe("the one allowlisted spawn: holders.ts's /bin/ps", () => {
    const tree = (files: Record<string, string>) => {
      const root = mkdtempSync(join(tmpdir(), 'maws-guard-'));
      for (const [name, source] of Object.entries(files)) writeFileSync(join(root, name), source);
      try {
        return scanFilesystemService(root).violations.map((v) => `${v.file}:${v.api}`);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    };
    const ps = `import { execFile } from 'node:child_process';\nexecFile(ps, ['-o', 'pid=,lstart=', '-p', pids], { env }, done);\n`;

    it('passes on one execFile in holders.ts', () => {
      expect(tree({ 'holders.ts': ps })).toEqual([]);
    });

    it('fails on a second spawn in holders.ts, on another spawn API there, and on the same call anywhere else', () => {
      expect(tree({ 'holders.ts': `${ps}execFile('/bin/rm', [p]);\n` })).toEqual(['holders.ts:execFile']);
      expect(tree({ 'holders.ts': `import { execFile, spawn } from 'node:child_process';\nexecFile(ps, []);\nspawn('touch', [p]);\n` })).toEqual(['holders.ts:spawn']);
      expect(tree({ 'discovery.ts': ps })).toEqual(['discovery.ts:execFile']);
    });
  });

  it('passes on the sources under src/engine-host/fs', () => {
    const { files, violations } = scanFilesystemService();
    expect(files).toEqual(expect.arrayContaining(['discovery.ts', 'holders.ts', 'service.ts', 'sidecars.ts', 'watcher.ts', 'chain-follower.ts', 'follow.ts', 'subagents.ts', 'workflows.ts', 'tasks.ts', 'artifacts.ts']));
    expect(files.some((file) => file.endsWith('.test.ts'))).toBe(false);
    expect(violations).toEqual([]);
  });
});

// Stored index (SB-11): the service's one write-capable import is the index store under userData
describe('filesystem service imports no write-capable module but the index store', () => {
  const project = (files: Record<string, string>) => {
    const root = mkdtempSync(join(tmpdir(), 'maws-guard-writers-'));
    for (const [name, source] of Object.entries(files)) {
      mkdirSync(join(root, name, '..'), { recursive: true });
      writeFileSync(join(root, name), source);
    }
    try {
      return scanWriterImports(join(root, 'src/engine-host/fs'), root, new Set(['src/engine-host/store/index-store.ts'])).map((v) => `${v.file}:${v.imported}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
  const writer = `import { writeFile } from 'node:fs/promises';\nexport const save = () => writeFile('x', '');\n`;

  it('reads value imports, not type-only ones', () => {
    expect(valueImports(`import { a } from './a';\nimport type { B } from './b';\nimport { type C } from './c';\nexport { d } from './d';\nconst e = await import('./e');`)).toEqual(['./a', './d', './e']);
  });

  it('passes on the index store and on modules that only read', () => {
    expect(project({
      'src/engine-host/store/index-store.ts': writer,
      'src/shared/read.ts': `import { readFile } from 'node:fs/promises';\nexport type Fs = typeof import('node:fs');\n`,
      'src/engine-host/fs/service.ts': `import { IndexStore } from '../store/index-store';\nimport { read } from '@shared/read';\nimport type { W } from '../writer';\n`,
      'src/engine-host/writer.ts': writer,
    })).toEqual([]);
  });

  it.each(["export { writeFile as save } from 'node:fs/promises'", "export * from 'node:fs'", "export * as child from 'child_process'", "export { exec } from 'node:child_process'"])('fails on a direct Node relay: %s', (relay) => {
    expect(project({
      'src/shared/relay.ts': relay,
      'src/engine-host/fs/a.ts': "import * as relay from '@shared/relay';",
    })).toEqual(['a.ts:src/shared/relay.ts']);
  });

  it('fails on another writer, imported directly, through an alias, or reached through a module it imports', () => {
    expect(project({
      'src/engine-host/writer.ts': writer,
      'src/shared/relay.ts': `export { save } from '../engine-host/writer';\n`,
      'src/engine-host/fs/a.ts': `import { save } from '../writer';\n`,
      'src/engine-host/fs/b.ts': `import { save } from '@shared/relay';\n`,
    }).sort()).toEqual(['a.ts:src/engine-host/writer.ts', 'b.ts:src/shared/relay.ts']);
  });

  it('passes on the sources under src/engine-host/fs', () => {
    expect(scanWriterImports()).toEqual([]);
  });
});

