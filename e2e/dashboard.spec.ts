// The dashboard editor in the product app (P3-E2 M3 of docs/doperpowers/plans/2026-10-16-p3-e2-dashboard.md, "Proof";
// `pnpm e2e:dashboard`, the product build, MAWS_HARNESS=0). A dashboard opens through L's registry in an `artifact` main
// tab and in the panel's Artifacts tool as two replicas of one host doc; its chart and table blocks draw E's renderer
// over real data (M1's vendored World Bank and penguin tables, Korean labels included) with their source labels; the
// narrow panel scrolls a figure rather than shrinking its text; the real editor's hover reaches a scatter's last point
// and a hatched bar's own value; eight series draw as named small multiples on one scale, a filter to the first and last
// keeping their names, hover reaching the last panel with its tip shown whole in the frame's visible box (a long, wrapping
// tip too, at a scrolled right-edge point near the frame's bottom); the keyboard opens and closes the source sheet from a
// label; the sheet copies its rows, downloads the snapshot's own bytes through main's save, and stays on the snapshot it
// opened on while the dataset is replaced, both views redrawing. Then the gap caret under a final chart, which needs a
// layout and a real input method. The agent's path (artifact_create, artifact_dataset and its refusals) is
// src/engine-host/tool-server/datasets.test.ts's, the drawn states chart-view.dom.test.ts's, and the owner and the agent
// over one dashboard dashboard-history.spec.ts's.
//
// The first case's data is bound as `artifact_dataset` binds it (an uploaded asset and its descriptor in the doc's
// `datasets` root), written here through the human's upload and the host's MAWS_E2E test writer. Evidence shots go to
// test-results/dashboard-proof/.
import { openArtifactReplicaInPanel } from './support/shell';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';
import { GDP_CSV, PENGUINS_CSV } from '../src/artifacts/dashboard/fixtures/datasets';
import { DatasetError, parseDataset } from '../src/artifacts/dashboard/parse';
import { imeStep } from './support/document-scale'; // U10a: the gap caret's composition, as e2e/document-provisional.spec.ts drives it
import { keystrokes } from './support/hangul';
import { launchMaws, type MawsLaunch } from './support/launch';
import { sidebarRow } from './support/sidebar';
import { durable, openInMain, revisionOf, startApp, type DashboardApp } from './support/dashboards';

type Result<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };
async function ok<T>(page: Page, name: string, input?: unknown): Promise<T> {
  const result = (await page.evaluate(([n, i]) => (window as unknown as { maws: { invoke(name: string, input: unknown): Promise<unknown> } }).maws.invoke(n as string, i), [name, input] as const)) as Result<T>;
  if (!result.ok) throw new Error(`${name} failed: ${result.error.code} ${result.error.message}`);
  return result.value;
}
const hostState = (page: Page) => ok<{ state: string }>(page, 'engine.hostState');

const PROOF = 'test-results/dashboard-proof';
const SESSIONS = 'stub:test/fixtures/panel/harness-sessions.json';
let launch: MawsLaunch | null = null;
let userData: string | null = null;
let saved: string | null = null;
test.afterEach(async () => {
  await launch?.cleanup();
  launch = null;
  for (const dir of [userData, saved]) if (dir) rmSync(dir, { recursive: true, force: true });
  userData = saved = null;
});

async function start(): Promise<Page> {
  mkdirSync('/tmp/maws-harness/a', { recursive: true }); // session A's directory in the scenario
  mkdirSync(PROOF, { recursive: true });
  userData = mkdtempSync('/tmp/maws-e2e-dashboard-');
  saved = mkdtempSync('/tmp/maws-e2e-dashboard-saved-');
  launch = await launchMaws({ userData, env: { MAWS_HARNESS: '0', MAWS_SESSION_SOURCE: SESSIONS, MAWS_E2E_SAVE_PATH: saved } });
  const { page } = launch;
  await expect.poll(async () => (await hostState(page)).state, { timeout: 20_000, message: 'the engine host is ready' }).toBe('ready');
  return page;
}

