// Another machine's setup beside this Mac's (RW10 G11, P1; docs/doperpowers/specs/2026-12-30-rw10-g11-machine-setup-design.md,
// "Acceptance" 1, 2, 8 and 9 for the look), over a real `mawsd` with its real endpoint and engine host. Two made-up setups,
// each in a folder of Claude's of its own, with the plugin CLI stub beside each; the page is read as a person reads it, and
// the secrets planted in both are searched for in all that is kept, said and written down on either side.
//
// MAWS_MACHINE_SETUP_PICTURES: a folder that gets the pictures as files.
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { connect, createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { pipeTo, type LoopbackPipe } from '../test/support/loopback-pipe';
import { stubCalls, writePluginCliStub, type PluginCliStub, type StubState } from '../test/support/plugin-cli-stub';
import { invoke, value } from './support/c7-replay';
import { chooseCustomize, customizePage } from './support/customize';
import { launchMaws, type MawsLaunch } from './support/launch';
import { startRemoteScene, type RemoteScene } from './support/remote-scene';
import { openAppDestination } from './support/shell';
import { showView, sidebarOf } from './support/sidebar';

test.skip(process.env.MAWS_MACHINE_SETUP_E2E !== '1', 'runs under pnpm e2e:machine-setup (MAWS_MACHINE_SETUP_E2E=1)');

const NAME = 'studio';
/** Everything here that looks like this is a secret of one of the two. */
const PLANTED = 'PLANTED';

type Files = Record<string, string | object>;
function write(root: string, files: Files): void {
  for (const [path, says] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), typeof says === 'string' ? says : JSON.stringify(says, null, 2));
  }
}
const alike = ['frontend-design', 'hookify', 'pr-review'].map((name) => ({ name, version: '1.0.3', description: name }));
const plugins = (names: readonly [string, string, string, boolean][], marketplaces: string[]): StubState => ({
  fail: {},
  marketplaces: marketplaces.map((name) => ({ name, source: 'github', repo: `${name}/plugins`, plugins: [...names.filter(([, market]) => market === name).map(([plugin, , version]) => ({ name: plugin, version, description: plugin })), ...(name === 'tide-tools' ? alike : [])] })),
  installed: [...names, ...alike.map(({ name, version }) => [name, 'tide-tools', version, true] as const)].map(([plugin, market, version, enabled]) => ({ id: `${plugin}@${market}`, version, scope: 'user', enabled, projectPath: null })),
});
const settings = (own: object) => ({ model: 'opus', theme: 'dark', cleanupPeriodDays: 90, hooks: { Stop: [{ hooks: [{ type: 'command', command: '~/.claude/hooks/notify.sh' }] }] }, somethingNew: { token: `${PLANTED}-setting` }, ...own });
const HERE: Files = {
  'settings.json': settings({ permissions: { defaultMode: 'auto', allow: ['Bash(git push *)', 'Bash(pnpm *)', 'Bash(gh pr *)', 'WebSearch', `Bash(curl -H "X-Token: ${PLANTED}-rule-here")`] }, env: { TILES_KEY: `${PLANTED}-variable-here` } }),
  '.claude.json': { mcpServers: {
    linear: { type: 'http', url: 'https://mcp.linear.app/mcp', headers: { 'X-Team': `${PLANTED}-header-here` } }, tiles: { type: 'stdio', command: 'tilecut', args: ['--key', `${PLANTED}-argument-here`], env: { TILES_KEY: `${PLANTED}-env-here` } },
    notes: { type: 'http', url: `https://notes.example/mcp?key=${PLANTED}-address-here` },
  } },
  'skills/label-placement/SKILL.md': 'Place labels\n', 'skills/label-placement/place.py': 'print()\n', 'skills/label-placement/.env': `KEY=${PLANTED}-file-here\n`,
  'skills/survey-import/SKILL.md': 'Import a survey\n', 'skills/survey-import/scripts/convert.py': `print("${PLANTED}-code")\n`, 'skills/survey-import/node_modules/x/index.js': 'here\n',
  'skills/tide-tables/SKILL.md': 'Tide tables\n', 'skills/tide-tables/node_modules/x/index.js': 'here\n',
  'CLAUDE.md': `Speak plainly. ${PLANTED}-words-here\n`, 'agents/reviewer.md': 'Review\n', 'rules/units.md': 'Metres\n', 'hooks/notify.sh': '#!/bin/sh\n',
};
const THERE: Files = {
  'settings.json': settings({ permissions: { defaultMode: 'plan', allow: ['WebSearch', 'Bash(rsync *)', `Bash(curl -H "X-Token: ${PLANTED}-rule-there")`] }, env: { TILES_KEY: `${PLANTED}-variable-there` } }),
  '.claude.json': { hasCompletedOnboarding: true, mcpServers: { notes: { type: 'http', url: `https://notes.example/mcp?key=${PLANTED}-address-there` } } },
  'skills/survey-import/SKILL.md': 'Import any survey\n', 'skills/survey-import/scripts/convert.py': `print("${PLANTED}-code")\n`,
  'skills/tide-tables/SKILL.md': 'Tide tables\n', 'skills/tide-tables/node_modules/x/index.js': 'there\n',
  'CLAUDE.md': `Speak at length. ${PLANTED}-words-there\n`, 'rules/units.md': 'Metres\n', 'hooks/notify.sh': '#!/bin/sh\n',
};

