// Design systems in utility mode (docs/doperpowers/plans/2026-10-12-p3-d-design-systems.md, Acceptance 9 to 12;
// `pnpm e2e:design-systems`, which silences node:sqlite's ExperimentalWarning, since a case reads the host's store file).
// Every case runs through A's store and L's library on a scratch instance:
// - a fresh store is seeded with the built-in systems, which open from the library as the Design System page; editing
//   the accent restyles the swatch and the page's `--ds-color-accent` within one frame and the canon preview at its
//   frame's next load (Decision Log 22), and the edit survives a reload (Acceptance 9);
// - D's chain, registered in A's store, governs the pin a version is written with: with no defaults, the house system;
//   then the defaults chosen in Settings › Artifacts (main's `artifacts.setDefaults`): a document's own system, else its
//   Space's default, else the owner's; a deleted default falls through to the next link (12);
// - `official`'s bundled face sets its page's Type section through the app's CSP, a canon frame shows the system's
//   image asset, and the header's "Export for Claude" writes the system as a zip of Claude's files with every asset it
//   holds (A's export service; D12);
// - P3-F's S-RESTYLE: B's real document page and C's real deck stage, side by side in a split so neither unmounts,
//   restyle in place with their system's live tokens, writing nothing, and a version of each saved before the recolour
//   previews in the revision it pinned (10 and 11 on the real editors);
// - each component of the bundled systems is drawn on the canvas the rule gives (UX wave U10b, M11).
// The rest is proven below the app: the delete refused while an artifact names the system and its pin (13) in
// src/engine-host/design-systems/index.test.ts, the scope's own chain in src/artifacts/design-system/apply.test.tsx, and
// the design_system ask (14) in src/renderer/src/tools/maws/ask/design-system.test.tsx.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { localRef } from './support/address';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch';
import { accentBand, ACCENT_DECK, deckHeadline, highlightMix, insertThroughEditor, markedBand, markedColor, markElement, openFromLibrary, paintedColor, READING_PASSAGE, recolourThroughReplica, unacknowledged } from './support/design-restyle';
import { settingsDialog } from './support/shell';
import { BUNDLED_COMPONENT_CANVASES, COMPONENT_CANVASES, componentFrameCss, holds, insetOf, smallestHolding, type ContentBox } from '../src/artifacts/design-system/page/component-canvas'; // UX wave U10b (M11)

type Result<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };
interface Row {
  id: string;
  title: string;
}

const call = async <T>(page: Page, name: string, input?: unknown): Promise<Result<T>> =>
  (await page.evaluate(([n, i]) => (window as unknown as { maws: { invoke(name: string, input: unknown): Promise<unknown> } }).maws.invoke(n as string, i), [name, input] as const)) as Result<T>;
async function ok<T>(page: Page, name: string, input?: unknown): Promise<T> {
  const result = await call<T>(page, name, input);
  if (!result.ok) throw new Error(`${name} failed: ${result.error.code} ${result.error.message}`);
  return result.value;
}
// The application menu's item, clicked as main's menu would (settings.spec.ts's helper).
async function menu(app: ElectronApplication, id: string): Promise<void> {
  const click = () =>
    app.evaluate(({ Menu }, id) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById(id);
      if (!item?.enabled) return false;
      item.click();
      return true;
    }, id);
  await expect.poll(click, { message: `menu item ${id} exists and is enabled` }).toBe(true);
}
const systems = async (page: Page): Promise<Row[]> => (await ok<{ artifacts: Row[] }>(page, 'artifacts.list', { filter: { kind: 'design_system' } })).artifacts;
const titles = async (page: Page) => (await systems(page)).map((s) => s.title).sort();

const BUILT_IN = ['Classroom', 'MAWS', 'Official'];

let launch: MawsLaunch | null = null;

test.afterEach(async () => {
  await launch?.cleanup();
  launch = null;
});

async function ready(): Promise<Page> {
  launch = await launchMaws();
  const { page } = launch;
  await expect.poll(async () => (await ok<{ state: string }>(page, 'engine.hostState')).state, { timeout: 20_000, message: 'the engine host is ready' }).toBe('ready');
  await expect.poll(() => titles(page), { timeout: 15_000, message: 'the built-in systems are seeded' }).toEqual(BUILT_IN);
  return page;
}

// A default's colour as its bundled token file writes it (a literal srgb colour with its hex), and as CSS computes it.
const bundledHex = (key: string, role: 'bg' | 'accent'): string =>
  (JSON.parse(readFileSync(join(REPO_ROOT, `src/artifacts/types/design_system/defaults/${key}/tokens.tokens.json`), 'utf8')) as { color: Record<'bg' | 'accent', { $root: { $value: { hex: string } } }> }).color[role].$root.$value.hex;
