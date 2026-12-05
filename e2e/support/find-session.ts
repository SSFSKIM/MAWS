// A long session with a real transcript in the product app, for the session find's and the transcript keys' product
// scenes and the owner's hands-on hold (UX wave U3b, landing 2, M11; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-
// transcript-rows-find.md, acceptance 16, 17, 22 to 24, Proof 12). The code scratch (buildCodeScratch) gives the
// repository whose file opens editable beside the chat; the session is an engine transcript file written into a scratch
// engine store (CLAUDE_CONFIG_DIR) for that repository, so the product, launched in index mode, lists it and draws its
// history from disk: turns of a prompt (some long enough to fold), a line of commentary, two calls with their results
// (the work a finished turn folds), and an answer of markdown with a heading, a table and a fence. The stub source the
// code scenes use (`withProduct`) answers a session's history with no events, so its pane draws no rows.
// Invented content only; the word `needle` stands in known answers, so a scene knows the count find must reach.
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import type { AppSessionId } from '@shared/graph/ids';
import { addressed } from './address';
import { invoke, value } from './c7-replay';
import type { Product } from './code-product';
import { buildCodeScratch, type CodeScratch } from './code-scratch';
import { launchMaws, type MawsLaunch } from './launch';
import { sidebarRow } from './sidebar';

export const FIND_SESSION_TURNS = 60;
export const NEEDLE = 'needle';
// The turns whose answer holds the needle once ("The needle sits at mark <n>."): every sixth
export const needleTurns = (turns: number): number[] => Array.from({ length: Math.floor(turns / 6) }, (_, i) => (i + 1) * 6);
// The turns whose prompt is long enough to fold at nineteen lines: every ninth
export const longPromptTurns = (turns: number): number[] => Array.from({ length: Math.floor(turns / 9) }, (_, i) => (i + 1) * 9);
export const promptOf = (n: number): string =>
  n % 9 === 0 ? Array.from({ length: 24 }, (_, k) => `Line ${k + 1} of the bench plan for turn ${n}: list the gauges and their drift.`).join('\n') : `Turn ${n}: read the gauges on the north bench and say what drifted.`;

const uuidOf = (k: number) => `00000000-0000-4000-8000-${k.toString(16).padStart(12, '0')}`;

// The engine's transcript file for one session in `cwd`: `turns` turns in one parentUuid chain.
export function findSessionLines(sessionId: string, cwd: string, turns = FIND_SESSION_TURNS): string[] {
  const lines: string[] = [];
  let parent: string | null = null;
  let k = 0;
  const start = Date.parse('2026-11-20T09:00:00.000Z');
  for (let n = 1; n <= turns; n++) {
    const at = (offset: number) => new Date(start + n * 600_000 + offset * 1000).toISOString();
    const base = { sessionId, cwd, version: '2.1.322', isSidechain: false, userType: 'external' };
    const record = (offset: number, fields: Record<string, unknown>) => {
      const uuid = uuidOf(++k);
      lines.push(JSON.stringify({ ...base, timestamp: at(offset), uuid, parentUuid: parent, ...fields }));
      parent = uuid;
    };
    const assistant = (offset: number, content: unknown[]) => record(offset, { type: 'assistant', message: { id: `msg_find_${n}_${k}`, role: 'assistant', model: 'claude-haiku-4-5', content } });
    const call = (offset: number, id: string, name: string, input: Record<string, unknown>, result: string) => {
      assistant(offset, [{ type: 'tool_use', id, name, input }]);
      record(offset + 1, { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: result }] } });
    };
    record(0, { type: 'user', message: { role: 'user', content: promptOf(n) } });
    assistant(2, [{ type: 'text', text: `Reading the bench log for turn ${n} first.` }]);
    call(3, `toolu_find_${n}_a`, 'Bash', { command: `grep -n drift logs/bench-${n}.log`, description: `Read the drift lines of bench log ${n}` }, Array.from({ length: 6 }, (_, i) => `${i + 3}: drift ${(n * 7 + i) % 11} on gauge ${i + 1}`).join('\n'));
    call(5, `toolu_find_${n}_b`, 'Read', { file_path: `${cwd}/src/app.ts` }, Array.from({ length: 8 }, (_, i) => `${i + 1}\texport const v${i + 1} = ${i + 1};`).join('\n'));
    const needle = n % 6 === 0 ? ` The ${NEEDLE} sits at mark ${n}.` : '';
    const answer = [
      `## Bench readings for turn ${n}`,
      `The north bench held steady through the morning; gauge ${(n % 4) + 1} drifted by ${n % 5} units and came back.${needle}`,
      ['| Gauge | Reading | Drift |', '| --- | --- | --- |', ...Array.from({ length: 4 }, (_, i) => `| ${i + 1} | ${100 + ((n * 13 + i * 7) % 50)} | ${(n + i) % 3} |`)].join('\n'),
      '```ts\n' + `export const reading${n} = ${n * 3};\nexport const drift${n} = ${n % 5};` + '\n```',
      `Next, turn ${n + 1} reads the south bench.`,
    ].join('\n\n');
    assistant(8, [{ type: 'text', text: answer }]);
    record(9, { type: 'system', subtype: 'turn_duration', durationMs: 9000 });
  }
  return lines;
}

