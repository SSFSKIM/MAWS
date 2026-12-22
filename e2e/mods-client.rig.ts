// The mod-client review's rig: the packaged app MAWS_E2E_EXECUTABLE names, on a scratch profile and a scratch Claude
// home, with the mods MODS_RIG_DIRS names loaded and the model answered by a local stand-in (MODS_RIG_API), so no turn
// reaches a model. It stays open and evaluates the JavaScript posted to 127.0.0.1:MODS_RIG_PORT with `page`, `app`,
// `maws`, `ws` and `shot(name)` in scope, until `quit` is posted.
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync, readFileSync, existsSync, cpSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { test } from '@playwright/test';
import { launchMaws } from './support/launch';
import { invoke, value } from './support/c7-replay';
import * as sidebar from './support/sidebar';
import * as shell from './support/shell';

test('the mod client rig', async () => {
  test.setTimeout(3_600_000);
  const env = process.env;
  const out = env.MODS_RIG_OUT!;
  const ws = realpathSync(env.MODS_RIG_WS!);
  mkdirSync(out, { recursive: true });
  const maws = await launchMaws({
    defaultRoute: 'machine',
    env: { MAWS_E2E_QUIET: '1', MAWS_E2E_ENGINE_BIN: env.MODS_RIG_ENGINE!, HOME: env.MODS_RIG_HOME! },
    prepare: ({ claudeConfigDir }) => {
      const config = claudeConfigDir!;
      const file = join(config, '.claude.json');
      const own = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
      writeFileSync(file, JSON.stringify({ ...own, hasCompletedOnboarding: true, projects: { ...own.projects, [ws]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }));
      writeFileSync(join(config, 'settings.json'), JSON.stringify({
        env: { CLAUDE_CODE_PLUGIN_DIRS: env.MODS_RIG_DIRS, CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '1', ANTHROPIC_BASE_URL: env.MODS_RIG_API, ANTHROPIC_API_KEY: 'sk-ant-rig', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_DEBUG_LOGS_DIR: join(out, 'engine-debug.txt'), ...JSON.parse(env.MODS_RIG_ENV ?? '{}') },
        ...JSON.parse(env.MODS_RIG_SETTINGS ?? '{}'),
      }, null, 2));
      if (env.MODS_RIG_PROJECTS) cpSync(env.MODS_RIG_PROJECTS, join(config, 'projects'), { recursive: true });
    },
  });
  const { page, app } = maws;
  const shot = async (name: string, target: { screenshot(o: object): Promise<unknown> } = page) => { await target.screenshot({ path: join(out, `${name}.png`) }); return name; };
  let done: () => void;
  const finished = new Promise<void>((resolve) => (done = resolve));
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      if (body.trim() === 'quit') { res.end('bye'); return done(); }
      try {
        // eslint-disable-next-line @typescript-eslint/no-implied-eval
        const run = new Function('page', 'app', 'maws', 'ws', 'shot', 'invoke', 'value', 'sidebar', 'shell', 'out', `return (async () => { ${body} })()`);
        const answer = await run(page, app, maws, ws, shot, invoke, value, sidebar, shell, out);
        res.end(typeof answer === 'string' ? answer : (JSON.stringify(answer, null, 1) ?? 'undefined'));
      } catch (error) {
        res.end(`ERROR ${error instanceof Error ? error.stack : String(error)}`);
      }
    });
  }).listen(Number(env.MODS_RIG_PORT ?? 48922), '127.0.0.1');
  console.log('rig ready');
  await finished;
  server.close();
  await maws.cleanup();
});