/** Binds `csv` as dataset `id`: the bytes uploaded as the dashboard's asset, the descriptor written as artifact_dataset writes it. */
let writes = 0;
async function bind(page: Page, artifactId: string, id: string, title: string, name: string, csv: string): Promise<string> {
  const bytes = new TextEncoder().encode(csv);
  const parsed = parseDataset(bytes, 'csv');
  if (parsed instanceof DatasetError) throw new Error(parsed.reason);
  const { ref } = (await page.evaluate(
    ([a, n, b]) => (window as unknown as { maws: { invoke(name: string, input: unknown): Promise<{ ok: boolean; value: { ref: string } }> } }).maws.invoke('artifacts.uploadAsset', { artifactId: a, name: n, mime: 'text/csv', bytes: new Uint8Array(b as number[]) }).then((r) => r.value),
    [artifactId, name, [...bytes]] as const,
  )) as { ref: string };
  const at = Date.now();
  const descriptor = {
    title,
    source: { kind: 'file', ref, name, format: 'csv', sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length },
    columns: parsed.columns,
    rows: parsed.rows.length,
    updated: { at, by: { kind: 'human' } },
    state: { status: 'ok', at },
  };
  await ok(page, 'artifacts.testWrite', { artifactId, opId: `dashboard-bind-${++writes}`, ops: [{ op: 'setAttr', root: 'datasets', key: id, value: descriptor }] });
  return ref;
}

const chart = (source: string, spec: Record<string, unknown>) => ({ type: 'chart', attrs: { source, spec } });
const VIEWS = [
  chart('gdp', { view: 'bar', x: 'country_ko', y: 'growth_pct', filter: [{ column: 'year', op: 'eq', value: 2024 }], sort: { by: 'growth_pct', dir: 'desc' }, title: '2024년 실질 GDP 성장률 (%)' }),
  chart('gdp', { view: 'table', columns: ['country_ko', 'year', 'growth_pct'], filter: [{ column: 'year', op: 'eq', value: 2020 }], sort: { by: 'growth_pct', dir: 'asc' }, title: '2020년 성장률, 낮은 순' }),
  chart('penguins', { view: 'scatter', x: 'flipper_length_mm', y: 'body_mass_g', series: 'species_ko', title: '펭귄 344마리의 날개 길이와 체중' }),
  chart('penguins', { view: 'bar', x: 'island_ko', series: 'species_ko', agg: 'count', title: '섬별 종의 관측 수' }),
  // eight countries, past the six forms: labelled small multiples (parent Decision Log 27); then its first and last alone
  chart('gdp', { view: 'line', x: 'year', y: 'growth_pct', series: 'country_ko', format: { year: 'text' }, title: '8개국 GDP 성장률, 2019–2024 (%)' }),
  chart('gdp', { view: 'line', x: 'year', y: 'growth_pct', series: 'country_ko', filter: [{ column: 'iso3', op: 'in', value: ['CAN', 'USA'] }], format: { year: 'text' }, title: '캐나다와 미국' }),
  // eight long-named series: the last panel's last point at the figure's right edge, its tip long enough to wrap
  chart('sites', { view: 'line', x: 'x', y: 'level', series: 'site', title: '마라도 관측소 여덟 곳' }),
];
const COUNTRIES = ['캐나다', '독일', '프랑스', '영국', '이탈리아', '일본', '대한민국', '미국']; // the snapshot's order
// A synthetic fixture for tip geometry only (no observations): eight long Korean series names, three falling points each,
// the last series' last point the lowest of all, so its tip has the frame's bottom just below it.
const SITE = (i: number) => `제주특별자치도 서귀포시 대정읍 마라도 등대 앞 선착장 관측소 ${i}`;
const SITES_CSV = `x,level,site\n${Array.from({ length: 24 }, (_, k) => `${k % 3},${3 * (8 - Math.floor(k / 3)) - (k % 3)},${SITE(Math.floor(k / 3) + 1)}`).join('\n')}\n`;

/**
 * Hovers the figure's last drawable point with the real pointer and proves its tip readable (E2's Decision Log 21), not
 * only present: the frame scrolled to the point (a figure wider than its column scrolls in its frame), the point under
 * the pointer, the tip shown with the point's exact value, its rendered box whole inside the frame's visible box and the
 * window. The frame's pointer events and the tip's changes are recorded, so a tip that does not show says what hid it.
 */
