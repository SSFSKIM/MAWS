// Messages on the page (docs/doperpowers/specs/2026-12-24-messages-page-design.md) over the built daemon: two terminal
// sessions whose transcripts hold what they told the person, and the project channel's journal as the endpoint fills it,
// its rows written into the daemon's own index, since no endpoint is enrolled here.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Page } from '@playwright/test';
import { longVideo, media } from '../../../test/support/task-board-files';
import { expect, test } from './fixtures';
import { startMawsd, until, type Mawsd } from './rig';

const [A, B] = ['5eed0000-0000-4000-8000-0000000000b1', '5eed0000-0000-4000-8000-0000000000b2'];
const PROJECT = '5eed0000-0000-4000-8000-00000000cafe';
const OTHER = '5eed0000-0000-4000-8000-00000000beef';
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const REPORT = `**The import is twice as fast.** The timetable parser read each row three times; it reads it once now.

| Rows | Before | After |
| --- | --- | --- |
| 10,000 | 4.1 s | 1.9 s |
| 80,000 | 33 s | 15 s |

I kept the old parser behind a flag for a week. ***Should I delete it now, or after the winter table is in?***`;
const HOSTILE = 'The page <script>document.title = "pwned"</script> holds <b>tags</b>, ![a picture](https://example.test/x.png), [a bad link](javascript:alert(1)), [the plan](/Users/x/docs/plan.md) and [a good one](https://example.test/pr/1).';

interface Said { session: string; id: string; minutes: number; text: string; kind?: 'message' | 'question' | 'answered'; choices?: string[]; project?: string }
const SAID: Said[] = [
  { session: B, id: 'toolu_b1', minutes: 95, text: 'The fare table has two rows for zone 4. I merged them; the older one was a copy.' },
  { session: A, id: 'toolu_a1', minutes: 80, text: 'I started on the timetable import. First I measure it, then I change one thing at a time.' },
  { session: A, id: 'toolu_q1', minutes: 60, kind: 'question', text: 'Which timetable should I measure with?', choices: ['Winter, the largest', 'Summer'] },
  { session: A, id: 'toolu_q1', minutes: 55, kind: 'answered', text: 'The user answered: "Which timetable should I measure with?"="Winter, the largest". Read the answers carefully — they may request changes.' },
  { session: B, id: 'toolu_b2', minutes: 30, text: HOSTILE },
  { session: A, id: 'toolu_a2', minutes: 5, text: REPORT },
  { session: B, id: 'toolu_c1', minutes: 200, text: 'A word outside any project.', project: OTHER },
];

async function seeded(): Promise<Mawsd> {
  const mawsd = await startMawsd({ sessions: [{ session: A, title: 'Winter timetable import', held: true }, { session: B, title: 'Fare table cleanup', held: false }] });
  const projects = join(mawsd.scratch, 'claude-config', 'projects');
  const folder = join(projects, readdirSync(projects)[0]!);
  // the transcript's own account: each message a call and its result
  for (const { session, id, minutes, text, kind } of SAID) {
    if (kind !== undefined) continue;
    const row = (type: string, uuid: string, content: unknown[]) => JSON.stringify({ parentUuid: null, isSidechain: false, type, message: { role: type, content, ...(type === 'assistant' && { id: `msg_${id}`, model: 'claude', stop_reason: 'tool_use' }) }, uuid, timestamp: minutesAgo(minutes), cwd: join(mawsd.scratch, 'proj'), sessionId: session, version: '2.1.300' });
    appendFileSync(join(folder, `${session}.jsonl`), `${row('assistant', `${id}-use`, [{ type: 'tool_use', id, name: 'mcp__to-human__message', input: { text } }])}\n${row('user', `${id}-result`, [{ type: 'tool_result', tool_use_id: id, content: 'Sent.' }])}\n`);
  }
  return mawsd;
}

