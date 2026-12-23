// The engine host's `artifacts.*` and `spaces.*` surface over the real store (docs/doperpowers/plans/2026-10-12-p3-a-store.md,
// M4): every host-owned command has a handler and one deadline shape, the store's refusals reach the caller typed, the
// test-only commands answer only under MAWS_E2E=1, an answer waits for the batch it read, and a document port main posts
// for anything but a live document is closed.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MessageChannel, type MessagePort } from 'node:worker_threads';
import type { MessagePortMain } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PortProvider, type PortLike } from '@artifacts/provider/port';
import { applyV2, decodeMap, idAt, insertedBy, newDoc } from '@artifacts/yjs';
import { HostCommandError, type DocPortHandler, type HostEmit, type HostOn } from '@shared/host/runtime';
import type { AppSessionId } from '@shared/graph/ids';
import { commands, type CommandName, type CommandOutput, type EventName } from '@shared/ipc/schema';
import { validateCommandInput, validateCommandOutput, validateEventPayload } from '@shared/ipc/validate';
import { openDocuments, type Documents } from '.';
import { ARTIFACTS_DEADLINE_SHAPES, registerArtifacts } from './register';

let dir: string;
let documents: Documents | null;
let handlers: Map<string, (input: unknown) => Promise<unknown>>;
let emitted: { name: EventName; payload: unknown }[];
let docHandler: DocPortHandler | null;
let surface: { close(): void } | null;

function register(env: Record<string, string> = {}, docs: Documents | null = documents): void {
  handlers = new Map();
  emitted = [];
  docHandler = null;
  const on: HostOn = (name, handler) => void handlers.set(name, handler as (input: unknown) => Promise<unknown>);
  const emit: HostEmit = (name, payload) => {
    expect(validateEventPayload(name, payload).ok, name).toBe(true);
    emitted.push({ name, payload });
    return true;
  };
  surface = registerArtifacts(on, emit, { onDocPort: (handler) => void (docHandler = handler) }, { documents: docs, env });
}

// A call as the runtime makes it: the input validated first, the output checked against the registry after.
async function call<N extends CommandName>(name: N, input: unknown): Promise<CommandOutput<N>> {
  const checked = validateCommandInput(name, input);
  if (!checked.ok) throw new Error(`invalid input for ${name}: ${JSON.stringify(checked.error)}`);
  const value = await handlers.get(name)!(checked.value);
  const output = validateCommandOutput(name, value);
  if (!output.ok) throw new Error(`invalid output of ${name}: ${JSON.stringify(output.error.issues).slice(0, 400)}`);
  return output.value as CommandOutput<N>;
}
async function refusal(name: CommandName, input: unknown): Promise<unknown> {
  try {
    await call(name, input);
  } catch (error) {
    expect(error).toBeInstanceOf(HostCommandError);
    return (error as HostCommandError).ipcError;
  }
  throw new Error(`${name} was not refused`);
}