async function hoverLastPoint(page: Page, figure: Locator) {
  const frame = figure.locator('.dash-figure');
  await figure.locator('svg').evaluate((svg) => svg.scrollIntoView({ block: 'center', inline: 'nearest' }));
  const last = await frame.evaluate((el) => {
    const log: string[] = [];
    (el as HTMLElement & { hoverLog?: string[] }).hoverLog = log;
    for (const type of ['pointerover', 'pointerenter', 'pointermove', 'pointerout', 'pointerleave'])
      el.addEventListener(type, (event) => log.push(`${type} ${(event.target as Element).tagName} ${Math.round((event as PointerEvent).clientX)},${Math.round((event as PointerEvent).clientY)}`), true);
    el.ownerDocument.addEventListener('pointerout', (event) => (event as PointerEvent).relatedTarget === null && log.push('pointer left the window'));
    // the pointer reported anywhere else in the window (the OS cursor resyncing hover, for one)
    for (const type of ['pointermove', 'pointerover'])
      el.ownerDocument.addEventListener(type, (event) => !el.contains(event.target as Node) && log.push(`${type} elsewhere ${(event.target as Element).tagName} ${Math.round((event as PointerEvent).clientX)},${Math.round((event as PointerEvent).clientY)}`), true);
    el.ownerDocument.defaultView!.addEventListener('blur', () => log.push('window blur'));
    el.ownerDocument.defaultView!.addEventListener('focus', () => log.push('window focus'));
    el.ownerDocument.addEventListener('visibilitychange', () => log.push(`visibility ${el.ownerDocument.visibilityState}`));
    const tip = el.querySelector<HTMLElement>('.dash-tip')!;
    // an SVG added to or removed from the frame is a redrawn figure; the tip's own text changes are not
    const svgs = (nodes: NodeList) => Array.from(nodes).some((n) => n.nodeName.toLowerCase() === 'svg');
    new MutationObserver((records) =>
      records.forEach((r) => {
        if (r.type === 'attributes') log.push(`tip ${tip.hidden ? 'hidden' : 'shown'}`);
        else if (r.target === el && (svgs(r.addedNodes) || svgs(r.removedNodes))) log.push('figure redrawn');
      }),
    ).observe(el, { childList: true, attributes: true, attributeFilter: ['hidden'], subtree: true });
    const svg = el.querySelector('svg')!;
    const layer = svg.querySelector('[data-hover="nearest"]')!;
    const [x, y] = layer.getAttribute('data-xy')!.split(' ').at(-1)!.split(',').map(Number);
    const scale = svg.getBoundingClientRect().width / Number(svg.getAttribute('width'));
    // a column narrower than the figure's 480 px minimum scrolls it (run 38940311997): scrolled to the point, as the owner would
    el.scrollLeft = Math.max(0, x * scale - el.clientWidth + 16);
    const box = svg.getBoundingClientRect();
    const at = { x: box.left + x * scale, y: box.top + y * scale };
    const hit = document.elementFromPoint(at.x, at.y);
    const seen = { ...at, figure: [box.left, box.top, box.width, box.height].map(Math.round), frame: [el.clientWidth, el.scrollLeft], viewport: [innerWidth, innerHeight], hit: hit ? `${hit.tagName}.${hit.getAttribute('class') ?? ''}` : null };
    return { ...at, scrollLeft: el.scrollLeft, inFigure: hit !== null && svg.contains(hit), seen: JSON.stringify(seen), tip: layer.getAttribute('data-tips')!.split('\n').at(-1)! };
  });
  expect(last.inFigure, `the last point is on screen, under the figure: ${last.seen}`).toBe(true);
  await page.mouse.move(last.x, last.y);
  const tip = figure.locator('.dash-tip');
  const events = () => frame.evaluate((el) => ((el as HTMLElement & { hoverLog?: string[] }).hoverLog ?? []).join(' | '));
  await expect(tip).toHaveText(last.tip);
  const visible = await tip.waitFor({ state: 'visible', timeout: 3_000 }).then(
    () => true,
    () => false,
  );
  expect(visible, `the tip is shown: ${await events()}`).toBe(true);
  // the tip's rendered box whole inside the frame's visible box (the frame scrolls and clips its figure) and the window
  const shown = await frame.evaluate((el, point) => {
    const box = el.getBoundingClientRect();
    const tipEl = el.querySelector<HTMLElement>('.dash-tip')!;
    const at = tipEl.getBoundingClientRect();
    const visible = {
      left: Math.max(box.left + el.clientLeft, 0),
      top: Math.max(box.top + el.clientTop, 0),
      right: Math.min(box.left + el.clientLeft + el.clientWidth, innerWidth),
      bottom: Math.min(box.top + el.clientTop + el.clientHeight, innerHeight),
    };
    const rendered = { left: at.left, top: at.top, right: at.right, bottom: at.bottom };
    const inside = at.width > 0 && at.height > 0 && rendered.left >= visible.left - 0.5 && rendered.right <= visible.right + 0.5 && rendered.top >= visible.top - 0.5 && rendered.bottom <= visible.bottom + 0.5;
    const style = getComputedStyle(tipEl);
    const lineHeight = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.2;
    return {
      inside,
      seen: JSON.stringify({ rendered, visible }),
      tipHeight: at.height,
      lines: Math.round((at.height - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom)) / lineHeight),
      roomBelow: visible.bottom - point.y,
    };
  }, last);
  expect(shown.inside, `the tip is whole inside the frame's visible box: ${shown.seen}`).toBe(true);
  return { tip: last.tip, scrollLeft: last.scrollLeft, tipHeight: shown.tipHeight, lines: shown.lines, roomBelow: shown.roomBelow };
}