interface Count { bytes: number; /** Called once so many have gone. */ at?: { bytes: number; then(): void } | undefined }
async function counted(target: string, count: Count): Promise<LoopbackPipe> {
  const port = Number(new URL(target).port);
  const server = createServer((from) => {
    const to = connect(port, '127.0.0.1');
    for (const [a, b] of [[from, to], [to, from]] as const) {
      a.on('data', (chunk) => { count.bytes += chunk.length; b.write(chunk); if (count.at !== undefined && count.bytes >= count.at.bytes) { const { then } = count.at; count.at = undefined; then(); } });
      a.on('error', () => b.destroy());
      a.on('close', () => b.destroy());
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const pipe = await pipeTo(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  return { ...pipe, close: async () => { await pipe.close(); server.close(); } };
}

interface Stage { here: PluginCliStub; there: PluginCliStub; scene: RemoteScene; a: MawsLaunch; page: Page; root: string; claude: string; count: Count; stop(): Promise<void> }
async function stage(direct: boolean, without?: string, made: (here: StubState, there: StubState) => void = () => {}, own: Files = {}, env: Record<string, string> = {}): Promise<Stage> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-setup-')));
  const home = realpathSync(mkdtempSync('/tmp/mstp-'));
  const claude = join(home, '.claude');
  const count: Count = { bytes: 0 };
  const undo: (() => Promise<unknown> | void)[] = [() => rmSync(root, { recursive: true, force: true }), () => rmSync(home, { recursive: true, force: true })];
  const stop = async () => { for (const step of undo.splice(0).reverse()) await step(); };
  try {
    write(claude, THERE);
    const aUserData = join(root, 'a');
    mkdirSync(aUserData);
    const theirs = plugins([['code-review', 'tide-tools', '1.2.0', true], ['sketch-kit', 'tide-tools', '2.1.0', false], ['sheet-export', 'tide-tools', '1.0.0', true]], ['tide-tools']);
    const ours = plugins([['code-review', 'tide-tools', '1.4.0', true], ['sketch-kit', 'tide-tools', '2.1.0', true], ['map-review', 'cartographers', '0.4.0', true]], ['tide-tools', 'cartographers']);
    made(ours, theirs);
    const there = writePluginCliStub(join(root, 'there'), theirs);
    const here = writePluginCliStub(join(root, 'here'), ours);
    const bin = join(home, '.local', 'bin', 'claude');
    mkdirSync(dirname(bin), { recursive: true });
    writeFileSync(bin, `#!/bin/sh\ncase "$1" in auth) echo '{"loggedIn": true}';; --version) echo '2.1.358 (Claude Code)';; -p) echo "$*" >> '${join(there.dir, 'config.log')}'\ncase "$2" in /config) echo '  theme=dark|light';; '/config theme=light') echo '{"theme":"light"}' > "$CLAUDE_CONFIG_DIR/settings.json"; echo 'Set Theme to light';; *) echo 'PLANTED refused';; esac;; mcp) exec '${process.execPath}' '${join(there.dir, 'mcp-cli-script.js')}' "$@";; *) exec '${there.bin}' "$@";; esac\n`, { mode: 0o755 });
    copyFileSync(join(__dirname, '../test/support/mcp-cli-script.js'), join(there.dir, 'mcp-cli-script.js'));
    const scene = await startRemoteScene({
      scratch: join(root, 'scene'), aUserData,
      route: { direct, pipe: (way, target) => (way === (direct ? 'direct' : 'relay') ? counted(target, count) : pipeTo(target)) },
      b: { root: '/tmp', name: NAME, env: { HOME: home, CLAUDE_CONFIG_DIR: claude, MAWS_E2E_ENGINE_BIN: bin, DISABLE_AUTOUPDATER: '1', ...(without !== undefined && { MAWS_E2E_ENDPOINT_WITHOUT: without }) } },
    });
    undo.push(() => scene.stop());
    await scene.b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' }, sessions: { archiveInactiveDays: 7 } } });
    const a = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(direct), MAWS_MACHINE_NAME: 'A', MAWS_E2E_ENGINE_BIN: here.bin, MAWS_E2E_STEP_UP: 'accept', ...env }, prepare: ({ claudeConfigDir }) => write(claudeConfigDir, { ...HERE, ...own }) });
    a.page.setDefaultTimeout(30_000);
    undo.push(() => a.cleanup());
    await expect.poll(async () => value(await invoke(a.page, 'machines.list', undefined)).machines.find((m) => m.ref === scene.b.ref)?.state ?? null, { timeout: 60_000, message: `the link to ${NAME}\n${scene.b.log().slice(-3000)}` }).toBe('up');
    await showView(a.page, 'Projects');
    return { here, there, scene, a, page: a.page, root, claude, count, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
const setup = (page: Page) => page.locator('[data-setup-page]').filter({ visible: true });
const head = (page: Page) => setup(page).getByRole('heading', { level: 2 });
const part = (page: Page, name: string) => setup(page).locator(`[data-machine-part="${name}"]`);
const open = async (page: Page) => {
  await sidebarOf(page).locator('[data-machine-row]').click();
  await page.locator('[data-machine-part="customize"]').getByRole('button').click();
};
const picture = async (page: Page, name: string) => {
  for (const theme of ['light', 'dark'] as const) {
    value(await invoke(page, 'settings.set', { theme }));
    await page.waitForTimeout(250);
    const path = process.env.MAWS_MACHINE_SETUP_PICTURES === undefined ? undefined : join(process.env.MAWS_MACHINE_SETUP_PICTURES, `${name}-${theme}.png`);
    await test.info().attach(`${name}-${theme}`, { body: await page.screenshot({ animations: 'disabled', path }), contentType: 'image/png' });
  }
};
/** The files below a folder that hold a secret, but for those it was planted in. */
function holding(folder: string, planted: readonly string[]): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true }).map(String).filter((path) => {
    const at = join(folder, path);
    if (planted.some((each) => at.startsWith(each))) return false;
    try { return statSync(at).isFile() && readFileSync(at).includes(PLANTED); } catch { return false; } // a socket, or gone meanwhile
  });
}

for (const direct of [false, true]) {
  test(`what is different on ${NAME} is named, and nothing that is secret, ${direct ? 'straight' : 'over the relay'}`, async () => {
    test.setTimeout(600_000);
    const s = await stage(direct);
    const { scene, page } = s;
    const ways = direct ? [scene.aDirect!, scene.aHub] : [scene.aHub];
    try {
      await test.step('every difference, and no false one', async () => {
        await sidebarOf(page).locator('[data-machine-row]').click();
        await expect(page.locator('[data-machine-part="customize"]')).toBeVisible();
        await picture(page, 'way-in');
        const [from, at] = [s.count.bytes, Date.now()];
        await page.locator('[data-machine-part="customize"]').getByRole('button').click();
        await expect(head(page)).toContainText('differs from this Mac', { timeout: 60_000 });
        test.info().annotations.push({ type: 'figure', description: `the look took ${Date.now() - at} ms and ${s.count.bytes - from} bytes both ways` });
        const line = (kind: string, name: string) => part(page, kind).getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) }).first();
        for (const [kind, name, says] of [
          ['plugins', 'code-review', '1.2.0, here 1.4.0'], ['plugins', 'map-review', `not on ${NAME}`], ['plugins', 'sketch-kit', 'off there'], ['plugins', 'sheet-export', `only on ${NAME}`],
          ['skills', 'label-placement', `not on ${NAME}`], ['skills', 'survey-import', 'differs in 1 file'], ['instructions', 'reviewer', `not on ${NAME}`], ['instructions', 'CLAUDE.md', 'newer'],
          ['connectors', 'linear', `not on ${NAME}`], ['connectors', 'tiles', `which ${NAME} lacks`], ['connectors', 'notes', 'another address there'],
          ['settings', 'Mode of new sessions', 'Plan, here Auto'], ['settings', '4 rules that allow', `not on ${NAME}`], ['settings', '2 rules that allow', `only on ${NAME}`], ['settings', 'TILES_KEY', 'differs'],
          ['maws', 'Archive after', '7 days, here'],
        ] as const) await expect(line(kind, name), `${kind}: ${name}`).toContainText(says);
        for (const [kind, count] of [['plugins', 4], ['skills', 1], ['instructions', 1]] as const) await expect(part(page, kind).getByRole('button', { name: `${count} the same` }), kind).toBeVisible();
        await expect(head(page)).toHaveText(`${NAME} differs from this Mac in 14 things`);
        await picture(page, 'differs');
      });

      await test.step('a skill opened, and what is the same', async () => {
        await part(page, 'plugins').getByRole('button', { name: '4 the same' }).click();
        await expect(part(page, 'plugins')).toContainText('hookify');
        await part(page, 'skills').getByRole('button', { name: 'survey-import', exact: true }).click();
        await expect(part(page, 'skills')).toContainText('1 more file is the same');
        await picture(page, 'opened');
      });

      await test.step('no secret of either reached the window, a log or anything kept', async () => {
        const bound = value(await invoke(page, 'machines.list', undefined)).machines.find((m) => m.ref === scene.b.ref)?.bound;
        const answer = value(await invoke(page, 'customization.beside', { machine: scene.b.ref, bound }));
        expect(answer.is).toBe('read');
        expect(JSON.stringify(answer)).not.toContain(PLANTED);
        expect(await page.content()).not.toContain(PLANTED);
        expect(scene.b.log()).not.toContain(PLANTED);
        expect(holding(scene.b.userData, []), 'kept there').toEqual([]);
        expect(holding(s.a.userData, [join(s.a.userData, 'claude-config')]), 'kept here').toEqual([]);
      });

      await test.step('a thing made the same there, and looked at again', async () => {
        write(s.claude, { 'skills/survey-import/SKILL.md': HERE['skills/survey-import/SKILL.md']! });
        await setup(page).getByRole('button', { name: 'Look again' }).click();
        await expect(head(page)).toHaveText(`${NAME} differs from this Mac in 13 things`, { timeout: 60_000 });
      });

      await test.step('narrow', async () => {
        await s.a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(760, 820));
        await picture(page, 'narrow');
        await s.a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1280, 820));
      });

      await test.step('a skill’s folder opened there', async () => {
        const row = part(page, 'skills').getByRole('listitem').filter({ hasText: 'survey-import' }).first();
        if (!(await row.isVisible())) await part(page, 'skills').getByRole('button', { name: /the same/ }).click();
        await row.hover();
        await page.getByRole('button', { name: `Open survey-import on ${NAME}` }).click();
        await expect(page.getByText('SKILL.md').first()).toBeVisible({ timeout: 60_000 });
        await open(page);
        await expect(head(page)).toContainText('13 things', { timeout: 60_000 });
      });

      await test.step('silent: what was read stays, with its time, and it is looked at again once it is back', async () => {
        ways.forEach((way) => way.cut());
        await expect(head(page)).toHaveText(`${NAME} doesn’t answer`, { timeout: 90_000 });
        await expect(setup(page)).toContainText('What is below is from');
        await expect(part(page, 'plugins')).toContainText('map-review');
        await picture(page, 'silent');
        ways.forEach((way) => way.restore());
        await expect(head(page)).toContainText('13 things', { timeout: 120_000 });
      });

      await test.step('Esc goes to the machine’s page', async () => {
        await page.keyboard.press('Escape');
        await expect(page.locator('[data-machine-page]').filter({ visible: true })).toBeVisible();
      });
      expect(s.a.consoleErrors()).toEqual([]);
    } catch (error) {
      console.log(`[machine-setup] ${error instanceof Error ? error.message : String(error)}\n[machine-setup] shown: ${await page.locator('body').innerText({ timeout: 2_000 }).catch(() => 'nothing')}\n[machine-setup] ${NAME}: ${scene.b.log().slice(-6_000)}`);
      await page.screenshot({ path: test.info().outputPath('failed.png') }).catch(() => undefined);
      throw error;
    } finally {
      for (const { description } of test.info().annotations) console.log(`[machine-setup] ${description}`);
      await s.stop();
    }
  });
}