// A MessagePortMain stand-in over a Node MessagePort (Electron's delivers `{data}` events and a `close`).
function asPortMain(port: MessagePort): MessagePortMain {
  return {
    postMessage: (message: unknown) => port.postMessage(message),
    on: (event: string, listener: (arg?: unknown) => void) => (event === 'message' ? port.on('message', (data) => listener({ data })) : port.on('close', () => listener())),
    start: () => port.start(),
    close: () => port.close(),
  } as unknown as MessagePortMain;
}
const until = async (test: () => boolean) => {
  for (let i = 0; i < 400 && !test(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(test()).toBe(true);
};

// What is durable, read through a connection of its own as another process (or the store after a crash) would see it.
const durable = (sql: string, ...params: string[]): number => {
  const db = new DatabaseSync(join(dir, 'artifacts', 'store.sqlite'), { readOnly: true });
  try {
    return (db.prepare(sql).get(...params) as { n: number | null }).n ?? 0;
  } finally {
    db.close();
  }
};
const committedRevision = (artifactId: string) => durable('SELECT MAX(seq) AS n FROM artifact_updates WHERE artifactId = ?', artifactId);
const insert = (artifactId: string, text: string) => documents!.service.writeAs(artifactId, { kind: 'human' }, (doc) => doc.get('root').insert(0, text));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maws-artifacts-ipc-'));
  documents = openDocuments(dir, () => {});
  register();
});
afterEach(() => {
  surface?.close();
  documents?.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('the artifacts and spaces surface (M4)', () => {
  it('has a handler and exactly one deadline shape for every command the engine host owns in both namespaces', () => {
    const owned = Object.entries(commands).filter(([name, spec]) => /^(artifacts|spaces)\./.test(name) && spec.owner === 'engine-host').map(([name]) => name);
    expect(Object.keys(ARTIFACTS_DEADLINE_SHAPES).sort()).toEqual(owned.sort());
    expect([...handlers.keys()].sort()).toEqual(owned.sort());
    // each is answered from the store at its commit: nothing waits on an engine or a control round trip
    expect(new Set(Object.values(ARTIFACTS_DEADLINE_SHAPES))).toEqual(new Set(['immediate']));
  });

  it('answers the store’s refusals as typed IpcErrors carrying the reason and its data', async () => {
    const missing = '22222222-2222-4222-8222-222222222222';
    expect(await refusal('artifacts.update', { artifactId: missing, title: 'x' })).toMatchObject({ code: 'invalid_input', issues: { reason: 'notFound', data: {} } });
    expect(await refusal('artifacts.create', { kind: 'document', title: 'x', content: { path: '/tmp/x' } })).toMatchObject({ code: 'invalid_input', issues: { reason: 'invalid' } });
    const system = (await call('artifacts.create', { kind: 'design_system', title: 'House' })).artifact;
    const governed = (await call('artifacts.create', { kind: 'document', title: 'Doc', designSystemId: system.id })).artifact;
    expect(await refusal('artifacts.delete', { artifactId: system.id })).toMatchObject({ code: 'invalid_input', issues: { reason: 'designSystemInUse', data: { artifactIds: [governed.id] } } });
    expect(await refusal('artifacts.content', { artifactId: governed.id })).toMatchObject({ issues: { reason: 'notFound' } });
  });

  it('refuses the test writer and the loop delay unless the host runs under MAWS_E2E=1, and serves both under it', async () => {
    const { artifact } = await call('artifacts.create', { kind: 'document', title: 'Notes' });
    const write = { artifactId: artifact.id, opId: 'op-1', ops: [{ op: 'insertText', index: 0, text: 'hi' }] };
    expect(await refusal('artifacts.testWrite', write)).toMatchObject({ code: 'internal', message: expect.stringContaining('MAWS_E2E') });
    expect(await refusal('artifacts.testLoopDelay', {})).toMatchObject({ code: 'internal' });
    surface!.close();
    register({ MAWS_E2E: '1' });
    const first = await call('artifacts.testWrite', write);
    expect(await call('artifacts.testWrite', write)).toEqual(first); // the op id replays
    const delay = await call('artifacts.testLoopDelay', { reset: true });
    expect(Object.keys(delay).sort()).toEqual(['max', 'mean', 'p50', 'p99']);
  });

  it('keeps the defaults main relays, serves a byte kind’s file and an asset, and reports the store healthy', async () => {
    const system = (await call('artifacts.create', { kind: 'design_system', title: 'House' })).artifact;
    await call('artifacts.setDefaults', { owner: system.id, spaces: {} });
    expect(documents!.store.defaults()).toEqual({ owner: system.id, spaces: {} });
    const page = (await call('artifacts.create', { kind: 'html', title: 'Page', content: { bytes: new TextEncoder().encode('<p>v1</p>'), name: 'page.html' } })).artifact;
    const content = await call('artifacts.content', { artifactId: page.id });
    expect(content).toMatchObject({ revision: page.revision, kind: 'html', name: 'page.html', size: 9 });
    const asset = await call('artifacts.uploadAsset', { artifactId: page.id, name: 'logo.png', mime: 'image/png', bytes: new Uint8Array([1, 2, 3]) });
    expect(asset.ref).toBe('assets/logo.png');
    expect(await call('artifacts.content', { artifactId: page.id, path: 'assets/logo.png' })).toMatchObject({ kind: 'html', name: 'logo.png', size: 3 });
    expect(await refusal('artifacts.content', { artifactId: page.id, path: '../store.sqlite' })).toMatchObject({ issues: { reason: 'notFound' } });
    // M7: an older revision by its exact revision; a revision that holds no content is not found
    await documents!.store.writeContent(page.id, { bytes: new TextEncoder().encode('<p>v2 longer</p>') }, { kind: 'human' });
    expect(await call('artifacts.content', { artifactId: page.id, revision: page.revision, path: 'page.html' })).toMatchObject({ revision: page.revision, size: 9 });
    expect((await call('artifacts.content', { artifactId: page.id })).size).toBe(16);
    expect(await refusal('artifacts.content', { artifactId: page.id, revision: page.revision + 1_000 })).toMatchObject({ issues: { reason: 'notFound' } });
    // a document's asset (an image, a design system's face) answers with the document's kind
    const doc = (await call('artifacts.create', { kind: 'document', title: 'Doc' })).artifact;
    const image = await call('artifacts.uploadAsset', { artifactId: doc.id, name: 'chart.png', mime: 'image/png', bytes: new Uint8Array([4]) });
    expect(await call('artifacts.content', { artifactId: doc.id, path: image.ref })).toMatchObject({ kind: 'document', name: 'chart.png', size: 1 });
    // M7: a document's live state for an exporter; a byte kind has none
    await documents!.service.writeAs(doc.id, { kind: 'human' }, (d) => d.get('root').insert(0, 'exported'));
    const live = await call('artifacts.state', { artifactId: doc.id });
    expect(live.revision).toBe(documents!.store.revision(doc.id));
    const replica = newDoc();
    applyV2(replica, live.bytes);
    expect(replica.get('root').toString()).toBe('exported');
    expect(await refusal('artifacts.state', { artifactId: page.id })).toMatchObject({ issues: { reason: 'invalid' } });
    const file = join(dir, 'report.txt');
    writeFileSync(file, 'report');
    const linked = (await call('artifacts.create', { kind: 'file', title: 'Report', content: { path: file } })).artifact;
    expect(await call('artifacts.content', { artifactId: linked.id })).toMatchObject({ kind: 'file', path: file });
    expect(await call('artifacts.status', undefined)).toEqual({ status: 'ok', reason: null });
  });

  it('answers unavailable for every command when the store did not open, and closes every document port', async () => {
    surface!.close();
    register({}, null);
    expect(await call('artifacts.status', undefined)).toEqual({ status: 'unavailable', reason: expect.any(String) });
    expect(await refusal('artifacts.list', {})).toMatchObject({ code: 'internal', issues: { reason: 'unavailable' } });
    const { port1, port2 } = new MessageChannel();
    const closed = new Promise<void>((resolve) => port2.once('close', () => resolve()));
    docHandler!({ t: 'doc', channel: 1, artifactId: '33333333-3333-4333-8333-333333333333', actor: { kind: 'human' } }, asPortMain(port1));
    await closed;
  });
});

// F's L139 (the P3-A landing's tracker row): the owner's file create, copy and restore hash a file artifact's bytes by a
// streamed read before the write's batch opens, as the agent's `send_file` and `artifact_create` do, so a large file
// never holds the host's event loop inside the transaction; what is recorded is still the bytes' own size and hash.
describe('the owner’s file writes hash before their batch', () => {
  it('creates, copies and restores a large file artifact without hashing inside a batch, recording its digest', async () => {
    const big = Buffer.alloc(3 * 1024 * 1024 + 7);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31) % 251;
    const file = join(dir, 'big.bin');
    writeFileSync(file, big);
    const inBatch: boolean[] = [];
    const files = documents!.store.files;
    const hashInPlace = files.describe.bind(files);
    vi.spyOn(files, 'describe').mockImplementation((path) => (inBatch.push(documents!.storage.batchOpen), hashInPlace(path)));
    const digest = { size: big.length, sha256: createHash('sha256').update(big).digest('hex') };

    const created = (await call('artifacts.create', { kind: 'file', title: 'Big', content: { path: file } })).artifact;
    expect(await call('artifacts.content', { artifactId: created.id })).toMatchObject({ kind: 'file', path: file, ...digest });
    const copy = (await call('artifacts.duplicate', { artifactId: created.id })).artifact;
    expect(await call('artifacts.content', { artifactId: copy.id })).toMatchObject({ kind: 'file', path: file, ...digest });
    const [first] = (await call('artifacts.versions', { artifactId: created.id })).versions;
    await call('artifacts.restore', { artifactId: created.id, versionId: first!.id });
    expect(await call('artifacts.content', { artifactId: created.id })).toMatchObject({ kind: 'file', path: file, ...digest });

    expect(inBatch).toEqual([]);
  });

  // F's L139 review: what the write would refuse is refused before anything is read, and only a regular file is ever
  // opened, so a document's forbidden path is never read and a FIFO or a device never blocks the copy, create or restore.
  // The stream is a stand-in here: nothing is read, whatever the code under test asks of it.
  it('refuses an invalid create, and a path that is not a regular file, without opening a stream', async () => {
    const file = join(dir, 'kept.bin');
    writeFileSync(file, 'kept');
    const kept = (await call('artifacts.create', { kind: 'file', title: 'Kept', content: { path: file } })).artifact;
    const [first] = (await call('artifacts.versions', { artifactId: kept.id })).versions;
    const streamed: string[] = [];
    vi.spyOn(documents!.store.files, 'describeStreamed').mockImplementation(async (path) => {
      streamed.push(path);
      throw new Error('a stream was opened');
    });
    const missing = '00000000-0000-4000-8000-00000000dead';

    expect(await refusal('artifacts.create', { kind: 'document', title: 'Doc', content: { path: file } })).toMatchObject({ issues: { reason: 'invalid' } });
    expect(await refusal('artifacts.create', { kind: 'html', title: 'Page', content: { path: file } })).toMatchObject({ issues: { reason: 'invalid' } });
    expect(await refusal('artifacts.create', { kind: 'file', title: 'F', content: { path: file }, designSystemId: missing })).toMatchObject({ issues: { reason: 'invalid' } });
    expect(await refusal('artifacts.create', { kind: 'file', title: 'F', content: { path: file }, spaceId: missing })).toMatchObject({ issues: { reason: 'notFound' } });
    for (const path of [dir, '/dev/null']) expect(await refusal('artifacts.create', { kind: 'file', title: 'F', content: { path } })).toMatchObject({ issues: { reason: 'invalid' } });
    // the kept file's place now holds a directory: its copy and its restore are refused the same way, unread
    rmSync(file);
    mkdirSync(file);
    expect(await refusal('artifacts.duplicate', { artifactId: kept.id })).toMatchObject({ issues: { reason: 'invalid' } });
    expect(await refusal('artifacts.restore', { artifactId: kept.id, versionId: first!.id })).toMatchObject({ issues: { reason: 'invalid' } });

    expect(streamed).toEqual([]);
  });
});

// F's L139 review: a file's copy, create or restore awaits its hash, so what it validated may change meanwhile; the write
// reads the source, its version and its references again where it writes, as if it had run then, keeping the content it
// hashed. Each case holds the hash open while another write lands, then lets it finish.
describe('a file write that awaited its hash validates again where it writes', () => {
  function heldHash() {
    const files = documents!.store.files;
    const hash = files.describeStreamed.bind(files);
    let reached!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => (reached = resolve));
    const gate = new Promise<void>((resolve) => (release = resolve));
    vi.spyOn(files, 'describeStreamed').mockImplementation(async (path) => {
      reached();
      await gate;
      return hash(path);
    });
    return { started, release };
  }
  async function governedFile() {
    const system = (await call('artifacts.create', { kind: 'design_system', title: 'House' })).artifact;
    const file = join(dir, 'governed.bin');
    writeFileSync(file, 'governed');
    const source = (await call('artifacts.create', { kind: 'file', title: 'Governed', content: { path: file }, designSystemId: system.id })).artifact;
    return { system, source };
  }

  it('copies a file moved off its system, whose system was deleted meanwhile, with no reference to that system', async () => {
    const { system, source } = await governedFile();
    const held = heldHash();
    const copying = call('artifacts.duplicate', { artifactId: source.id });
    await held.started;
    await call('artifacts.update', { artifactId: source.id, designSystemId: null });
    await call('artifacts.delete', { artifactId: system.id });
    held.release();
    const copy = (await copying).artifact;
    expect(copy.designSystemId).toBeUndefined();
    expect(durable('SELECT COUNT(*) AS n FROM artifacts WHERE designSystemId = ?', system.id)).toBe(0);
    expect(await call('artifacts.content', { artifactId: copy.id })).toMatchObject({ kind: 'file', size: 'governed'.length });
  });

  it('refuses the restore of a file deleted meanwhile, writing no version', async () => {
    const { source } = await governedFile();
    const [first] = (await call('artifacts.versions', { artifactId: source.id })).versions;
    const held = heldHash();
    const restoring = refusal('artifacts.restore', { artifactId: source.id, versionId: first!.id });
    await held.started;
    await call('artifacts.delete', { artifactId: source.id });
    held.release();
    expect(await restoring).toMatchObject({ issues: { reason: 'notFound' } });
    expect(durable("SELECT COUNT(*) AS n FROM artifact_versions WHERE artifactId = ? AND kind = 'restore'", source.id)).toBe(0);
  });

  it('refuses the create of a file whose system was deleted meanwhile', async () => {
    const system = (await call('artifacts.create', { kind: 'design_system', title: 'House' })).artifact;
    const file = join(dir, 'late.bin');
    writeFileSync(file, 'late');
    const held = heldHash();
    const creating = refusal('artifacts.create', { kind: 'file', title: 'Late', content: { path: file }, designSystemId: system.id });
    await held.started;
    await call('artifacts.delete', { artifactId: system.id });
    held.release();
    expect(await creating).toMatchObject({ issues: { reason: 'invalid', data: { designSystemId: system.id } } });
    expect(durable("SELECT COUNT(*) AS n FROM artifacts WHERE title = 'Late'")).toBe(0);
  });
});

