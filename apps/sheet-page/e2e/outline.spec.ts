// The sheet's width and the outline (M4; §P, "How SessionSheet is laid out"; F9). The section takes the whole width the
// outline leaves, its foot's band that whole width, and the cards and Send one centred column of the transcript's
// measure (768 px) inside C3's own 12 px; below 768 px the column is the window. The outline lists every open question
// in the cards' order, reads a draft as its receipt as it is typed, leads to a card and puts the keyboard on it, marks
// the card at the column's top, is remembered open for every sheet, and below 1120 px is a drawer that a choice or
// Escape closes. It has no control but its lines.
import type { Page } from '@playwright/test';
import { BAR, expect, test } from './fixtures';
import { question, questionRecord, stateOf, writeState } from './records';

const S = '5eed0000-0000-4000-8000-0000000000b8';
const T = '5eed0000-0000-4000-8000-0000000000b9';
const MEASURE = 768;
const PAD = 12; // C3's own, inside the column
const outline = (page: Page) => page.locator('[data-sheet-outline]');
const lines = (page: Page) => page.locator('[data-outline-line]');
const toggle = (page: Page, name: 'Show questions' | 'Hide questions') => page.getByRole(BAR).getByRole('button', { name }).click();

const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;
const gutterOf = (page: Page) => page.locator('[data-sheet-scroll]').evaluate((element) => (element as HTMLElement).offsetWidth - (element as HTMLElement).clientWidth);

async function eight(page: Page, mawsd: { home: string; url: string; pair(page: Page): Promise<void> }) {
  questionRecord(mawsd.home, S, Array.from({ length: 8 }, (_, i) => question(i + 1, { context: 'A line of context.\n\n'.repeat(6) })));
  questionRecord(mawsd.home, T, [question(1), question(2)]);
  await page.goto(`${mawsd.url}/s/${S}`);
  await mawsd.pair(page);
  await expect(page.locator('[data-sheet-question]')).toHaveCount(8, { timeout: 20_000 });
}

test('the sheet’s width: one centred column of the measure, Send at the cards’ right edge, the foot’s band the section’s width; at 480 px the window', async ({ page, mawsd }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await eight(page, mawsd);
  await page.locator('[data-sheet-question="q1"]').getByRole('radio', { name: 'Way 1a' }).click();
  for (const open of [false, true]) {
    if (open) await toggle(page, 'Show questions');
    const section = await box(page, '[data-sheet-session]');
    const card = await box(page, '[data-sheet-question="q1"]');
    const footBand = await box(page, '[data-sheet-foot]');
    const send = await box(page, '[data-sheet-foot] button');
    const gutter = await gutterOf(page);
    expect(section.width).toBe(1440 - (open ? 300 : 0));
    expect(section.x).toBe(open ? 300 : 0);
    expect(card.width).toBeCloseTo(MEASURE - 2 * PAD - gutter, 0);
    expect(card.x - section.x).toBeCloseTo((section.width - MEASURE) / 2 + PAD, 0);
    expect(send.x + send.width).toBeCloseTo(card.x + card.width, 0);
    expect(footBand.width).toBe(section.width);
  }
  await page.setViewportSize({ width: 480, height: 800 });
  await expect(outline(page)).toHaveCount(0); // a drawer below 1120 px, and closed
  const card = await box(page, '[data-sheet-question="q1"]');
  const send = await box(page, '[data-sheet-foot] button');
  const gutter = await gutterOf(page);
  expect(card.x).toBeCloseTo(PAD, 0);
  expect(480 - gutter - (card.x + card.width)).toBeCloseTo(PAD, 0);
  expect(send.x + send.width).toBeCloseTo(card.x + card.width, 0);
});