test(`what this Mac has is added on ${NAME} on one press, told as it goes and after a cut, and what only ${NAME} has stays`, async () => {
  test.setTimeout(600_000);
  const OPTIONS = { region: { type: 'string', title: 'Region' }, hook: { type: 'string', title: 'Hook' }, key: { type: 'string', title: 'API key', sensitive: true, required: true } };
  const maps = [{ name: 'map-review', version: '0.4.0', description: 'map-review', dependencies: ['tile-core'], userConfig: OPTIONS }, { name: 'tile-core', version: '1.0.0', description: 'tile-core' }];
  const s = await stage(false, 'rl2.machine-customize-connectors,rl2.machine-customize-files,rl2.machine-customize-settings' /* a machine that takes the plugins alone is offered nothing else */, (here, there) => {
    here.marketplaces.find(({ name }) => name === 'cartographers')!.plugins = maps;
    here.options = { 'map-review@cartographers': { region: 'eu', hook: `https://hook.test/?k=${PLANTED}-hook`, key: `${PLANTED}-key-here` } };
    there.published = [{ name: 'cartographers', source: 'github', repo: 'cartographers/plugins', plugins: maps }];
    there.marketplaces[0]!.plugins.find(({ name }) => name === 'code-review')!.version = '1.4.0';
  }, { 'settings.json': { ...(HERE['settings.json'] as object), pluginConfigs: { 'map-review@cartographers': { options: { region: 'eu', hook: `https://hook.test/?k=${PLANTED}-hook` } } } } });
  const { page, scene, there } = s;
  const sheet = (name: string) => page.getByRole('dialog', { name });
  const mutations = () => stubCalls(there).filter(([kind, verb, more, ...rest]) => kind === 'plugin' && (verb === 'marketplace' ? more !== 'list' : verb === 'configure' ? rest.includes('--values-stdin') : verb !== 'list')) /* `configure` without values only reads */.map((argv) => argv.filter((word) => !word.startsWith('-') && word !== 'user').slice(1).join(' '));
  const has = () => Object.fromEntries(there.state().installed.map(({ id, version, enabled }) => [id, `${version}${enabled ? '' : ' off'}`]));
  const change = (over: (state: StubState) => void) => { const state = there.state(); over(state); there.setState(state); };
  const row = (name: string) => part(page, 'plugins').getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) }).first();
  try {
    const before = has();

    await test.step('the list says what goes, from where, and what runs there', async () => {
      await open(page);
      await setup(page).getByRole('button', { name: 'Make it like this Mac…' }).click();
      const list = sheet(`Make ${NAME} like this Mac`);
      await expect(list).toContainText(`3 things go to ${NAME}. What only ${NAME} has stays as it is.`, { timeout: 60_000 });
      await expect(list.getByRole('listitem').filter({ hasText: 'map-review' })).toContainText('Plugin from github.com/cartographers/plugins');
      await expect(list.getByRole('listitem').filter({ hasText: 'map-review' })).toContainText('Runs code there: hooks and a server');
      await expect(list.getByRole('listitem').filter({ hasText: 'code-review' })).toContainText('1.2.0 to the newest in its marketplace, 1.4.0 or later');
      await expect(list.getByRole('listitem').filter({ hasText: 'sketch-kit' })).toContainText('Turned on');
      await expect(list.getByRole('listitem').filter({ hasText: 'map-review' })).toContainText('With Region eu. Brings tile-core, which it needs');
      await list.getByLabel(`API key, for ${NAME}`).fill(`${PLANTED}-key-there`);
      expect(mutations(), 'nothing before the press').toEqual([]);
      await picture(page, 'list');
    });

    await test.step('under way, through a cut of the link', async () => {
      there.hold(true);
      const at = Date.now();
      await sheet(`Make ${NAME} like this Mac`).getByRole('button', { name: `Change ${NAME}` }).click();
      await expect(head(page)).toHaveText(`${NAME} is being changed`, { timeout: 60_000 });
      await expect.poll(() => mutations().length, { timeout: 30_000 }).toBeGreaterThan(0);
      await picture(page, 'under-way');
      scene.aHub.cut();
      await expect(setup(page)).toContainText(`${NAME} doesn’t answer now. What came of it is said once it is back.`, { timeout: 90_000 });
      there.hold(false);
      await expect.poll(() => Object.keys(has()).length, { timeout: 60_000, message: 'it goes on there' }).toBe(Object.keys(before).length + 2);
      scene.aHub.restore();
      await expect(setup(page)).toContainText('All 3 things were done at', { timeout: 120_000 });
      test.info().annotations.push({ type: 'figure', description: `three things with a cut of the link took ${Date.now() - at} ms` });
      await expect(part(page, 'done')).toContainText('code-review and sketch-kit. tile-core came along');
      await picture(page, 'came-of-it');
    });

    await test.step(`Claude Code on ${NAME} lists them, each was asked for once, and what only it had is as it was`, async () => {
      expect(has()).toEqual({ ...before, 'code-review@tide-tools': '1.4.0', 'sketch-kit@tide-tools': '2.1.0', 'map-review@cartographers': '0.4.0', 'tile-core@cartographers': '1.0.0' });
      expect([...mutations()].sort()).toEqual(['configure map-review@cartographers', 'enable sketch-kit@tide-tools', 'install map-review@cartographers', 'marketplace add cartographers/plugins', 'update code-review@tide-tools']);
      expect(there.state().options, 'a plain one and what was typed; the one that may be a key stays here').toEqual({ 'map-review@cartographers': { region: 'eu', key: `${PLANTED}-key-there` } });
      await expect(part(page, 'yours')).toContainText('added, and has options to fill in');
      expect([JSON.stringify(stubCalls(there)), holding(s.a.userData, [join(s.a.userData, 'claude-config'), s.here.dir]).join(), holding(scene.b.userData, []).join()].filter((text) => text.includes(PLANTED) || text.length > 0 && !text.startsWith('['))).toEqual([]);
      await expect(row('sheet-export')).toContainText(`only on ${NAME}`);
      await setup(page).getByRole('button', { name: 'Make it like this Mac…' }).click();
      const list = sheet(`Make ${NAME} like this Mac`);
      await expect(list, 'what is left is the one that may be a key').toContainText(`Nothing goes to ${NAME}.`, { timeout: 60_000 });
      await expect(list.getByRole('button', { name: `Change ${NAME}` })).toBeDisabled();
      await list.getByRole('checkbox', { name: 'map-review' }).check();
      await expect(list.getByRole('button', { name: `Change ${NAME}` }), 'its box alone sends nothing').toBeDisabled();
      await list.getByRole('checkbox', { name: 'Hook' }).check();
      await expect(list.getByRole('button', { name: `Change ${NAME}` })).toBeEnabled();
      await picture(page, 'may-be-a-key');
      await list.getByRole('button', { name: 'Cancel' }).click();
    });

    await test.step('one thing from its row', async () => {
      await row('sheet-export').hover();
      await row('sheet-export').getByRole('button', { name: 'Turn off sheet-export' }).click();
      await sheet(`Turn off sheet-export on ${NAME}`).getByRole('button', { name: 'Turn off' }).click();
      await expect(setup(page)).toContainText('sheet-export was turned off at', { timeout: 60_000 });
      expect(has()['sheet-export@tide-tools']).toBe('1.0.0 off');
    });

    await test.step('what somebody changed there since it was looked at is left', async () => {
      await expect(row('sheet-export').getByRole('button', { name: 'Turn on sheet-export' })).toBeAttached({ timeout: 60_000 });
      change((state) => void (state.installed.find(({ id }) => id === 'sheet-export@tide-tools')!.version = '1.1.0'));
      const asked = mutations().length;
      await row('sheet-export').hover();
      await row('sheet-export').getByRole('button', { name: 'More for sheet-export' }).click();
      await page.getByRole('menuitem', { name: 'Remove…' }).click();
      await picture(page, 'remove');
      await sheet(`Remove sheet-export from ${NAME}`).getByRole('button', { name: `Remove from ${NAME}` }).click();
      await expect(part(page, 'undone')).toContainText(`Somebody changed it on ${NAME} meanwhile, so it was left`, { timeout: 60_000 });
      expect([has()['sheet-export@tide-tools'], mutations().length]).toEqual(['1.1.0 off', asked]);
    });

    await test.step('a marketplace’s command is read before it runs', async () => {
      change((state) => {
        state.installed = state.installed.filter(({ id }) => id !== 'pr-review@tide-tools');
        state.fail = { install: { failureCode: 'command_source_refused', message: 'It asks to run a command', shownCommand: { sha256: 'c'.repeat(64), command: 'npm ci --ignore-scripts' } } };
      });
      await setup(page).getByRole('button', { name: 'Look again' }).click();
      await expect(row('pr-review')).toContainText(`not on ${NAME}`, { timeout: 60_000 });
      await row('pr-review').hover();
      await row('pr-review').getByRole('button', { name: 'Add pr-review' }).click();
      await sheet(`Add pr-review to ${NAME}`).getByRole('button', { name: `Add to ${NAME}` }).click();
      await page.getByRole('button', { name: 'Read the command of pr-review' }).click({ timeout: 60_000 });
      await expect(sheet(`Add pr-review to ${NAME}`)).toContainText('npm ci --ignore-scripts');
      await picture(page, 'command');
      expect(has()['pr-review@tide-tools']).toBeUndefined();
      await sheet(`Add pr-review to ${NAME}`).getByRole('button', { name: `Add to ${NAME}` }).click();
      await expect(setup(page)).toContainText('pr-review was added at', { timeout: 60_000 });
      expect(has()['pr-review@tide-tools']).toBe('1.0.3');
    });
    expect(scene.b.log()).not.toContain(PLANTED);
    expect(s.a.consoleErrors()).toEqual([]);
  } catch (error) {
    console.log(`[machine-setup] ${error instanceof Error ? error.message : String(error)}\n[machine-setup] shown: ${await page.locator('body').innerText({ timeout: 2_000 }).catch(() => 'nothing')}\n[machine-setup] asked there: ${JSON.stringify(mutations())}\n[machine-setup] ${NAME}: ${scene.b.log().slice(-6_000)}`);
    await page.screenshot({ path: test.info().outputPath('failed.png') }).catch(() => undefined);
    throw error;
  } finally {
    for (const { description } of test.info().annotations) console.log(`[machine-setup] ${description}`);
    await s.stop();
  }
});