describe('answers released after the batch they read (Decision Log 33)', () => {
  // Each read below is taken while another write's rows sit in the open batch.
  const opened = () => expect(documents!.storage.db.isTransaction).toBe(true);

  it('answers a write with the revision it reads only once any batch open at that read commits', async () => {
    const plan = (await call('artifacts.create', { kind: 'document', title: 'Plan' })).artifact;
    // Another writer whose batch opens between the update's commit and its answer's read.
    void documents!.service.whenCommitted().then(() => void insert(plan.id, 'meanwhile'));
    const updated = (await call('artifacts.update', { artifactId: plan.id, title: 'Plan B' })).artifact;
    expect(updated.revision).toBe(plan.revision + 1);
    expect(committedRevision(plan.id)).toBe(updated.revision);
  });

  it('fails the answers whose batch fails, rather than reveal rows the store took back', async () => {
    const plan = (await call('artifacts.create', { kind: 'document', title: 'Plan' })).artifact;
    const commit = vi.spyOn(documents!.storage, 'commit').mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    const writing = insert(plan.id, 'lost');
    const saving = call('artifacts.saveVersion', { artifactId: plan.id, label: 'lost' });
    const reads = [
      call('artifacts.get', { artifactId: plan.id }),
      call('artifacts.list', {}),
      call('artifacts.versions', { artifactId: plan.id }),
      call('artifacts.versionState', { artifactId: plan.id, seq: plan.revision + 1 }),
      call('artifacts.attributions', { artifactId: plan.id, fromSeq: 0, toSeq: 1_000 }),
    ];
    const outcomes = await Promise.allSettled([writing, saving, ...reads]);
    expect(outcomes.map((o) => o.status)).toEqual(Array(7).fill('rejected'));
    commit.mockRestore();
    expect((await call('artifacts.get', { artifactId: plan.id })).artifact!.revision).toBe(plan.revision);
    expect((await call('artifacts.versions', { artifactId: plan.id })).versions).toEqual([]);
  });
});