function journal(mawsd: Mawsd, said: Said[]): void {
  const db = new DatabaseSync(join(mawsd.profile, 'index.sqlite'));
  db.exec('PRAGMA busy_timeout = 5000');
  const insert = db.prepare("INSERT INTO channel_entries (project, engine_session_id, lane, kind, text, choices, at, src, call) VALUES (?, ?, 'A', ?, ?, ?, ?, ?, ?)");
  said.forEach(({ session, id, minutes, text, kind = 'message', choices, project = PROJECT }, i) => insert.run(project, session, kind, text, choices ? JSON.stringify(choices) : null, Date.parse(minutesAgo(minutes)), `${project}/w/${i}`, id));
  db.close();
}

// Paired, with the index holding both sessions and the journal their words
async function opened(page: Page, mawsd: Mawsd, said = SAID): Promise<void> {
  await page.goto(`${mawsd.url}/messages`);
  await mawsd.pair(page);
  await until(() => {
    if (!existsSync(join(mawsd.profile, 'index.sqlite'))) return false;
    const db = new DatabaseSync(join(mawsd.profile, 'index.sqlite'), { readOnly: true });
    try {
      db.exec('PRAGMA busy_timeout = 5000');
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sessions'").get() === undefined) return false; // the daemon is still making it
      return (db.prepare('SELECT count(*) AS n FROM sessions WHERE engine_session_id IN (?, ?)').get(A, B) as { n: number }).n === 2;
    } finally {
      db.close();
    }
  }, 40_000, 'both sessions in the index');
  journal(mawsd, said);
  await expect(page.locator(`[data-messages-project="${PROJECT}"]`)).toBeVisible({ timeout: 20_000 });
}
const shot = async (page: Page, name: string) => void (process.env.MESSAGES_SHOTS && (await page.screenshot({ path: join(process.env.MESSAGES_SHOTS, `${name}.png`) })));

test('lists the projects with their unread counts, draws a project’s messages as text, and keeps what was read across a restart', async ({ page }) => {
  test.setTimeout(150_000);
  const mawsd = await seeded();
  try {
    await page.setViewportSize({ width: 1280, height: 560 });
    await opened(page, mawsd);
    const row = page.locator(`[data-messages-project="${PROJECT}"]`);
    await expect(row.locator('[data-messages-unread]')).toHaveText('4'); // the answered question is none of them
    await expect(page).toHaveTitle('(5) Messages');
    await shot(page, '1-projects');

    await row.getByRole('link').click();
    await expect(page).toHaveURL(`${mawsd.url}/messages/${PROJECT}`);
    const messages = page.locator('[data-message]');
    await expect(messages).toHaveCount(4);
    await expect(messages.first().getByRole('button', { name: 'Winter timetable import' })).toBeVisible();
    const ask = messages.first().locator('em [data-streamdown="strong"]');
    await expect(ask).toHaveText('Should I delete it now, or after the winter table is in?');
    await expect(ask).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)'); // it stands out as an ask
    await shot(page, '2-unread');

    // the first one's end was on screen a second; the ones further down were not
    await expect(messages.first()).not.toHaveAttribute('data-unread', '');
    await expect(messages.last()).toHaveAttribute('data-unread', '');
    await expect(messages).toHaveCount(4); // read, and still in its place

    const hostile = messages.nth(1);
    await hostile.scrollIntoViewIfNeeded();
    await expect(hostile).toContainText('<script>document.title = "pwned"</script>');
    await expect(hostile.locator('script, img, b, a[href^="javascript"]')).toHaveCount(0);
    await expect(hostile.locator('a')).toHaveCount(1);
    await hostile.getByRole('button', { name: 'the plan' }).click();
    await expect(page.getByRole('dialog')).toContainText('This file is no longer there.');
    await page.keyboard.press('Escape');

    await messages.last().scrollIntoViewIfNeeded();
    await expect(row.locator('[data-messages-unread]')).toHaveCount(0, { timeout: 15_000 });
    await mawsd.restart();
    await page.reload();
    await expect(page.getByRole('button', { name: 'All', exact: true })).toHaveAttribute('aria-pressed', 'true', { timeout: 40_000 }); // nothing unread: it opens on all of them
    await expect(messages).toHaveCount(5);
    await expect(page.locator('[data-unread]')).toHaveCount(0);
    await messages.filter({ hasText: 'Which timetable' }).getByRole('button').last().click();
    await expect(page.getByText('You answered').locator('xpath=following-sibling::p')).toHaveText('Winter, the largest');
    await shot(page, '3-all');

    // no app is attached to this daemon
    await messages.first().getByRole('button', { name: 'Winter timetable import' }).click();
    await expect(page.getByText('MAWS is not open.')).toBeVisible();
    await page.setViewportSize({ width: 480, height: 720 });
    await expect(page.getByRole('link', { name: 'All projects' })).toBeVisible();
    await shot(page, '4-narrow');
  } finally {
    await mawsd.dispose();
  }
});