const rgbOf = (hex: string) => `rgb(${[1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)).join(', ')})`;

// A system opened from the library: its page in the artifact main tab (L's registry).
async function openSystemPage(page: Page, title: string, artifactId: string) {
  await page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click();
  await page.locator('[data-library]').getByRole('article', { name: title, exact: true }).click();
  const tab = page.locator(`[data-artifact-tab="${artifactId}"]`);
  await expect(tab.locator(`[data-ds-page="${artifactId}"]`)).toBeVisible({ timeout: 15_000 });
  return tab;
}

// Types `hex` into the page's accent field as one input event (the page writes the token as it is typed, Decision Log
// 24) and reads, in the first animation frame after that event, before the frame paints, the accent swatch's painted
// colour and the palette scope's `--ds-color-accent`.
function recolourAccent(page: Page, artifactId: string, hex: string): Promise<{ swatch: string; property: string }> {
  return page.evaluate(([id, value]) => {
    const tab = document.querySelector(`[data-artifact-tab="${id}"]`)!;
    const field = tab.querySelector<HTMLInputElement>('input[aria-label="--ds-color-accent hex"]')!;
    const chip = tab.querySelector<HTMLElement>('[data-ds-section="palette"] [data-token="color.accent"] .dsp-chip')!;
    const scope = chip.closest<HTMLElement>('[data-ds-scope]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return new Promise<{ swatch: string; property: string }>((resolve) =>
      requestAnimationFrame(() => resolve({ swatch: getComputedStyle(chip).backgroundColor, property: getComputedStyle(scope).getPropertyValue('--ds-color-accent').trim() })),
    );
  }, [artifactId, hex] as const);
}

// A canon frame's document, read through a frame locator's assertions rather than a Frame handle's evaluate. Every new
// srcdoc navigates the frame (Decision Log 22): the edit sets the attribute at once, and the frame, out of process,
// commits the new document tens to hundreds of milliseconds later. An evaluation still in flight in the old document at
// that commit fails with "Execution context was destroyed", which expect.poll does not retry (runs 40683839806,
// 40743240635, 40852606918); a locator assertion resolves the frame's current document again on each attempt.
const canonDocument = (frame: Locator) => frame.contentFrame().locator(':root');

interface Version {
  id: number;
  designSystemRef?: { id: string; versionSeq: number } | null;
}
async function saveVersion(page: Page, artifactId: string, label: string): Promise<Version> {
  const { versionId } = await ok<{ versionId: number }>(page, 'artifacts.saveVersion', { artifactId, label });
  const { versions } = await ok<{ versions: Version[] }>(page, 'artifacts.versions', { artifactId });
  return versions.find((version) => version.id === versionId)!;
}