describe('write refusals released after the batch they read (Decision Log 33)', () => {
  it('answers a rename of an artifact whose delete is in the open batch with that batch’s failure, not notFound', async () => {
    const plan = (await call('artifacts.create', { kind: 'document', title: 'Plan' })).artifact;
    const commit = vi.spyOn(documents!.storage, 'commit').mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    const deleting = call('artifacts.delete', { artifactId: plan.id });
    const renaming = call('artifacts.update', { artifactId: plan.id, title: 'Plan B' });
    const [deleted, renamed] = await Promise.allSettled([deleting, renaming]);
    expect(deleted.status).toBe('rejected');
    expect(renamed.status).toBe('rejected');
    expect((renamed as PromiseRejectedResult).reason).not.toBeInstanceOf(HostCommandError); // the runtime's `internal`
    expect(durable('SELECT COUNT(*) AS n FROM artifacts WHERE id = ? AND deletedAt IS NULL', plan.id)).toBe(1);
    commit.mockRestore();
    expect((await call('artifacts.update', { artifactId: plan.id, title: 'Plan B' })).artifact.title).toBe('Plan B');
  });
});

describe('document ports from main (Decision Log 13)', () => {
  it('closes the port of a byte kind and of an unknown artifact, and logs why', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const page = (await call('artifacts.create', { kind: 'html', title: 'Page', content: { bytes: new Uint8Array([60]) } })).artifact;
    for (const artifactId of [page.id, '44444444-4444-4444-8444-444444444444']) {
      const { port1, port2 } = new MessageChannel();
      const closed = new Promise<void>((resolve) => port2.once('close', () => resolve()));
      docHandler!({ t: 'doc', channel: 2, artifactId, actor: { kind: 'human' } }, asPortMain(port1));
      await closed;
    }
    expect(error).toHaveBeenCalledTimes(2);
  });
});