test(`a skill and an instruction are put on ${NAME} whole, what it had is kept, and what changed meanwhile or leads away is left`, async () => {
  test.setTimeout(600_000);
  const s = await stage(false, 'rl2.machine-customize-connectors,rl2.machine-customize-settings', (here, there) => { here.installed = there.installed = []; here.marketplaces = there.marketplaces; }, {
    'skills/elsewhere/SKILL.md': 'Here it is a skill\n', 'skills/atlas/SKILL.md': 'An atlas\n', 'skills/atlas/sheets.bin': 'x', 'skills/huge/SKILL.md': 'Too much\n', 'skills/huge/sheets.bin': 'x',
  });
  const { page, scene, claude } = s;
  const mine = join(s.a.userData, 'claude-config');
  const home = dirname(claude);
  // a Mac keeps it in its Trash, a Linux machine in a folder of MAWS's
  const mac = process.platform === 'darwin';
  const keeps = () => {
    const folder = join(home, mac ? '.Trash' : '.local/share/maws/replaced');
    if (!existsSync(folder)) return [];
    if (mac) return readdirSync(folder).map((name) => [name, join(folder, name)] as const);
    return readdirSync(folder).flatMap((day) => readdirSync(join(folder, day)).map((name) => [name, join(folder, day, name)] as const));
  };
  const says = (path: string) => readFileSync(join(claude, path), 'utf8');
  const sheet = (name: string) => page.getByRole('dialog', { name });
  const row = (kind: string, name: string) => part(page, kind).getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) }).first();
  const again = async () => { await setup(page).getByRole('button', { name: 'Look again' }).click(); await expect(setup(page)).toContainText('Looked just now', { timeout: 60_000 }); };
  try {
    chmodSync(join(mine, 'skills/label-placement/place.py'), 0o755);
    truncateSync(join(mine, 'skills/atlas/sheets.bin'), 9 * 1024 * 1024);
    truncateSync(join(mine, 'skills/huge/sheets.bin'), 23 * 1024 * 1024);
    write(claude, { 'skills/survey-import/notes.md': 'Only there\n' });
    write(s.root, { 'away/SKILL.md': 'Nobody’s business\n' });
    symlinkSync(join(s.root, 'away'), join(claude, 'skills/elsewhere'));
    await open(page);

    await test.step('what can’t be looked into is said, and offers no change', async () => {
      await expect(row('skills', 'elsewhere')).toContainText(`not read: outside the home on ${NAME}`, { timeout: 60_000 });
      await expect(row('skills', 'elsewhere').getByRole('button', { name: /^(Add|Use|Remove)/ })).toHaveCount(0);
      await expect(row('skills', 'huge')).toContainText('too large to compare here');
      await row('skills', 'huge').hover();
      await row('skills', 'huge').getByRole('button', { name: `Add to ${NAME} huge` }).click();
      const alone = sheet(`Add huge to ${NAME}`);
      await expect(alone).toContainText('23.0 MB in 2 files, which is too much to send', { timeout: 60_000 });
      await expect(alone.getByRole('button', { name: `Add to ${NAME}` })).toBeDisabled();
      await picture(page, 'files-too-large');
      await alone.getByRole('button', { name: 'Cancel' }).click();
    });

    const list = sheet(`Make ${NAME} like this Mac`);
    const line = (name: string) => list.getByRole('listitem').filter({ hasText: name });
    await test.step('the list says what goes, its programs and what stays here; an instruction is seen both ways first', async () => {
      await setup(page).getByRole('button', { name: 'Make it like this Mac…' }).click();
      await expect(line('label-placement')).toContainText('Skill, 2 files. Has a program: place.py', { timeout: 60_000 });
      await expect(line('label-placement')).toContainText('Stays here, since it looks like it holds a key');
      await expect(line('reviewer')).toContainText('Agent');
      await expect(line('survey-import')).toContainText('notes.md is only there and stays');
      await picture(page, 'files-list');
      await expect(list.getByRole('checkbox', { name: /^CLAUDE\.md/ })).toBeDisabled();
      await list.getByRole('button', { name: 'See both: CLAUDE.md' }).click();
      const both = list.getByRole('region', { name: 'CLAUDE.md on both' });
      await expect(both).toContainText('Speak at length.', { timeout: 60_000 });
      await expect(both).toContainText('Speak plainly.');
      await list.getByRole('checkbox', { name: /^CLAUDE\.md/ }).check();
      await list.getByRole('checkbox', { name: /^survey-import/ }).check();
      await picture(page, 'files-both');
      expect(keeps(), 'nothing before the press').toEqual([]);
    });

    await test.step('what changed on either side since then is left, and the rest is put there', async () => {
      write(claude, { 'skills/survey-import/SKILL.md': 'Somebody’s\n' });
      write(mine, { 'agents/reviewer.md': 'Changed here\n' });
      const at = Date.now();
      await list.getByRole('button', { name: `Change ${NAME}` }).click();
      await expect(setup(page)).toContainText('3 of 5 things were done at', { timeout: 90_000 });
      test.info().annotations.push({ type: 'figure', description: `three skills and instructions of 9 MB took ${Date.now() - at} ms` });
      await expect(part(page, 'undone')).toContainText(`Somebody changed it on ${NAME} meanwhile, so it was left`);
      await expect(part(page, 'undone')).toContainText('It changed on this Mac since you looked it over, so it wasn’t sent');
      await expect(part(page, 'yours')).toContainText('went without its .env');
      await expect(part(page, 'done')).toContainText(`What was replaced is in ${mac ? `the Trash on ${NAME}` : `~/.local/share/maws/replaced on ${NAME} for 30 days`}`);
      await picture(page, 'files-came-of-it');
      expect(readdirSync(join(claude, 'skills/label-placement')).sort()).toEqual(['SKILL.md', 'place.py']);
      expect(statSync(join(claude, 'skills/label-placement/place.py')).mode & 0o777).toBe(0o755);
      expect(statSync(join(claude, 'skills/atlas/sheets.bin')).size).toBe(9 * 1024 * 1024);
      expect([says('CLAUDE.md'), says('skills/survey-import/SKILL.md'), says('skills/survey-import/notes.md'), existsSync(join(claude, 'agents'))]).toEqual([HERE['CLAUDE.md'], 'Somebody’s\n', 'Only there\n', false]);
      expect(keeps().map(([name, path]) => [name, readFileSync(path, 'utf8')])).toEqual([['CLAUDE.md', THERE['CLAUDE.md']]]);
      expect(readFileSync(join(s.root, 'away/SKILL.md'), 'utf8')).toBe('Nobody’s business\n');
      expect([...readdirSync(claude), ...readdirSync(join(claude, 'skills'))].filter((name) => name.startsWith('.maws'))).toEqual([]);
    });

    await test.step('a skill replaced keeps what only that machine has in it', async () => {
      await again();
      await row('skills', 'survey-import').hover();
      await row('skills', 'survey-import').getByRole('button', { name: 'Use this Mac’s survey-import' }).click();
      await sheet(`Use this Mac’s survey-import on ${NAME}`).getByRole('button', { name: `Use on ${NAME}` }).click();
      await expect(setup(page)).toContainText('survey-import was copied at', { timeout: 60_000 });
      expect([says('skills/survey-import/SKILL.md'), says('skills/survey-import/notes.md')]).toEqual(['Import a survey\n', 'Only there\n']);
      expect(readFileSync(join(Object.fromEntries(keeps())['survey-import']!, 'SKILL.md'), 'utf8')).toBe('Somebody’s\n');
    });

    await test.step('a cut in the middle of its files: nothing of it is there, and pressed again it goes', async () => {
      write(mine, { 'skills/charts/SKILL.md': 'Charts\n', 'skills/charts/sheets.bin': 'x' });
      truncateSync(join(mine, 'skills/charts/sheets.bin'), 15 * 1024 * 1024);
      await again();
      const add = async () => {
        await row('skills', 'charts').hover();
        await row('skills', 'charts').getByRole('button', { name: `Add to ${NAME} charts` }).click();
        await sheet(`Add charts to ${NAME}`).getByRole('button', { name: `Add to ${NAME}` }).click();
      };
      await expect(row('skills', 'charts')).toBeVisible({ timeout: 60_000 });
      let cut = false;
      s.count.at = { bytes: s.count.bytes + 6 * 1024 * 1024, then: () => { cut = true; scene.aHub.cut(); } };
      await add();
      await expect.poll(() => cut, { timeout: 60_000 }).toBe(true);
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 60_000 });
      expect([existsSync(join(claude, 'skills/charts')), holding(scene.b.userData, [])]).toEqual([false, []]);
      scene.aHub.restore();
      await expect(setup(page).getByRole('alert')).toContainText(`Not all of the files got to ${NAME}, so nothing was done there.`, { timeout: 120_000 });
      await picture(page, 'files-cut');
      await add();
      await expect(setup(page)).toContainText('charts was copied at', { timeout: 90_000 });
      expect(statSync(join(claude, 'skills/charts/sheets.bin')).size).toBe(15 * 1024 * 1024);
      const staged = join(scene.b.userData, 'mawsd/endpoint/customize-files');
      expect(readdirSync(staged)).toEqual([]);
    });

    const own = row('skills', 'label-placement');
    await test.step('its key file goes by its own tick, for its owner’s eyes there', async () => {
      await part(page, 'skills').getByRole('button', { name: /the same/ }).click();
      await own.hover();
      await own.getByRole('button', { name: 'Add key files label-placement' }).click();
      const keys = sheet(`Add key files to label-placement on ${NAME}`);
      await expect(keys.getByRole('checkbox', { name: /\.env/ })).not.toBeChecked({ timeout: 60_000 });
      await picture(page, 'files-key');
      await keys.getByRole('button', { name: 'Cancel' }).click();
      expect(existsSync(join(claude, 'skills/label-placement/.env'))).toBe(false);
    });

    await test.step('removed, and kept', async () => {
      await own.hover();
      await own.getByRole('button', { name: 'More for label-placement' }).click();
      await page.getByRole('menuitem', { name: 'Remove…' }).click();
      await expect(sheet(`Remove label-placement from ${NAME}`)).toContainText(mac ? 'It goes to the Trash there' : 'It is kept in ~/.local/share/maws/replaced there for 30 days', { timeout: 60_000 });
      await picture(page, 'files-remove');
      await sheet(`Remove label-placement from ${NAME}`).getByRole('button', { name: `Remove from ${NAME}` }).click();
      await expect(setup(page)).toContainText('label-placement was removed at', { timeout: 60_000 });
      expect(existsSync(join(claude, 'skills/label-placement'))).toBe(false);
      expect(keeps().map(([name]) => name).sort()).toEqual(['CLAUDE.md', 'label-placement', 'survey-import']);
    });

    expect(scene.b.log()).not.toContain(PLANTED);
    expect(holding(s.a.userData, [mine]), 'kept here').toEqual([]);
    expect(holding(scene.b.userData, []), 'kept there').toEqual([]);
    expect(s.a.consoleErrors()).toEqual([]);
  } catch (error) {
    console.log(`[machine-setup] ${error instanceof Error ? error.message : String(error)}\n[machine-setup] shown: ${await page.locator('body').innerText({ timeout: 2_000 }).catch(() => 'nothing')}\n[machine-setup] ${NAME}: ${scene.b.log().slice(-6_000)}`);
    await page.screenshot({ path: test.info().outputPath('failed.png') }).catch(() => undefined);
    throw error;
  } finally {
    for (const { description } of test.info().annotations) console.log(`[machine-setup] ${description}`);
    await s.stop();
  }
});

