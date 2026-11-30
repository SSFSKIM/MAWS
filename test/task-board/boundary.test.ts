// The board's components' boundary (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §13; eslint.config.js's
// TASK_BOARD block, modelled on the sheet's), proven by linting scratch sources at paths the repository's ESLint config
// governs, as test/sheet/boundary.test.ts does: the board's components and their suites reach none of the app's IPC,
// stores, panel, sessions, lanes or tools, nor Electron or Node, nor `window.maws`, by a static import or by `import()`;
// of the sheet they take what its index exports, and the shared board and the transcript's Markdown stay theirs to import.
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
