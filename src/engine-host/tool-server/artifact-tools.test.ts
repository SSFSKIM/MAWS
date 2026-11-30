import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeSystem } from '@artifacts/design-system/model';
import { defaultSystem } from '@artifacts/types/design_system/defaults';
import { KIND_GUIDES } from '@artifacts/types/guides';
import type { AppSessionId, ToolUseId } from '@shared/graph/ids';
import {
  ArtifactCreateResultSchema,
  ArtifactDescribeTypeResultSchema,
  ArtifactListAssetsResultSchema,
  ArtifactListResultSchema,
  ArtifactReadResultSchema,
  ArtifactUploadAssetResultSchema,
  artifactRefusalOf,
  TOOL_ERRORS,
} from '@shared/maws/tools';
import { DocumentService } from '../documents/service';
import { SqliteDocumentStorage } from '../documents/storage';
import { ArtifactStore } from '../documents/store';
import { artifactListAssetsTool, artifactUploadAssetTool } from './artifact-assets';
import { readHtmlSource } from './artifact-context';
import { artifactExportTool, countPdfPages, type ArtifactExportAnswer, type ArtifactExportRequest } from './artifact-export';
import { artifactPublishTool } from './artifact-publish';
import { artifactCreateTool, artifactDescribeTypeTool, artifactListTool, artifactReadTool } from './artifact-tools';
import { HUMAN, jsonOf, openWorld, SELF, textOf, type World } from './artifact-world.fixture';
import { HostBridge } from './bridge';

// UX wave U10b (§B.4): a test may hold one file's read (the exported pdf's) in its own hands; every other read is the
// real one
const reads = vi.hoisted(() => ({ hold: undefined as ((path: string) => Promise<Buffer> | undefined) | undefined }));
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>();
  const readFile = ((path: string, ...rest: unknown[]) => reads.hold?.(String(path)) ?? (actual.readFile as (...args: unknown[]) => unknown)(path, ...rest)) as typeof actual.readFile;
  return { ...actual, default: { ...actual, readFile }, readFile };
});
afterEach(() => void (reads.hold = undefined));

const PAGE = '<!doctype html><h1>Dashboard</h1><img src="https://example.com/a.png">';
let w: World;
beforeEach(() => {
  w = openWorld();
  writeFileSync(join(w.cwd, 'dashboard.html'), PAGE);
});
afterEach(() => w.close());

const create = (args: Record<string, unknown>, over: Parameters<World['ctx']>[0] = {}) => artifactCreateTool(w.deps()).call(args, w.ctx(over));
const read = (args: Record<string, unknown>, over: Parameters<World['ctx']>[0] = {}) => artifactReadTool(w.deps()).call(args, w.ctx(over));
const list = (args: Record<string, unknown> = {}, deps: Parameters<World['deps']>[0] = {}, over: Parameters<World['ctx']>[0] = {}) => artifactListTool(w.deps(deps)).call(args, w.ctx(over));
const rows = (sql: string, ...params: (string | number)[]) => w.storage.db.prepare(sql).all(...params) as Record<string, unknown>[];