test('a fresh store holds the built-in systems; one opens from the library as the Design System page, and an accent edit restyles it at once and persists', async () => {
  test.setTimeout(120_000);
  const page = await ready();
  // `official` is seeded with its bundled faces, read from the build beside the engine-host chunk
  const official = (await systems(page)).find((s) => s.title === 'Official')!;
  const db = new DatabaseSync(join(launch!.userData, 'artifacts', 'store.sqlite'), { readOnly: true });
  try {
    // Seed creation and bundled asset uploads commit separately; the system row alone does not signal completion.
    await expect.poll(() => (db.prepare('SELECT name FROM artifact_assets WHERE artifactId = ? ORDER BY name').all(official.id) as { name: string }[]).map((asset) => asset.name), { timeout: 15_000 }).toEqual(['NotoSerifKR-Bold-full.woff2', 'NotoSerifKR-Regular-full.woff2', 'OFL.txt']);
    const assets = db.prepare('SELECT name, size FROM artifact_assets WHERE artifactId = ? ORDER BY name').all(official.id) as { name: string; size: number }[];
    expect(assets.map((a) => a.name)).toEqual(['NotoSerifKR-Bold-full.woff2', 'NotoSerifKR-Regular-full.woff2', 'OFL.txt']);
    for (const asset of assets) expect(asset.size, asset.name).toBeGreaterThan(1000);
  } finally {
    db.close();
  }
  await page.locator('[data-region="sidebar"]').getByRole('button', { name: 'Artifacts', exact: true }).click();
  const library = page.locator('[data-library]');
  for (const title of BUILT_IN) await expect(library.getByRole('article', { name: title, exact: true })).toBeVisible({ timeout: 15_000 });
  const house = (await systems(page)).find((s) => s.title === 'MAWS')!;
  const tab = await openSystemPage(page, 'MAWS', house.id);
  await expect(tab.locator('.dsp-title')).toHaveText('MAWS');
  for (const section of ['palette', 'type', 'measures', 'canon', 'law', 'check']) await expect(tab.locator(`[data-ds-section="${section}"]`)).toBeAttached();
  const field = tab.getByLabel('--ds-color-accent hex');
  await expect(field).toHaveValue(bundledHex('maws', 'accent'));
  // the owner looked at it: L's surface recorded the view once the page said it was on screen
  await expect.poll(async () => (await ok<{ artifact: { lastViewedAt: number | null } }>(page, 'artifacts.get', { artifactId: house.id })).artifact.lastViewedAt, { timeout: 10_000 }).not.toBeNull();

  // Acceptance 9: the accent edited on the page; the swatch and the page's --ds-color-accent follow within one frame
  const canon = tab.locator('[data-ds-section="canon"] iframe').first();
  const canonRoot = canonDocument(canon);
  await expect(canonRoot, 'the canon preview is drawn in the system').toHaveCSS('--ds-color-accent', bundledHex('maws', 'accent'));
  const RECOLOURED = '#2f6b4f';
  expect(await recolourAccent(page, house.id, RECOLOURED)).toEqual({ swatch: rgbOf(RECOLOURED), property: RECOLOURED });
  // the canon preview at its frame's next load (Decision Log 22: the frames stay sandboxed and swap their source)
  await expect(canon).toHaveAttribute('srcdoc', new RegExp(`--ds-color-accent: ${RECOLOURED};`));
  await expect(canonRoot, 'the canon preview follows at its next load').toHaveCSS('--ds-color-accent', RECOLOURED);

  // the edit persists: after a reload the page opens with it
  await page.reload();
  await expect.poll(async () => (await ok<{ state: string }>(page, 'engine.hostState')).state, { timeout: 20_000 }).toBe('ready');
  const reopened = await openSystemPage(page, 'MAWS', house.id);
  await expect(reopened.getByLabel('--ds-color-accent hex')).toHaveValue(RECOLOURED);
  await expect.poll(() => reopened.locator('[data-ds-section="palette"] [data-token="color.accent"] .dsp-chip').evaluate((chip) => getComputedStyle(chip).backgroundColor)).toBe(rgbOf(RECOLOURED));
  expect(launch!.consoleErrors()).toEqual([]);
});

