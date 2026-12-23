// The board's components' boundary (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §13; eslint.config.js's
// TASK_BOARD block), proven by linting scratch sources at paths the repository's ESLint config governs: one representative
// of each rule the block sets, which a later block over the same files would silently replace.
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

describe("the board's boundary", () => {
  it.each([
    [COMPONENT, '../stores/sessions'],
    [COMPONENT, '../sheet/SheetMarkdown'],
  ])('refuses at %s a static and a dynamic import of %s', async (file, name) => {
    expect(await rulesFired(`import x from '${name}';\nexport default x;\n`, file)).toEqual(['no-restricted-imports']);
    expect(await rulesFired(`export const load = () => import('${name}');\n`, file)).toEqual(['no-restricted-syntax']);
  });

  it('refuses window.maws', async () => {
    expect(await rulesFired('export const api = window.maws;\n', COMPONENT)).toEqual(['no-restricted-properties']);
  });
});

// The Task Board's B7 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, the neutral parts; Z.n): the file
// and frame components and their shared modules import nothing of the board or the question sheet. The renderer's and the
// shared modules' are two blocks of the config, so each has its representative.
const NEUTRAL_COMPONENT = 'src/renderer/src/attached-files/__lint_fixture__.tsx';
const NEUTRAL_SHARED = 'src/shared/attached-files/__lint_fixture__.ts';

describe('the neutral parts’ boundary', () => {
  it.each([
    [NEUTRAL_COMPONENT, '../task-board'],
    [NEUTRAL_SHARED, '../task-board/model'],
  ])('refuses at %s a static and a dynamic import of %s', async (file, name) => {
    expect(await rulesFired(`import x from '${name}';\nexport default x;\n`, file)).toEqual(['no-restricted-imports']);
    expect(await rulesFired(`export const load = () => import('${name}');\n`, file)).toEqual(['no-restricted-syntax']);
  });
});
