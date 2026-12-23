// The state a document tab owns (M8 of docs/doperpowers/plans/2026-10-12-p3-b-documents.md, D13; L's `createState` and
// `dispose`; X32's lifetime rule): the replica it opens and keeps, its saved state and open threads, the artifact's row
// (title, the last view read before this showing, the suggestions setting), the rail the header toggles, an export's
// progress, the close guard reading all of it, and the handle kept alive until a comment's sends settle.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LETTER_SYSTEM } from '../../test-support/page-systems'; // UX wave U10b
import type { AppSessionId } from '@shared/graph/ids';
import { MemoryDocumentHost, openMemoryHandle, whenSynced } from '@artifacts/document/editor/memory-host';
import { addThread, getThread, reply } from '@artifacts/document/threads';
import type { PortProvider } from '@artifacts/provider/port';
import { createDocument, listTabs, tabBody } from '@artifacts/document/tabs';
import { schemaFor } from '@artifacts/document/schema';
import { ynodeToPmnode } from '@artifacts/yjs/prosemirror';
import type { ArtifactHost, DocumentHandle, DocumentState } from '@artifacts/host';
import { newDoc } from '@artifacts/yjs';
import type { CommandName, EventName, EventSource, MawsBridge } from '@shared/ipc/schema';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { useNotices } from '../../stores/notices'; // P3-F (F7)
import { useCommentCard } from '../../side/card/store'; // P4-B1; UX wave U5a: the unsent comment is the card's pass's
import { artifactKey } from '../../artifacts/machines';
import { holdArtifactEditorState, releaseArtifactEditorState } from '../../artifacts/registry'; // UX wave U5a
import { docPage, dsOverrides } from '@artifacts/document/meta'; // UX wave U10b
import { DocumentTabState, EXPORT_ACK_WAIT_MS, type DocumentTabDeps } from './tab-state';
import { EXPORT_COPY } from './header'; // UX wave U10b
import { pageInForce } from './page'; // UX wave U10b
import { HOME } from '@shared/layout/spaces';

const A = '0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e';
const row = (fields: Record<string, unknown> = {}) => ({ id: A, kind: 'document', title: 'Launch plan', lastViewedAt: 1_000, agentEditsAsSuggestions: false, revision: 3, ...fields });

let hosts: MemoryDocumentHost[] = [];
let states: DocumentTabState[] = [];
afterEach(() => {
  for (const state of states) state.dispose();
  states = [];
  for (const host of hosts) host.destroy();
  hosts = [];
  vi.useRealTimers();
});