describe('suggestions over IPC (M8; Decision Log 45)', () => {
  it('opens the suggestion doc on `doc: suggestions`, reads its attributions, and lets the human accept and reject proposals', async () => {
    register({ MAWS_E2E: '1' });
    const { artifact } = await call('artifacts.create', { kind: 'document', title: 'Notes' });
    await call('artifacts.testWrite', { artifactId: artifact.id, opId: 'seed', ops: [{ op: 'insertText', index: 0, text: 'seed' }] });
    const service = documents!.service;
    const key = service.suggestionDoc(artifact.id);
    const agent = { kind: 'session', appSessionId: 'app-1' as AppSessionId } as const;
    await service.writeAs(key, agent, (doc) => {
      doc.get('root').insert(4, ' and more');
      doc.get('root').insert(0, 'Proposed: ');
    });
    const { port1, port2 } = new MessageChannel();
    docHandler!({ t: 'doc', channel: 3, artifactId: artifact.id, actor: { kind: 'human' }, doc: 'suggestions' }, asPortMain(port1));
    const view = newDoc();
    const provider = new PortProvider(view);
    provider.connect(port2 as unknown as PortLike);
    await until(() => provider.state.synced);
    expect(view.get('root').toString()).toBe('Proposed: seed and more');

    const root = () => service.live(key).get('root');
    const { bytes } = await call('artifacts.attributions', { artifactId: artifact.id, fromSeq: 0, toSeq: service.revision(key), doc: 'suggestions' });
    expect(insertedBy(decodeMap(bytes), idAt(root(), 0)!)?.actor).toBe('session:app-1');
    expect(insertedBy(decodeMap((await call('artifacts.attributions', { artifactId: artifact.id, fromSeq: 0, toSeq: service.revision(key) })).bytes), idAt(root(), 0)!)).toBeNull();

    const first = idAt(root(), 0)!;
    const { revision } = await call('artifacts.acceptSuggestion', { artifactId: artifact.id, ranges: [{ start: first, end: first }] });
    expect(revision).toBe(service.revision(artifact.id));
    expect(service.live(artifact.id).get('root').toString()).toBe('Proposed: seed');
    const more = idAt(root(), 14)!;
    await call('artifacts.rejectSuggestion', { artifactId: artifact.id, ranges: [{ start: more, end: more }] });
    expect(root().toString()).toBe('Proposed: seed');
    await until(() => view.get('root').toString() === 'Proposed: seed');
    provider.destroy();

    const page = (await call('artifacts.create', { kind: 'html', title: 'Page', content: { bytes: new Uint8Array([60]) } })).artifact;
    expect(await refusal('artifacts.acceptSuggestion', { artifactId: page.id, ranges: [{ start: first, end: first }] })).toMatchObject({ code: 'invalid_input', issues: { reason: 'invalid', data: { kind: 'html' } } });
    const nothing = { client: 1, clock: 0 };
    expect(await refusal('artifacts.acceptSuggestion', { artifactId: artifact.id, ranges: [{ start: nothing, end: nothing }] })).toMatchObject({ code: 'invalid_input', issues: { reason: 'invalid' } });
  });
});