test(`connectors are added, replaced, signed in to and removed on ${NAME}, each value only by its own tick`, async () => {
  test.setTimeout(600_000);
  const opened = join(realpathSync(mkdtempSync(join(tmpdir(), 'maws-opened-'))), 'opened.log');
  // both machines are this one, so this Mac listens one port on from where Claude Code there does
  const s = await stage(false, 'rl2.machine-customize-settings', () => {}, {}, { MAWS_E2E_OPEN_LOG: opened, MAWS_E2E_CALLBACK_SHIFT: '1' });
  const { page, scene, there, claude } = s;
  const sheet = (name: string) => page.getByRole('dialog', { name });
  const row = (name: string) => part(page, 'connectors').getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) }).first();
  type Servers = Record<string, { url?: string; headers?: Record<string, string> }>;
  const config = () => JSON.parse(readFileSync(join(claude, '.claude.json'), 'utf8')) as { hasCompletedOnboarding: boolean; mcpServers: Servers };
  const change = (over: (servers: Servers) => void) => { const all = config(); over(all.mcpServers); writeFileSync(join(claude, '.claude.json'), JSON.stringify(all)); };
  const calls = () => { const path = join(there.dir, 'mcp-calls.log'); return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n') : []; };
  const pages = () => (existsSync(opened) ? readFileSync(opened, 'utf8').trim().split('\n').map((line) => line.replace('openExternal ', '')) : []);
  const from = async (name: string, act: string) => {
    await row(name).hover();
    const direct = row(name).getByRole('button', { name: `${act} ${name}` });
    if (await direct.count() > 0) return direct.click();
    await row(name).getByRole('button', { name: `More for ${name}` }).click();
    await page.getByRole('menuitem', { name: act }).click();
  };
  /** What the browser does once the person answered on the page that was opened last. */
  const comesBack = async (query: string) => {
    const page_ = new URL(pages().at(-1)!);
    const back = new URL(page_.searchParams.get('redirect_uri')!);
    const answer = await fetch(`http://127.0.0.1:${Number(back.port) + 1}${back.pathname}?${query}&state=${page_.searchParams.get('state')}`);
    return answer.status;
  };
  const signIn = async (name: string, nth: number) => {
    await from(name, 'Sign in');
    await sheet(`Sign in to ${name} on ${NAME}`).getByRole('button', { name: 'Open the page' }).click();
    await expect(setup(page)).toContainText('Its page is open in your browser', { timeout: 60_000 });
    await expect.poll(() => pages().length).toBe(nth);
  };
  try {
    await test.step('one is added with a value that is ticked by itself, and what it is given stays off every line', async () => {
      await open(page);
      await expect(row('linear')).toContainText(`not on ${NAME}`, { timeout: 60_000 });
      await from('linear', 'Add');
      const add = sheet(`Add linear to ${NAME}`);
      await expect(add).toContainText('Connector at mcp.linear.app/mcp', { timeout: 60_000 });
      await add.getByRole('checkbox', { name: 'This Mac’s X-Team' }).check();
      await picture(page, 'connector-add');
      await add.getByRole('button', { name: `Add to ${NAME}` }).click();
      await expect(setup(page)).toContainText('linear was added at', { timeout: 60_000 });
      expect(config().mcpServers.linear).toEqual({ type: 'http', url: 'https://mcp.linear.app/mcp', headers: { 'X-Team': `${PLANTED}-header-here` } });
      expect(config().hasCompletedOnboarding).toBe(true);
      expect(calls()).toEqual(['add-json linear - --scope user']);
    });

    await test.step('the whole list ticks none that can’t start or whose address may be a key', async () => {
      await setup(page).getByRole('button', { name: 'Make it like this Mac…' }).click();
      const list = sheet(`Make ${NAME} like this Mac`);
      await expect(list.getByRole('listitem').filter({ hasText: 'tiles' }).first()).toContainText(`${NAME} has no tilecut, so it can’t start there yet`, { timeout: 60_000 });
      await expect(list.getByRole('checkbox', { name: 'tiles' })).not.toBeChecked();
      await expect(list.getByRole('checkbox', { name: 'notes' })).not.toBeChecked();
      await list.getByRole('checkbox', { name: 'notes' }).check();
      await expect(list.getByRole('button', { name: `Change ${NAME}` }), 'its box alone sends nothing').toBeDisabled();
      await picture(page, 'connector-list');
      expect(await list.innerText()).not.toContain(PLANTED);
      await list.getByRole('button', { name: 'Cancel' }).click();
    });

    await test.step('one that is otherwise there is replaced, and one somebody changed meanwhile is left', async () => {
      await from('notes', 'Use this Mac’s');
      const put = sheet(`Use this Mac’s notes on ${NAME}`);
      await expect(put.getByRole('button', { name: 'Use this Mac’s' })).toBeDisabled({ timeout: 60_000 });
      await put.getByRole('checkbox', { name: 'This Mac’s Its address' }).check();
      await picture(page, 'connector-put');
      change((servers) => void (servers.notes!.url = 'https://notes.example/theirs'));
      await put.getByRole('button', { name: 'Use this Mac’s' }).click();
      await expect(part(page, 'undone')).toContainText(`Somebody changed it on ${NAME} meanwhile, so it was left`, { timeout: 60_000 });
      expect(config().mcpServers.notes).toEqual({ type: 'http', url: 'https://notes.example/theirs' });
      // The refusal is shown while the page still offers the previous list. Retry against the new look,
      // not the same stale address, which the machine must refuse again.
      await expect(setup(page)).toContainText('Looked just now', { timeout: 60_000 });
      await expect(row('notes').getByRole('button', { name: /Use this Mac/ })).toBeAttached({ timeout: 60_000 });
      await from('notes', 'Use this Mac’s');
      await put.getByRole('checkbox', { name: 'This Mac’s Its address' }).check({ timeout: 60_000 });
      await put.getByRole('button', { name: 'Use this Mac’s' }).click();
      await expect(part(page, 'yours')).toContainText('replaced. Sign in to it if it asks for that', { timeout: 60_000 });
      expect(config().mcpServers.notes).toEqual({ type: 'http', url: `https://notes.example/mcp?key=${PLANTED}-address-here` });
      expect(calls().slice(1)).toEqual(['remove notes --scope user', 'add-json notes - --scope user']);
    });

    await test.step('a sign-in whose page is agreed to while the link is cut ends there', async () => {
      await part(page, 'connectors').getByRole('button', { name: '2 the same' }).click({ timeout: 60_000 }); // it was added as it is here
      await signIn('linear', 1);
      await picture(page, 'connector-sign-in');
      scene.aHub.cut();
      await expect(setup(page)).toContainText(`${NAME} doesn’t answer now.`, { timeout: 90_000 });
      expect([await comesBack('code=agreed'), calls().at(-1)]).toEqual([200, 'login linear --no-browser']);
      scene.aHub.restore();
      await expect(setup(page)).toContainText('linear was signed in at', { timeout: 120_000 });
      expect(calls().at(-1)).toBe('came with a code');
    });

    await test.step('one that is refused on its page, and one that is stopped', async () => {
      await signIn('linear', 2);
      expect(await comesBack('error=access_denied')).toBe(200);
      await expect(part(page, 'undone')).toContainText('The page said no', { timeout: 60_000 });
      await signIn('linear', 3);
      await setup(page).getByRole('button', { name: 'Stop' }).click();
      await expect(part(page, 'undone')).toContainText('Stopped in the middle', { timeout: 60_000 });
      await expect.poll(() => comesBack('code=agreed').catch(() => 'nobody listens')).toBe('nobody listens');
    });

    await test.step('and one is removed', async () => {
      await from('linear', 'Remove');
      await sheet(`Remove linear from ${NAME}`).getByRole('button', { name: `Remove from ${NAME}` }).click();
      await expect(setup(page)).toContainText('linear was removed at', { timeout: 60_000 });
      expect(Object.keys(config().mcpServers)).toEqual(['notes']);
    });

    const kept = [...holding(s.a.userData, [join(s.a.userData, 'claude-config'), s.here.dir]), ...holding(scene.b.userData, [])];
    expect([kept, calls().join('\n').includes(PLANTED), scene.b.log().includes(PLANTED), scene.b.log().includes('state-of-this-sign-in')]).toEqual([[], false, false, false]);
    expect(s.a.consoleErrors()).toEqual([]);
  } catch (error) {
    console.log(`[machine-setup] ${error instanceof Error ? error.message : String(error)}\n[machine-setup] shown: ${await page.locator('body').innerText({ timeout: 2_000 }).catch(() => 'nothing')}\n[machine-setup] asked there: ${JSON.stringify(calls())}\n[machine-setup] opened: ${pages().length}\n[machine-setup] ${NAME}: ${scene.b.log().slice(-6_000)}`);
    await page.screenshot({ path: test.info().outputPath('failed.png') }).catch(() => undefined);
    throw error;
  } finally {
    await s.stop();
    rmSync(dirname(opened), { recursive: true, force: true });
  }
});