// P3-F's S-RESTYLE (Acceptance 10 and 11 on the real editors): B's document page
// and C's deck stage, governed by one system, restyle with its live tokens with no write to either artifact, while a
// version saved before the recolour previews in the revision it pinned. What is read is the artifacts' own content as
// drawn: the band of the document's highlighted passage, which its theme sets in the accent (its link takes its text's
// colour, P3-F F18), written by the owner through the real editor, and the deck title set in the accent. A pane mounts only its active tab (Pane.tsx), so the two editors stand side by side in
// a split while the accent changes, and each restyles in place: the very elements drawn before the change (marked
// then) paint the new accent, which a remounted editor's fresh ones could not pass for.
test('the real document and deck editors restyle with their system’s live tokens, and their retained versions keep the pinned look', async () => {
  test.setTimeout(180_000);
  const page = await ready();
  await launch!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1800, 1000));
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as { __maws_presentations?: unknown }).__maws_presentations), { message: 'the deck seam is installed' }).toBe('object');
  const classroom = (await systems(page)).find((s) => s.title === 'Classroom')!;
  const { artifact: system } = await ok<{ artifact: Row }>(page, 'artifacts.duplicate', { artifactId: classroom.id });
  const { artifact: doc } = await ok<{ artifact: Row }>(page, 'artifacts.create', { kind: 'document', title: 'Reading list', designSystemId: system.id });
  const { artifact: deck } = await ok<{ artifact: Row }>(page, 'artifacts.create', { kind: 'presentation', title: 'Lecture', designSystemId: system.id });
  await page.evaluate(
    ([id, files]) => (window as unknown as { __maws_presentations: { seed(id: string, files: Record<string, string>): Promise<unknown> } }).__maws_presentations.seed(id, files),
    [deck.id, ACCENT_DECK] as const,
  );
  const BEFORE_HEX = bundledHex('classroom', 'accent');
  const BEFORE = rgbOf(BEFORE_HEX);
  const AFTER_HEX = '#2e8b57';
  const AFTER = rgbOf(AFTER_HEX);
  const paper = bundledHex('classroom', 'bg');
  const BEFORE_BAND = await highlightMix(page, BEFORE_HEX, paper);
  const AFTER_BAND = await highlightMix(page, AFTER_HEX, paper);
  expect(BEFORE).not.toBe(AFTER);
  expect(BEFORE_BAND).not.toBe(AFTER_BAND);
  const revision = async (artifactId: string) => (await ok<{ artifact: { revision: number } }>(page, 'artifacts.get', { artifactId })).artifact.revision;

  // the owner writes the reading list in the real document editor, its highlight's band drawn in the system's accent
  const DOC_DRAWN = '.ds-doc .ProseMirror';
  const DECK_DRAWN = '[data-deck-editor] [data-stage-slide]';
  const docTab = await openFromLibrary(page, 'Reading list', doc.id, DOC_DRAWN);
  const docEditor = docTab.locator('.ds-doc [data-editor="live"]').first();
  await insertThroughEditor(docEditor, READING_PASSAGE);
  const docBand = docTab.locator('.ds-doc [data-editor="live"] mark', { hasText: 'the course reader' });
  await expect(docBand).toBeVisible();
  await expect.poll(() => unacknowledged(docEditor), { timeout: 10_000, message: 'the passage reached the store' }).toBe(0);
  await expect.poll(() => accentBand(docBand), { message: 'the document’s full highlight background mixes its system’s accent with its paper' }).toBe(BEFORE_BAND);
  // each artifact's version now pins the system as it is (X29), the document's holding the passage
  for (const artifactId of [doc.id, deck.id]) expect((await saveVersion(page, artifactId, 'Handed out')).designSystemRef).toEqual({ id: system.id, versionSeq: expect.any(Number) });
  const deckTab = await openFromLibrary(page, 'Lecture', deck.id, DECK_DRAWN);
  await expect.poll(() => paintedColor(deckHeadline(deckTab)), { message: 'the deck’s title paints the system’s accent' }).toBe(BEFORE);
  const before = { doc: await revision(doc.id), deck: await revision(deck.id) };

  await test.step('the system’s accent changes with both editors on screen; each restyles in place, writing nothing', async () => {
    // the split (⌘\) sends the deck, the active tab, to a second pane; the reading list is the first pane's active
    // tab again
    await menu(launch!.app, 'pane.split');
    const pane = (index: 0 | 1) => page.locator(`[data-region="main"] [data-pane="${index}"]`);
    await expect(pane(0).locator(`[data-artifact-tab="${doc.id}"] ${DOC_DRAWN}`).first()).toBeVisible({ timeout: 15_000 });
    await expect(pane(1).locator(`[data-artifact-tab="${deck.id}"] ${DECK_DRAWN}`).first()).toBeVisible({ timeout: 15_000 });
    const headline = deckHeadline(deckTab);
    await expect(docBand).toBeVisible();
    await expect(headline).toBeVisible();
    await markElement(docBand, 'doc-band');
    await markElement(headline, 'deck-headline');
    expect(await markedBand(docBand, 'doc-band')).toEqual({ marked: true, color: BEFORE_BAND });
    expect(await markedColor(headline, 'deck-headline')).toEqual({ marked: true, color: BEFORE });
    // the accent written as the system's page writes it, by a replica of the system that no pane shows: both panes keep
    // their tabs while the host brings the token to the editors' scopes
    await recolourThroughReplica(page, system.id, AFTER_HEX);
    await expect.poll(() => markedBand(docBand, 'doc-band'), { timeout: 10_000, message: 'the document’s highlight, the one drawn before, restyles' }).toEqual({ marked: true, color: AFTER_BAND });
    await expect.poll(() => markedColor(headline, 'deck-headline'), { timeout: 10_000, message: 'the deck’s title, the one drawn before, restyles' }).toEqual({ marked: true, color: AFTER });
    expect({ doc: await revision(doc.id), deck: await revision(deck.id) }).toEqual(before);
    // one pane again for the version steps: the deck's tab, focused in the second pane, goes back to the first, and the
    // emptied pane closes the split
    const rightTabs = page.getByRole('tablist', { name: 'Right pane tabs' });
    await rightTabs.locator(`[data-tab-id="artifact:${await localRef(page)}:${deck.id}"]`).click();
    await expect(rightTabs).toHaveAttribute('data-focused', 'true');
    await menu(launch!.app, 'pane.split');
    await expect(rightTabs).toHaveCount(0);
    await expect(deckTab.locator(DECK_DRAWN).first()).toBeVisible({ timeout: 15_000 });
  });

  await test.step('the deck’s retained version previews in the accent it pinned', async () => {
    // UX2-L keeps document tools in the editor, not the shell's artifact header.
    await deckTab.getByRole('toolbar', { name: 'Deck', exact: true }).getByRole('button', { name: 'Version history', exact: true }).click();
    await deckTab.getByRole('complementary', { name: 'Version history' }).getByRole('button', { name: /^Version Handed out/ }).click();
    await expect(deckTab.getByRole('toolbar', { name: 'Version preview' })).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => paintedColor(deckHeadline(deckTab.locator('[data-history-stage]'))), { timeout: 10_000, message: 'the version keeps its accent' }).toBe(BEFORE);
  });

  await test.step('the document’s retained version previews in the accent it pinned', async () => {
    await openFromLibrary(page, 'Reading list', doc.id, DOC_DRAWN);
    await docTab.getByRole('toolbar', { name: 'Formatting', exact: true }).getByRole('button', { name: 'Version history', exact: true }).click();
    await docTab.getByRole('complementary', { name: 'Version history' }).getByRole('button', { name: /^Version Handed out/ }).click();
    await expect(docTab.getByRole('toolbar', { name: 'Version preview' })).toBeVisible({ timeout: 10_000 });
    const versionBand = docTab.locator('.ds-doc[data-preview] [data-editor="preview"] mark', { hasText: 'the course reader' });
    await expect(versionBand).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => accentBand(versionBand), { timeout: 10_000, message: 'the version’s highlight keeps the mixed background it pinned' }).toBe(BEFORE_BAND);
    // the live passage, back in view, still follows the live system
    await docTab.getByRole('toolbar', { name: 'Version preview' }).getByRole('button', { name: 'Back to document' }).click();
    await expect.poll(() => accentBand(docBand), { timeout: 10_000, message: 'the live highlight is in the live mixed background again' }).toBe(AFTER_BAND);
  });
  expect(launch!.consoleErrors()).toEqual([]);
});