describe('the export service’s asset listing (Decision Log 45e)', () => {
  // P4 (W1, tracker 2026-10-18 L245 and 2026-10-14 L160): a version's listing is the assets that version pinned, so a
  // retained version's export carries none uploaded after it; an unknown version is notFound
  it('lists only the assets a version pinned when asked for that version', async () => {
    const { artifact } = await call('artifacts.create', { kind: 'design', title: 'Site' });
    await call('artifacts.uploadAsset', { artifactId: artifact.id, name: 'logo.png', mime: 'image/png', bytes: new Uint8Array([1, 2, 3]) });
    const { versionId } = await call('artifacts.saveVersion', { artifactId: artifact.id, label: 'v1' });
    await call('artifacts.uploadAsset', { artifactId: artifact.id, name: 'later.png', mime: 'image/png', bytes: new Uint8Array([4]) });
    const logo = { ref: 'assets/logo.png', name: 'logo.png', mime: 'image/png', size: 3 };
    expect(await call('artifacts.assets', { artifactId: artifact.id, versionId })).toEqual({ assets: [logo] });
    expect(await call('artifacts.assets', { artifactId: artifact.id })).toEqual({ assets: [logo, { ref: 'assets/later.png', name: 'later.png', mime: 'image/png', size: 1 }] });
    expect(await refusal('artifacts.assets', { artifactId: artifact.id, versionId: versionId + 100 })).toMatchObject({ issues: { reason: 'notFound' } });
  });
});

