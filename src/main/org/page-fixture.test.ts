import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { CHANNEL_FIXTURE_ENV } from './channel-fixture';
import { ORG_PAGE_FIXTURE_ENV } from './page-fixture';
import { REGISTRY_FIXTURE_ENV } from './registry-fixture';
import { SHARE_FIXTURE_ENV } from './share-fixture';

// The unit gate builds main without the harness (`pnpm build:main-preload`) before this suite: that main must carry
// none of the org e2e fixtures, which only a harness build's main may (app.ts's guard, electron.vite.config.ts's define).
const OUT = resolve(__dirname, '../../../out');
const plainMain = existsSync(join(OUT, 'main/index.js')) && !existsSync(join(OUT, 'renderer/harness.html'));
it.skipIf(!plainMain)('the org e2e fixtures are absent from a build of main without the harness', () => {
  const chunks = readdirSync(join(OUT, 'main'), { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.js'));
  const markers = [ORG_PAGE_FIXTURE_ENV, CHANNEL_FIXTURE_ENV, REGISTRY_FIXTURE_ENV, SHARE_FIXTURE_ENV];
  expect(chunks.filter((name) => markers.some((marker) => readFileSync(join(OUT, 'main', name), 'utf8').includes(marker)))).toEqual([]);
});