test('the outline lists the questions, follows a draft, leads to a card and marks the one at the top; it is remembered open', async ({ page, mawsd }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await eight(page, mawsd);
  await expect(outline(page)).toHaveCount(0); // closed on a first visit
  await toggle(page, 'Show questions');
  await expect(page.getByRole(BAR).getByRole('button', { name: 'Hide questions' })).toBeVisible();
  await expect(outline(page)).toHaveAttribute('data-sheet-outline', 'beside');
  await expect(lines(page)).toHaveCount(8);
  expect(await lines(page).evaluateAll((all) => all.map((element) => element.getAttribute('data-outline-line')))).toEqual(['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8']);
  await expect(outline(page).getByText('8 questions', { exact: true })).toBeVisible();
  await expect(outline(page).getByRole('button')).toHaveCount(8); // no control but its lines

  // the mark rests on the first card at the column's top before anything moves the column (a click on a lower card's option may scroll it)
  await expect(lines(page).nth(0)).toHaveAttribute('aria-current', 'true');

  // a draft made on a card is its line's receipt, with no reload
  await expect(lines(page).nth(1)).toContainText('Which way should part 2 go?');
  await page.locator('[data-sheet-question="q2"]').getByRole('radio', { name: 'Way 2b' }).click();
  await expect(lines(page).nth(1).locator('[data-outline-second]')).toHaveText('→Way 2b');
  await expect(outline(page).getByText('8 questions · 1 drafted')).toBeVisible();

  // choosing the seventh brings its card into the window with the keyboard on it, and the mark follows the column
  await lines(page).nth(6).click();
  const seventh = page.locator('[data-sheet-question="q7"]');
  await expect(seventh).toBeFocused();
  await expect(seventh).toBeInViewport();
  await expect(lines(page).nth(0)).not.toHaveAttribute('aria-current', 'true');
  await page.locator('[data-sheet-scroll]').hover();
  await page.mouse.wheel(0, -100_000); // the person scrolls back to the top
  await expect(lines(page).nth(0)).toHaveAttribute('aria-current', 'true');

  // remembered: after a reload, and on another sheet
  await page.reload();
  await expect(outline(page)).toBeVisible({ timeout: 20_000 });
  await page.goto(`${mawsd.url}/s/${T}`);
  await expect(outline(page)).toBeVisible({ timeout: 20_000 });
  await expect(lines(page)).toHaveCount(2);
  await toggle(page, 'Hide questions');
  await expect(outline(page)).toHaveCount(0);
});

test('below 1120 px the outline is a drawer over the sheet that a choice, Escape or the scrim closes, and leaves the wide choice alone', async ({ page, mawsd }) => {
  await page.setViewportSize({ width: 480, height: 800 });
  await eight(page, mawsd);
  const covered = () => page.locator('[data-sheet-scroll]').evaluate((element) => element.closest('[inert]') !== null);
  await toggle(page, 'Show questions');
  await expect(outline(page)).toHaveAttribute('data-sheet-outline', 'drawer');
  expect(await covered()).toBe(true); // the sheet under the drawer takes no focus and no pointer
  await lines(page).nth(4).click();
  await expect(outline(page)).toHaveCount(0);
  await expect(page.locator('[data-sheet-question="q5"]')).toBeFocused();
  expect(await covered()).toBe(false);
  await toggle(page, 'Show questions');
  await lines(page).nth(2).focus();
  await page.keyboard.press('Escape');
  await expect(outline(page)).toHaveCount(0);
  await expect(page.getByRole('banner').getByRole('button', { name: 'Show questions' })).toBeFocused(); // back where it was opened
  await toggle(page, 'Show questions');
  await page.locator('[data-sheet-scrim]').click({ position: { x: 440, y: 400 } });
  await expect(outline(page)).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(outline(page)).toHaveCount(0); // what is remembered for wide windows did not change
});

// The card the page opens at shows where the keyboard is (C3b's focus outline, X5 as built): a card the outline leads
// to draws the app's outline, a pointer pressed inside a card draws none.
const ringOf = (page: Page, id: string) =>
  page.locator(`[data-sheet-question="${id}"]`).evaluate((element) => ({ marked: element.hasAttribute('data-focus-ring'), style: getComputedStyle(element).outlineStyle, width: getComputedStyle(element).outlineWidth }));

test('a card the outline leads to shows the focus outline; a pointer pressed inside a card shows none', async ({ page, mawsd }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await eight(page, mawsd);
  await toggle(page, 'Show questions');
  await lines(page).nth(5).click();
  const sixth = page.locator('[data-sheet-question="q6"]');
  await expect(sixth).toBeFocused();
  await expect.poll(() => ringOf(page, 'q6')).toEqual({ marked: true, style: 'solid', width: '2px' });

  // a pointer inside another card, on its words and on no control of their own: that card takes focus and shows no outline
  await page.locator('[data-sheet-question="q7"]').getByText('Which way should part 7 go?').click();
  await expect(page.locator('[data-sheet-question="q7"]')).toBeFocused();
  await expect.poll(() => ringOf(page, 'q7')).toEqual({ marked: false, style: 'none', width: expect.any(String) });
  await expect.poll(() => ringOf(page, 'q6')).toMatchObject({ marked: false });

  // and the narrow drawer's choice shows it too
  await page.setViewportSize({ width: 480, height: 800 });
  await toggle(page, 'Show questions');
  await lines(page).nth(2).click();
  await expect(page.locator('[data-sheet-question="q3"]')).toBeFocused();
  await expect.poll(() => ringOf(page, 'q3')).toEqual({ marked: true, style: 'solid', width: '2px' });
});

