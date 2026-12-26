// A reply from the Messages page (docs/doperpowers/specs/2026-12-24-messages-page-design.md, "Replying") over the built
// daemon and a stand-in sminos, which delivers as sminos does: the words into the session's transcript, under its frame.
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Page } from '@playwright/test';
import { FAKE_SMINOS } from '../../../test/support/sheet-records';
import { expect, test } from './fixtures';
import { startMawsd, until } from './rig';

const SESSION = '5eed0000-0000-4000-8000-0000000000c1';
const PROJECT = '5eed0000-0000-4000-8000-00000000cafe';
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const SAID = [
  { id: 'toolu_r1', minutes: 40, text: 'The old parser is still behind its flag. Nothing uses it, and its tests take four minutes of every run.\n\n***Should I delete it?***' },
  { id: 'toolu_r2', minutes: 12, text: 'The winter table is in. 80,000 rows load in 15 seconds, and the page shows the first ones after 0.4 seconds.' },
];

const STAND_IN = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const dir = ${JSON.stringify('DIR')};
if (args[0] !== 'send') {
  const ran = require('node:child_process').spawnSync(process.execPath, [${JSON.stringify(FAKE_SMINOS)}, ...args], { stdio: 'inherit' });
  process.exit(ran.status ?? 1);
}
const { transcript, ended } = JSON.parse(fs.readFileSync(dir + '/knobs.json', 'utf8'));
const session = args[2];
fs.appendFileSync(dir + '/heard.jsonl', JSON.stringify(args) + '\\n');
if (ended) {
  console.error('sminos: ' + session + ': winter has ended (it stopped and was not reopened); nothing was recorded for it — it returns when its human reopens its session');
  process.exit(4);
}
const row = { parentUuid: null, isSidechain: false, type: 'user', origin: { kind: 'plugin', name: 'sminos', asUser: true }, message: { role: 'user', content: '[sminos message from human id=ab12cd34]\\n' + args[5] }, uuid: '5eed0000-0000-4000-8000-0000000000d1', timestamp: new Date().toISOString(), sessionId: session, version: '2.1.300' };
fs.appendFileSync(transcript, JSON.stringify(row) + '\\n');
console.log('sent to winter\\nid: ab12cd34');
`;

const shot = async (page: Page, name: string) => void (process.env.MESSAGES_SHOTS && (await page.screenshot({ path: join(process.env.MESSAGES_SHOTS, `${name}.png`) })));

test('answers a message from the page: the session gets the words, and its other message stays unread', async ({ page }) => {
  test.setTimeout(150_000);
  const dir = mkdtempSync(join(tmpdir(), 'maws-reply-'));
  const command = join(dir, 'bin', 'sminos');
  mkdirSync(join(dir, 'bin'));
  mkdirSync(join(dir, '.claude-plugin'));
  writeFileSync(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'sminos', version: '1.140.0' }));
  writeFileSync(command, STAND_IN.replace('"DIR"', JSON.stringify(dir)));
  chmodSync(command, 0o755);
  const knobs = (of: { transcript: string; ended: boolean }) => writeFileSync(join(dir, 'knobs.json'), JSON.stringify(of));
  const mawsd = await startMawsd({ sessions: [{ session: SESSION, title: 'Winter timetable import', held: true }], sminos: command });
  try {
    const projects = join(mawsd.scratch, 'claude-config', 'projects');
    const transcript = join(projects, readdirSync(projects)[0]!, `${SESSION}.jsonl`);
    knobs({ transcript, ended: true });
    for (const { id, minutes, text } of SAID) {
      const row = (type: string, uuid: string, content: unknown[]) => JSON.stringify({ parentUuid: null, isSidechain: false, type, message: { role: type, content, ...(type === 'assistant' && { id: `msg_${id}`, model: 'claude', stop_reason: 'tool_use' }) }, uuid, timestamp: ago(minutes), sessionId: SESSION, version: '2.1.300' });
      appendFileSync(transcript, `${row('assistant', `${id}-use`, [{ type: 'tool_use', id, name: 'mcp__to-human__message', input: { text } }])}\n${row('user', `${id}-result`, [{ type: 'tool_result', tool_use_id: id, content: 'Sent.' }])}\n`);
    }
    await page.setViewportSize({ width: 1100, height: 330 }); // the older message's end is out of sight
    await page.goto(`${mawsd.url}/messages`);
    await mawsd.pair(page);
    const file = join(mawsd.profile, 'index.sqlite');
    const inIndex = () => {
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        db.exec('PRAGMA busy_timeout = 5000');
        return db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sessions'").get() !== undefined && db.prepare('SELECT 1 FROM sessions WHERE engine_session_id = ?').get(SESSION) !== undefined;
      } finally {
        db.close();
      }
    };
    await until(() => existsSync(file) && inIndex(), 40_000, 'the session in the index');
    const db = new DatabaseSync(file);
    db.exec('PRAGMA busy_timeout = 5000');
    for (const { id, minutes, text } of SAID) db.prepare("INSERT INTO channel_entries (project, engine_session_id, lane, kind, text, at, src, call) VALUES (?, ?, 'A', 'message', ?, ?, ?, ?)").run(PROJECT, SESSION, text, Date.parse(ago(minutes)), `${PROJECT}/w/${id}`, id);
    db.close();

    const row = page.locator(`[data-messages-project="${PROJECT}"]`);
    await row.getByRole('link').click({ timeout: 20_000 });
    const [newer, older] = [page.locator('[data-message]').first(), page.locator('[data-message]').last()];
    await newer.getByRole('button', { name: 'Reply to Winter timetable import' }).click();
    const field = newer.getByRole('textbox');
    await expect(field).toBeFocused();
    await field.fill('Good. Now do the same for the summer table.');
    await shot(page, 'reply-1-writing');
    await newer.getByRole('button', { name: 'Send' }).click();
    await expect(newer.getByRole('alert')).toHaveText('Not sent. This session has ended.');
    await expect(field).toHaveValue('Good. Now do the same for the summer table.');

    knobs({ transcript, ended: false });
    await field.press('Meta+Enter');
    await expect(newer.locator('[data-reply="sent"]')).toContainText('Good. Now do the same for the summer table.');
    await expect(field).toHaveCount(0);
    const heard = readFileSync(join(dir, 'heard.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as string[]);
    expect(heard).toHaveLength(2);
    expect(heard[1]!.slice(0, 5)).toEqual(['send', '--session', SESSION, '--', SESSION]);
    expect(heard[1]![5]).toMatch(/^Reply to your message of .+:\n> The winter table is in\. .+\n\nGood\. Now do the same for the summer table\.$/);

    // the session's transcript holds the reply as the person's newest prompt, and the older message was not read by it
    const prompted = () => {
      const read = new DatabaseSync(file, { readOnly: true });
      try {
        return String((read.prepare('SELECT person_facts FROM sessions WHERE engine_session_id = ?').get(SESSION) as { person_facts: string | null }).person_facts).includes('ab12cd34');
      } finally {
        read.close();
      }
    };
    await until(prompted, 40_000, 'the reply in the session’s facts');
    await page.reload();
    await expect(row.locator('[data-messages-unread]')).toHaveText('1', { timeout: 20_000 });
    await expect(page.locator('[data-unread]')).toContainText('Should I delete it?');
    await page.setViewportSize({ width: 1100, height: 620 });
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await expect(older).toContainText('Should I delete it?');
    await expect(newer).toContainText('You replied');
    await newer.getByRole('button', { name: /^The winter table/ }).click();
    await expect(newer.locator('[data-reply="sent"]')).toBeVisible();
    await shot(page, 'reply-2-sent');
  } finally {
    await mawsd.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