describe('artifact_create', () => {
  it("keeps E2's call working: an html artifact from the page file, linked created, answering E2's fields; no X12 record (P3-L's cutover)", async () => {
    const result = await create({ id: 'dash', html_path: 'dashboard.html', title: 'Dashboard' }, { toolUseId: 'toolu_create' as ToolUseId });
    const answer = ArtifactCreateResultSchema.parse(jsonOf(result));
    const id = answer.artifactId;
    expect(answer).toMatchObject({ status: 'created', kind: 'html', title: 'Dashboard', handle: 'dash', id: 'dash', deliverableId: id, version: 1, externalReferences: 1 });
    expect(answer.revision).toBeGreaterThan(0);
    expect(w.store.get(id)).toMatchObject({ kind: 'html', title: 'Dashboard', handle: 'dash', createdBy: { kind: 'session', appSessionId: SELF } });
    expect(w.store.links(id).map((l) => [l.appSessionId, l.role])).toEqual([[SELF, 'created']]);
    expect(Buffer.from(w.store.files.read(id, w.store.contentRef(id).ref)).toString('utf8')).toBe(PAGE);
    expect(w.store.contentRef(id).ref.name).toBe('dashboard.html');
    expect(existsSync(join(w.userData, 'deliverables'))).toBe(false);
  });

  // P3-F (artifact-protocol finding 7): a handle shaped like a UUID names the artifact it was given to, as E2's id did
  it('resolves a UUID-shaped handle as the handle it is, and refuses it to a second create', async () => {
    const handle = '11111111-1111-4111-8111-111111111111';
    const created = jsonOf<{ artifactId: string }>(await create({ handle, content: '<p>one</p>', title: 'One' }));
    expect(created).toMatchObject({ handle, id: handle });
    expect(created.artifactId).not.toBe(handle);
    expect(jsonOf(await read({ artifact: handle }))).toMatchObject({ artifactId: created.artifactId, handle });
    expect(textOf(await create({ handle, content: '<p>two</p>', title: 'Two' }))).toBe(TOOL_ERRORS.artifactExists(handle));
    expect(jsonOf(await read({ artifact: created.artifactId }))).toMatchObject({ artifactId: created.artifactId }); // its id still names it
  });

  it('attaches the kind’s guide once per session, and an inline page needs no file', async () => {
    const first = ArtifactCreateResultSchema.parse(jsonOf(await create({ content: '<p>one</p>', title: 'One' })));
    expect(first.guide).toEqual(KIND_GUIDES.html);
    const second = ArtifactCreateResultSchema.parse(jsonOf(await create({ content: '<p>two</p>', title: 'Two' })));
    expect(second.guide).toBeUndefined();
    expect(second.handle).toBeUndefined();
    expect(second.id).toBe(second.artifactId); // E2's name of a page without a handle is its id
    expect(ArtifactCreateResultSchema.parse(jsonOf(await create({ kind: 'design', title: 'D' }))).guide).toEqual(KIND_GUIDES.design);
  });

  it('creates a Y kind empty or from files, written by the session in one commit with the entity', async () => {
    const empty = ArtifactCreateResultSchema.parse(jsonOf(await create({ kind: 'presentation', title: 'Deck' })));
    expect(empty).toMatchObject({ kind: 'presentation', revision: 0 });
    expect(empty.deliverableId).toBeUndefined();
    const filled = ArtifactCreateResultSchema.parse(jsonOf(await create({ kind: 'design', title: 'Site', files: { 'index.html': '<p>hi</p>', 'site.css': 'p{}' } })));
    expect(filled.revision).toBeGreaterThan(0);
    const json = jsonOf(await read({ artifact: filled.artifactId }));
    expect(json).toMatchObject({ revision: filled.revision, files: { 'index.html': '<p>hi</p>', 'site.css': 'p{}' } });
    expect(rows('SELECT actor FROM artifact_updates WHERE artifactId = ?', filled.artifactId)).toEqual([{ actor: `session:${SELF}` }]);
  });

  it('refuses before writing anything: files a kind cannot hold, a taken handle, a missing or non-HTML file, contradictory arguments', async () => {
    await create({ id: 'dash', html_path: 'dashboard.html', title: 'Dashboard' });
    const before = rows('SELECT id FROM artifacts').length;
    const invalid = await create({ kind: 'design', title: 'Bad', files: { '../x.css': 'x' } });
    expect(invalid.isError).toBe(true);
    expect(artifactRefusalOf(textOf(invalid))).toMatchObject({ reason: 'invalid', problems: [{ path: '../x.css' }] });
    expect(textOf(await create({ handle: 'dash', content: '<p/>', title: 'Again' }))).toBe(TOOL_ERRORS.artifactExists('dash'));
    expect(textOf(await create({ html_path: 'missing.html', title: 'M' }))).toBe(TOOL_ERRORS.artifactNotAFile('artifact_create', join(w.cwd, 'missing.html')));
    writeFileSync(join(w.cwd, 'notes.txt'), 'x');
    expect(textOf(await create({ path: 'notes.txt', title: 'N' }))).toBe(TOOL_ERRORS.notHtml('artifact_create', join(w.cwd, 'notes.txt')));
    expect((await create({ path: 'dashboard.html', content: '<p/>', title: 'Both' })).isError).toBe(true);
    expect((await create({ kind: 'document', title: 'Doc', files: { 'a.md': 'x' } })).isError).toBe(true);
    expect((await create({ id: 'a', handle: 'b', content: '<p/>', title: 'Two names' })).isError).toBe(true);
    expect(rows('SELECT id FROM artifacts').length).toBe(before);
  });

  it('a file artifact references its path in place', async () => {
    writeFileSync(join(w.cwd, 'report.pdf'), '%PDF-1.4');
    const answer = ArtifactCreateResultSchema.parse(jsonOf(await create({ kind: 'file', path: 'report.pdf', title: 'Report' })));
    expect(w.store.get(answer.artifactId)).toMatchObject({ kind: 'file', linkedPath: join(w.cwd, 'report.pdf') });
    expect(w.store.contentRef(answer.artifactId).path).toBe(join(w.cwd, 'report.pdf'));
  });

  it('a replayed tool-use id answers the first result and writes nothing again', async () => {
    const first = jsonOf(await create({ content: '<p>once</p>', title: 'Once' }, { toolUseId: 'toolu_same' as ToolUseId }));
    const again = jsonOf(await create({ content: '<p>once</p>', title: 'Once' }, { toolUseId: 'toolu_same' as ToolUseId }));
    expect(again).toMatchObject({ artifactId: first.artifactId, revision: first.revision, version: 1 });
    expect(rows('SELECT id FROM artifacts')).toHaveLength(1);
    // the same tool-use id in another session is another call
    const other = jsonOf(await create({ content: '<p>once</p>', title: 'Once' }, { toolUseId: 'toolu_same' as ToolUseId, appSessionId: 'app-other' as AppSessionId }));
    expect(other.artifactId).not.toBe(first.artifactId);
  });

  it('answers a repeated call from its ledger before any precondition: a named create, its guide and X12 fields as first answered', async () => {
    const ctx = w.ctx({ toolUseId: 'toolu_named' as ToolUseId });
    const first = await artifactCreateTool(w.deps()).call({ handle: 'named', content: '<p>one</p>', title: 'Named' }, ctx);
    expect(ArtifactCreateResultSchema.parse(jsonOf(first)).guide).toEqual(KIND_GUIDES.html);
    const again = await artifactCreateTool(w.deps()).call({ handle: 'named', content: '<p>one</p>', title: 'Named' }, ctx);
    expect(again).toEqual(first); // not "already exists", and the guide still there
    expect(rows('SELECT id FROM artifacts')).toHaveLength(1);
    writeFileSync(join(w.cwd, 'gone.html'), '<p>x</p>');
    const fromFile = w.ctx({ toolUseId: 'toolu_file' as ToolUseId });
    const created = await create({ path: 'gone.html', title: 'Gone' }, fromFile);
    rmSync(join(w.cwd, 'gone.html'));
    expect(await artifactCreateTool(w.deps()).call({ path: 'gone.html', title: 'Gone' }, fromFile)).toEqual(created);
  });

  it('is atomic for a Y kind with files: an entity whose first content fails to land leaves nothing', async () => {
    let calls = 0;
    w.store.registerAdapter({ kind: 'design', publish: (live) => {
      if (++calls === 2) throw new Error('the write broke'); // the dry run passes, the write itself fails
      live.get('files').setAttr('a.css', 'x');
      return { changed: ['a.css'], conflicts: [] };
    } });
    const result = await create({ kind: 'design', title: 'Broken', files: { 'a.css': 'x' } }).catch((error: unknown) => error);
    expect(result instanceof Error || (result as { isError?: boolean }).isError).toBeTruthy();
    expect(rows('SELECT id FROM artifacts')).toEqual([]);
    expect(rows('SELECT seq FROM artifact_updates')).toEqual([]);
  });

  it('attaches what the registered chain names to a document, presentation or design create, and sets no designSystemId (Decision Log 42)', async () => {
    const system = await w.store.create({ kind: 'design_system', title: 'House' }, HUMAN);
    w.store.registerDesignSystemContext(async (s) => `LAW:${s.title}`);
    const targets: unknown[] = [];
    let answer: { id: string } | { builtin: 'maws' } = { id: system.id };
    w.store.registerDesignSystemChain({
      governing: (target) => {
        targets.push(target);
        return answer;
      },
    });
    const deck = ArtifactCreateResultSchema.parse(jsonOf(await create({ kind: 'presentation', title: 'Deck' })));
    expect(deck.designSystem).toBe('LAW:House');
    expect(w.store.get(deck.artifactId)!.designSystemId).toBeUndefined(); // governed by reference: the chain decides later
    expect(targets[0]).toEqual({ designSystemId: null, spaceId: null }); // a new artifact: no system or Space of its own
    answer = { builtin: 'maws' };
    expect(ArtifactCreateResultSchema.parse(jsonOf(await create({ kind: 'document', title: 'Doc' }))).designSystem).toBeUndefined();
  });

  it('reads the governing design system behind the read barrier: no answer reveals a batch still open', async () => {
    const system = await w.store.create({ kind: 'design_system', title: 'Brand' }, HUMAN);
    w.store.registerDesignSystemContext(async (s) => `LAW:${s.title}`);
    const original = w.store.designSystemContextFor.bind(w.store);
    let pending: Promise<void> | null = null;
    w.store.designSystemContextFor = (target) => {
      pending = w.store.setDefaults({ owner: system.id, spaces: {} }); // the owner's default lands in a batch still open
      return original(target);
    };
    const answer = jsonOf(await create({ kind: 'presentation', title: 'Deck' }));
    expect(w.storage.batchOpen).toBe(false);
    expect(answer.designSystem).toBe('LAW:Brand');
    await pending;
  });

  it('fails rather than answer a design-system context read from a batch that was then lost', async () => {
    const system = await w.store.create({ kind: 'design_system', title: 'Brand' }, HUMAN);
    await w.store.setDefaults({ owner: system.id, spaces: {} });
    w.store.registerDesignSystemContext(async () => {
      const pending = w.service.writeAs(system.id, HUMAN, (d) => d.get('law').setAttr('text', 'UNCOMMITTED LAW'));
      pending.catch(() => {});
      const text = String(w.service.live(system.id).get('law').getAttr('text'));
      const commit = w.storage.commit.bind(w.storage);
      w.storage.commit = () => {
        throw new Error('provider batch lost');
      };
      w.service.commitNow();
      w.storage.commit = commit;
      await pending.catch(() => {});
      return text;
    });
    const outcome = await create({ kind: 'presentation', title: 'Deck' }).catch((error: unknown) => error);
    expect(JSON.stringify(outcome instanceof Error ? outcome.message : outcome)).not.toContain('UNCOMMITTED LAW');
    expect(outcome instanceof Error || (outcome as { isError?: boolean }).isError).toBeTruthy();
    expect(w.store.list({ kind: 'presentation' })).toEqual([]);
  });

  it('answers overlapping creates and deliveries with one tool-use id alike, with one artifact each', async () => {
    const tool = artifactCreateTool(w.deps());
    const ctx = w.ctx({ toolUseId: 'toolu_both' as ToolUseId });
    const [first, second] = await Promise.all([tool.call({ handle: 'dash', content: '<p/>', title: 'D' }, ctx), tool.call({ handle: 'dash', content: '<p/>', title: 'D' }, { ...ctx, requestId: w.ctx().requestId })]);
    expect(second).toEqual(first);
    expect(rows('SELECT id FROM artifacts')).toHaveLength(1);
  });

  it('attaches the governing design system’s guide to a document, presentation or design through D’s provider', async () => {
    const system = await w.store.create({ kind: 'design_system', title: 'Brand' }, HUMAN);
    await w.store.setDefaults({ owner: system.id, spaces: {} });
    w.store.registerDesignSystemContext(async (s) => `# DESIGN of ${s.title}`);
    expect(jsonOf(await create({ kind: 'presentation', title: 'Deck' }))).toMatchObject({ designSystem: '# DESIGN of Brand' });
    expect(jsonOf(await create({ content: '<p/>', title: 'Page' })).designSystem).toBeUndefined();
  });

  // P3-F wave S (F5, the owner's DL13 change): an agent asked to make something in a Space makes it there
  it('creates into the Space it names by id or name: there by reference, styled by the Space’s default, the answer naming the Space', async () => {
    const house = await w.store.create({ kind: 'design_system', title: 'House' }, HUMAN);
    const brand = await w.store.create({ kind: 'design_system', title: 'Brand' }, HUMAN);
    const sitting = await w.store.createSpace({ name: 'P3 sitting' });
    const plain = await w.store.createSpace({ name: 'Plain' });
    await w.store.setDefaults({ owner: house.id, spaces: { [sitting.id]: brand.id } });
    w.store.registerDesignSystemContext(async (s) => `# DESIGN of ${s.title}`);

    const deck = ArtifactCreateResultSchema.parse(jsonOf(await create({ kind: 'presentation', title: 'Deck', space: 'P3 sitting' })));
    expect(deck).toMatchObject({ spaceId: sitting.id, spaceName: 'P3 sitting', designSystem: '# DESIGN of Brand' });
    expect(w.store.get(deck.artifactId)).toMatchObject({ spaceId: sitting.id });
    expect(w.store.get(deck.artifactId)!.designSystemId).toBeUndefined(); // the Space's default governs by reference (Decision Log 42)
    const design = ArtifactCreateResultSchema.parse(jsonOf(await create({ kind: 'design', title: 'Site', space: 'plain' }))); // a name in another case
    expect(design).toMatchObject({ spaceId: plain.id, spaceName: 'Plain', designSystem: '# DESIGN of House' }); // a Space with no default: the owner's
    const page = ArtifactCreateResultSchema.parse(jsonOf(await create({ content: '<p/>', title: 'Page', space: plain.id })));
    expect(page).toMatchObject({ spaceId: plain.id, spaceName: 'Plain' });
    expect(w.store.list({ spaceId: plain.id }).map((a) => a.title).sort()).toEqual(['Page', 'Site']);
    const loose = ArtifactCreateResultSchema.parse(jsonOf(await create({ kind: 'presentation', title: 'Loose' })));
    expect(loose).not.toHaveProperty('spaceId');
    expect(loose.designSystem).toBe('# DESIGN of House');
  });

  it('refuses a Space it cannot find, naming it and the Spaces there are, and a name two Spaces share, writing nothing', async () => {
    await w.store.createSpace({ name: 'Work' });
    const missing = textOf(await create({ kind: 'presentation', title: 'Deck', space: 'P3 sitting' }));
    expect(missing).toContain('no Space "P3 sitting"');
    expect(missing).toContain('"Work"');
    expect(artifactRefusalOf(missing)).toEqual({ reason: 'notFound', space: 'P3 sitting' });
    const twin = await w.store.createSpace({ name: 'Work' });
    const shared = textOf(await create({ content: '<p/>', title: 'Page', space: 'Work' }));
    expect(artifactRefusalOf(shared)).toEqual({ reason: 'invalid', space: 'Work' });
    expect(shared).toContain(twin.id);
    expect(rows('SELECT id FROM artifacts')).toEqual([]);
  });

  // UX wave U10b (l6-artifacts-08): the person's design-system choice reaches the agent's create
  it('binds a presentation or design to the design system it names, by id, by title, or by title in another case and spacing; the guide is that system’s', async () => {
    const house = await w.store.create({ kind: 'design_system', title: 'House' }, HUMAN);
    const harbor = await w.store.create({ kind: 'design_system', title: 'Harbor Light' }, HUMAN);
    const sitting = await w.store.createSpace({ name: 'P3 sitting' });
    await w.store.setDefaults({ owner: house.id, spaces: { [sitting.id]: house.id } });
    w.store.registerDesignSystemContext(async (s) => `# DESIGN of ${s.title}`);

    const byId = ArtifactCreateResultSchema.parse(jsonOf(await create({ kind: 'presentation', title: 'Deck', designSystem: harbor.id })));
    expect(byId.designSystem).toBe('# DESIGN of Harbor Light');
    expect(w.store.get(byId.artifactId)!.designSystemId).toBe(harbor.id); // its own system, ahead of the defaults
    const byTitle = ArtifactCreateResultSchema.parse(jsonOf(await create({ kind: 'design', title: 'Site', designSystem: 'Harbor Light', space: 'P3 sitting' })));
    expect(byTitle).toMatchObject({ spaceId: sitting.id, designSystem: '# DESIGN of Harbor Light' }); // over the Space's default
    expect(w.store.get(byTitle.artifactId)!.designSystemId).toBe(harbor.id);
    const loosely = ArtifactCreateResultSchema.parse(jsonOf(await create({ kind: 'presentation', title: 'Deck 2', designSystem: ' harborlight ' })));
    expect(w.store.get(loosely.artifactId)!.designSystemId).toBe(harbor.id);
    const unbound = ArtifactCreateResultSchema.parse(jsonOf(await create({ kind: 'presentation', title: 'Deck 3' })));
    expect(w.store.get(unbound.artifactId)!.designSystemId).toBeUndefined(); // without it, none is set, as before
    expect(unbound.designSystem).toBe('# DESIGN of House');
  });

  it('answers a repeated create that named a design system from its ledger, the system renamed meanwhile', async () => {
    const harbor = await w.store.create({ kind: 'design_system', title: 'Harbor' }, HUMAN);
    w.store.registerDesignSystemContext(async (s) => `# DESIGN of ${s.title}`);
    const ctx = w.ctx({ toolUseId: 'toolu_bound' as ToolUseId });
    const first = await artifactCreateTool(w.deps()).call({ kind: 'presentation', title: 'Deck', designSystem: 'Harbor' }, ctx);
    expect(jsonOf(first)).toMatchObject({ designSystem: '# DESIGN of Harbor' });
    await w.store.update(harbor.id, { title: 'Harbor 2' }); // the name no longer resolves
    expect(await artifactCreateTool(w.deps()).call({ kind: 'presentation', title: 'Deck', designSystem: 'Harbor' }, ctx)).toEqual(first);
  });

  it('refuses a design system on an HTML page, a file or a design system, writing nothing', async () => {
    const harbor = await w.store.create({ kind: 'design_system', title: 'Harbor' }, HUMAN);
    writeFileSync(join(w.cwd, 'report.pdf'), '%PDF-1.4');
    const before = rows('SELECT id FROM artifacts').length;
    expect(textOf(await create({ content: '<p/>', title: 'Page', designSystem: harbor.id }))).toBe('artifact_create: kind "html" takes no design system; designSystem is for document, presentation, design, dashboard');
    expect(textOf(await create({ kind: 'file', path: 'report.pdf', title: 'Report', designSystem: 'Harbor' }))).toBe(TOOL_ERRORS.designSystemNotForKind('file'));
    expect(textOf(await create({ kind: 'design_system', title: 'Brand', designSystem: 'Harbor' }))).toBe(TOOL_ERRORS.designSystemNotForKind('design_system'));
    expect(rows('SELECT id FROM artifacts').length).toBe(before);
  });

  it('refuses a design system it cannot find, naming the live ones, and a title two systems share, naming their ids, writing nothing', async () => {
    const harbor = await w.store.create({ kind: 'design_system', title: 'Harbor' }, HUMAN);
    const gone = await w.store.create({ kind: 'design_system', title: 'Retired' }, HUMAN);
    await w.store.delete(gone.id);
    const page = await w.store.create({ kind: 'document', title: 'Harbour' }, HUMAN); // not a design system, though named so
    const before = rows('SELECT id FROM artifacts').length;
    expect(textOf(await create({ kind: 'presentation', title: 'Deck', designSystem: 'Harbour' }))).toBe(TOOL_ERRORS.noDesignSystem('Harbour', ['Harbor']));
    expect(textOf(await create({ kind: 'presentation', title: 'Deck', designSystem: page.id }))).toBe(TOOL_ERRORS.noDesignSystem(page.id, ['Harbor']));
    expect(textOf(await create({ kind: 'design', title: 'Site', designSystem: 'Retired' }))).toBe(TOOL_ERRORS.noDesignSystem('Retired', ['Harbor']));
    const twin = await w.store.create({ kind: 'design_system', title: 'Harbor' }, HUMAN);
    const shared = textOf(await create({ kind: 'presentation', title: 'Deck', designSystem: 'harbor' }));
    expect(shared).toBe(TOOL_ERRORS.designSystemAmbiguous('harbor', [harbor.id, twin.id].sort()));
    expect(rows('SELECT id FROM artifacts').length).toBe(before + 1); // the twin alone
  });

  // the architect's ruling (2026-11-15): reachable, since the bundled systems are not seeded again into a store that once held one
  it('refuses a design system in a library that has none, saying there are none', async () => {
    const gone = await w.store.create({ kind: 'design_system', title: 'Harbor' }, HUMAN);
    await w.store.delete(gone.id);
    expect(textOf(await create({ kind: 'presentation', title: 'Deck', designSystem: 'Harbor' }))).toBe('artifact_create: no design system "Harbor"; there are no design systems');
    expect(w.store.list({ kind: 'presentation' })).toEqual([]);
  });

  it('refuses a document’s markdown content, which P3-B’s document create serves, writing nothing', async () => {
    const result = await create({ kind: 'document', title: 'Notes', content: '# Notes' });
    expect(artifactRefusalOf(textOf(result))).toMatchObject({ reason: 'invalid', kind: 'document' });
    expect(rows('SELECT id FROM artifacts')).toEqual([]);
  });

  it('answers unavailable when the store did not open', async () => {
    const result = await artifactCreateTool(w.deps({ artifacts: () => null })).call({ content: '<p/>', title: 'X' }, w.ctx());
    expect(artifactRefusalOf(textOf(result))).toEqual({ reason: 'unavailable' });
  });
});

