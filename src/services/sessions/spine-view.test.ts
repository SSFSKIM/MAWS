// The in-process backing of the spine's view (P5 O3-C, Interfaces §B's table): the view's own rules (both project sets,
// availability in a refused run) hold over a real index and read model.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { AcquireOutcome } from '@shared/sessions/setup';
import { project } from '../../../test/support/builders';
import { fakeBus, type FakeBus } from '../../../test/support/fake-bus';
import { summary, tempDir } from '../../../test/support/index-fixture';
import { Index } from '../index/index';
import { SessionReadModel } from './read-model';
import { createSpineView, type SpineViewDeps } from './spine-view';

const A = 'app-a' as AppSessionId;

describe('the in-process view', () => {
  let dir: ReturnType<typeof tempDir>;
  let index: Index;
  let model: SessionReadModel;
  let bus: FakeBus;
  beforeEach(() => {
    dir = tempDir();
    index = new Index(join(dir.path, 'index.sqlite'));
    model = new SessionReadModel('index');
    bus = fakeBus();
  });
  afterEach(() => {
    index.close();
    dir.dispose();
  });

  const deps = (over: Partial<SpineViewDeps> = {}): SpineViewDeps => ({
    mode: 'index',
    model,
    index,
    intents: { get: () => null, list: () => [] },
    tap: bus.onEmitted,
    acquire: async () => ({ status: 'ready' }) as AcquireOutcome,
    ...over,
  });

  // P5 O3-D M1 (D13): both sets from session.projects.changed (`rows` filled by the index source), the index read once at
  // the start, as the mirror reads its snapshot (Interfaces §F)
  it('keeps both project sets from session.projects.changed: the listing, and every row when the event carries them', () => {
    const work = join(dir.path, 'work');
    const added = index.projects.add(mkdirOf(join(work, 'added')));
    const view = createSpineView(deps()).view;
    let changes = 0;
    view.on('projects', () => (changes += 1));
    expect(view.projectRows().map((p) => p.id)).toEqual([added.id]); // read at the start
    index.projects.hide(added.id);
    expect(changes).toBe(0); // the index's own change is the source's to tell, on the event
    const listed = [project('listed', 0)];
    bus.emit('session.projects.changed', { projects: listed, revision: 7, rows: index.projects.list({ includeHidden: true }) });
    expect(changes).toBe(1);
    expect(view.projects()).toEqual(listed);
    expect(view.project(added.id)).toMatchObject({ id: added.id, hidden: true }); // a hidden project, marked hidden
    bus.emit('session.projects.changed', { projects: [], revision: 8 }); // no rows: the rows stand
    expect(changes).toBe(2);
    expect(view.projects()).toEqual([]);
    expect(view.projectRows().map((p) => p.id)).toEqual([added.id]);
    expect(view.project('nowhere' as ProjectId)).toBeNull();
  });

  it('over a real index: a discovered project whose only transcript was removed is in projectRows and project(id), not projects', () => {
    const directory = mkdirOf(join(dir.path, 'discovered'));
    const { record: discovered } = index.sessions.upsertFromSummary(summary({ directory }));
    index.sessions.markTranscriptRemoved(discovered.engineSessionId!);
    const view = createSpineView(deps()).view;
    const id = discovered.projectId!;
    expect(view.projects().map((p) => p.id)).not.toContain(id);
    expect(view.projectRows().map((p) => p.id)).toContain(id);
    expect(view.project(id)).toMatchObject({ id, directory });
  });

  it('names the refusal in a refused run: no projects, no linked paths, and acquire rejects as main’s would', async () => {
    const refused = new Index(join(dir.path, 'refused.sqlite'), { refused: 'another MAWS holds spine.lock' });
    const view = createSpineView(deps({ index: refused, acquire: () => Promise.reject(new Error('MAWS cannot reach its sessions this run: another MAWS holds spine.lock')) })).view;
    expect(view.unavailable()).toBe(refused.unavailable);
    expect(view.unavailable()).toContain('another MAWS holds spine.lock');
    expect([view.projects(), view.projectRows()]).toEqual([[], []]);
    await expect(view.fileLinkedPaths(A)).resolves.toEqual([]);
    await expect(view.acquire(A, 'send')).rejects.toThrow('MAWS cannot reach its sessions this run');
    refused.close();
  });
});

function mkdirOf(path: string): string {
  mkdirSync(path, { recursive: true });
  return path;
}