test('marks a whole project read at once', async ({ page }) => {
  test.setTimeout(120_000);
  const mawsd = await seeded();
  try {
    await opened(page, mawsd);
    await page.goto(`${mawsd.url}/messages/${PROJECT}`);
    await page.getByRole('button', { name: 'Mark all read' }).click();
    await expect(page.locator(`[data-messages-project="${PROJECT}"] [data-messages-unread]`)).toHaveCount(0);
    await expect(page.locator(`[data-messages-project="${OTHER}"] [data-messages-unread]`)).toHaveText('1');
  } finally {
    await mawsd.dispose();
  }
});

test('opens the files a message links: a Markdown file drawn, a source file at its line, a picture, a video that plays, and any other to save', async ({ page }) => {
  test.setTimeout(120_000);
  const mawsd = await seeded();
  try {
    const dir = join(mawsd.scratch, 'made by the session');
    mkdirSync(dir);
    const put = (name: string, content: string | Buffer) => (writeFileSync(join(dir, name), content), join(dir, name));
    const plan = put('winter plan.md', '# The winter plan\n\nMeasure **first**. <img src=x onerror="document.title=1">\n\n| Step | State |\n| --- | --- |\n| Parser | done |\n| Fares | next |\n');
    const source = put('import.ts', Array.from({ length: 400 }, (_, i) => `const row${i + 1} = read(${i + 1});`).join('\n'));
    const picture = put('timetable.png', media('console.png').data);
    const video = put('run.webm', longVideo().data);
    const archive = put('rows.bin', Buffer.from([0, 1, 2, 3]));
    const text = `The import is ready to look at.\n\n- [The winter plan](<${plan}>) has what is left.\n- The parser reads each row once now, in [import.ts, line 300](<${source}#L300>).\n- [The timetable as it draws](<${picture}>), and [a run of it](<${video}>).\n- [The rows](<${archive}>), if you want them.`;
    await opened(page, mawsd, [{ session: A, id: 'toolu_f1', minutes: 3, text }]);
    await page.goto(`${mawsd.url}/messages/${PROJECT}`);
    const dialog = page.getByRole('dialog');
    const press = (name: string) => page.getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('button', { name: 'The winter plan', exact: true })).toBeVisible();
    await shot(page, '5-links');

    await press('The winter plan');
    await expect(dialog.getByRole('heading', { name: 'The winter plan', level: 1 })).toBeVisible();
    await expect(dialog.locator('td')).toHaveText(['Parser', 'done', 'Fares', 'next']);
    await expect(dialog.locator('img')).toHaveCount(0);
    await shot(page, '6-markdown');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'The winter plan', exact: true })).toBeFocused();

    await press('import.ts, line 300');
    await expect(dialog.locator('[data-copy-line="300"]')).toHaveText('const row300 = read(300);');
    await expect(dialog.locator('[data-copy-line="300"]')).toBeInViewport();
    await shot(page, '7-source');
    await page.keyboard.press('Escape');

    await press('The timetable as it draws');
    await expect.poll(() => dialog.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(160);
    await page.keyboard.press('Escape');

    await press('a run of it');
    await expect.poll(() => dialog.locator('video').evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 15_000 }).toBeGreaterThan(0);
    await shot(page, '8-video');
    await page.keyboard.press('Escape');

    await press('The rows');
    const saving = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Download' }).click();
    const saved = await saving;
    expect(saved.suggestedFilename()).toBe('rows.bin');
    expect(readFileSync(await saved.path()).equals(readFileSync(archive))).toBe(true);
  } finally {
    await mawsd.dispose();
  }
});