/** The owner's editor in `scope` inserts the blocks after its last one (the editor's own write, through its replica). */
async function insertBlocks(scope: Locator, blocks: unknown[]): Promise<void> {
  await scope.locator('.ds-doc .ProseMirror').first().evaluate((el, content) => {
    const editor = (el as HTMLElement & { editor: { state: { doc: { content: { size: number } } }; commands: { insertContentAt(at: number, content: unknown): boolean } } }).editor;
    editor.commands.insertContentAt(editor.state.doc.content.size, content);
  }, blocks);
}

const figures = (scope: Locator) => scope.locator('.ds-doc figure.dash-view');
const tipsOf = (figure: Locator) => figure.locator('svg [data-tip]').evaluateAll((els) => els.map((el) => el.getAttribute('data-tip')));

test('a dashboard draws its views in the main tab and the panel, hovers every point, and opens its source sheet by keyboard; the sheet copies, downloads and keeps its snapshot across a replacement', async () => {
  test.setTimeout(180_000);
  const page = await start();
  const panel = page.locator('[data-region="panel"]');
  await (await sidebarRow(page, 'Harness A')).click();

  const title = '성장률 대시보드';
  const { artifact } = await ok<{ artifact: { id: string } }>(page, 'artifacts.create', { kind: 'dashboard', title });
  const id = artifact.id;
  await page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click();
  await page.locator('[data-library]').getByRole('article', { name: title, exact: true }).click({ timeout: 15_000 });
  const main = page.locator(`[data-artifact-tab="${id}"]`);
  await expect(main.locator('.ds-doc .ProseMirror')).toBeVisible({ timeout: 15_000 });

  const gdpRef = await bind(page, id, 'gdp', '세계은행 GDP 성장률', 'gdp-growth.csv', GDP_CSV);
  await bind(page, id, 'penguins', 'Palmer penguins', 'penguins.csv', PENGUINS_CSV);
  await bind(page, id, 'sites', '마라도 관측소 (합성)', 'sites.csv', SITES_CSV);
  await insertBlocks(main, [{ type: 'paragraph', content: [{ type: 'text', text: '2020년의 급락 이후 대부분의 경제가 회복했다.' }] }, ...VIEWS]);

  await test.step('the main tab draws every view with its caption and source label', async () => {
    await expect(figures(main)).toHaveCount(VIEWS.length);
    for (const figure of await figures(main).all()) await expect(figure.locator('.dash-figure > svg, .dash-figure > table')).toBeVisible({ timeout: 15_000 });
    const bar = figures(main).nth(0);
    await expect(bar.locator('.dash-caption')).toHaveText('2024년 실질 GDP 성장률 (%)');
    expect((await tipsOf(bar))[0]).toBe('미국 · growth_pct: 2.79');
    await expect(bar.locator('button.dash-source-label')).toHaveText(/^세계은행 GDP 성장률 · from gdp-growth\.csv · updated \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC by You$/);
    // the table view is the document's own table, its text selectable: the first 25 rows of the view, noted
    const table = figures(main).nth(1).locator('.dash-figure > table.dash-table');
    await expect(table).toContainText('대한민국');
    await expect(table.locator('tbody tr')).toHaveCount(8);
    expect(await figures(main).nth(1).locator('.dash-figure svg').count()).toBe(0);
    // M1's geometry grade on the real faces: every text's glyph box inside its figure, Korean included
    const outside = await main.locator('.dash-figure svg').evaluateAll((svgs) =>
      svgs.flatMap((svg) => {
        const width = Number(svg.getAttribute('width'));
        const height = Number(svg.getAttribute('height'));
        return Array.from(svg.querySelectorAll('text')).flatMap((text) => {
          const box = (text as SVGTextElement).getBBox();
          return box.x < -0.5 || box.y < -0.5 || box.x + box.width > width + 0.5 || box.y + box.height > height + 0.5 ? [text.textContent] : [];
        });
      }),
    );
    expect(outside, 'no text outside its figure').toEqual([]);
    await main.screenshot({ path: `${PROOF}/main-tab.png` });
    expect(launch!.consoleErrors(), 'the console stays free of errors').toEqual([]);
  });

  let record: Locator | null = null;
  await test.step('the panel, a second replica, draws the same views; a narrow column scrolls a figure rather than shrinking it', async () => {
    await openArtifactReplicaInPanel(page, id);
    const shown = panel.locator(`[data-artifact-record="${id}"]`);
    record = shown;
    await expect(figures(shown)).toHaveCount(VIEWS.length, { timeout: 15_000 });
    await expect(figures(shown).nth(0).locator('svg')).toBeVisible({ timeout: 15_000 });
    expect(await tipsOf(figures(shown).nth(0))).toEqual(await tipsOf(figures(main).nth(0)));
    const frame = figures(shown).nth(0).locator('.dash-figure');
    const sizes = await frame.evaluate((el) => ({ client: el.clientWidth, scroll: el.scrollWidth, svg: el.querySelector('svg')!.getBoundingClientRect().width }));
    expect(sizes.svg, 'the figure keeps its legible size').toBeGreaterThanOrEqual(480);
    if (sizes.client < 480) expect(sizes.scroll, 'the narrow column scrolls the figure').toBeGreaterThan(sizes.client);
    await panel.screenshot({ path: `${PROOF}/panel-narrow.png` });
  });

  await test.step('the real editor\'s hover reaches the scatter\'s last point and a hatched bar\'s own value', async () => {
    const scatter = figures(main).nth(2);
    await scatter.scrollIntoViewIfNeeded();
    const last = await scatter.locator('svg').evaluate((svg) => {
      const layer = svg.querySelector('[data-hover="nearest"]')!;
      const [x, y] = layer.getAttribute('data-xy')!.split(' ').at(-1)!.split(',').map(Number);
      const box = svg.getBoundingClientRect();
      const scale = box.width / Number(svg.getAttribute('width'));
      return { x: box.left + x * scale, y: box.top + y * scale, tip: layer.getAttribute('data-tips')!.split('\n').at(-1)! };
    });
    await page.mouse.move(last.x, last.y);
    await expect(scatter.locator('.dash-tip')).toHaveText(last.tip);
    const counts = figures(main).nth(3);
    const hatch = counts.locator('svg path[data-tip] + path[pointer-events="none"]').first();
    // The figure keeps its 480px legibility floor: a narrow main column must scroll to the same hatched bar.
    await hatch.scrollIntoViewIfNeeded();
    const hatched = await hatch.evaluate((hatch) => {
      const box = hatch.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      const hit = hatch.ownerDocument.elementFromPoint(x, y)?.closest('[data-tip]');
      return { x, y, tip: hatch.previousElementSibling!.getAttribute('data-tip')!, hitTip: hit?.getAttribute('data-tip') ?? null };
    });
    expect(hatched.hitTip, 'the visible hatching lets the real pointer reach its bar underneath').toBe(hatched.tip);
    await page.mouse.move(hatched.x, hatched.y);
    await expect(counts.locator('.dash-tip')).toHaveText(hatched.tip);
    await counts.screenshot({ path: `${PROOF}/hatched-hover.png` });
  });

  await test.step('eight series draw as eight named panels on one scale; the first and the last alone stay two named panels; hover reaches the last panel', async () => {
    const panelsOf = (figure: Locator) => figure.locator('svg g[role="group"]').evaluateAll((gs) => gs.map((g) => g.getAttribute('aria-label')));
    const eight = figures(main).nth(4);
    await eight.scrollIntoViewIfNeeded();
    expect(await panelsOf(eight)).toEqual(COUNTRIES);
    expect(await panelsOf(figures(main).nth(5))).toEqual(['캐나다', '미국']);
    await expect.poll(() => panelsOf(figures(record!).nth(4)), { timeout: 15_000, message: 'the panel\'s replica draws the same panels' }).toEqual(COUNTRIES);
    // on the real faces: each panel's name inside its own plot's width, every panel's grid the same heights in its row
    const geometry = await eight.locator('svg').evaluate((svg) =>
      Array.from(svg.querySelectorAll('g[role="group"]')).map((g) => {
        const rules = Array.from(g.querySelectorAll('path')).filter((p) => /^M[\d.]+,[\d.]+H[\d.]+$/.test(p.getAttribute('d') ?? ''));
        const plot = rules[0].getBBox();
        const name = (g.querySelector('text') as SVGTextElement).getBBox();
        const top = Math.min(...rules.map((r) => r.getBBox().y));
        return { inside: name.x >= plot.x - 0.5 && name.x + name.width <= plot.x + plot.width + 0.5, rules: rules.map((r) => Math.round(r.getBBox().y - top)) };
      }),
    );
    expect(geometry.map((p) => p.inside), 'every name inside its panel').toEqual(COUNTRIES.map(() => true));
    for (const p of geometry) expect(p.rules).toEqual(geometry[0].rules);
    await eight.locator('svg').evaluate((svg) => svg.scrollIntoView({ block: 'center', inline: 'nearest' }));
    await eight.screenshot({ path: `${PROOF}/small-multiples.png` });
    const hovered = await hoverLastPoint(page, eight);
    expect(hovered.tip).toMatch(/^2024 · 미국 · growth_pct: /);
    await figures(main).nth(5).screenshot({ path: `${PROOF}/small-multiples-pair.png` });
  });

  await test.step('a long name\'s tip wraps and stays whole at a scrolled right-edge point near the frame\'s bottom', async () => {
    const sites = figures(main).nth(6);
    const divider = panel.getByRole('separator', { name: 'Resize right panel', exact: true });
    const defaultWidth = await divider.getAttribute('aria-valuenow');
    // This case deliberately needs a narrow main column, independent of the resting surface's default (360 px for the
    // Artifacts tool, a narrow one).
    await divider.press('End');
    try {
      await expect.poll(() => sites.locator('.dash-figure').evaluate((frame) => frame.scrollWidth - frame.clientWidth), { message: 'the real divider leaves the figure horizontally scrollable' }).toBeGreaterThan(0);
      const hovered = await hoverLastPoint(page, sites);
      expect(hovered.tip).toBe(`2 · ${SITE(8)} · level: 1`);
      expect(hovered.scrollLeft, 'the frame is scrolled to the point').toBeGreaterThan(0);
      expect(hovered.lines, 'the tip wraps').toBeGreaterThanOrEqual(2);
      expect(hovered.roomBelow, 'too little room below the point: the tip must turn above it').toBeLessThan(hovered.tipHeight + 12);
    } finally {
      await divider.press('Enter'); // the scene started at the automatic width, which Enter restores (UX wave U8b); for the sheet steps
      await expect(divider).toHaveAttribute('aria-valuenow', defaultWidth!);
    }
  });

  await test.step('the keyboard opens the source sheet from a label, on the view\'s own rows, and closes it, the focus returning', async () => {
    const label = figures(main).nth(0).locator('button.dash-source-label');
    await label.focus();
    await page.keyboard.press('Enter');
    const sheet = main.page().getByRole('dialog', { name: 'Source of 세계은행 GDP 성장률' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'This view (8)' })).toHaveAttribute('aria-pressed', 'true'); // the word cut (G612)
    await expect(sheet.getByRole('table', { name: 'Rows' })).toHaveAttribute('aria-rowcount', '9'); // 2024, sorted as the view
    await expect(sheet.getByRole('row').nth(1)).toContainText('미국');
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    expect(await label.evaluate((el) => el === document.activeElement)).toBe(true);
  });

  await test.step('the sheet sorts and copies its rows, downloads the snapshot\'s own bytes, and keeps its snapshot across a replacement', async () => {
    await figures(main).nth(0).locator('button.dash-source-label').click();
    const sheet = page.getByRole('dialog', { name: 'Source of 세계은행 GDP 성장률' });
    await sheet.getByRole('button', { name: 'All rows (48)' }).click(); // the word cut (G612)
    await expect(sheet.getByRole('table', { name: 'Rows' })).toHaveAttribute('aria-rowcount', '49');
    await sheet.getByRole('button', { name: 'Sort by growth_pct' }).click();
    await sheet.getByRole('button', { name: 'Sort by growth_pct' }).click(); // descending
    await sheet.getByRole('button', { name: 'Copy rows' }).click();
    await expect.poll(() => launch!.app.evaluate(({ clipboard }) => clipboard.readText())).toMatch(/^country\tcountry_ko\tiso3\tyear\tgrowth_pct\n/);
    const text = await launch!.app.evaluate(({ clipboard }) => clipboard.readText());
    expect(text.split('\n')).toHaveLength(50); // the header, 48 rows, the final newline
    await sheet.getByRole('button', { name: 'Download gdp-growth.csv' }).click();
    await expect(sheet.getByRole('status')).toHaveText('Saved to gdp-growth.csv');
    expect(readdirSync(saved!)).toEqual(['gdp-growth.csv']);
    expect(readFileSync(join(saved!, 'gdp-growth.csv'), 'utf8')).toBe(GDP_CSV);
    await page.screenshot({ path: `${PROOF}/source-sheet.png` });

    // the dataset replaced by its 2024 rows alone (a real subset): both replicas' views redraw, the open sheet stays
    const header = GDP_CSV.split('\n')[0];
    const only2024 = `${[header, ...GDP_CSV.split('\n').filter((line) => /,2024,[^,]*$/.test(line))].join('\n')}\n`; // "Korea, Rep." is quoted with its comma
    const replacedRef = await bind(page, id, 'gdp', '세계은행 GDP 성장률', 'gdp-growth.csv', only2024);
    expect(replacedRef).not.toBe(gdpRef);
    await expect(figures(main).nth(1).locator('table caption')).toHaveText('no rows to draw', { timeout: 15_000 }); // the 2020 table, now empty
    await expect(figures(record!).nth(1).locator('table caption')).toHaveText('no rows to draw', { timeout: 15_000 });
    await expect(sheet.getByRole('table', { name: 'Rows' })).toHaveAttribute('aria-rowcount', '49');
    await sheet.getByRole('button', { name: 'Close' }).click();
    await figures(main).nth(0).locator('button.dash-source-label').click();
    await page.getByRole('dialog').getByRole('button', { name: 'All rows (8)' }).click();
    await expect(page.getByRole('dialog').getByRole('table', { name: 'Rows' })).toHaveAttribute('aria-rowcount', '9');
    await page.keyboard.press('Escape');
  });

  expect(launch!.consoleErrors(), 'the console stays free of errors').toEqual([]);
});