describe('artifact_list', () => {
  it('lists what the session and the sessions above it are linked to, newest first, with revision and last editor; scope all lists the library', async () => {
    const PARENT = 'app-parent' as AppSessionId;
    const mine = jsonOf(await create({ handle: 'mine', content: '<p/>', title: 'Mine' }));
    const theirs = jsonOf(await create({ handle: 'theirs', content: '<p/>', title: 'Theirs' }, { appSessionId: PARENT }));
    const stranger = jsonOf(await create({ content: '<p/>', title: 'Stranger' }, { appSessionId: 'app-stranger' as AppSessionId }));
    const human = await w.store.create({ kind: 'design', title: 'Human' }, HUMAN);
    await w.service.writeAs(human.id, HUMAN, (doc) => doc.get('files').setAttr('a.md', 'x'));

    const own = ArtifactListResultSchema.parse(jsonOf(await list()));
    expect(own.artifacts.map((a) => a.title)).toEqual(['Mine']);
    const scoped = ArtifactListResultSchema.parse(jsonOf(await list({}, { artifactScope: [PARENT] })));
    expect(scoped.artifacts.map((a) => a.title)).toEqual(['Theirs', 'Mine']);
    expect(scoped.artifacts[0]).toMatchObject({ id: theirs.artifactId, handle: 'theirs', kind: 'html', revision: theirs.revision, lastEditor: { by: 'another session', appSessionId: PARENT } });
    expect(scoped.artifacts[1]).toMatchObject({ id: mine.artifactId, lastEditor: { by: 'this session' } });
    const all = ArtifactListResultSchema.parse(jsonOf(await list({ scope: 'all' })));
    expect(all.artifacts.map((a) => a.title).sort()).toEqual(['Human', 'Mine', 'Stranger', 'Theirs']);
    expect(all.artifacts.find((a) => a.id === human.id)).toMatchObject({ kind: 'design', lastEditor: { by: 'user' } });
    expect(all.artifacts.find((a) => a.id === stranger.artifactId)).not.toHaveProperty('handle');
    expect(ArtifactListResultSchema.parse(jsonOf(await list({ scope: 'all', kind: 'design' }))).artifacts.map((a) => a.title)).toEqual(['Human']);
    expect(ArtifactListResultSchema.parse(jsonOf(await list({ scope: 'all', query: 'the' }))).artifacts.map((a) => a.title)).toEqual(['Theirs']);
  });

  it('names the Space each listed artifact is in (F5, obs 6)', async () => {
    const sitting = await w.store.createSpace({ name: 'P3 sitting' });
    const inSpace = jsonOf(await create({ kind: 'presentation', title: 'Deck', space: sitting.id }));
    const loose = jsonOf(await create({ content: '<p/>', title: 'Page' }));
    const listed = ArtifactListResultSchema.parse(jsonOf(await list())).artifacts;
    expect(listed.find((a) => a.id === inSpace.artifactId)).toMatchObject({ spaceId: sitting.id, spaceName: 'P3 sitting' });
    expect(listed.find((a) => a.id === loose.artifactId)).not.toHaveProperty('spaceId');
    expect(ArtifactListResultSchema.parse(jsonOf(await list({ scope: 'all', spaceId: sitting.id }))).artifacts.map((a) => a.title)).toEqual(['Deck']);
  });

  it('takes E2’s empty call', async () => {
    expect(jsonOf(await list({}))).toEqual({ status: 'listed', artifacts: [] });
  });
});

