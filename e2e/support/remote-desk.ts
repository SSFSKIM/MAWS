// Every tool open at once in a folder on B before a chat runs there, as a person works at it (RW9 F7): a file being
// written, Source control, Review, one terminal, the page of a server started in it and the words in the box; and what
// each shows, read back from the window and from B's disk.
import { join } from 'node:path';
import { expect, type Locator } from '@playwright/test';
import { q, type Held, type startScene } from './remote-folder';
import { main, quoting, shownTerminal, terminalRows, terminalSaid, typeInTerminal } from './remote-page';
import { openSurface, sideColumn, surface } from './shell';

// Says where it stands; `/journey` tells its pages from any other in the app
const SERVER = `import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';
const [, , port, asked] = process.argv;
createServer((req, res) => {
  appendFileSync(asked, req.url + '\\n');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end('<title>Dev server</title><h1>Served from ' + process.cwd() + '</h1>');
}).listen(Number(port), '127.0.0.1', () => console.log('ready-on-' + port));
`;
const SURFACES = { files: 'Files', 'source-control': 'Source control', review: 'Review', terminal: 'Terminal', browser: 'Browser' } as const;
export type ToolId = keyof typeof SURFACES;

/** The tools beside the chat whose folder on B is `name`, its file `notes.txt` the one that is written. */
export function deskAt(s: Awaited<ReturnType<typeof startScene>>, held: Held, name: string, port: number) {
  const { ground } = s;
  const folder = join(s.bHome, name);
  const at = (file: string) => join(folder, file);
  const asked = join(ground.root, `asked-${port}.log`);
  const server = join(ground.root, 'server.mjs');
  ground.sh(`cat > ${q(server)} <<'END'\n${SERVER}END`);
  const tool = (id: ToolId): Locator => surface(s.page, id);
  const show = async (id: ToolId) => {
    await openSurface(s.page, SURFACES[id]);
    return tool(id);
  };
  const viewer = () => s.page.locator(`[data-file-viewer][data-path=${JSON.stringify(at('notes.txt'))}]:visible`).first();
  const controls = () => viewer().locator('[data-editor-controls]');
  const row = (file: string) => tool('files').locator(`[role="treeitem"]:not([data-changed-row])[data-path=${JSON.stringify(file === '' ? folder : at(file))}]`);
  const commits = (subject: string) => tool('source-control').locator('[data-scm-commit]').filter({ hasText: subject });
  let terminal = '';
  let marks = 0;
  const said = async () => {
    const of = async (id: ToolId) => `${id}: ${(await tool(id).innerText({ timeout: 500 }).catch(() => 'not shown')).slice(0, 500)}`;
    const all = [];
    for (const id of Object.keys(SURFACES) as ToolId[]) all.push(await of(id));
    return `${all.join('\n')}\n${terminal === '' ? '' : await terminalSaid(s.page, terminal)}\nthe file: ${(await viewer().innerText({ timeout: 500 }).catch(() => 'not shown')).slice(0, 300)}\n${await s.said()}`;
  };
  const desk = {
    folder, at, port, tool, show, viewer, controls, row, said,
    /** The line under the chat's heading, by what it says of the place. */
    line: (is: string) => main(s.page).locator(`[data-place-line="${is}"]`),
    is: (state: string) => quoting(expect(desk.line(state)).toBeVisible({ timeout: 90_000 }), said),

    async openFile() {
      await show('files');
      await expect(async () => {
        if ((await row('').getAttribute('aria-expanded')) !== 'true') await row('').click();
        await expect(row('notes.txt')).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      await row('notes.txt').click();
      await quoting(expect(viewer()).toHaveAttribute('data-editable', 'true', { timeout: 60_000 }), said);
    },
    /** A line above the first, not saved. */
    async typed(text: string) {
      await show('files');
      await viewer().locator('.cm-content .cm-line').first().click({ position: { x: 3, y: 4 } });
      await s.page.keyboard.press('Meta+ArrowLeft');
      await s.page.keyboard.type(text);
      await s.page.keyboard.press('Enter');
      await expect(viewer()).toHaveAttribute('data-dirty', 'true');
    },
    firstLine: () => viewer().locator('.cm-content .cm-line').first(),
    save: () => controls().getByRole('button', { name: 'Save', exact: true }).click({ timeout: 60_000 }),
    async saved(text: string) {
      await quoting(expect.poll(() => ground.read(at('notes.txt')), { timeout: 60_000, message: 'the text is on B' }).toBe(text), said);
      await quoting(expect(viewer()).toHaveAttribute('data-dirty', 'false', { timeout: 30_000 }), said);
    },

    /** The terminal in front, once its shell has drawn its prompt. */
    async prompted() {
      await show('terminal');
      terminal = await shownTerminal(s.page);
      await quoting(expect.poll(async () => (await terminalRows(s.page, terminal)).some((line) => line.trim() !== ''), { timeout: 60_000, message: 'the shell draws its prompt' }).toBe(true), said);
      return terminal;
    },
    async shell(script: string) {
      await show('terminal');
      terminal = await shownTerminal(s.page);
      await typeInTerminal(s.page, terminal, script);
    },
    printed: (text: string, what: string) => quoting(expect.poll(async () => (await terminalRows(s.page, terminal)).join(''), { timeout: 60_000, message: what }).toContain(text), said),
    /** The shell's own process on B. */
    async pid() {
      const mark = `is${++marks}`;
      await desk.shell(`echo ${mark}-$$-`);
      const found = async () => new RegExp(`${mark}-(\\d+)-`).exec((await terminalRows(s.page, terminal)).join(''))?.[1];
      await quoting(expect.poll(found, { timeout: 60_000, message: 'the shell says which it is' }).toBeDefined(), said);
      return (await found())!;
    },

    async committed(subject: string) {
      await show('source-control');
      await quoting(expect(commits(subject), `“${subject}” is in the log`).toBeVisible({ timeout: 90_000 }), said);
    },
    async reviewed(file: string, text: string) {
      await show('review');
      await quoting(expect(tool('review').locator(`[data-review-file="${file}"]`).getByText(text)).toBeVisible({ timeout: 90_000 }), said);
    },

    /** What the page of B's server says, as it is drawn now. */
    served: () =>
      held.a!.app.evaluate(async ({ webContents }) => {
        const view = webContents.getAllWebContents().find((w) => w.getURL().includes('/journey'));
        return view === undefined ? '' : ((await view.executeJavaScript('document.body ? document.body.innerText : ""', true)) as string);
      }).catch(() => ''),
    page: (what: string) => quoting(expect.poll(desk.served, { timeout: 60_000, message: what }).toContain(`Served from ${folder}`), said),
    /** How often the server was asked. */
    asks: () => (ground.read(asked) ?? '').split('\n').filter(Boolean).length,
    async reload() {
      await show('browser');
      const before = desk.asks();
      await tool('browser').getByRole('button', { name: 'Reload page' }).click();
      await quoting(expect.poll(desk.asks, { timeout: 60_000, message: 'B’s server is asked again' }).toBeGreaterThan(before), said);
      await desk.page('its page');
    },
    async browse(address = `localhost:${port}/journey`) {
      await show('browser');
      await tool('browser').getByRole('combobox', { name: 'Address' }).click();
      await s.page.keyboard.type(address);
      await s.page.keyboard.press('Enter');
    },
    async serve() {
      await desk.shell(`${q(ground.node)} ${q(server)} ${port} ${q(asked)} &`);
      await desk.printed(`ready-on-${port}`, 'the server listens');
    },

    /** Every byte and every commit of what is at the path now. */
    whole: () => ground.sh(`cd ${q(folder)} && find . -type f -print0 | sort -z | xargs -0 cksum; git log --format=%H -5; GIT_OPTIONAL_LOCKS=0 git status --porcelain`),
    /** Another folder of the same bytes in the place of this one, which goes to `was`. */
    swap: (was: string) => ground.sh(`cd ${q(s.bHome)} && cp -a ${q(name)} f7-next && mv ${q(name)} ${q(join(ground.root, was))} && mv f7-next ${q(name)}`),
    tabs: () => sideColumn(s.page).locator('[data-side-strip] [role="tab"]').evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('aria-label') ?? tab.textContent ?? '').sort()),
  };
  return desk;
}