// ---- the agent's board, through the real tools (the host's acceptance seam) ------------------------------------------

const AGENT_CSV = 'region,total\n서울,120\n부산,98\n제주,40\n';
const AGENT_TIPS = ['서울 · total: 120', '부산 · total: 98', '제주 · total: 40'];
const chartFence = (dataset: string, spec: Record<string, unknown>, block: string) => [`:::chart {spec-json='${JSON.stringify(spec)}'}`, dataset, ':::', `^${block}`, ''];
type Created = { artifactId: string; revision: number };
type Bound = { revision: number };

let agentApp: DashboardApp | null = null;
test.afterEach(async () => {
  await agentApp?.close();
  agentApp = null;
});

// ---- U10a (docs/doperpowers/plans/2026-11-12-ux-wave-U10a-unmade-writes.md, decision 16): the gap caret --------------------
// The place to type after a block that holds no text, now that no paragraph is written under a final chart at the open:
// ProseMirror's gap cursor, set by a click in the room under the block or an arrow key from it, in a transaction that
// writes nothing. What the owner types or composes there makes a paragraph at that place, the chart kept. On boards the
// agent wrote and the owner has not changed. The arrow keys, a chart alone, a second click and the writes themselves are
// gap-caret.dom.test.tsx's and document-repairs-store.dom.test.tsx's; here, the click's place and a real input method.