describe('artifact_describe_type', () => {
  it('runs a system’s canon checks for the agent and identifies violations without human GUI work', async () => {
    const files = { ...defaultSystem('maws')!.files, 'DESIGN.md': '# Review style\n\n## 8. Hard don’ts\n- No gradients. [check: no-gradient]', 'components/card.html': '<div style="background: linear-gradient(red, blue)">Review</div>' };
    const system = await w.store.create({ kind: 'design_system', title: 'Review style', initial: (doc) => { writeSystem(doc, files, { route: 'blank', at: 1 }); } }, HUMAN);
    const result = ArtifactDescribeTypeResultSchema.parse(jsonOf(await artifactDescribeTypeTool(w.deps()).call({ kind: 'design_system', artifact: system.id }, w.ctx())));
    expect(result.designCheck?.violations).toContainEqual(expect.objectContaining({ unit: 'components/card.html', rule: 'no-gradient' }));
  });

  it('inspects an existing artifact after a move, honoring explicit, Space and owner defaults rather than a new-create default', async () => {
    const owner = await w.store.create({ kind: 'design_system', title: 'Owner' }, HUMAN);
    const brand = await w.store.create({ kind: 'design_system', title: 'Space brand' }, HUMAN);
    const explicit = await w.store.create({ kind: 'design_system', title: 'Explicit' }, HUMAN);
    const space = await w.store.createSpace({ name: 'Launch' });
    await w.store.setDefaults({ owner: owner.id, spaces: { [space.id]: brand.id } });
    w.store.registerDesignSystemContext(async (system) => `LAW:${system.title}`);
    const deck = ArtifactCreateResultSchema.parse(jsonOf(await create({ kind: 'presentation', title: 'Deck', handle: 'deck' })));
    const describe = () => artifactDescribeTypeTool(w.deps()).call({ kind: 'presentation', artifact: 'deck' }, w.ctx());
    expect(jsonOf(await describe())).toMatchObject({ artifactId: deck.artifactId, designSystem: 'LAW:Owner', home: 'General' });
    await w.store.update(deck.artifactId, { spaceId: space.id });
    expect(jsonOf(await describe())).toMatchObject({ artifactId: deck.artifactId, designSystem: 'LAW:Space brand', home: 'Launch' });
    await w.store.update(deck.artifactId, { designSystemId: explicit.id });
    expect(jsonOf(await describe())).toMatchObject({ designSystem: 'LAW:Explicit' });
    const wrong = await artifactDescribeTypeTool(w.deps()).call({ kind: 'document', artifact: deck.artifactId }, w.ctx());
    expect(wrong.isError).toBe(true);
    expect(textOf(wrong)).toContain('presentation');
  });

  // UX wave U10b (M10, §E.4): `space` describes a new artifact in that Space
  it('describes a new artifact in the Space it names, by id or name: its home and the Space’s default; an unknown Space is refused; an artifact named too governs', async () => {
    const owner = await w.store.create({ kind: 'design_system', title: 'Owner' }, HUMAN);
    const brand = await w.store.create({ kind: 'design_system', title: 'Space brand' }, HUMAN);
    const launch = await w.store.createSpace({ name: 'Launch' });
    await w.store.createSpace({ name: 'Plain' });
    await w.store.setDefaults({ owner: owner.id, spaces: { [launch.id]: brand.id } });
    w.store.registerDesignSystemContext(async (system) => `LAW:${system.title}`);
    const describe = (args: Record<string, unknown>) => artifactDescribeTypeTool(w.deps()).call(args, w.ctx());
    expect(ArtifactDescribeTypeResultSchema.parse(jsonOf(await describe({ kind: 'presentation', space: 'Launch' })))).toEqual({ status: 'described', kind: 'presentation', ...KIND_GUIDES.presentation, home: 'Launch', designSystem: 'LAW:Space brand' });
    expect(jsonOf(await describe({ kind: 'document', space: launch.id }))).toMatchObject({ home: 'Launch', designSystem: 'LAW:Space brand' });
    expect(jsonOf(await describe({ kind: 'design', space: 'plain' }))).toMatchObject({ home: 'Plain', designSystem: 'LAW:Owner' }); // a Space with no default: the owner's
    expect(jsonOf(await describe({ kind: 'html', space: 'Launch' }))).toEqual({ status: 'described', kind: 'html', ...KIND_GUIDES.html, home: 'Launch' });
    const unknown = await describe({ kind: 'document', space: 'Nowhere' });
    expect(unknown.isError).toBe(true);
    expect(artifactRefusalOf(textOf(unknown))).toMatchObject({ reason: 'notFound', space: 'Nowhere' });
    expect(textOf(unknown)).toMatch(/no Space "Nowhere"; the Spaces are ("Launch", "Plain"|"Plain", "Launch")/); // created in one millisecond, two Spaces list in id order (ORDER BY createdAt, id)
    const deck = ArtifactCreateResultSchema.parse(jsonOf(await create({ kind: 'presentation', title: 'Deck', handle: 'deck' })));
    expect(jsonOf(await describe({ kind: 'presentation', artifact: 'deck', space: 'Launch' }))).toMatchObject({ artifactId: deck.artifactId, home: 'General', designSystem: 'LAW:Owner' });
  });

  it('returns the kind’s guide and format reference, placeholders included', async () => {
    for (const kind of ['html', 'document', 'presentation'] as const) {
      expect(ArtifactDescribeTypeResultSchema.parse(jsonOf(await artifactDescribeTypeTool().call({ kind }, w.ctx())))).toEqual({ status: 'described', kind, ...KIND_GUIDES[kind] });
    }
    expect((await artifactDescribeTypeTool().call({ kind: 'spreadsheet' }, w.ctx())).isError).toBe(true);
  });

  it('attaches the governing design system’s guide for a document, presentation or design, as the chain names it (Decision Log 42)', async () => {
    const system = await w.store.create({ kind: 'design_system', title: 'Brand' }, HUMAN);
    w.store.registerDesignSystemContext(async (s) => `LAW:${s.title}`);
    const describe = async (kind: string) => jsonOf(await artifactDescribeTypeTool(w.deps()).call({ kind }, w.ctx()));
    expect((await describe('document')).designSystem).toBeUndefined(); // A's chain before registration: no default set, nothing governs
    await w.store.setDefaults({ owner: system.id, spaces: {} });
    expect(ArtifactDescribeTypeResultSchema.parse(await describe('design'))).toEqual({ status: 'described', kind: 'design', ...KIND_GUIDES.design, designSystem: 'LAW:Brand' });
    expect((await describe('html')).designSystem).toBeUndefined(); // only the kinds a design system styles

    let answer: { id: string } | { builtin: 'maws' } = { builtin: 'maws' };
    w.store.registerDesignSystemChain({ governing: () => answer });
    expect((await describe('presentation')).designSystem).toBeUndefined(); // the bundled floor: nothing attached, no guide made up
    answer = { id: system.id };
    expect((await describe('presentation')).designSystem).toBe('LAW:Brand');
  });
});