test('settings go by entry, including a hook’s own file and MAWS chat defaults, but not a private address', async () => {
  test.setTimeout(600_000);
  const s = await stage(false, 'rl2.machine-customize-connectors', (here, there) => { here.installed = there.installed = []; here.marketplaces = there.marketplaces; });
  const { page, scene, claude } = s;
  const mine = join(s.a.userData, 'claude-config');
  const file = join(claude, 'settings.json');
  const their = () => JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  try {
    write(mine, {
      'settings.json': {
        theme: 'light', effortLevel: 'high', mine: { secret: PLANTED }, env: { TILES_KEY: PLANTED + '-variable' },
        permissions: { defaultMode: 'auto', allow: ['Bash(git push *)'], deny: ['Edit'] },
        statusLine: { type: 'command', command: 'sh ' + join(mine, 'hooks/line.sh') },
      },
      'hooks/line.sh': 'echo line\n',
    });
    value(await invoke(page, 'settings.set', { sessions: { archiveInactiveDays: 14 }, engine: { mcpServers: [
      { name: 'places', type: 'http', url: 'https://places.example/mcp' },
      { name: 'private', type: 'http', url: 'https://places.example/mcp?k=' + PLANTED },
    ] } }));
    await open(page);
    await expect(part(page, 'settings')).toContainText('Mode of new sessions', { timeout: 60_000 });
    await setup(page).getByRole('button', { name: 'Make it like this Mac…' }).click();
    const list = page.getByRole('dialog', { name: 'Make ' + NAME + ' like this Mac' });
    await expect(list).toContainText('Auto in place of Plan', { timeout: 60_000 });
    expect(await list.innerText()).not.toContain(PLANTED);
    await expect(list.getByRole('checkbox', { name: /^Allow / })).not.toBeChecked();
    await expect(list.getByRole('checkbox', { name: /^TILES_KEY/ })).not.toBeChecked();
    await expect(list.getByRole('checkbox', { name: /^mine / })).not.toBeChecked();
    await expect(list.getByRole('checkbox', { name: /^private / })).toBeDisabled();
    for (const box of (await list.locator('input[type=checkbox]:checked').all()).reverse()) await box.uncheck();
    for (const name of [/^Theme/, /^Effort/, /^TILES_KEY/, /^Deny /, /^Status line/, /^Archive after/, /^places /]) await list.getByRole('checkbox', { name }).check();
    await picture(page, 'settings-list');
    writeFileSync(file, JSON.stringify({ ...their(), effortLevel: 'low' }));
    await list.getByRole('button', { name: 'Change ' + NAME }).click();
    await expect(setup(page)).toContainText('6 of 7 things were done', { timeout: 90_000 });
    await expect(part(page, 'undone')).toContainText('Somebody changed it');
    expect(their()).toMatchObject({ theme: 'light', effortLevel: 'low', env: { TILES_KEY: PLANTED + '-variable' },
      permissions: { defaultMode: 'plan', deny: ['Edit'] }, statusLine: { command: 'sh ' + join(claude, 'hooks/line.sh') } });
    expect(their()).not.toHaveProperty('mine');
    expect(readFileSync(join(claude, 'hooks/line.sh'), 'utf8')).toBe('echo line\n');
    expect(await scene.b.request('machineSettings.get')).toMatchObject({ settings: { sessions: { archiveInactiveDays: 14 }, engine: { mcpServers: [{ name: 'places', url: 'https://places.example/mcp' }] } } });
    const calls = readFileSync(join(s.there.dir, 'config.log'), 'utf8');
    expect(calls).toContain('/config theme=light');
    expect([calls, scene.b.log(), await setup(page).innerText(), readFileSync(join(s.a.userData, 'machine-setups.json'), 'utf8')].join('')).not.toContain(PLANTED);
    expect(holding(scene.b.userData, [])).toEqual([]);
    await picture(page, 'settings-after');
  } finally { await s.stop(); }
});