const LIVE = '.ds-doc .ProseMirror[data-editor="live"]';
const salesChart = (title: string, block: string) => chartFence('sales', { view: 'bar', x: 'region', y: 'total', title }, block);

interface Board {
  id: string;
  revision: number; // the agent's last write
  tab: Locator;
  editor: Locator;
}
/** A board the agent writes from `content`, with `sales` bound by the agent too, opened in a main tab, every chart drawn. */
async function agentBoard(app: DashboardApp, title: string, content: string): Promise<Board> {
  const { artifactId: id, revision } = await app.agent.ok<Created>('A', 'artifact_create', { kind: 'dashboard', title, content });
  const bound = await app.agent.ok<Bound>('A', 'artifact_dataset', { artifact: id, baseRevision: revision, id: 'sales', title: 'Sales', path: await app.agent.write('A', 'sales.csv', AGENT_CSV) });
  const tab = await openInMain(app.page, id);
  const charts = (content.match(/^:::chart/gm) ?? []).length;
  await expect(figures(tab)).toHaveCount(charts, { timeout: 15_000 });
  for (let k = 0; k < charts; k++) await expect.poll(() => tipsOf(figures(tab).nth(k)), { timeout: 15_000 }).toEqual(AGENT_TIPS);
  expect(await revisionOf(app.page, id), 'the open wrote nothing').toBe(bound.revision);
  return { id, revision: bound.revision, tab, editor: tab.locator(LIVE) };
}