describe('a deleted design system’s files while a version pins it (Decision Log 46)', () => {
  it('serves its assets at a named revision while any retained version pins it, never live, and refuses them once nothing pins it', async () => {
    const system = (await call('artifacts.create', { kind: 'design_system', title: 'House' })).artifact;
    const face = await call('artifacts.uploadAsset', { artifactId: system.id, name: 'face.woff2', mime: 'font/woff2', bytes: new Uint8Array([1, 2, 3]) });
    const doc = (await call('artifacts.create', { kind: 'document', title: 'Letter', designSystemId: system.id })).artifact;
    await call('artifacts.saveVersion', { artifactId: doc.id, label: 'Sent' });
    const pin = (await call('artifacts.versions', { artifactId: doc.id })).versions.map((v: { designSystemRef?: { id: string; versionSeq: number } }) => v.designSystemRef).find(Boolean)!;
    expect(pin.id).toBe(system.id);
    await call('artifacts.update', { artifactId: doc.id, designSystemId: null });
    await call('artifacts.delete', { artifactId: system.id });

    // the retained version still renders with the faces it was pinned to: the pinned revision reaches the asset
    const served = await call('artifacts.content', { artifactId: system.id, revision: pin.versionSeq, path: face.ref });
    expect(served).toMatchObject({ kind: 'design_system', name: 'face.woff2', size: 3 });
    expect(existsSync(served.path)).toBe(true);
    // its live state is gone with the delete
    expect(await refusal('artifacts.content', { artifactId: system.id, path: face.ref })).toMatchObject({ issues: { reason: 'notFound' } });

    // once no retained version pins it, a named revision is refused too
    expect((await call('artifacts.pruneVersions', { artifactId: doc.id, olderThan: Date.now() + 60_000 })).removed).toBeGreaterThan(0);
    expect(await refusal('artifacts.content', { artifactId: system.id, revision: pin.versionSeq, path: face.ref })).toMatchObject({ issues: { reason: 'notFound' } });
  });
});