// A one-pixel PNG, the canon's image asset.
const PIXEL_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
const unzip = (...args: string[]) => execFileSync('/usr/bin/unzip', args, { encoding: 'utf8' });

// What A's M7 opened (its CSP admits `maws-artifact:` in img-src and font-src) and registered (the exporter registry).
test('Official’s bundled face sets its Type section, a canon frame shows an image asset, and the page exports the system for Claude', async () => {
  test.setTimeout(120_000);
  const page = await ready();
  const official = (await systems(page)).find((s) => s.title === 'Official')!;
  // a canon component that shows an image the system holds (written through the store's e2e seam)
  await page.evaluate(
    ([id, b64]) => (window as unknown as { maws: { invoke(name: string, input: unknown): Promise<unknown> } }).maws.invoke('artifacts.uploadAsset', { artifactId: id, name: 'mark.png', mime: 'image/png', bytes: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) }),
    [official.id, PIXEL_PNG] as const,
  );
  // and an asset nothing in the system names, which the export carries all the same (A's assets.list())
  await page.evaluate(
    (id) => (window as unknown as { maws: { invoke(name: string, input: unknown): Promise<unknown> } }).maws.invoke('artifacts.uploadAsset', { artifactId: id, name: 'brand-notes.txt', mime: 'text/plain', bytes: new TextEncoder().encode('Notes for the brand.') }),
    official.id,
  );
  const MARK = '<div class="mark"><img src="assets/mark.png" alt="The office mark" width="24" height="24"></div>';
  await ok(page, 'artifacts.testWrite', { artifactId: official.id, opId: 'ds-e2e-mark', ops: [{ op: 'setAttr', root: 'files', key: 'components/mark.html', value: MARK }] });
  const tab = await openSystemPage(page, 'Official', official.id);

  // the body role's document specimen is set in Noto Serif KR, loaded from the system's assets under its private family
  // name (Decision Log 21, 24), so its Hangul is drawn in the bundled face
  const specimen = tab.locator('[data-ds-section="type"] [data-role="body"] .dsp-specimen p.ds-type-body').first();
  const alias = await specimen.evaluate((element) =>
    getComputedStyle(element).fontFamily.split(',').map((name) => name.trim().replace(/^["']|["']$/g, '')).find((name) => name.startsWith('ds-face-')) ?? null,
  );
  expect(alias, 'the specimen names the system’s face').not.toBeNull();
  const faceStatus = () =>
    page.evaluate(async (family) => {
      const faces = await document.fonts.load(`400 16px "${family}"`, '밀도'); // one per scope that declares it
      return { loaded: faces.length > 0 && faces.every((face) => face.status === 'loaded'), drawn: document.fonts.check(`400 16px "${family}"`, '밀도') };
    }, alias!);
  await expect.poll(faceStatus, { timeout: 15_000, message: 'Noto Serif KR loads through the app’s CSP' }).toEqual({ loaded: true, drawn: true });

  // the canon frame draws the image from the system's assets (its srcdoc's img-src and the app's CSP admit the scheme)
  const markFrame = tab.locator('[data-ds-section="canon"] iframe[title="components/mark.html"]');
  await expect(markFrame).toHaveAttribute('srcdoc', /maws-artifact:\/\/[^"]*assets\/mark\.png/);
  const mark = canonDocument(markFrame).locator('img');
  await expect(mark, 'the canon frame shows the image asset').toHaveJSProperty('complete', true, { timeout: 15_000 });
  await expect(mark).toHaveJSProperty('naturalWidth', 1);

  // Export for Claude (the header's export, A's export service, D's exporter): one zip of Claude's files under the store
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Export for Claude' }).click();
  const told = page.locator('[data-toast-viewport]').getByText(/^Exported for Claude to /);
  await expect(told).toBeVisible({ timeout: 30_000 });
  const path = (await told.textContent())!.replace(/^Exported for Claude to /, '').trim();
  expect(path.startsWith(join(launch!.userData, 'artifacts', official.id, 'exports'))).toBe(true);
  expect(path).toMatch(/\/\d+-claude\.zip$/);
  expect(unzip('-t', path)).toContain('No errors detected');
  expect(unzip('-Z1', path).trim().split('\n').sort()).toEqual([
    'README.md', 'assets/OFL.txt', 'assets/brand-notes.txt', 'assets/mark.png', 'fonts/NotoSerifKR-Bold-full.woff2', 'fonts/NotoSerifKR-Regular-full.woff2', 'tokens.json',
  ]);
  expect(unzip('-p', path, 'README.md')).toBe(readFileSync(join(REPO_ROOT, 'src/artifacts/types/design_system/defaults/official/DESIGN.md'), 'utf8'));
  const tokens = JSON.parse(unzip('-p', path, 'tokens.json')) as { name: string; color: { tokens: { name: string; value: string }[] }; type: { fonts: unknown[] } };
  expect(tokens.name).toBe('Official');
  expect(tokens.color.tokens.find((t) => t.name === 'bg')!.value.slice(0, 7)).toBe(bundledHex('official', 'bg'));
  expect(tokens.type.fonts).toEqual([
    { family: 'Noto Serif KR', file: 'NotoSerifKR-Regular-full.woff2', weight: '400', style: 'normal' },
    { family: 'Noto Serif KR', file: 'NotoSerifKR-Bold-full.woff2', weight: '700', style: 'normal' },
  ]);
  const bundledFont = readFileSync(join(REPO_ROOT, 'src/artifacts/types/design_system/defaults/official/assets/NotoSerifKR-Regular-full.woff2'));
  expect(Buffer.from(execFileSync('/usr/bin/unzip', ['-p', path, 'fonts/NotoSerifKR-Regular-full.woff2'], { maxBuffer: 16 * 1024 * 1024 })).equals(bundledFont)).toBe(true);
  expect(launch!.consoleErrors()).toEqual([]);
});

// Acceptance 12 through D's chain in A's store and the settings: with no defaults the house system; a document's own
// system, else its Space's default, else the owner's; a deleted default falls through to the next link.
test('the chain governs the pin: the house system with no defaults, then a document’s own system, its Space’s, the owner’s, and past a deleted default', async () => {
  test.setTimeout(120_000);
  const page = await ready();
  const byTitle = Object.fromEntries((await systems(page)).map((s) => [s.title, s.id])) as Record<string, string>;
  const { space } = await ok<{ space: { id: string } }>(page, 'spaces.create', { name: 'Chemistry' });

  // three documents that differ only in where their system comes from
  const create = async (title: string, placement: { spaceId?: string; designSystemId?: string }) => {
    const { artifact } = await ok<{ artifact: Row }>(page, 'artifacts.create', { kind: 'document', title, ...placement });
    await ok(page, 'artifacts.testWrite', { artifactId: artifact.id, opId: `ds-e2e-${title}`, ops: [{ op: 'insertText', index: 0, text: `${title}.` }] });
    return artifact.id;
  };
  const own = await create('Letter home', { spaceId: space.id, designSystemId: byTitle.Official });
  const inSpace = await create('Lab notes', { spaceId: space.id });
  const loose = await create('Syllabus', {});
  const pinOf = async (artifactId: string) => (await saveVersion(page, artifactId, `check ${Date.now()}`)).designSystemRef?.id ?? null;
  // the house link: no default is set, so a document with no system of its own pins to the house system (A's own chain
  // pinned nothing here)
  expect(await pinOf(loose), 'no defaults: the house system').toBe(byTitle.MAWS);
  expect(await pinOf(inSpace), 'a Space with no default: the house system').toBe(byTitle.MAWS);

  await menu(launch!.app, 'settings.open');
  const panel = settingsDialog(page); // UX wave U7b: Settings is a dialog over the window, not a main tab
  const owner = panel.getByRole('combobox', { name: 'Default design system' });
  const chemistry = panel.getByRole('combobox', { name: 'Design system for Chemistry' });
  await expect(owner).toBeVisible({ timeout: 15_000 });
  await expect(owner.locator('option')).toHaveText(['House system', ...BUILT_IN]);
  await owner.selectOption({ label: 'Classroom' });
  await expect(chemistry).toBeVisible({ timeout: 15_000 });
  await expect(chemistry.locator('option')).toHaveText(['Use my default', ...BUILT_IN]);
  await chemistry.selectOption({ label: 'MAWS' });
  const settingsFile = join(launch!.userData, 'machine-settings.json'); // P5 O3-A: the design-system defaults are the machine's
  await expect.poll(() => (JSON.parse(readFileSync(settingsFile, 'utf8')) as { artifacts: unknown }).artifacts).toEqual({ defaultDesignSystem: byTitle.Classroom, spaceDesignSystems: { [space.id]: byTitle.MAWS } });

  // main pushes the defaults on every settings change; a pin follows them once the host has them
  await expect.poll(() => pinOf(loose), { timeout: 10_000, message: 'no Space: the owner’s default' }).toBe(byTitle.Classroom);
  await expect.poll(() => pinOf(inSpace), { timeout: 10_000, message: 'in the Space: its default' }).toBe(byTitle.MAWS);
  expect(await pinOf(own), 'its own system first').toBe(byTitle.Official);

  // the Space back on "Use my default": its document follows the owner's
  await chemistry.selectOption({ label: 'Use my default' });
  await expect.poll(() => (JSON.parse(readFileSync(settingsFile, 'utf8')) as { artifacts: unknown }).artifacts).toEqual({ defaultDesignSystem: byTitle.Classroom, spaceDesignSystems: {} });
  await expect.poll(() => pinOf(inSpace), { timeout: 10_000, message: 'the Space has none: the owner’s default' }).toBe(byTitle.Classroom);

  // a deleted default falls through: the Space's to the owner's, the owner's to the house system, the settings unchanged
  await chemistry.selectOption({ label: 'Official' });
  await expect.poll(() => pinOf(inSpace), { timeout: 10_000, message: 'in the Space: its new default' }).toBe(byTitle.Official);
  await ok(page, 'artifacts.update', { artifactId: own, designSystemId: null }); // the one document naming Official moves
  await ok(page, 'artifacts.delete', { artifactId: byTitle.Official });
  expect(await pinOf(inSpace), 'its Space’s default deleted: the owner’s').toBe(byTitle.Classroom);
  await ok(page, 'artifacts.delete', { artifactId: byTitle.Classroom });
  expect(await pinOf(loose), 'the owner’s default deleted: the house system').toBe(byTitle.MAWS);
  expect(await pinOf(inSpace), 'both deleted: the house system').toBe(byTitle.MAWS);
  expect((JSON.parse(readFileSync(settingsFile, 'utf8')) as { artifacts: unknown }).artifacts).toEqual({ defaultDesignSystem: byTitle.Classroom, spaceDesignSystems: { [space.id]: byTitle.Official } });
  expect(launch!.consoleErrors()).toEqual([]);
});

// ---- UX wave U10b (docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md, M11 and §J; A10, H21, H22, L7) ----------
// Each component of the three bundled systems is drawn on the canvas the table names
// (src/artifacts/design-system/page/component-canvas.ts), which is the one §J's rule gives: the frame's own document,
// loaded outside the sandbox at each canvas in turn, its body's children's margin boxes inside the inset with 8 px to
// spare. A table that differs from what this Chromium measures fails here with every component's readings; the table is
// corrected from them. Layouts keep the slide canvas.

const BUNDLED_KEYS = Object.keys(BUNDLED_COMPONENT_CANVASES).sort();
const bundledName = (key: string) => /^# (.+)$/m.exec(readFileSync(join(REPO_ROOT, `src/artifacts/types/design_system/defaults/${key}/DESIGN.md`), 'utf8'))![1]!.trim();
const resize = (app: ElectronApplication, width: number, height: number) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0]!.setSize(w!, h!), [width, height]);

// A component frame's document loaded alone at `canvas`, outside the sandbox (an iframe of the page's own origin), and the
// union of its body's children's margin boxes once its faces are loaded.
function measureOutside(page: Page, srcDoc: string, canvas: { width: number; height: number }): Promise<ContentBox> {
  return page.evaluate(
    async ([source, width, height]) => {
      const frame = document.createElement('iframe');
      frame.setAttribute('aria-hidden', 'true');
      frame.width = String(width);
      frame.height = String(height);
      frame.style.cssText = `position: fixed; left: -${width + 1000}px; top: 0; width: ${width}px; height: ${height}px; border: 0; pointer-events: none;`;
      const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
      frame.srcdoc = source;
      document.body.append(frame);
      try {
        await loaded;
        const inner = frame.contentDocument!;
        await inner.fonts.ready;
        const view = frame.contentWindow!;
        const box = { top: Infinity, right: -Infinity, bottom: -Infinity, left: Infinity };
        for (const child of Array.from(inner.body.children)) {
          const style = view.getComputedStyle(child);
          if (style.display === 'none') continue;
          const rect = child.getBoundingClientRect();
          box.top = Math.min(box.top, rect.top - parseFloat(style.marginTop));
          box.bottom = Math.max(box.bottom, rect.bottom + parseFloat(style.marginBottom));
          box.left = Math.min(box.left, rect.left - parseFloat(style.marginLeft));
          box.right = Math.max(box.right, rect.right + parseFloat(style.marginRight));
        }
        return box;
      } finally {
        frame.remove();
      }
    },
    [srcDoc, canvas.width, canvas.height] as const,
  );
}

test('each component of the three bundled systems is drawn on the canvas the table names, the one §J’s rule gives when its frame is measured outside the sandbox; layouts keep the slide canvas', async () => {
  test.setTimeout(240_000);
  const page = await ready();
  await resize(launch!.app, 1440, 900);
  const all = await systems(page);
  const readings: string[] = [];
  const differs: string[] = [];
  for (const key of BUNDLED_KEYS) {
    const system = all.find((s) => s.title === bundledName(key))!;
    const tab = await openSystemPage(page, system.title, system.id);
    const canon = tab.locator('[data-ds-section="canon"]');
    for (const layout of await canon.locator('iframe[title^="layouts/"]').all()) {
      expect([await layout.getAttribute('width'), await layout.getAttribute('height')], `${key}: ${await layout.getAttribute('title')} on the slide canvas`).toEqual(['1920', '1080']);
    }
    for (const [path, named] of Object.entries(BUNDLED_COMPONENT_CANVASES[key]!)) {
      const frame = canon.locator(`iframe[title="${path}"]`);
      await expect(frame, `${key}/${path} is drawn on the canvas the table names`).toHaveAttribute('width', String(named.width));
      await expect(frame).toHaveAttribute('height', String(named.height));
      const srcDoc = (await frame.getAttribute('srcdoc'))!;
      expect(srcDoc, `${key}/${path}: its document carries that canvas`).toContain(componentFrameCss(named));
      const measured: ContentBox[] = [];
      for (const canvas of COMPONENT_CANVASES) measured.push(await measureOutside(page, srcDoc.replace(componentFrameCss(named), componentFrameCss(canvas)), canvas));
      const ruled = smallestHolding(measured);
      const shown = measured.map((box, k) => {
        const canvas = COMPONENT_CANVASES[k]!;
        return `${(box.bottom - box.top).toFixed(1)} of ${(canvas.height - 2 * insetOf(canvas)).toFixed(1)} px at ${canvas.width} (${holds(canvas, box) ? 'holds' : 'does not hold'}; ${box.left.toFixed(1)} to ${box.right.toFixed(1)} sideways)`;
      });
      readings.push(`${key}/${path}: ${shown.join('; ')}; the rule gives ${ruled.width}, the table ${named.width}`);
      if (ruled !== named) differs.push(`${key}/${path}: the rule gives ${ruled.width} × ${ruled.height}, the table names ${named.width} × ${named.height}`);
    }
  }
  const body = readings.join('\n');
  console.log(`[design-systems] component canvases, measured outside the sandbox:\n${body}`);
  await test.info().attach('component canvases', { body, contentType: 'text/plain' });
  expect(differs, 'every bundled component is on the canvas §J’s rule gives (the readings are attached)').toEqual([]);
  expect(launch!.consoleErrors()).toEqual([]);
});
