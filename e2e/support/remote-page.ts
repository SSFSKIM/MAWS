// What e2e:remote's scenes do in A's window and read back from it: the machine and the folder of a New chat, its words,
// the Terminal tool's rows, main's own lines. Each is a person's act or what they would see; the scenes are the specs'.
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { isolatedGitEnv } from '../../test/support/git-env';
import type { MachineState } from '../../src/shared/ipc/schema/machines';
import type { MachineRef } from '../../src/shared/machine/ref';
import { REMOTE_ACT_PENDING_MS, REMOTE_ATTACH_PENDING_MS } from '../../src/shared/machine/remote-pending';
import type { MawsLaunch } from './launch';
import { surface } from './shell';
import { sidebarOf } from './sidebar';

export const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env: isolatedGitEnv(), encoding: 'utf8' }).trim();
// The raw bridge's answer, or the test fails with the error it carried.
export async function invoke<T>(page: Page, name: string, input: unknown, machine?: MachineRef): Promise<T> {
  const result = await page.evaluate(([n, i, m]) => window.maws.invoke(n as never, i as never, (m ?? undefined) as never), [name, input, machine ?? null] as const);
  if (!(result as { ok: boolean }).ok) throw new Error(`${name}: ${JSON.stringify((result as { error: unknown }).error)}`);
  return (result as { value: T }).value;
}
export const machineOf = async (page: Page, ref: MachineRef) => (await invoke<{ machines: MachineState[] }>(page, 'machines.list', undefined)).machines.find((m) => m.ref === ref);
// Main's own lines about the org, the links and remote lane B, per launch, which a failure quotes.
export const mainLines = new WeakMap<Page, string[]>();
export function keepMainLines(launch: MawsLaunch): void {
  const lines: string[] = [];
  mainLines.set(launch.page, lines);
  const keep = (chunk: Buffer) => lines.push(...chunk.toString('utf8').split('\n').filter((line) => /\[(machines|dev-org|org|org-feed|lane-b)\]|\[intents\] wait: |^quit-guard: /.test(line)));
  launch.app.process().stdout?.on('data', keep);
  launch.app.process().stderr?.on('data', keep);
}
export const mainSaid = (page: Page) => (mainLines.get(page) ?? []).slice(-60).join('\n');
/** Each line in full that holds `text`, of all the app has written since `watch`. */
export function linesWith(text: string): { watch(launch: MawsLaunch): void; said: string[] } {
  const said: string[] = [];
  const keep = (chunk: Buffer) => said.push(...chunk.toString('utf8').split('\n').filter((line) => line.includes(text)));
  return {
    said,
    watch: ({ app }) => {
      app.process().stdout?.on('data', keep);
      app.process().stderr?.on('data', keep);
    },
  };
}

