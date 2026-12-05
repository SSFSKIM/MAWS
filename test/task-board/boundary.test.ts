// The board's components' boundary (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §13; eslint.config.js's
// TASK_BOARD block, modelled on the sheet's), proven by linting scratch sources at paths the repository's ESLint config
// governs, as test/sheet/boundary.test.ts does: the board's components and their suites reach none of the app's IPC,
// stores, panel, sessions, lanes or tools, nor Electron or Node, nor `window.maws`, by a static import or by `import()`;
// of the sheet they take what its index exports, and the shared board and the transcript's Markdown stay theirs to import.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
let eslint: ESLint;
beforeAll(() => {
  eslint = new ESLint({ cwd: ROOT });
});

async function rulesFired(code: string, file: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: resolve(ROOT, file) });
  return [...new Set(result.messages.map((message) => message.ruleId ?? message.message))];
}

const COMPONENT = 'src/renderer/src/task-board/__lint_fixture__.tsx';
const SUPPORT = 'src/renderer/src/task-board/test-support/__lint_fixture__.ts';

describe("the board's boundary", () => {
  it.each([
    [COMPONENT, '../stores/sessions'],
    [COMPONENT, '../ipc/client'],
    [COMPONENT, '../tools/sheet/host'],
    [COMPONENT, '../session/view'],
    [COMPONENT, '../sheet/SheetMarkdown'],
    [SUPPORT, '../../stores/sessions'],
    [SUPPORT, '../../ipc/client'],
  ])('refuses at %s a static and a dynamic import of %s', async (file, name) => {
    expect(await rulesFired(`import x from '${name}';\nexport default x;\n`, file)).toEqual(['no-restricted-imports']);
    expect(await rulesFired(`export const load = () => import('${name}');\n`, file)).toEqual(['no-restricted-syntax']);
  });

  it.each(['electron', 'node:fs', 'fs'])('refuses a static and a dynamic import of %s', async (name) => {
    expect(await rulesFired(`import x from '${name}';\nexport default x;\n`, COMPONENT)).toEqual(['no-restricted-imports']);
    expect(await rulesFired(`export const load = () => import('${name}');\n`, COMPONENT)).toEqual(['no-restricted-syntax']);
  });

  it('refuses window.maws', async () => {
    expect(await rulesFired('export const api = window.maws;\n', COMPONENT)).toEqual(['no-restricted-properties']);
  });

  it('lets the board import itself, the shared board, the sheet’s index, R/ui and the transcript’s Markdown', async () => {
    const code = [
      "import { wakeChoice } from './memory';",
      "import { boardOrder } from '@shared/task-board/order';",
      "import { sheetLinkAction } from '../sheet';",
      "import { sheetLinkAction as policy } from '../sheet/index';",
      "import { GLYPH_BUTTON } from '../ui/glyph';",
      "import { Markdown } from '../transcript/view/markdown/Markdown';",
      'export const parts = [wakeChoice, boardOrder, sheetLinkAction, policy, GLYPH_BUTTON, Markdown];',
      "export const load = () => import('./host');",
      '',
    ].join('\n');
    expect(await rulesFired(code, COMPONENT)).toEqual([]);
  });
});

// The Task Board's B7 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, the neutral parts; Z.n): the file
// and frame components and their shared modules import nothing of the board or the question sheet, by any path's form,
// and the renderer's keep the board's portable boundary. Proven by the lint rule over scratch sources, and by reading
// the imports of every file the directories hold.
const NEUTRAL_COMPONENT = 'src/renderer/src/attached-files/__lint_fixture__.tsx';
const NEUTRAL_FRAME = 'src/renderer/src/sealed-frame/__lint_fixture__.tsx';
const NEUTRAL_SHARED = 'src/shared/attached-files/__lint_fixture__.ts';
const NEUTRAL_DIRS = ['src/renderer/src/attached-files', 'src/renderer/src/sealed-frame', 'src/shared/attached-files', 'src/shared/sealed-frame'];

describe('the neutral parts’ boundary', () => {
  it.each([
    [NEUTRAL_COMPONENT, '../task-board'],
    [NEUTRAL_COMPONENT, '../task-board/TaskCard'],
    [NEUTRAL_COMPONENT, '../task-board-app/host'],
    [NEUTRAL_COMPONENT, '../sheet'],
    [NEUTRAL_COMPONENT, '@shared/task-board/model'],
    [NEUTRAL_COMPONENT, '@shared/sheet/model'],
    [NEUTRAL_COMPONENT, '../stores/sessions'],
    [NEUTRAL_FRAME, '../task-board/host'],
    [NEUTRAL_SHARED, '../task-board/model'],
    [NEUTRAL_SHARED, '../sheet/model'],
  ])('refuses at %s a static and a dynamic import of %s', async (file, name) => {
    expect(await rulesFired(`import x from '${name}';\nexport default x;\n`, file)).toEqual(['no-restricted-imports']);
    expect(await rulesFired(`export const load = () => import('${name}');\n`, file)).toEqual(['no-restricted-syntax']);
  });

  it.each(['electron', 'node:fs'])('refuses a static import of %s in the renderer’s parts', async (name) => {
    expect(await rulesFired(`import x from '${name}';\nexport default x;\n`, NEUTRAL_COMPONENT)).toEqual(['no-restricted-imports']);
  });

  it('lets a part import R/ui, its own directory and the neutral shared modules', async () => {
    const code = [
      "import { NamedGlyph } from '../ui/glyph';",
      "import { kindOfBytes } from '@shared/attached-files/kinds';",
      "import type { AttachedFileHost } from '@shared/attached-files/host';",
      "import { isLocalAddress } from '@shared/sealed-frame/local-address';",
      "import { FileLoads } from './loads';",
      'export const parts: unknown[] = [NamedGlyph, kindOfBytes, isLocalAddress, FileLoads, null as AttachedFileHost | null];',
      '',
    ].join('\n');
    expect(await rulesFired(code, NEUTRAL_COMPONENT)).toEqual([]);
  });

  it('holds no import of the board or the sheet in any file the directories hold', () => {
    const SURFACE = /(^|\/)(task-board|task-board-app|sheet)(\/|$)/;
    const found: string[] = [];
    for (const dir of NEUTRAL_DIRS) {
      const root = resolve(ROOT, dir);
      if (!existsSync(root)) continue;
      for (const name of readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((entry) => /\.tsx?$/.test(entry))) {
        const source = readFileSync(resolve(root, name), 'utf8');
        for (const [, from] of source.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm)) if (SURFACE.test(from!)) found.push(`${dir}/${name}: ${from}`);
      }
    }
    expect(found).toEqual([]);
  });
});