test(`a plugin is added on this Mac and ${NAME} on one press, its page says who has it, and Discover adds to ${NAME} alone`, async () => {
  test.setTimeout(600_000);
  const REPO = 'anthropics/claude-plugins-official';
  const published: NonNullable<StubState['published']> = [{ name: 'claude-plugins-official', source: 'github', repo: REPO, plugins: ['code-simplifier', 'claude-md-management'].map((name) => ({ name, version: '1.0.0', description: name })) }];
  const s = await stage(false, undefined, (here, there) => { here.published = published; there.published = published; }, {}, { MAWS_CATALOG_FIXTURES: join(__dirname, 'fixtures/catalog') });
  const { page, scene, here, there } = s;
  const has = (side: PluginCliStub, name: string) => side.state().installed.some(({ id }) => id === `${name}@claude-plugins-official`);
  const card = async (within: Locator, name: string) => {
    await within.getByRole('searchbox', { name: 'Search all sources' }).fill(name);
    const found = within.locator(`[data-catalog-grid] [data-catalog-card][data-install-name="${name}"][data-install-marketplace="claude-plugins-official"]`);
    await expect(found).toBeVisible({ timeout: 60_000 });
    return found;
  };
  const sheet = page.locator('[data-plugins-sheet]');
  const studio = sheet.getByRole('checkbox', { name: new RegExp(`^${NAME}`) });
  try {
    await test.step('the sheet says what each is asked for before the press, and each tells its own end', async () => {
      await openAppDestination(page, 'Customize');
      await chooseCustomize(page, { view: 'Discover', show: 'Plugins' });
      await (await card(customizePage(page), 'code-simplifier')).locator('[data-catalog-add]').click();
      await expect(studio).toBeEnabled({ timeout: 60_000 });
      await studio.check();
      await expect(sheet.locator('[data-on-line]')).toContainText(`github.com/${REPO}`, { timeout: 60_000 });
      await picture(page, 'on-both');
      expect([has(here, 'code-simplifier'), has(there, 'code-simplifier')], 'nothing before the press').toEqual([false, false]);
      await sheet.getByRole('button', { name: 'Add to 2 machines' }).click();
      const sent = page.locator('[data-setup-sent]');
      await expect(sent.locator(`[data-sent-to="${NAME}"]`).getByRole('button', { name: `See ${NAME}` })).toBeVisible({ timeout: 90_000 });
      await expect.poll(() => [has(here, 'code-simplifier'), has(there, 'code-simplifier')], { timeout: 60_000 }).toEqual([true, true]);
      await picture(page, 'on-both-came-of-it');
      await sent.getByRole('button', { name: 'Close' }).click();
    });

    await test.step('its page says that the other has it, and when that was seen', async () => {
      await (await card(customizePage(page), 'code-simplifier')).locator('[data-catalog-description]').click();
      await expect(page.locator(`[data-on-machine="${NAME}"]`)).toContainText('the same', { timeout: 60_000 });
      await picture(page, 'thing-elsewhere');
    });

    await test.step(`Discover for ${NAME}`, async () => {
      await open(page);
      await setup(page).getByRole('button', { name: 'Add…' }).click({ timeout: 60_000 });
      const add = page.locator('[data-add-page]').filter({ visible: true });
      await expect(add.getByRole('heading', { level: 2 })).toHaveText(`Adding to ${NAME}. Nothing here is added to this Mac.`);
      await expect((await card(add, 'code-simplifier')).locator('[data-catalog-installed]')).toHaveAttribute('aria-label', `Installed on ${NAME}`, { timeout: 60_000 });
      await (await card(add, 'claude-md-management')).locator('[data-catalog-add]').click();
      const asks = page.getByRole('dialog', { name: `Add claude-md-management to ${NAME}` });
      await expect(asks).toBeVisible({ timeout: 60_000 });
      await picture(page, 'add-there');
      await asks.getByRole('button', { name: `Add to ${NAME}` }).click();
      await expect(add).toContainText('claude-md-management was added at', { timeout: 90_000 });
      expect([has(here, 'claude-md-management'), has(there, 'claude-md-management')]).toEqual([false, true]);
      await picture(page, 'added-there');
      await page.keyboard.press('Escape');
      await expect(head(page)).toBeVisible({ timeout: 60_000 });
    });

    await test.step('one that doesn’t answer can’t be ticked, and says so', async () => {
      scene.aHub.cut();
      await expect(head(page)).toHaveText(`${NAME} doesn’t answer`, { timeout: 90_000 });
      await openAppDestination(page, 'Customize');
      await chooseCustomize(page, { view: 'Discover', show: 'Plugins' });
      await (await card(customizePage(page), 'claude-md-management')).locator('[data-catalog-add]').click();
      await expect(studio).toBeDisabled();
      await expect(sheet).toContainText('Doesn’t answer. Add it from its page later');
      await picture(page, 'on-away');
      await sheet.getByRole('button', { name: 'Cancel' }).click();
    });
    expect(s.a.consoleErrors()).toEqual([]);
  } catch (error) {
    console.log(`[machine-setup] ${error instanceof Error ? error.message : String(error)}\n[machine-setup] shown: ${await page.locator('body').innerText({ timeout: 2_000 }).catch(() => 'nothing')}\n[machine-setup] asked there: ${JSON.stringify(stubCalls(there))}\n[machine-setup] ${NAME}: ${scene.b.log().slice(-6_000)}`);
    await page.screenshot({ path: test.info().outputPath('failed.png') }).catch(() => undefined);
    throw error;
  } finally {
    await s.stop();
  }
});

test('a machine that can’t say it says so, and its page works', async () => {
  test.setTimeout(300_000);
  const s = await stage(false, 'rl2.machine-customized');
  try {
    await open(s.page);
    await expect(head(s.page)).toHaveText(`How ${NAME} is set up isn’t known here`, { timeout: 60_000 });
    await expect(setup(s.page)).toContainText('needs a newer MAWS there');
    await picture(s.page, 'older');
    await s.page.keyboard.press('Escape');
    await expect(s.page.locator('[data-machine-page]').filter({ visible: true }).getByRole('heading', { level: 2 })).toHaveText(`You can work on ${NAME}`, { timeout: 60_000 });
  } finally {
    await s.stop();
  }
});