export const main = (page: Page) => page.locator('[data-region="main"]');
// Words of the conversation itself: the session's cards, beside it, say the last of them too
export const chatText = (page: Page, text: string) => main(page).locator('[data-transcript-scroller]').getByText(text);
export const composerOf = (page: Page) => main(page).getByRole('textbox', { name: 'Message' });
// A drop on the focused composer: one text file, as a file dragged from a browser is dropped (composer.spec.ts's
// synthetic drop); its bytes, not a path, which is what goes up to another machine.
export async function dropTextFile(page: Page, file: { name: string; content: string }): Promise<void> {
  await page.locator('[data-region="main"] [contenteditable="true"]').waitFor();
  await page.evaluate(({ name, content }) => {
    const target = document.querySelector('[data-region="main"] [contenteditable="true"]') as HTMLElement;
    const data = new DataTransfer();
    data.items.add(new File([content], name, { type: 'text/plain' }));
    const box = target.getBoundingClientRect();
    target.dispatchEvent(new DragEvent('drop', { dataTransfer: data, clientX: box.left + 5, clientY: box.top + 5, bubbles: true, cancelable: true }));
  }, file);
  await expect(main(page).getByRole('list', { name: 'attachments' }).getByText(file.name)).toBeVisible();
}
// The machine's path of an upload a written message mentions (`@<path relative to the working directory>`), or null.
export const uploadMention = (written: unknown, app: string): string | null => new RegExp(`@(\\.claude/desk-uploads/${app}/[^\\s"\\\\]+)`).exec(JSON.stringify(written))?.[1] ?? null;
// The machine menu's words (composer/frame/MachineMenu.tsx, MACHINE_WORDS; 2026-12-01, two levels): the menu, its second
// row before a remote is chosen, and the submenu that row opens.
export const MACHINE_MENU = { menu: 'Choose a machine', remote: 'Remote machine', machines: 'Machines' } as const;
// A New chat tab's machine menu, B chosen in it (sessions/remote-spawn.ts: the up RL2 machines with a checkout of the
// tab's org project, or with no project any that is up); the chip names B.
export async function chooseMachine(page: Page, name: string): Promise<void> {
  const trigger = page.getByRole('button', { name: 'Machine This Mac', exact: true });
  await expect(trigger, 'the machine menu, once the project’s org project is known').toBeEnabled({ timeout: 30_000 });
  await trigger.click();
  // two levels (2026-12-01): the other machines are the submenu of the second row
  await page.getByRole('menu', { name: MACHINE_MENU.menu }).getByRole('menuitem', { name: MACHINE_MENU.remote, exact: true }).click();
  await page.getByRole('menu', { name: MACHINE_MENU.machines }).getByRole('menuitemradio', { name, exact: true }).click({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: `Machine ${name}`, exact: true })).toBeVisible();
}
// The address the pane's composer moved to on B, other than `before` (a spawn's tab moving to its new session); waited
// past main's spawn bound (210 s from the sheet), so a spawn still pending says so. A failure quotes the toasts (a
// refusal's words), the pane's statuses and `said`.
export async function movedTo(page: Page, machine: MachineRef, before: string | null, said: () => Promise<string>): Promise<string> {
  let address: string | null = null;
  await expect
    .poll(async () => {
      address = await main(page).locator(`[data-composer^="${machine}/"]`).first().getAttribute('data-composer', { timeout: 1_000 }).catch(() => null);
      return address !== null && address !== before;
    }, { timeout: 240_000, message: `the tab moves to a new session on ${machine}` })
    .toBe(true)
    .catch(async (error: unknown) => {
      throw new Error(`${error instanceof Error ? error.message : String(error)}\n${await paneSaid(page)}\n${mainSaid(page)}\n${await said()}`);
    });
  return address!;
}
// What the pane says now: its composers' addresses and its statuses, for a failure.
export async function paneSaid(page: Page): Promise<string> {
  const composers = await main(page).locator('[data-composer]').evaluateAll((els) => els.map((el) => el.getAttribute('data-composer'))).catch(() => []);
  const statuses = await main(page).getByRole('status').allTextContents().catch(() => []);
  const toasts = ((await page.locator('[data-toast-viewport]').textContent({ timeout: 1_000 }).catch(() => null)) ?? '').trim();
  return `the pane's composers: ${composers.join(', ') || 'none'}; its statuses: ${statuses.join(' | ') || 'none'}; the toasts: ${toasts || 'none'}`;
}
// A wait whose failure quotes what `said` reads then, at the failure, rather than before the wait.
export async function quoting<T>(wait: Promise<T>, said: () => Promise<string> | string): Promise<T> {
  return wait.catch(async (error: unknown) => {
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n${await said()}`);
  });
}
// The files a session's desk-uploads holds on B (its parts' `.staging` directory left out).
export const uploadedFiles = (cwd: string, app: string) => readdirSync(join(cwd, '.claude', 'desk-uploads', app)).filter((name) => !name.startsWith('.'));

// M3: a port nothing listens on now (on any address, as the dev server's dual-stack listener takes it), outside the
// ephemeral range other listeners take theirs from, for B's dev server, whose link B's journal names before it starts.
export async function quietPort(): Promise<number> {
  for (;;) {
    const port = 20_000 + Math.floor(Math.random() * 10_000);
    const free = await new Promise<boolean>((done) => {
      const server = createServer();
      server.once('error', () => done(false));
      server.listen(port, () => server.close(() => done(true)));
    });
    if (free) return port;
  }
}
// Whether something accepts a connection on 127.0.0.1:<port> now (B's loopback: B runs on this Mac).
export const listening = (port: number) =>
  new Promise<boolean>((done) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.once('connect', () => {
      socket.destroy();
      done(true);
    });
    socket.once('error', () => done(false));
  });
// The terminal on screen in the session's Terminal tool, and its id, waited past the tool's whole budget for adopting a
// remote tab's shell (its list, then its attach and replay, each under main's act bound); what its emulator holds,
// through the page's terminals seam (it draws on a canvas): every row, scrollback first.
export const ADOPTED_WITHIN_MS = REMOTE_ACT_PENDING_MS + REMOTE_ATTACH_PENDING_MS + 30_000;
export async function shownTerminal(page: Page): Promise<string> {
  const shown = surface(page, 'terminal').locator('[data-terminal-id]:visible');
  await expect(shown, `one terminal on screen\n${mainSaid(page)}`).toHaveCount(1, { timeout: ADOPTED_WITHIN_MS });
  return (await shown.getAttribute('data-terminal-id'))!;
}
export const terminalRows = (page: Page, id: string) =>
  page.evaluate((tid) => (window as unknown as { __maws_terminals?: { lines(id: string): string[] | null } }).__maws_terminals?.lines(tid) ?? [], id);
// A line typed into the terminal's own input, as a person types it.
export async function typeInTerminal(page: Page, id: string, line: string): Promise<void> {
  await surface(page, 'terminal').locator(`[data-terminal-id="${id}"] textarea`).focus();
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
}
// What the Terminal tool says now: its status lines and the terminal's last written rows (its screen's foot may be
// blank), for a failure.
export async function terminalSaid(page: Page, id: string | null): Promise<string> {
  const statuses = await surface(page, 'terminal').getByRole('status').allTextContents().catch(() => []);
  const rows = id === null ? [] : await terminalRows(page, id).catch(() => []);
  const written = rows.filter((row) => row.trim() !== '');
  return `the Terminal tool's statuses: ${statuses.join(' | ') || 'none'}\nthe terminal's ${rows.length} rows, its last 40 written:\n${written.slice(-40).join('\n')}`;
}

// A New chat tab's project chip: `Choose a project` until a place is chosen, then `Project <label>`; and its menu, where a
// greyed item reads its reason on a second line, so an item is matched by its text, never by its exact name.
export const projectChip = (page: Page, label: string | null) => main(page).locator('[data-project-row]').getByRole('button', { name: label === null ? 'Choose a project' : `Project ${label}`, exact: true });
export const placesMenu = (page: Page) => page.getByRole('dialog', { name: 'Choose a project' });
export const placeItem = (page: Page, text: string) => placesMenu(page).getByRole('option').filter({ hasText: text });

// The sidebar's New chat with no project of A's to start in (sessions.spec.ts's "New chat from the project list"): its
// tab's intent, in no project, in the mode B's journals and B's ceiling take (as `newChat`'s).
export async function newChatInNoProject(page: Page): Promise<void> {
  type Intents = { intents: { appSessionId: string; projectId: string | null }[] };
  const known = new Set((await invoke<Intents>(page, 'session.intent.list', undefined)).intents.map((i) => i.appSessionId));
  const fresh = async () => (await invoke<Intents>(page, 'session.intent.list', undefined)).intents.find((i) => !known.has(i.appSessionId));
  await sidebarOf(page).getByRole('button', { name: 'New chat', exact: true }).click();
  await expect.poll(fresh, { timeout: 30_000, message: 'the New chat tab’s intent' }).toBeDefined();
  const tab = (await fresh())!;
  expect(tab.projectId, 'the New chat tab is in no project').toBeNull();
  await invoke(page, 'session.intent.patch', { appSessionId: tab.appSessionId, patch: { permissionMode: 'default' } });
  await expect(projectChip(page, null), 'its project chip, no place chosen').toBeVisible({ timeout: 30_000 });
}