describe('artifact_read', () => {
  it('reads an html page as its one file, links the session viewed and lists the versions newest first', async () => {
    const created = jsonOf(await create({ handle: 'dash', html_path: 'dashboard.html', title: 'Dashboard' }));
    const answer = ArtifactReadResultSchema.parse(jsonOf(await read({ artifact: 'dash' })));
    expect(answer).toMatchObject({ status: 'read', artifactId: created.artifactId, kind: 'html', handle: 'dash', revision: created.revision, files: { 'index.html': PAGE } });
    expect(answer.versions).toEqual([expect.objectContaining({ kind: 'import', revision: created.revision, by: 'this session' })]);
    expect(w.store.links(created.artifactId as string).map((l) => l.role).sort()).toEqual(['created', 'viewed']);
    expect(ArtifactReadResultSchema.parse(jsonOf(await read({ artifact: created.artifactId })))).toMatchObject({ files: { 'index.html': PAGE } });
  });

  it('reads an earlier html revision and a retained version read-only', async () => {
    const created = jsonOf(await create({ handle: 'dash', content: '<p>one</p>', title: 'D' }));
    const id = created.artifactId as string;
    await w.store.writeContent(id, { bytes: Buffer.from('<p>two</p>'), name: 'index.html' }, HUMAN);
    expect(jsonOf(await read({ artifact: 'dash' }))).toMatchObject({ files: { 'index.html': '<p>two</p>' } });
    expect(jsonOf(await read({ artifact: 'dash', revision: created.revision as number }))).toMatchObject({ revision: created.revision, files: { 'index.html': '<p>one</p>' } });
    const [first] = w.store.listVersions(id);
    expect(jsonOf(await read({ artifact: 'dash', version: first!.id }))).toMatchObject({ version: { id: first!.id, kind: 'import' }, files: { 'index.html': '<p>one</p>' } });
    expect(artifactRefusalOf(textOf(await read({ artifact: 'dash', version: 999 })))).toMatchObject({ reason: 'notFound', version: 999 });
  });

  it('reads a file kind’s files, all or the named ones, and a document’s root types as JSON', async () => {
    const design = jsonOf(await create({ kind: 'design', title: 'Site', files: { 'a.html': 'A', 'b.css': 'B' } }));
    expect(jsonOf(await read({ artifact: design.artifactId, paths: ['b.css', 'nope.css'] }))).toMatchObject({ files: { 'b.css': 'B' }, missing: ['nope.css'] });
    const doc = await w.store.create({ kind: 'document', title: 'Notes' }, HUMAN);
    await w.service.writeAs(doc.id, HUMAN, (d) => {
      d.get('root').setAttr('title', 'Notes');
      d.get('root').insert(0, 'hello');
    });
    const answer = ArtifactReadResultSchema.parse(jsonOf(await read({ artifact: doc.id })));
    expect(answer.json).toEqual({ root: { attrs: { title: 'Notes' }, children: ['hello'] } });
    expect(answer.files).toBeUndefined();
  });

  it('reads a file artifact’s metadata, with its text when it is a small text file', async () => {
    writeFileSync(join(w.cwd, 'notes.txt'), 'plain notes');
    writeFileSync(join(w.cwd, 'blob.bin'), Buffer.from([0, 1, 2, 0xff]));
    const text = jsonOf(await create({ kind: 'file', path: 'notes.txt', title: 'Notes' }));
    const blob = jsonOf(await create({ kind: 'file', path: 'blob.bin', title: 'Blob' }));
    expect(jsonOf(await read({ artifact: text.artifactId }))).toMatchObject({ file: { name: 'notes.txt', path: join(w.cwd, 'notes.txt'), size: 11, exists: true, text: 'plain notes' } });
    expect((jsonOf(await read({ artifact: blob.artifactId })) as { file: Record<string, unknown> }).file).not.toHaveProperty('text');
  });

  it('refuses an artifact no session of the lineage holds', async () => {
    expect(textOf(await read({ artifact: 'nope' }))).toBe(TOOL_ERRORS.noArtifact('artifact_read', 'nope'));
  });

  it('reads from a store a newer MAWS wrote (read-only), linking nothing, while a publish there is still refused (Decision Log 12, 24e)', async () => {
    const page = jsonOf<{ artifactId: string; revision: number }>(await create({ handle: 'dash', content: '<p>one</p>', title: 'D' }));
    const site = jsonOf<{ artifactId: string }>(await create({ kind: 'design', title: 'Site', files: { 'a.html': 'A' } }));
    const readOnly = reopenNewer();
    try {
      const deps = w.deps({ artifacts: () => readOnly.store });
      expect(jsonOf(await artifactReadTool(deps).call({ artifact: 'dash' }, w.ctx()))).toMatchObject({ artifactId: page.artifactId, files: { 'index.html': '<p>one</p>' } });
      expect(jsonOf(await artifactReadTool(deps).call({ artifact: site.artifactId }, w.ctx()))).toMatchObject({ files: { 'a.html': 'A' } });
      expect(readOnly.store.links(page.artifactId).map((l) => l.role)).toEqual(['created']);
      const published = await artifactPublishTool(deps).call({ artifact: 'dash', baseRevision: page.revision, files: { 'index.html': '<p>two</p>' } }, w.ctx());
      expect(artifactRefusalOf(textOf(published))).toMatchObject({ reason: 'unavailable' });
    } finally {
      readOnly.close();
    }
  });
});

