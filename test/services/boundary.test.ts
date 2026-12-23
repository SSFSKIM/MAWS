// The services library's boundary (P5 O3-C, docs/doperpowers/plans/2026-10-28-p5-o3-c-spine-library.md, Interfaces §E),
// proven by linting scratch sources at paths the repository's eslint.config.js governs, as test/artifacts/portability.test.ts
// does. Rule A: src/services/ imports nothing from main, mawsd, the renderer or the preload, nor Electron. Rule B:
// nothing under src/main/ but its root imports from src/services/; staying code reads the spine through the view. P5 O15
// M2: the root imports the command budgets alone, and nothing of the app imports the services' composition.
import { resolve } from 'node:path';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
let eslint: ESLint;
beforeAll(() => {
  eslint = new ESLint({ cwd: ROOT });
});

// Each rule once: main's open-external is refused by O1's pattern and rule A's both.
async function rulesFired(code: string, file: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: resolve(ROOT, file) });
  return [...new Set(result.messages.map((message) => message.ruleId ?? message.message))];
}

const LIBRARY = 'src/services/index/__lint_fixture__.ts';
const CLIENT = 'src/main/browser/__lint_fixture__.ts';
const MACHINE_BOUND_CLIENT = 'src/main/connectors/__lint_fixture__.ts';

describe('rule A: the library imports nothing from main, mawsd, the renderer or the preload, nor Electron', () => {
  it.each(['electron', '../../main/ipc/events'])('refuses %s, in every import form', async (name) => {
    expect(await rulesFired(`import x from '${name}';\nexport default x;\n`, LIBRARY)).toEqual(['no-restricted-imports']);
    expect(await rulesFired(`import type { X } from '${name}';\nexport type Y = X;\n`, LIBRARY)).toEqual(['no-restricted-imports']);
    expect(await rulesFired(`export * from '${name}';\n`, LIBRARY)).toEqual(['no-restricted-imports']);
  });

  it('refuses a dynamic import of Electron', async () => {
    expect(await rulesFired("export const load = () => import('electron');\n", LIBRARY)).toEqual(['no-restricted-syntax']);
  });
});

describe('rule B: staying code reads the spine only through the view', () => {
  it.each([CLIENT, MACHINE_BOUND_CLIENT])('refuses an import from src/services/ at %s', async (file) => {
    expect(await rulesFired("import { Index } from '../../services/index/index';\nexport const i = Index;\n", file)).toEqual(['no-restricted-imports']);
    expect(await rulesFired("import type { SessionReadModel } from '../../services/sessions/read-model';\nexport type M = SessionReadModel;\n", file)).toEqual(['no-restricted-imports']);
  });

  // P5 O15 M2 (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md, M2 "The absence checks"): the app composes none
  // of the machine's services; main's root takes of the library only the command budgets its `machine` host applies
  it("holds main's root to the command budgets: the services' composition is mawsd's alone", async () => {
    expect(await rulesFired("import { COMMAND_BUDGETS_MS } from '../services/command-budgets';\nexport const b = COMMAND_BUDGETS_MS;\n", 'src/main/app.ts')).toEqual([]);
    for (const root of ['entry', 'spine-root', 'checkouts-root']) {
      expect(await rulesFired(`import { x } from '../services/${root}';\nexport const s = x;\n`, 'src/main/app.ts'), root).toEqual(['no-restricted-imports']);
      expect(await rulesFired(`import type { X } from '../services/${root}';\nexport type S = X;\n`, 'src/main/app.ts'), `${root}, a type`).toEqual(['no-restricted-imports']);
      expect(await rulesFired(`export * from '../services/${root}';\n`, 'src/main/app.ts'), `${root}, re-exported`).toEqual(['no-restricted-imports']);
    }
    expect(await rulesFired("import { Index } from '../services/index/index';\nexport const i = Index;\n", 'src/main/app.ts')).toEqual(['no-restricted-imports']);
    // P5 O5: the entry (index.ts) is not the root, so it reads the library no more than any staying file does
    expect(await rulesFired("import { startSpine } from '../services/entry';\nexport const s = startSpine;\n", 'src/main/index.ts')).toEqual(['no-restricted-imports']);
  });

  it.each(['src/preload/__lint_fixture__.ts', 'src/renderer/src/__lint_fixture__.tsx'])('refuses the services’ composition at %s, directly or re-exported', async (file) => {
    const up = file.startsWith('src/preload/') ? '../services' : '../../services';
    for (const root of ['entry', 'spine-root', 'checkouts-root']) {
      expect(await rulesFired(`import { x } from '${up}/${root}';\nexport const s = x;\n`, file), root).toEqual(['no-restricted-imports']);
      expect(await rulesFired(`export * from '${up}/${root}';\n`, file), `${root}, re-exported`).toEqual(['no-restricted-imports']);
    }
  });

  it('keeps the no-Electron rule on what stays machine-bound under src/main/', async () => {
    expect(await rulesFired("import { app } from 'electron';\nexport const a = app;\n", MACHINE_BOUND_CLIENT)).toEqual(['no-restricted-imports']);
    expect(await rulesFired("import { app } from 'electron';\nexport const a = app;\n", 'src/main/connectors/legacy-custody.ts')).toEqual([]); // P5 O4 M2 (D20)
  });
});