/** The editor's top-level blocks as its state holds them, `type:text`. */
const blocksIn = (editor: Locator): Promise<string[]> =>
  editor.evaluate((el) => {
    const blocks: string[] = [];
    type Top = { type: { name: string }; textContent: string };
    (el as HTMLElement & { editor: { state: { doc: { forEach(fn: (node: Top) => void): void } } } }).editor.state.doc.forEach((node) => blocks.push(`${node.type.name}:${node.textContent}`));
    return blocks;
  });

/**
 * The editor's caret: its selection's kind (`text`, `node`, `gapcursor`), how many top-level blocks stand before it, and
 * whether the gap caret's bar is drawn (shown, the editor having the keyboard) below the block before it.
 */
const caretOf = (editor: Locator) =>
  editor.evaluate((el) => {
    type State = { selection: { head: number; toJSON(): { type: string } }; doc: { resolve(pos: number): { index(depth: number): number } } };
    const { state } = (el as HTMLElement & { editor: { state: State } }).editor;
    const bar = el.querySelector<HTMLElement>(':scope > .ProseMirror-gapcursor');
    const above = bar?.previousElementSibling;
    const drawn = !!bar && !!above && getComputedStyle(bar).display !== 'none' && bar.getBoundingClientRect().top >= above.getBoundingClientRect().bottom - 1;
    return { kind: state.selection.toJSON().type, before: state.doc.resolve(state.selection.head).index(0), drawn };
  });
