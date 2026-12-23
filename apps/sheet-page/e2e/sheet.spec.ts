// A session's sheet on the page (M4; A.c, and the page's half of Acceptance 2 and 4): one Send of three drafts reaches the
// door as one call of `by: 'page'` lines, and the cards the session's step answered go with no reload.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { inboxOf, question, questionRecord, stateOf, writeState } from './records';
import { until } from './rig';

const S = '5eed0000-0000-4000-8000-0000000000c1';
const cards = (page: Page) => page.locator('[data-sheet-question]');
const card = (page: Page, id: string) => page.locator(`[data-sheet-question="${id}"]`);
const foot = (page: Page) => page.locator('[data-sheet-foot]');

test('three drafts and one Send reach the door as one call of three page lines in one batch; a pick and its text travel in one line (Acceptance 2, 4)', async ({ page, mawsd }) => {
  questionRecord(mawsd.home, S, [question(1), question(2), question(3), question(4), question(5)]);
  await page.goto(`${mawsd.url}/s/${S}`);
  await mawsd.pair(page);
  await expect(cards(page).first()).toBeVisible({ timeout: 20_000 });
  await card(page, 'q1').getByRole('radio', { name: 'Way 1b' }).click();
  await card(page, 'q2').getByRole('radio', { name: 'Way 2a' }).click();
  await card(page, 'q2').getByLabel('Your answer to q2').fill('and say why in the notes');
  await card(page, 'q4').getByLabel('Your answer to q4').fill('Neither: wait for the survey.');
  await foot(page).getByRole('button', { name: 'Send 3 answers' }).click();
  await until(() => inboxOf(mawsd.home, S).length === 3, 20_000, 'the three lines');
  const lines = inboxOf(mawsd.home, S);
  expect(new Set(lines.map((line) => line.batch)).size).toBe(1); // one call of the door
  expect(lines[0]!.batch).toEqual(expect.any(String));
  expect(lines.map((line) => line.by)).toEqual(['page', 'page', 'page']);
  expect(lines.map((line) => [line.kind, line.id])).toEqual([['answer', 'q1'], ['answer', 'q2'], ['answer', 'q4']]);
  expect(lines[1]).toMatchObject({ picks: ['Way 2a'], text: 'and say why in the notes', revision: 1 });
  expect(lines.every((line) => /^page-[a-z2-7]{26}$/.test(String(line.key)))).toBe(true);

  // the session's step applies them: the cards that remain are the others
  const state = stateOf(mawsd.home, S);
  writeState(mawsd.home, S, { ...state, questions: state.questions.filter((entry) => ['q3', 'q5'].includes(entry.id)), inbox: { ...state.inbox, offset: readFileSync(join(mawsd.home, 'sheet', S, 'inbox.jsonl')).length } });
  await expect(cards(page)).toHaveCount(2);
  expect(await cards(page).evaluateAll((all) => all.map((element) => element.getAttribute('data-sheet-question')))).toEqual(['q3', 'q5']);
  await expect(foot(page).getByRole('button', { name: 'Send' })).toBeDisabled();
});