// One row reads as chosen: the line chosen is current at once, and the scroll its choice causes leaves it so, even for a
// last card that cannot reach the column's top; the person's own scroll makes the row follow the card nearest the top.
const currentLines = (page: Page) => page.locator('[data-outline-line][aria-current="true"]').evaluateAll((all) => all.map((element) => element.getAttribute('data-outline-line')));

test('a line chosen is the current one at once, through the scroll its choice causes; the person’s scroll moves it on', async ({ page, mawsd }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await eight(page, mawsd);
  await toggle(page, 'Show questions');
  await lines(page).nth(5).click();
  expect(await currentLines(page)).toEqual(['q6']); // at once, in the same frame as the choice
  await page.waitForTimeout(600); // the choice's own scroll has been heard
  expect(await currentLines(page)).toEqual(['q6']);
  await expect(page.locator('[data-sheet-question="q6"]')).toBeFocused();

  // the last card cannot reach the column's top, and still reads as chosen
  await lines(page).nth(7).click();
  expect(await currentLines(page)).toEqual(['q8']);
  await page.waitForTimeout(600);
  expect(await currentLines(page)).toEqual(['q8']);

  // the person scrolls: the row follows the card nearest the top
  await page.locator('[data-sheet-scroll]').hover();
  await page.mouse.wheel(0, -100_000);
  await expect.poll(() => currentLines(page)).toEqual(['q1']);
  await page.mouse.wheel(0, 900);
  await expect.poll(() => currentLines(page)).not.toEqual(['q1']);
  expect(await currentLines(page)).toHaveLength(1);
});

// The chosen row is the page's, not the panel's: it stays the one lit row while the panel is closed and reopened, and
// while the person presses and types in the card they chose it for, until they scroll the column themselves.
test('the chosen row outlasts the panel closed and reopened, at 480 px and wide; a scroll while it is closed moves it on', async ({ page, mawsd }) => {
  await page.setViewportSize({ width: 480, height: 800 });
  await eight(page, mawsd);
  await toggle(page, 'Show questions');
  await lines(page).nth(7).click(); // the last card, which cannot reach the column's top
  await expect(outline(page)).toHaveCount(0);
  await page.waitForTimeout(600); // the choice's own scroll has been heard
  await toggle(page, 'Show questions');
  await expect.poll(() => currentLines(page)).toEqual(['q8']);
  await page.keyboard.press('Escape');
  await expect(outline(page)).toHaveCount(0);

  // the person scrolls the column with the drawer closed: reopened, the row follows the card nearest the top
  await page.locator('[data-sheet-scroll]').hover();
  await page.mouse.wheel(0, -100_000);
  await expect.poll(() => page.locator('[data-sheet-scroll]').evaluate((element) => element.scrollTop)).toBe(0);
  await toggle(page, 'Show questions');
  await expect.poll(() => currentLines(page)).toEqual(['q1']);

  // wide: hidden and shown again, the chosen row is still the one lit
  await page.setViewportSize({ width: 1280, height: 800 });
  await toggle(page, 'Show questions');
  await lines(page).nth(7).click();
  await page.waitForTimeout(600);
  await toggle(page, 'Hide questions');
  await expect(outline(page)).toHaveCount(0);
  await toggle(page, 'Show questions');
  await expect.poll(() => currentLines(page)).toEqual(['q8']);
});

test('the chosen row stays while the person presses and types in its card and the model is read again', async ({ page, mawsd }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await eight(page, mawsd);
  await toggle(page, 'Show questions');
  await lines(page).nth(7).click();
  await page.waitForTimeout(600);
  const field = page.locator('[data-sheet-question="q8"]').getByLabel('Your answer to q8');
  await field.click();
  await page.keyboard.type('Way 8a, on Fridays');
  await expect(field).toHaveValue('Way 8a, on Fridays');
  expect(await currentLines(page)).toEqual(['q8']);

  // the model is read again (q1 rewritten), and the page lays the column out again at another height
  const state = stateOf(mawsd.home, S);
  writeState(mawsd.home, S, { ...state, questions: state.questions.map((each) => (each.id === 'q1' ? { ...each, revision: 2, question: 'Which way should part 1 go, now?' } : each)) });
  await expect(page.locator('[data-sheet-question="q1"]')).toContainText('Which way should part 1 go, now?');
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.waitForTimeout(300);
  expect(await currentLines(page)).toEqual(['q8']);
  await expect(field).toHaveValue('Way 8a, on Fridays');
});