const gapAfter = (before: number) => ({ kind: 'gapcursor', before, drawn: true });

/** The revision stays the board's for a while: a write the editor made would have landed inside it. */
async function holds(page: Page, board: Board, message: string): Promise<void> {
  const until = Date.now() + 1_500;
  while (Date.now() < until) {
    expect(await revisionOf(page, board.id), message).toBe(board.revision);
    await page.waitForTimeout(250);
  }
}

/** The owner's click in the room under the editor's last block (the live page's line of padding), on the editor itself. */
async function clickUnderLast(page: Page, editor: Locator): Promise<void> {
  await editor.evaluate((el) => el.scrollIntoView({ block: 'end' }));
  const at = await editor.evaluate((el) => {
    const root = el.getBoundingClientRect();
    const last = Array.from(el.children).filter((child) => !child.classList.contains('ProseMirror-gapcursor')).at(-1)!;
    const point = { x: root.left + Math.min(80, root.width / 4), y: (last.getBoundingClientRect().bottom + root.bottom) / 2 };
    return { ...point, hit: el.ownerDocument.elementFromPoint(point.x, point.y) === el };
  });
  expect(at.hit, 'the point under the last block is the editor’s own room').toBe(true);
  await page.mouse.click(at.x, at.y);
}

/** The owner composes `syllable` through the debugger's input-method calls (as e2e/document-provisional.spec.ts does), then ends it. */
async function compose(page: Page, syllable: string): Promise<void> {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const steps = keystrokes(syllable);
  try {
    for (const step of steps.filter((s) => s.kind !== 'commit')) await imeStep(cdp, step, steps);
    await cdp.send('Input.insertText', { text: syllable });
  } finally {
    await cdp.detach();
  }
}

/** The owner types `word` at the caret: its first key makes the paragraph, one revision of the owner's; then the rest. */
async function typeWord(page: Page, board: Board, word: string): Promise<void> {
  await page.keyboard.type(word[0]!);
  await durable(board.tab);
  expect(await revisionOf(page, board.id), 'the first key and the paragraph it makes are one revision').toBe(board.revision + 1);
  await page.keyboard.type(word.slice(1));
  await durable(board.tab);
}

const INTRO = 'Revenue by region this quarter. ^p1';

test('the gap caret: a paragraph, then a chart: a click under the chart shows the caret and writes nothing; a word typed there or a syllable composed there lands in a paragraph after the chart, kept', async () => {
  test.setTimeout(150_000);
  agentApp = await startApp(PROOF);
  const { page, launch } = agentApp;
  const board = await agentBoard(agentApp, 'Gap after a chart', [INTRO, '', ...salesChart('Sales by region', 'c1')].join('\n'));
  expect(await blocksIn(board.editor)).toEqual(['paragraph:Revenue by region this quarter.', 'chart:']);

  await test.step('a click under the chart: the gap caret is drawn there, nothing written', async () => {
    await clickUnderLast(page, board.editor);
    await expect.poll(() => caretOf(board.editor)).toEqual(gapAfter(2));
    await holds(page, board, 'the click wrote nothing');
  });
  await test.step('a word typed at the caret: the chart still drawn, the word in a paragraph after it', async () => {
    await typeWord(page, board, 'Notes');
    expect(await blocksIn(board.editor)).toEqual(['paragraph:Revenue by region this quarter.', 'chart:', 'paragraph:Notes']);
    await expect(figures(board.tab)).toHaveCount(1);
    expect(await tipsOf(figures(board.tab).first())).toEqual(AGENT_TIPS);
  });

  const composed = await agentBoard(agentApp, 'Gap after a chart, composed', [INTRO, '', ...salesChart('Sales by region', 'c1')].join('\n'));
  await test.step('on a second such board, a syllable composed under the chart: the chart still drawn, the syllable whole in a paragraph after it', async () => {
    await clickUnderLast(page, composed.editor);
    await expect.poll(() => caretOf(composed.editor)).toEqual(gapAfter(2));
    await compose(page, '한');
    await expect.poll(() => blocksIn(composed.editor), { timeout: 10_000 }).toEqual(['paragraph:Revenue by region this quarter.', 'chart:', 'paragraph:한']);
    await durable(composed.tab);
    await expect(figures(composed.tab)).toHaveCount(1);
    expect(await tipsOf(figures(composed.tab).first())).toEqual(AGENT_TIPS);
  });
  expect(launch.consoleErrors(), 'the console stays free of errors').toEqual([]);
});