export interface FindSession {
  maws: MawsLaunch;
  page: Page;
  panel: Locator;
  scratch: CodeScratch;
  ids: AppSessionId[]; // the seeded sessions' app ids, in order; the first is shown
  pane(index: 0 | 1): Locator; // the main region's pane
  product: Product; // for the code helpers (openInViewer): the scratch with the shown session's id
  show(id: AppSessionId): Promise<void>; // the session's row clicked, its composer and its first prompt drawn
}

// The product in index mode over the code scratch, with `sessions` long sessions in the repository (each its own engine
// transcript), the first one shown. `env` adds to the launch's (MAWS_E2E_FOREGROUND for a scene that needs native focus,
// MAWS_ENGINE_REPLAY for one that launches a replay). The window's console stays free of errors unless `console: false`.
export async function withFindSession(opts: { sessions?: number; turns?: number; env?: Record<string, string>; console?: boolean }, body: (s: FindSession) => Promise<void>): Promise<void> {
  const scratch = buildCodeScratch();
  const config = join(scratch.root, 'claude-config');
  const project = join(config, 'projects', scratch.dir.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(project, { recursive: true });
  const engineIds = Array.from({ length: opts.sessions ?? 1 }, () => randomUUID());
  for (const id of engineIds) writeFileSync(join(project, `${id}.jsonl`), `${findSessionLines(id, scratch.dir, opts.turns).join('\n')}\n`);
  let maws: MawsLaunch | null = null;
  try {
    maws = await launchMaws({ env: { MAWS_HARNESS: '0', CLAUDE_CONFIG_DIR: config, ...opts.env } });
    const { page } = maws;
    let ids: AppSessionId[] = [];
    await expect
      .poll(async () => {
        const { sessions } = value(await invoke(page, 'session.list', {}));
        ids = engineIds.map((engineId) => (sessions.find((s) => s.engineSessionId === engineId)?.appId ?? '') as AppSessionId);
        return ids.every((id) => id !== '');
      }, { message: 'the seeded sessions are indexed', timeout: 20_000 })
      .toBe(true);
    const pane = (index: 0 | 1) => page.locator(`[data-region="main"] [data-pane="${index}"]`);
    const show = async (id: AppSessionId) => {
      await (await sidebarRow(page, { appSessionId: id })).click();
      await page.mouse.move(700, 20); // off the sidebar, so no hover card covers rows
      const composer = page.locator(`[data-region="main"] [data-composer="${await addressed(page, id)}"]`);
      await expect(composer).toBeVisible();
      await expect(page.locator('[data-region="main"] [data-kind="user"]').first(), 'the session draws its history').toBeVisible({ timeout: 20_000 });
    };
    await show(ids[0]);
    const panel = page.locator('[data-region="panel"]');
    const product: Product = { maws, page, panel, scratch: { ...scratch, appSessionId: ids[0] } };
    await body({ maws, page, panel, scratch, ids, pane, product, show });
    if (opts.console !== false) expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
  } finally {
    await maws?.cleanup();
    scratch.cleanup();
  }
}
