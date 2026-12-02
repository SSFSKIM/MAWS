// A moved conversation's sheet on the page (the question sheet's C8, M3; N20): the record stays in the storage session
// X's directory, and the session Y the conversation went on in keeps it. A tab left open at X and one opened at Y show
// the one record: a revision reaches both, a draft typed in one is in the other (their memory is the record's, under
// X's name), and an answer sent from the tab at Y is appended to X's record by the stand-in door, which resolves Y as
// the keeper the record names.
import { cpSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { SHEET_FIXTURES, stepToAfter } from '../../../test/support/sheet-records';
import { expect, test } from './fixtures';
import { fixtureSession, inboxOf, seedRecord, stateOf, writeState } from './records';
import { until } from './rig';

const X = fixtureSession('keeper-adopted');
const Y = '5eed0000-0000-4000-8000-000000000222'; // the fixture's `as`: its keeper after the step
const card = (page: Page, id: string) => page.locator(`[data-sheet-question="${id}"]`);
const field = (page: Page, id: string) => card(page, id).getByLabel(`Your answer to ${id}`);
const foot = (page: Page) => page.locator('[data-sheet-foot]');

test('a tab left open at the storage session and one opened at the keeper follow the one record through a revision, a draft and an answer', async ({ page, context, mawsd }) => {
  seedRecord(mawsd.home, 'keeper-adopted');
  await page.goto(`${mawsd.url}/s/${X}`);
  await mawsd.pair(page);
  await expect(card(page, 'q1')).toBeVisible({ timeout: 20_000 });

  // Y's start: it keeps X's record (generation 1); a tab opened at Y shows it
  stepToAfter(mawsd.home, 'keeper-adopted');
  const atY = await context.newPage();
  await atY.goto(`${mawsd.url}/s/${Y}`);
  await expect(card(atY, 'q1')).toBeVisible({ timeout: 20_000 });

  // a revision of q1 reaches both tabs
  const state = stateOf(mawsd.home, X);
  const revised = 'Which auth method should the login use, now that it runs offline?';
  writeState(mawsd.home, X, { ...state, questions: state.questions.map((q) => (q.id === 'q1' ? { ...q, revision: q.revision + 1, question: revised } : q)) });
  for (const tab of [page, atY]) await expect(card(tab, 'q1').getByText(revised), 'the revision, in each tab').toBeVisible({ timeout: 20_000 });

  // a draft typed at X is at Y; the answer sent from Y is appended to X's record, against the revision both show
  await field(page, 'q1').fill('Passkeys, with a magic link on old devices');
  await expect(field(atY, 'q1')).toHaveValue('Passkeys, with a magic link on old devices', { timeout: 20_000 });
  const had = inboxOf(mawsd.home, X).length; // the fixture's lines, applied before the move
  await foot(atY).getByRole('button', { name: 'Send 1 answer' }).click();
  await until(() => inboxOf(mawsd.home, X).length === had + 1, 20_000, 'the answer, in X’s inbox');
  expect(inboxOf(mawsd.home, X)[had]).toMatchObject({ kind: 'answer', id: 'q1', revision: 2, by: 'page', text: 'Passkeys, with a magic link on old devices' });
  for (const tab of [page, atY]) await expect(card(tab, 'q1').getByText(/^Queued\./), 'queued, in each tab').toBeVisible({ timeout: 20_000 });
});

// After the fallback (N23): the record that fell back stays on the overview for its life, beside the successor's own
// record and alone (holding a withdrawn question only), and each row opens its record, which says what became of each.
test('after a fallback the overview lists the record that fell back, beside the successor’s own and alone, and each opens to what became of its questions and answers', async ({ page, mawsd }) => {
  const FELL = fixtureSession('fallback-asked');
  const SUCCESSOR = '5eed0000-0000-4000-8000-000000000226'; // the fixture's `as`: its own record, a question open on it
  const ALONE = '5eed0000-0000-4000-8000-0000000000d8'; // a record whose fallback withdrew its one question, nothing else on it
  seedRecord(mawsd.home, 'fallback-asked', 'after');
  cpSync(join(SHEET_FIXTURES, 'fallback-asked/after/sheet', SUCCESSOR), join(mawsd.home, 'sheet', SUCCESSOR), { recursive: true });
  seedRecord(mawsd.home, 'fallback-asked', 'after', ALONE, (state) => ({ ...state, pending: [], closed: { q1: state.closed.q1 } }));
  await page.goto(`${mawsd.url}/`);
  await mawsd.pair(page);
  const row = (session: string) => page.locator(`[data-sheet-session="${session}"]`);
  for (const session of [FELL, SUCCESSOR, ALONE]) await expect(row(session), session).toBeVisible({ timeout: 20_000 });
  await expect(row(FELL)).toContainText('3 not delivered · conversation moved');
  await expect(row(FELL)).not.toContainText('accepted');
  await expect(row(ALONE)).toContainText('conversation moved');

  await row(FELL).getByRole('link').click();
  await expect(page).toHaveURL(`${mawsd.url}/s/${FELL}`);
  await expect(page.locator('[data-sheet-withdrawn="q1"]')).toContainText('Withdrawn: the conversation moved to another session.', { timeout: 20_000 });
  await expect(page.locator('[data-sheet-outcome="q4"]')).toHaveAttribute('data-sheet-moved', 'not-delivered-sent');

  await page.goto(`${mawsd.url}/`);
  await row(ALONE).getByRole('link').click();
  await expect(page).toHaveURL(`${mawsd.url}/s/${ALONE}`);
  await expect(page.locator('[data-sheet-withdrawn="q1"]')).toContainText('Withdrawn: the conversation moved to another session.', { timeout: 20_000 });
  await expect(page.locator('[data-sheet-outcome]')).toHaveCount(0);
});