const until = async (check: () => boolean, what: string) => {
  const give = Date.now() + 2_000;
  while (!check()) {
    if (Date.now() > give) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
};

function world(answers: Partial<Record<CommandName, unknown>> = {}, memory = new MemoryDocumentHost(), extra: Partial<DocumentTabDeps> = {}) {
  hosts.push(memory);
  const handles: Array<DocumentHandle & { closed?: boolean }> = [];
  const calls: Array<[string, unknown]> = [];
  const listeners = new Map<string, Set<(payload: unknown, from: EventSource) => void>>();
  const ipc: Pick<MawsBridge, 'invoke' | 'on'> = {
    invoke: (async (name: CommandName, input: unknown) => {
      calls.push([name, input]);
      const given = name in answers ? answers[name] : name === 'artifacts.get' ? { artifact: row() } : undefined;
      const value = typeof given === 'function' ? await (given as (input: unknown) => unknown)(input) : given; // P3-F (F7): an answer made from the input, or awaited
      if (value instanceof Error) return { ok: false, error: { code: 'internal', message: value.message } };
      return { ok: true, value };
    }) as MawsBridge['invoke'],
    on: ((name: EventName, listener: (payload: unknown, from: EventSource) => void) => {
      const set = listeners.get(name) ?? new Set();
      listeners.set(name, set);
      set.add(listener);
      return () => set.delete(listener);
    }) as MawsBridge['on'],
  };
  const exported: unknown[][] = [];
  let exportAnswer: () => Promise<{ path: string }> = async () => Promise.reject(new Error('exporting an artifact is not available yet'));
  const host = {
    open: async () => {
      const handle = openMemoryHandle(memory, { log: () => {} });
      const close = handle.close.bind(handle);
      handle.close = () => {
        (handle as { closed?: boolean }).closed = true;
        close();
      };
      handles.push(handle);
      await whenSynced(handle);
      return handle;
    },
    export: async (...args: unknown[]) => {
      exported.push(args);
      return exportAnswer();
    },
    versionState: async () => new Uint8Array(),
    attributions: async () => new Uint8Array(),
    acceptSuggestion: async () => ({ revision: 1 }),
    rejectSuggestion: async () => ({ revision: 1 }),
  } as unknown as ArtifactHost;
  const confirm = vi.fn(() => false);
  const deps: DocumentTabDeps = { host, ipc, log: () => {}, confirm, sessionTitle: () => undefined, sessions: () => [], ...extra };
  const emit = (name: string, payload: unknown) => {
    for (const listener of listeners.get(name) ?? []) listener(payload, { machine: TEST_MACHINE });
  };
  const open = () => {
    const state = new DocumentTabState({ artifactId: A, machine: TEST_MACHINE, kind: 'document', surface: 'panel' }, deps);
    states.push(state);
    return state;
  };
  return { memory, host, handles, calls, exported, setExport: (answer: typeof exportAnswer) => (exportAnswer = answer), confirm, emit, open };
}

const ready = (state: DocumentTabState) => until(() => state.snapshot().ready, 'the tab to open');

describe('a document tab’s state', () => {
  it('opens the replica and reads the row, the last view captured before the surface records this one', async () => {
    const w = world();
    const state = w.open();
    expect(state.snapshot().ready).toBe(false);
    await ready(state);
    const snapshot = state.snapshot();
    expect(snapshot.title).toBe('Launch plan');
    expect(snapshot.document).toMatchObject({ phase: 'live', unsaved: 0, readOnly: false });
    expect(snapshot.suggestions).toBe(false);
    expect(await state.history.lastViewedAt()).toBe(1_000);
  });

  // M8 fix wave 1 (the review's reproduction: two replicas each initialising the empty document kept one body, and one
  // editor stayed bound to the losing one): the host writes a document's first tab (kinds/document.ts); a replica
  // writes none, waits for it, and every replica's typing lands in the one live body.
  it('writes nothing into an empty document: every replica binds the first tab the host writes', async () => {
    const w = world();
    const [one, two] = [w.open(), w.open()];
    await Promise.all([ready(one), ready(two)]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(listTabs(w.memory.doc)).toEqual([]);
    expect(w.handles.map((h) => h.state().unsaved)).toEqual([0, 0]);
    w.memory.write((doc) => createDocument(doc, { title: 'Launch plan', id: 'tab00001' }));
    await until(() => w.handles.every((h) => tabBody(h.doc, 'tab00001') !== undefined), 'the host’s tab at both replicas');
    const bound = w.handles.map((h) => tabBody(h.doc, 'tab00001')!);
    w.handles.forEach((h, i) => (tabBody(h.doc, 'tab00001')!.get(0) as unknown as { insert(at: number, text: string): void }).insert(0, i === 0 ? 'Alpha' : 'Beta'));
    const text = (doc: Parameters<typeof tabBody>[0]) => ynodeToPmnode(tabBody(doc, 'tab00001')!, schemaFor()).textContent;
    await until(() => [w.memory.doc, ...w.handles.map((h) => h.doc)].every((doc) => text(doc).includes('Alpha') && text(doc).includes('Beta')), 'both replicas’ typing everywhere');
    expect(w.handles.map((h, i) => tabBody(h.doc, 'tab00001') === bound[i])).toEqual([true, true]);
    expect(listTabs(w.memory.doc)).toHaveLength(1);
  });

  // M8 fix wave 2: a document the host has not given its first tab (until A's `initial` hook, a host stopped between
  // the creation and that write) is said so after a bound, not shown loading forever; the tab arriving clears it.
  it('says the document has no content yet when its first tab has not come within the bound, and clears it when it does', async () => {
    const w = world({}, new MemoryDocumentHost(), { noContentMs: 40 });
    const state = w.open();
    await ready(state);
    expect(state.snapshot().noContent).toBe(false);
    await until(() => state.snapshot().noContent, 'the bound');
    w.memory.write((doc) => createDocument(doc, { title: 'Late', id: 'tab00001' }));
    await until(() => !state.snapshot().noContent, 'the tab to clear it');
  });

  it('counts only live-target open threads, follows replaced and restored targets and the replica’s saved state (WR 49)', async () => {
    const w = world();
    const state = w.open();
    await ready(state);
    const handle = w.handles[0];
    createDocument(handle.doc, { title: 'Launch', id: 'tab00001', generateID: () => 'p1' });
    // UX wave U5a (M7; A3): a comment counts once it holds a message
    addThread(handle.doc, { threadId: 'th1', tabId: 'tab00001', blockId: 'p1', quote: 'q', anchor: { kind: 'block' }, by: { kind: 'human' }, at: 1, body: 'Shorter?' });
    addThread(handle.doc, { threadId: 'th2', tabId: 'tab00001', blockId: 'gone', quote: 'Gone', anchor: { kind: 'block' }, by: { kind: 'human' }, at: 2, body: 'Why?' });
    expect(state.snapshot().unresolved).toBe(1);
    const block = tabBody(handle.doc, 'tab00001')!.get(0) as import('@artifacts/yjs').Node;
    block.setAttr('id', 'replacement');
    await until(() => state.snapshot().unresolved === 0, 'the target replacement to hide the count');
    block.setAttr('id', 'p1');
    await until(() => state.snapshot().unresolved === 1, 'the restored target to count again');
    w.memory.dropConnections();
    await until(() => state.snapshot().document?.phase !== 'live', 'the replica to see its port go');
  });

  // M9 (the scale gate): every React commit while the editor has the focus walks the editor's whole DOM (React saves the
  // selection), so the tab must not re-render twice a keystroke for a "Saving…" that lasts the ack's few milliseconds
  // (S7b's bound 3: the saved state must not flicker). Only edits left unacknowledged past the delay say saving.
  it('changes nothing the header reads for an edit acknowledged within the delay, and says saving once edits wait past it', async () => {
    const pushed = new Set<(state: DocumentState) => void>();
    let current: DocumentState = { phase: 'live', synced: true, unsaved: 0, revision: 1, integrated: 0, readOnly: false };
    const push = (patch: Partial<DocumentState>) => {
      current = { ...current, ...patch };
      for (const listener of pushed) listener(current);
    };
    const handle = { doc: newDoc(), state: () => current, subscribe: (listener: (state: DocumentState) => void) => (pushed.add(listener), () => pushed.delete(listener)), close: () => {}, onRestored: () => () => {}, holdRemote: () => {} } as unknown as DocumentHandle;
    const w = world({}, new MemoryDocumentHost(), { savingShownMs: 40, host: { open: async () => handle } as unknown as ArtifactHost });
    const state = w.open();
    await ready(state);
    let published = 0;
    state.subscribe(() => (published += 1));

    push({ unsaved: 1 });
    push({ unsaved: 0, revision: 2 });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(published).toBe(0);
    expect(state.snapshot().saving).toBe(false);

    push({ unsaved: 1 });
    expect([state.unsaved(), state.snapshot().saving], 'said at once to who asks, before the header').toEqual([true, false]);
    await until(() => state.snapshot().saving, 'saving after the delay');
    push({ unsaved: 0, revision: 3 });
    expect(state.snapshot().saving).toBe(false);

    push({ phase: 'off', synced: false });
    expect(state.snapshot().document?.phase).toBe('off'); // a dropped port is said at once
  });

  // P5 O7 M5b: a replica ended by a refusal for good (another machine's document its member can no longer view) says so
  it('shows a refusal the replica ended with in place of the document', async () => {
    const w = world();
    const open = w.host.open.bind(w.host);
    const said: Array<(state: DocumentState) => void> = [];
    w.host.open = async (...args: Parameters<ArtifactHost['open']>) => {
      const handle = await open(...args);
      const subscribe = handle.subscribe.bind(handle);
      handle.subscribe = (listener) => (said.push(listener), subscribe(listener));
      return handle;
    };
    const state = w.open();
    await ready(state);
    expect(state.snapshot().failed).toBeNull();
    const words = 'you can’t view this document on studio';
    for (const listener of said) listener({ ...w.handles[0]!.state(), phase: 'off', synced: false, refused: words });
    expect(state.snapshot().failed).toBe(words);
  });

  // Review fix 2 (M5b4): the tab is the open's owner: disposed before the replica synced, it cancels the open's retries
  it('cancels its replica’s open when disposed before it synced', async () => {
    const w = world();
    const signals: AbortSignal[] = [];
    w.host.open = ((_id: string, options?: { signal?: AbortSignal }) => (signals.push(options!.signal!), new Promise(() => {}))) as ArtifactHost['open'];
    const state = w.open();
    await until(() => signals.length === 1, 'the open');
    expect(signals[0]!.aborted).toBe(false);
    state.dispose();
    expect(signals[0]!.aborted).toBe(true);
  });

  it('toggles the rail the header asks for and counts Save version requests', async () => {
    const state = world().open();
    state.toggleRail('history');
    expect(state.snapshot().rail).toBe('history');
    state.toggleRail('comments');
    expect(state.snapshot().rail).toBe('comments');
    state.toggleRail('comments');
    expect(state.snapshot().rail).toBeNull();
    state.setRail('history');
    expect(state.snapshot().rail).toBe('history');
    const before = state.snapshot().saveVersionRequest;
    state.requestSaveVersion();
    expect(state.snapshot().saveVersionRequest).toBe(before + 1);
  });

  it('sets Agent edits as suggestions on the artifact and reads the row again after its changes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const w = world({ 'artifacts.update': { artifact: row({ agentEditsAsSuggestions: true }) } });
    const state = w.open();
    await ready(state);
    await state.setSuggestions(true);
    expect(w.calls).toContainEqual(['artifacts.update', { artifactId: A, agentEditsAsSuggestions: true }]);
    expect(state.snapshot().suggestions).toBe(true);
    const gets = () => w.calls.filter(([name]) => name === 'artifacts.get').length;
    const before = gets();
    w.emit('artifacts.changed', { artifactId: A, kind: 'document', revision: 9, change: 'updated' });
    w.emit('artifacts.changed', { artifactId: A, kind: 'document', revision: 10, change: 'updated' });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(gets()).toBe(before + 1);
  });

  // P3-F (8.2, F7; the deck's L233, the design's Decision Log 31): Export exports what the editor shows, through main's
  // export service and then saved where the owner chooses, as the deck's Export saves, its outcome a toast.
  it('exports what is shown, the live document or the version previewed, with the page size chosen, and saves it where the owner chooses', async () => {
    useNotices.setState({ notices: [] });
    const OWN = '00000000-0000-4000-8000-0000000000e1';
    const w = world({
      // P4 (W1, tracker 2026-10-19 L302): each export a file of its own, which the save names by its id
      'artifacts.export': (input: { versionId?: number; format: string }) => ({ path: `/u/artifacts/a/exports/${input.versionId === undefined ? 9 : 5}-${input.format}-${OWN}.x`, revision: input.versionId === undefined ? 9 : 5, exportId: OWN }),
      'library.saveAs': { saved: true, path: '/Users/o/Downloads/Launch plan.pdf' },
    });
    const state = w.open();
    await ready(state);
    const exporting = () => w.calls.filter(([name]) => name === 'artifacts.export' || name === 'library.saveAs');
    await state.export('pdf', 'a4');
    expect(exporting()).toEqual([
      ['artifacts.export', { artifactId: A, format: 'pdf', pageSize: 'a4', ownFile: true }],
      ['library.saveAs', { artifactId: A, source: { export: { revision: 9, format: 'pdf', exportId: OWN } } }],
    ]);
    expect(useNotices.getState().notices.map((n) => n.text)).toEqual(['Saved to /Users/o/Downloads/Launch plan.pdf']);
    expect(state.snapshot().exporting, 'nothing left in the header: the toast said where it went').toBeNull();
    expect(w.exported, 'never the export cache alone').toEqual([]);

    state.setPreviewing(true, { versionId: 3 });
    await state.export('md', 'letter');
    expect(exporting().slice(2)).toEqual([
      ['artifacts.export', { artifactId: A, format: 'md', versionId: 3, pageSize: 'letter', ownFile: true }],
      ['library.saveAs', { artifactId: A, source: { export: { revision: 5, format: 'md', exportId: OWN } } }],
    ]);
    state.setPreviewing(false, null);
    await state.export('html', 'letter');
    expect(exporting().slice(4)[0]).toEqual(['artifacts.export', { artifactId: A, format: 'html', pageSize: 'letter', ownFile: true }]);
  });

  it('exports the history card’s explicit version without changing the live, preview or comparison view', async () => {
    const w = world({ 'artifacts.export': { path: '/u/x', revision: 5 }, 'library.saveAs': { saved: false } });
    const state = w.open();
    await ready(state);
    for (const shown of [null, { versionId: 3 }, 'compare'] as const) {
      state.setPreviewing(shown !== null, shown);
      await state.export('pdf', 'a4', 7);
      expect(state.snapshot().shown).toEqual(shown);
    }
    expect(w.calls.filter(([name]) => name === 'artifacts.export')).toEqual([
      ['artifacts.export', { artifactId: A, format: 'pdf', versionId: 7, pageSize: 'a4', ownFile: true }],
      ['artifacts.export', { artifactId: A, format: 'pdf', versionId: 7, pageSize: 'a4', ownFile: true }],
      ['artifacts.export', { artifactId: A, format: 'pdf', versionId: 7, pageSize: 'a4', ownFile: true }],
    ]);
  });

  it('reports the actual DOCX comment author beside the saved result, without guessing from current settings', async () => {
    useNotices.setState({ notices: [] });
    const w = world({
      'artifacts.export': { path: '/u/x.docx', revision: 9, commentAuthorName: 'Kim Min' },
      'library.saveAs': { saved: true, path: '/Downloads/Review.docx' },
    });
    const state = w.open();
    await ready(state);
    await state.export('docx', 'letter');
    expect(useNotices.getState().notices.map((n) => n.text)).toEqual(['Saved to /Downloads/Review.docx · Comments credited to Kim Min']);
  });

  it('exports nothing while two versions are compared', async () => {
    const w = world({ 'artifacts.export': { path: '/u/x', revision: 9 }, 'library.saveAs': { saved: true, path: '/d/x' } });
    const state = w.open();
    await ready(state);
    state.setPreviewing(true, 'compare');
    expect(state.snapshot()).toMatchObject({ previewing: true, shown: 'compare' });
    await state.export('pdf', 'letter');
    expect(w.calls.filter(([name]) => name === 'artifacts.export' || name === 'library.saveAs')).toEqual([]);
    expect(state.snapshot().exporting).toBeNull();
  });

  it('holds the menu while an export runs; a cancelled save says nothing, a failure is said in the header', async () => {
    useNotices.setState({ notices: [] });
    let finish!: (answer: unknown) => void;
    let save: unknown = { saved: false };
    let answer: () => unknown = () => new Promise((resolve) => (finish = resolve));
    const w = world({ 'artifacts.export': () => answer(), 'library.saveAs': () => save });
    const state = w.open();
    await ready(state);
    const running = state.export('docx', 'letter');
    await until(() => state.snapshot().exporting !== null, 'the export to start');
    expect(state.snapshot().exporting).toEqual({ phase: 'running', format: 'docx' });
    finish({ path: '/u/artifacts/a/exports/7-docx.docx', revision: 7 });
    await running;
    expect(state.snapshot().exporting).toBeNull();
    expect(useNotices.getState().notices, 'a cancelled save dialog says nothing').toEqual([]);

    answer = () => new Error('exporting an artifact is not available yet');
    await state.export('pdf', 'a4');
    expect(state.snapshot().exporting).toEqual({ phase: 'failed', format: 'pdf', message: 'exporting an artifact is not available yet' });
    state.dismissExport();
    expect(state.snapshot().exporting).toBeNull();
    answer = () => ({ path: '/u/x', revision: 7 });
    save = new Error('no export 7-pdf.pdf of a; export it again');
    await state.export('pdf', 'letter');
    expect(state.snapshot().exporting).toEqual({ phase: 'failed', format: 'pdf', message: 'no export 7-pdf.pdf of a; export it again' });
  });

  // ── UX wave U10b (§B.5, §I and M3 decisions 2 and 3 of docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md) ──

  it('sends no size for a document’s format row, so the export prints on the document’s own page', async () => {
    const w = world({ 'artifacts.export': { path: '/u/x', revision: 9 }, 'library.saveAs': { saved: false } });
    const state = w.open();
    await ready(state);
    await state.export('pdf');
    expect(w.calls.filter(([name]) => name === 'artifacts.export')).toEqual([['artifacts.export', { artifactId: A, format: 'pdf', ownFile: true }]]);
  });

  it('writes a page item as one row of the person’s, which a second window on the document reads as the page in force', async () => {
    const w = world();
    const [one, two] = [w.open(), w.open()];
    await Promise.all([ready(one), ready(two)]);
    const rows: unknown[] = [];
    w.memory.onLanded((row) => rows.push(row.actor));
    one.choosePage('a4', LETTER_SYSTEM);
    const second = w.handles[1]!;
    await until(() => docPage(second.doc).size === 'a4' && w.handles[0]!.state().unsaved === 0, 'the page at the second replica');
    expect(rows).toEqual([{ kind: 'human' }]);
    expect(pageInForce(docPage(second.doc), dsOverrides(second.doc), LETTER_SYSTEM)).toEqual({ size: 'a4', compact: false, sizeKnown: true });
    expect(second.state().unsaved, 'the second window writes nothing back').toBe(0);
  });

  it('takes no page item while a version is shown', async () => {
    const w = world();
    const state = w.open();
    await ready(state);
    state.setPreviewing(true, { versionId: 3 });
    state.choosePage('a4', LETTER_SYSTEM);
    expect([docPage(w.handles[0]!.doc), w.handles[0]!.state().unsaved]).toEqual([{}, 0]);
  });

  // §I: the export after a page item awaits the host's acknowledgement of the write, then prints with it
  it('exports after a page item only once the host has acknowledged the write, so the export prints with it', async () => {
    const memory = new MemoryDocumentHost();
    const printed: unknown[] = []; // the host's page as main's export reads it
    const w = world({ 'artifacts.export': () => (printed.push(docPage(memory.doc)), { path: '/u/x', revision: 9 }), 'library.saveAs': { saved: false } }, memory);
    const state = w.open();
    await ready(state);
    state.choosePage('a4', LETTER_SYSTEM);
    expect(w.handles[0]!.state().unsaved, 'the write is in flight as the export starts').toBe(1);
    await state.export('pdf');
    expect([printed, state.snapshot().exporting]).toEqual([[{ size: 'a4' }], null]);
  });

  it('fails with the fixed sentence and asks for no export while the document’s port is down, the export command still answering', async () => {
    const w = world({ 'artifacts.export': { path: '/u/x', revision: 9 }, 'library.saveAs': { saved: true, path: '/d/x' } });
    const state = w.open();
    await ready(state);
    w.memory.dropConnections();
    await until(() => w.handles[0]!.state().phase === 'off', 'the port to go');
    state.choosePage('a4', LETTER_SYSTEM);
    expect(w.handles[0]!.state().unsaved).toBe(1);
    await state.export('pdf');
    expect(state.snapshot().exporting).toEqual({ phase: 'failed', format: 'pdf', message: EXPORT_COPY.exportNotSaved });
    expect(w.calls.filter(([name]) => name === 'artifacts.export' || name === 'library.saveAs'), 'nothing exported').toEqual([]);
  });

  it('exports while the port is down when the host already acknowledged every write', async () => {
    const w = world({ 'artifacts.export': { path: '/u/x', revision: 9 }, 'library.saveAs': { saved: false } });
    const state = w.open();
    await ready(state);
    w.memory.dropConnections();
    await until(() => w.handles[0]!.state().phase === 'off', 'the port to go');
    await state.export('pdf');
    expect([state.snapshot().exporting, w.calls.filter(([name]) => name === 'artifacts.export').length]).toEqual([null, 1]);
  });

  it('fails with the fixed sentence after the wait when a connected provider never acknowledges, and exports nothing', async () => {
    const w = world({ 'artifacts.export': { path: '/u/x', revision: 9 }, 'library.saveAs': { saved: true, path: '/d/x' } });
    const listeners = new Set<(state: DocumentState) => void>();
    const waiting: DocumentState = { phase: 'live', synced: true, unsaved: 1, revision: 4, integrated: 4, readOnly: false };
    const doc = newDoc();
    createDocument(doc, { title: 'Launch plan', id: 'tab00001' });
    const unacknowledged = { doc, awareness: null, state: () => waiting, subscribe: (listener: (state: DocumentState) => void) => (listeners.add(listener), () => void listeners.delete(listener)), onRestored: () => () => {}, onProvisional: () => () => {}, holdRemote: () => {}, close: () => {} };
    (w.host as unknown as { open: () => Promise<unknown> }).open = async () => unacknowledged;
    const state = w.open();
    await ready(state);
    vi.useFakeTimers();
    const done = state.export('pdf');
    await vi.advanceTimersByTimeAsync(EXPORT_ACK_WAIT_MS - 1);
    expect(state.snapshot().exporting, 'still waiting').toEqual({ phase: 'running', format: 'pdf' });
    for (const listener of listeners) listener({ ...waiting, revision: 5 }); // a state change that still leaves the write unacknowledged
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(state.snapshot().exporting).toEqual({ phase: 'failed', format: 'pdf', message: EXPORT_COPY.exportNotSaved });
    expect(w.calls.filter(([name]) => name === 'artifacts.export' || name === 'library.saveAs')).toEqual([]);
  });

  it('fails with the fixed sentence when the write is refused or the port goes during the wait, and exports nothing once the tab is disposed', async () => {
    for (const end of ['refused', 'off', 'disposed'] as const) {
      const w = world({ 'artifacts.export': { path: '/u/x', revision: 9 }, 'library.saveAs': { saved: false } });
      const listeners = new Set<(state: DocumentState) => void>();
      const waiting: DocumentState = { phase: 'live', synced: true, unsaved: 1, revision: 4, integrated: 4, readOnly: false };
      const doc = newDoc();
      createDocument(doc, { title: 'Launch plan', id: 'tab00001' });
      let now = waiting;
      const handle = { doc, awareness: null, state: () => now, subscribe: (listener: (state: DocumentState) => void) => (listeners.add(listener), () => void listeners.delete(listener)), onRestored: () => () => {}, onProvisional: () => () => {}, holdRemote: () => {}, close: () => {} };
      (w.host as unknown as { open: () => Promise<unknown> }).open = async () => handle;
      const state = w.open();
      await ready(state);
      const done = state.export('pdf');
      await until(() => state.snapshot().exporting?.phase === 'running', 'the export to wait');
      if (end === 'disposed') state.dispose();
      else {
        now = end === 'refused' ? { ...waiting, refused: 'This document was deleted.' } : { ...waiting, phase: 'off', synced: false };
        for (const listener of [...listeners]) listener(now);
      }
      await done;
      if (end !== 'disposed') expect(state.snapshot().exporting, end).toEqual({ phase: 'failed', format: 'pdf', message: EXPORT_COPY.exportNotSaved });
      expect(w.calls.filter(([name]) => name === 'artifacts.export'), end).toEqual([]);
    }
  });

  // P4-B1 (C8; X36's draft rule): an unsent comment typed in the document's compose card is asked about before the rest.
  // UX wave U5a: the comment is the artifact's pass's (one per artifact), whichever view's card it was written in.
  const unsent = (text: string) =>
    useCommentCard.setState({
      passes: new Map([
        [
          'the pass',
          {
            host: 'artifact',
            subject: artifactKey(A, TEST_MACHINE),
            appSessionId: 'a1111111-1111-4111-8111-111111111111' as AppSessionId,
            toMain: false,
            comments: [{ id: '1', anchor: { kind: 'artifact-comment', locator: 'ships quarterly', label: 'Launch plan', artifactId: A, threadId: 'k2m9x0qa' }, text, screenshot: null, rect: null, flight: null, refused: null }],
          },
        ],
      ]),
    });
  afterEach(() => useCommentCard.setState({ passes: new Map() }));

  it('asks before an unsent comment is lost, and closes as before once it is discarded or when there is none', async () => {
    const w = world();
    const state = w.open();
    await ready(state);
    unsent('Monthly?');
    expect(await state.closeGuard()).toBe(false);
    expect(w.confirm).toHaveBeenCalledWith('Discard your unsent comment?');
    w.confirm.mockReturnValueOnce(true);
    expect(await state.closeGuard()).toBe(true); // nothing unsaved besides
    unsent('');
    w.confirm.mockClear();
    expect(await state.closeGuard()).toBe(true);
    expect(w.confirm).not.toHaveBeenCalled();
  });

  // P4-B3 (its Decision Log 39); UX wave U5a: with another view of the document open, the comment outlives this tab's
  // close (its pass ends with the artifact's last view), so this tab's guard does not ask about it.
  it.each([[TEST_MACHINE, true], [OTHER_MACHINE, false]] as const)('guards the last view of the copy, with a second view on %s', async (other, canClose) => {
    const w = world();
    const state = w.open();
    await ready(state);
    const views = { Panel: () => null, createState: () => null };
    holdArtifactEditorState({ surface: 'panel', tabId: 'view-1' }, A, TEST_MACHINE, 'document', views);
    holdArtifactEditorState({ surface: 'main', space: HOME, tabId: 'view-2' }, A, other, 'document', views);
    try {
      unsent('Monthly?');
      expect(await state.closeGuard()).toBe(canClose);
      expect(w.confirm).toHaveBeenCalledTimes(canClose ? 0 : 1);
    } finally {
      releaseArtifactEditorState({ surface: 'panel', tabId: 'view-1' });
      releaseArtifactEditorState({ surface: 'main', space: HOME, tabId: 'view-2' });
    }
  });

  // The two parts of the guard at once: with another view of the document open, its comment is not this close's to ask about,
  // and edits the host has not acknowledged still are
  it('leaves out a comment another view keeps, and still asks about unacknowledged edits', async () => {
    const w = world();
    const state = w.open();
    await ready(state);
    // this tab's own hold, and the other view's
    const holds = [{ surface: 'main', space: HOME, tabId: 'view-2' }, { surface: 'panel', tabId: 'view-1' }] as const;
    for (const scope of holds) holdArtifactEditorState(scope, A, TEST_MACHINE, 'document', { Panel: () => null, createState: () => null });
    try {
      unsent('Monthly?');
      expect(await state.closeGuard()).toBe(true);
      expect(w.confirm).not.toHaveBeenCalled();
      w.memory.dropConnections();
      await until(() => w.handles[0]!.state().phase === 'off', 'the port to go');
      w.handles[0]!.doc.get('scratch').setAttr('x', 2);
      vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
      expect(await state.closeGuard()).toBe(false);
      expect(w.confirm).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Launch plan'));
    } finally {
      holds.forEach(releaseArtifactEditorState);
    }
  });

  // Fix wave 4 (the panel's P1): an edit the deletion's fence refused lives only in the parked, read-only replica; its
  // close goes through the guard, read-only or not, and asks at once (nothing will acknowledge it while it is parked)
  it('asks before closing a read-only replica that holds an edit the host never acknowledged', async () => {
    const w = world();
    const state = w.open();
    await ready(state);
    const handle = w.handles[0]!;
    vi.spyOn(handle, 'state').mockReturnValue({ ...handle.state(), phase: 'off', synced: false, unsaved: 1, readOnly: true });
    expect(await state.closeGuard()).toBe(false);
    expect(w.confirm).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Launch plan'));
    w.confirm.mockReturnValueOnce(true);
    expect(await state.closeGuard()).toBe(true);
  });

  it('lets the tab close when everything is saved, waits for a save in flight, and asks when it does not land', async () => {
    const w = world();
    const state = w.open();
    await ready(state);
    expect(await state.closeGuard()).toBe(true);
    const handle = w.handles[0];
    // an edit acknowledged in a moment: the guard waits for it
    handle.doc.get('scratch').setAttr('x', 1);
    expect(handle.state().unsaved).toBeGreaterThan(0);
    expect(await state.closeGuard()).toBe(true);
    expect(w.confirm).not.toHaveBeenCalled();
    // an edit the host never acknowledges: the owner is asked, and their answer stands
    w.memory.dropConnections();
    await until(() => handle.state().phase === 'off', 'the port to go');
    handle.doc.get('scratch').setAttr('x', 2);
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    expect(await state.closeGuard()).toBe(false);
    expect(w.confirm).toHaveBeenCalledWith(expect.stringContaining('Launch plan'));
  });

  it('closes the replica when disposed, after a comment’s sends in flight have settled and nothing is unsaved', async () => {
    const w = world();
    const state = w.open();
    await ready(state);
    const release = state.hold();
    state.dispose();
    expect(w.handles[0].closed).toBeUndefined();
    release();
    release(); // twice is once
    expect(w.handles[0].state().unsaved).toBe(0);
    expect(w.handles[0].closed).toBe(true); // nothing to save: at once
  });

  // M8 fix wave 1 (the review's reproduction, with the real provider): a send that lands after the tab went records its
  // message in the document; the replica stays open, reconnecting, until the host has acknowledged that message.
  it('keeps a disposed tab’s replica until the message a late send recorded is acknowledged, across a reconnect', async () => {
    const w = world();
    const state = w.open();
    await ready(state);
    const handle = w.handles[0] as DocumentHandle & { provider: PortProvider; closed?: boolean };
    addThread(handle.doc, { threadId: 'th1', tabId: 'tab00001', blockId: null, quote: 'q', anchor: { start: null, end: null, block: null }, by: { kind: 'human' }, at: 1 });
    await until(() => handle.state().unsaved === 0, 'the thread acknowledged');
    const release = state.hold();
    state.dispose();
    w.memory.dropConnections();
    await until(() => handle.state().phase === 'off', 'the port to go');
    reply(handle.doc, 'th1', { id: 'th1:m1', body: 'Delivered comment', by: { kind: 'human' }, at: 2 });
    release();
    expect(handle.closed).toBeUndefined();
    expect(handle.state().unsaved).toBe(1);
    handle.provider.connect(w.memory.connect()); // the host is back (the renderer's replica re-opens by itself)
    await until(() => handle.closed === true, 'the replica closed once acknowledged');
    expect(getThread(w.memory.doc, 'th1')?.messages.map((m) => m.body)).toEqual(['Delivered comment']);
  });

  it('keeps a disposed tab’s replica until its own unsaved edit is acknowledged', async () => {
    const w = world();
    const state = w.open();
    await ready(state);
    const handle = w.handles[0] as DocumentHandle & { provider: PortProvider; closed?: boolean };
    w.memory.dropConnections();
    await until(() => handle.state().phase === 'off', 'the port to go');
    handle.doc.get('scratch').setAttr('x', 1);
    state.dispose();
    expect(handle.closed).toBeUndefined();
    handle.provider.connect(w.memory.connect());
    await until(() => handle.closed === true, 'the replica closed once acknowledged');
    expect(w.memory.doc.get('scratch').getAttr('x')).toBe(1);
  });

  it('closes a replica that opens after the tab went', async () => {
    const w = world();
    const state = w.open();
    state.dispose();
    await until(() => w.handles.length === 1, 'the open to finish');
    await until(() => w.handles[0].closed === true, 'the late replica to close');
    expect(state.snapshot().ready).toBe(false);
  });
});