// The world's store reopened as an older MAWS opens a store a newer one wrote (user_version above its migrations):
// read-only (Decision Log 12).
function reopenNewer(): { store: ArtifactStore; close: () => void } {
  const path = join(w.userData, 'artifacts', 'store.sqlite');
  w.store.close();
  w.service.close();
  w.storage.close();
  const db = new DatabaseSync(path);
  db.exec('PRAGMA user_version = 99');
  db.close();
  const storage = SqliteDocumentStorage.open(path, { log: () => {} });
  expect(storage.readOnly).toBe(true);
  const service = new DocumentService(storage, { kindOf: (id) => storage.kindOf(id), log: () => {} });
  const store = new ArtifactStore(service, storage, { root: join(w.userData, 'artifacts'), log: () => {} });
  return {
    store,
    close: () => {
      store.close();
      service.close();
      storage.close();
    },
  };
}

describe('artifact_upload_asset and artifact_list_assets', () => {
  it('adds a file under the working directory as an asset, idempotent by tool-use id, and lists it', async () => {
    const design = jsonOf(await create({ kind: 'design', title: 'Site' }));
    mkdirSync(join(w.cwd, 'img'));
    writeFileSync(join(w.cwd, 'img', 'logo.png'), Buffer.from([137, 80, 78, 71]));
    const upload = () => artifactUploadAssetTool(w.deps()).call({ artifact: design.artifactId, path: 'img/logo.png' }, w.ctx({ toolUseId: 'toolu_up' as ToolUseId }));
    const answer = ArtifactUploadAssetResultSchema.parse(jsonOf(await upload()));
    expect(answer).toMatchObject({ status: 'uploaded', ref: 'assets/logo.png', name: 'logo.png', size: 4 });
    expect(jsonOf(await upload())).toEqual(answer);
    const listed = ArtifactListAssetsResultSchema.parse(jsonOf(await artifactListAssetsTool(w.deps()).call({ artifact: design.artifactId }, w.ctx())));
    expect(listed.assets).toEqual([expect.objectContaining({ assetId: answer.assetId, ref: 'assets/logo.png', mime: 'image/png', size: 4 })]);
    expect(w.store.links(design.artifactId as string).map((l) => l.role).sort()).toEqual(['created', 'edited']);
  });

  it('answers a repeated upload from its ledger even after its source file is gone', async () => {
    const design = jsonOf(await create({ kind: 'design', title: 'Site' }));
    writeFileSync(join(w.cwd, 'logo.png'), 'png');
    const ctx = w.ctx({ toolUseId: 'toolu_up' as ToolUseId });
    const first = await artifactUploadAssetTool(w.deps()).call({ artifact: design.artifactId, path: 'logo.png' }, ctx);
    rmSync(join(w.cwd, 'logo.png'));
    expect(await artifactUploadAssetTool(w.deps()).call({ artifact: design.artifactId, path: 'logo.png' }, ctx)).toEqual(first);
  });

  it('refuses a path outside the working directory and a missing file', async () => {
    const design = jsonOf(await create({ kind: 'design', title: 'Site' }));
    expect(artifactRefusalOf(textOf(await artifactUploadAssetTool(w.deps()).call({ artifact: design.artifactId, path: '/etc/hosts' }, w.ctx())))).toMatchObject({ reason: 'invalid' });
    expect(textOf(await artifactUploadAssetTool(w.deps()).call({ artifact: design.artifactId, path: 'gone.png' }, w.ctx()))).toBe(TOOL_ERRORS.artifactNotAFile('artifact_upload_asset', join(w.cwd, 'gone.png')));
  });

  // P3-F (artifact-protocol finding 4): the working directory bounds where a path leads, not only its words
  it('refuses a source a link under the working directory leads out of it, and follows one that stays inside', async () => {
    const design = jsonOf(await create({ kind: 'design', title: 'Site' }));
    const outside = mkdtempSync(join(tmpdir(), 'maws-tools-outside-'));
    try {
      writeFileSync(join(outside, 'private.txt'), 'secret');
      symlinkSync(outside, join(w.cwd, 'out'));
      symlinkSync(join(outside, 'private.txt'), join(w.cwd, 'private.png'));
      for (const path of ['out/private.txt', 'private.png']) {
        const refused = await artifactUploadAssetTool(w.deps()).call({ artifact: design.artifactId, path }, w.ctx());
        expect(artifactRefusalOf(textOf(refused))).toMatchObject({ reason: 'invalid', path: join(w.cwd, path) });
      }
      expect(w.store.listAssets(design.artifactId as string)).toEqual([]);
      mkdirSync(join(w.cwd, 'img'));
      writeFileSync(join(w.cwd, 'img', 'logo.png'), 'png');
      symlinkSync(join(w.cwd, 'img'), join(w.cwd, 'pictures'));
      expect(jsonOf(await artifactUploadAssetTool(w.deps()).call({ artifact: design.artifactId, path: 'pictures/logo.png' }, w.ctx()))).toMatchObject({ status: 'uploaded', name: 'logo.png' });
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  // P3-F (artifact-protocol #3 completion): the `edited` link commits with the upload's rows or not at all
  it('links the session edited only with an upload that landed: a refused one leaves no link, nor moves an existing one', async () => {
    const design = jsonOf<{ artifactId: string }>(await create({ kind: 'design', title: 'Site' }));
    writeFileSync(join(w.cwd, 'logo.png'), 'png');
    const upload = (name?: string) => artifactUploadAssetTool(w.deps()).call({ artifact: design.artifactId, path: 'logo.png', ...(name === undefined ? {} : { name }) }, w.ctx());
    const edited = () => w.store.links(design.artifactId).filter((link) => link.role === 'edited');
    const refused = ['query-11111111-1111-4111-8111-111111111111.json', '..']; // the query snapshots' namespace; no usable name
    for (const name of refused) expect(artifactRefusalOf(textOf(await upload(name)))).toMatchObject({ reason: 'invalid' });
    expect(edited()).toEqual([]);
    expect(jsonOf(await upload())).toMatchObject({ status: 'uploaded' });
    const [link] = edited();
    await new Promise((resolve) => setTimeout(resolve, 5)); // a link written later would carry a later time
    for (const name of refused) expect(artifactRefusalOf(textOf(await upload(name)))).toMatchObject({ reason: 'invalid' });
    expect(edited()).toEqual([link]);
  });
});

// Two page objects under one page tree, the second written without a space (both forms Chromium may write).
const TWO_PAGES = '%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R >>\n2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\n3 0 obj << /Type /Page /Parent 2 0 R >>\n4 0 obj << /Type/Page /Parent 2 0 R >>\n%%EOF';

describe('artifact_export', () => {
  it('asks main’s export service for a path under the artifact’s exports and copies the file to `to` (a stubbed answer)', async () => {
    const page = jsonOf(await create({ handle: 'dash', content: '<p/>', title: 'D' }));
    const sent: ArtifactExportRequest[] = [];
    const exporter = new HostBridge<ArtifactExportRequest, ArtifactExportAnswer>({ send: (request) => sent.push(request), answerMs: 60_000 });
    const pending = artifactExportTool({ ...w.deps(), exporter }).call({ artifact: 'dash', format: 'pdf', to: 'out/dash.pdf' }, w.ctx());
    for (let i = 0; i < 200 && sent.length === 0; i++) await new Promise((r) => setTimeout(r, 1));
    const path = join(w.userData, 'artifacts', page.artifactId as string, 'exports', `${page.revision}-pdf.pdf`);
    expect(sent).toEqual([expect.objectContaining({ artifactId: page.artifactId, kind: 'html', format: 'pdf', revision: page.revision, path, appSessionId: SELF })]);
    writeFileSync(path, '%PDF-1.7');
    exporter.answer(sent[0]!.requestId, { ok: true, revision: page.revision as number, path });
    expect(jsonOf(await pending)).toEqual({ status: 'exported', artifactId: page.artifactId, format: 'pdf', revision: page.revision, path, copiedTo: join(w.cwd, 'out', 'dash.pdf') });
    expect(readFileSync(join(w.cwd, 'out', 'dash.pdf'), 'utf8')).toBe('%PDF-1.7');
    expect(sent[0]).not.toHaveProperty('pageSize'); // omitted: the exporter's own default
  });

  it('hands the paper the agent chose to main (Decision Log 42)', async () => {
    jsonOf(await create({ handle: 'dash', content: '<p/>', title: 'D' }));
    const sent: ArtifactExportRequest[] = [];
    const exporter = new HostBridge<ArtifactExportRequest, ArtifactExportAnswer>({ send: (request) => (sent.push(request), queueMicrotask(() => exporter.answer(request.requestId, { ok: true, revision: request.revision, path: request.path }))), answerMs: 60_000 });
    expect(jsonOf(await artifactExportTool({ ...w.deps(), exporter }).call({ artifact: 'dash', format: 'pdf', pageSize: 'a4' }, w.ctx()))).toMatchObject({ status: 'exported' });
    expect(sent).toEqual([expect.objectContaining({ format: 'pdf', pageSize: 'a4' })]);
    expect((await artifactExportTool({ ...w.deps(), exporter }).call({ artifact: 'dash', format: 'pdf', pageSize: 'legal' }, w.ctx())).isError).toBe(true);
  });

  // UX wave U10b (l6-artifacts-07 (b), M2 decision 5; §B.4): a pdf's answer names its page count, read by the tool server
  // from the file main wrote; no count found, or a file it cannot read, leaves the field out
  it('answers a pdf’s pages from the exported file, and names none for another format or a file with no page', async () => {
    jsonOf(await create({ handle: 'dash', content: '<p/>', title: 'D' }));
    let bytes = TWO_PAGES;
    const exporter = new HostBridge<ArtifactExportRequest, ArtifactExportAnswer>({ send: (request) => (writeFileSync(request.path, bytes), queueMicrotask(() => exporter.answer(request.requestId, { ok: true, revision: request.revision, path: request.path }))), answerMs: 60_000 });
    const tool = artifactExportTool({ ...w.deps(), exporter });
    expect(jsonOf(await tool.call({ artifact: 'dash', format: 'pdf' }, w.ctx()))).toMatchObject({ status: 'exported', format: 'pdf', pages: 2 });
    expect(jsonOf(await tool.call({ artifact: 'dash', format: 'png' }, w.ctx()))).not.toHaveProperty('pages');
    bytes = '%PDF-1.7\n%%EOF';
    expect(jsonOf(await tool.call({ artifact: 'dash', format: 'pdf' }, w.ctx()))).not.toHaveProperty('pages');
  });

  it('answers a pdf without pages when the read of its file fails, after waiting on that read', async () => {
    jsonOf(await create({ handle: 'dash', content: '<p/>', title: 'D' }));
    const exporter = new HostBridge<ArtifactExportRequest, ArtifactExportAnswer>({ send: (request) => (writeFileSync(request.path, TWO_PAGES), queueMicrotask(() => exporter.answer(request.requestId, { ok: true, revision: request.revision, path: request.path }))), answerMs: 60_000 });
    const held: { path: string; fail: (error: Error) => void }[] = [];
    reads.hold = (path) => (path.endsWith('-pdf.pdf') ? new Promise<Buffer>((_, fail) => void held.push({ path, fail })) : undefined);
    let answered = false;
    const pending = artifactExportTool({ ...w.deps(), exporter }).call({ artifact: 'dash', format: 'pdf' }, w.ctx()).then((answer) => ((answered = true), answer));
    for (let i = 0; i < 200 && held.length === 0; i++) await new Promise((r) => setTimeout(r, 1));
    expect(held).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 1));
    expect(answered).toBe(false); // the tool waits on the file's read
    held[0]!.fail(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }));
    const answer = jsonOf(await pending);
    expect(answer).toMatchObject({ status: 'exported', format: 'pdf', path: held[0]!.path });
    expect(answer).not.toHaveProperty('pages');
  });

  it('counts the page objects of a pdf as Chromium writes them, never its page tree or labels', () => {
    const latin1 = (text: string) => Uint8Array.from(text, (ch) => ch.charCodeAt(0));
    expect(countPdfPages(latin1(TWO_PAGES))).toBe(2);
    expect(countPdfPages(latin1('%PDF-1.7\n1 0 obj << /Type /Pages /Kids [] /Count 0 >>\n2 0 obj << /Type /PageLabel >>\n%%EOF'))).toBeNull();
    expect(countPdfPages(new Uint8Array())).toBeNull();
    expect(countPdfPages(Uint8Array.from([0xff, 0xfe, ...latin1('<< /Type /Page >>'), 0x00, 0xc3]))).toBe(1);
  });

  // P3-C M9 (H2-4): a presentation's PPTX faces travel to main as the agent named them
  it('hands the PPTX font variant the agent chose to main, and refuses one it does not know', async () => {
    jsonOf(await create({ handle: 'dash', content: '<p/>', title: 'D' }));
    const sent: ArtifactExportRequest[] = [];
    const exporter = new HostBridge<ArtifactExportRequest, ArtifactExportAnswer>({ send: (request) => (sent.push(request), queueMicrotask(() => exporter.answer(request.requestId, { ok: true, revision: request.revision, path: request.path }))), answerMs: 60_000 });
    expect(jsonOf(await artifactExportTool({ ...w.deps(), exporter }).call({ artifact: 'dash', format: 'pptx', fonts: 'basic' }, w.ctx()))).toMatchObject({ status: 'exported' });
    expect(sent).toEqual([expect.objectContaining({ format: 'pptx', fonts: 'basic' })]);
    expect((await artifactExportTool({ ...w.deps(), exporter }).call({ artifact: 'dash', format: 'pptx', fonts: 'serif' }, w.ctx())).isError).toBe(true);
  });

  // fix wave 1 (the review's finding 3, Decision Log 44b): the answer names the snapshot main exported
  it('answers the revision and path main exported (a document that moved since), the remote requests it refused, and refuses a path outside its exports', async () => {
    const plan = await w.store.create({ kind: 'document', title: 'Plan' }, HUMAN);
    let answer: (request: ArtifactExportRequest) => ArtifactExportAnswer = (request) => ({ ok: true, revision: request.revision + 3, path: join(dirname(request.path), `${request.revision + 3}-pdf.pdf`), blockedRequests: 2 });
    const exporter = new HostBridge<ArtifactExportRequest, ArtifactExportAnswer>({ send: (request) => queueMicrotask(() => exporter.answer(request.requestId, answer(request))), answerMs: 60_000 });
    const exported = jsonOf(await artifactExportTool({ ...w.deps(), exporter }).call({ artifact: plan.id, format: 'pdf' }, w.ctx()));
    expect(exported).toEqual({ status: 'exported', artifactId: plan.id, format: 'pdf', revision: 3, path: join(w.userData, 'artifacts', plan.id, 'exports', '3-pdf.pdf'), blockedRequests: 2 });
    answer = (request) => ({ ok: true, revision: request.revision, path: join(w.cwd, 'elsewhere.pdf') });
    expect(textOf(await artifactExportTool({ ...w.deps(), exporter }).call({ artifact: plan.id, format: 'pdf' }, w.ctx()))).toMatch(/outside/);
  });

  // P3-F (artifact-protocol finding 4): a copy is never written through a link out of the working directory
  it('refuses a `to` a link under the working directory leads out of it, or that is a link itself, before asking main', async () => {
    jsonOf(await create({ handle: 'dash', content: '<p/>', title: 'D' }));
    const outside = mkdtempSync(join(tmpdir(), 'maws-tools-outside-'));
    try {
      writeFileSync(join(outside, 'report.pdf'), 'theirs');
      symlinkSync(outside, join(w.cwd, 'out'));
      symlinkSync(join(outside, 'report.pdf'), join(w.cwd, 'report.pdf'));
      const sent: ArtifactExportRequest[] = [];
      const exporter = new HostBridge<ArtifactExportRequest, ArtifactExportAnswer>({ send: (request) => (sent.push(request), writeFileSync(request.path, '%PDF-1.7'), queueMicrotask(() => exporter.answer(request.requestId, { ok: true, revision: request.revision, path: request.path }))), answerMs: 60_000 });
      for (const to of ['out/report.pdf', 'out/new/report.pdf', 'report.pdf']) {
        const refused = await artifactExportTool({ ...w.deps(), exporter }).call({ artifact: 'dash', format: 'pdf', to }, w.ctx());
        expect(artifactRefusalOf(textOf(refused))).toMatchObject({ reason: 'invalid', path: join(w.cwd, to) });
      }
      expect(sent).toEqual([]);
      expect(readFileSync(join(outside, 'report.pdf'), 'utf8')).toBe('theirs');
      expect(existsSync(join(outside, 'new'))).toBe(false);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('refuses the copy when its directory became a link out of the working directory while main exported', async () => {
    jsonOf(await create({ handle: 'dash', content: '<p/>', title: 'D' }));
    const outside = mkdtempSync(join(tmpdir(), 'maws-tools-outside-'));
    try {
      writeFileSync(join(outside, 'report.pdf'), 'theirs');
      mkdirSync(join(w.cwd, 'out'));
      const exporter = new HostBridge<ArtifactExportRequest, ArtifactExportAnswer>({
        send: (request) => {
          writeFileSync(request.path, '%PDF-1.7');
          rmSync(join(w.cwd, 'out'), { recursive: true });
          symlinkSync(outside, join(w.cwd, 'out'));
          queueMicrotask(() => exporter.answer(request.requestId, { ok: true, revision: request.revision, path: request.path }));
        },
        answerMs: 60_000,
      });
      const refused = textOf(await artifactExportTool({ ...w.deps(), exporter }).call({ artifact: 'dash', format: 'pdf', to: 'out/report.pdf' }, w.ctx()));
      expect(refused).toMatch(/^artifact_export: exported to .+, but the copy to .+ failed: .+outside the working directory/);
      expect(readFileSync(join(outside, 'report.pdf'), 'utf8')).toBe('theirs');
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('answers exportUnavailable for a pair main has no exporter for, and in a build without the service', async () => {
    jsonOf(await create({ handle: 'dash', content: '<p/>', title: 'D' }));
    const exporter = new HostBridge<ArtifactExportRequest, ArtifactExportAnswer>({ send: (request) => queueMicrotask(() => exporter.answer(request.requestId, { ok: false, unavailable: true, error: 'no docx for html' })), answerMs: 60_000 });
    expect(artifactRefusalOf(textOf(await artifactExportTool({ ...w.deps(), exporter }).call({ artifact: 'dash', format: 'docx' }, w.ctx())))).toEqual({ reason: 'exportUnavailable', format: 'docx', kind: 'html' });
    expect(artifactRefusalOf(textOf(await artifactExportTool(w.deps()).call({ artifact: 'dash', format: 'pdf' }, w.ctx())))).toMatchObject({ reason: 'exportUnavailable' });
    const closed = new HostBridge<ArtifactExportRequest, ArtifactExportAnswer>({ send: () => {}, answerMs: 60_000, hasClient: () => false });
    expect(textOf(await artifactExportTool({ ...w.deps(), exporter: closed }).call({ artifact: 'dash', format: 'pdf' }, w.ctx()))).toBe(TOOL_ERRORS.appNotOpen('artifact_export'));
    expect(existsSync(join(w.cwd, 'out'))).toBe(false);
  });
});

// UX wave U10b (§A.1): the one reader of an html source, artifact_create's steps taken out unchanged, which
// artifact_publish's path uses too: relative to the working folder or absolute, .html or .htm, a regular file
describe('readHtmlSource', () => {
  it('reads the file as it is, named by its own name, at the path it resolved', async () => {
    const raw = Buffer.from([0x3c, 0x70, 0x3e, 0xff, 0xfe, 0x3c, 0x2f, 0x70, 0x3e]);
    writeFileSync(join(w.cwd, 'Raw.HTM'), raw);
    const read = await readHtmlSource('artifact_publish', w.cwd, 'Raw.HTM');
    expect(read).toEqual({ bytes: raw, name: 'Raw.HTM', source: join(w.cwd, 'Raw.HTM') });
    expect(await readHtmlSource('artifact_create', '/elsewhere', join(w.cwd, 'dashboard.html'))).toMatchObject({ name: 'dashboard.html', source: join(w.cwd, 'dashboard.html') });
  });

  it('refuses what is not a regular .html or .htm file in the calling tool’s name', async () => {
    writeFileSync(join(w.cwd, 'notes.txt'), 'x');
    mkdirSync(join(w.cwd, 'folder.html'));
    await expect(readHtmlSource('artifact_publish', w.cwd, 'notes.txt')).rejects.toMatchObject({ text: TOOL_ERRORS.notHtml('artifact_publish', join(w.cwd, 'notes.txt')) });
    await expect(readHtmlSource('artifact_publish', w.cwd, 'gone.html')).rejects.toMatchObject({ text: TOOL_ERRORS.artifactNotAFile('artifact_publish', join(w.cwd, 'gone.html')) });
    await expect(readHtmlSource('artifact_create', w.cwd, 'folder.html')).rejects.toMatchObject({ text: TOOL_ERRORS.artifactNotAFile('artifact_create', join(w.cwd, 'folder.html')) });
  });
});
