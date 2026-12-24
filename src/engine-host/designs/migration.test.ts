// P3-E1 M2 (the parent's Decision Log 11 (1); acceptance 1's legacy half): A's `ArtifactStore.ensureMigrated` over the
// design adapter's `migrate`, on A's real store and SQLite file across a restart. A design an earlier build stored as
// generic files migrates once, in one committed row credited to the actor whose access triggered it; a second access,
// a concurrent one and one after a restart write nothing; a restore that brings back a legacy state migrates inside the
// restore's frame, keeping later conversations.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boardPath, CANVAS_PATH } from '@artifacts/design/canvas';
import { boardFrame, designFiles } from '@artifacts/design/model';
import { readFiles } from '@artifacts/files';
import { slideOrder } from '@artifacts/slides/model';
import { addThread, reply, threadStates } from '@artifacts/slides/threads';
import { applyV2, newDoc, type Doc } from '@artifacts/yjs';
import type { Actor } from '@shared/artifacts/actor';
import type { AppSessionId } from '@shared/graph/ids';
import { openDocuments, type Documents } from '../documents';
import { registerDesigns, type Designs } from '.';
import { AGENT, logRows, makeLegacyDesign } from './legacy.fixture';

const HUMAN: Actor = { kind: 'human' };
const OTHER: Actor = { kind: 'session', appSessionId: 'app-other' as AppSessionId };

let userData: string;
let documents: Documents;
let designs: Designs;
const start = () => {
  documents = openDocuments(userData, () => {})!;
  designs = registerDesigns({ documents, chain: null, refresh: () => {} });
};
const stop = () => {
  designs.close();
  documents.close();
};
const restart = () => {
  stop();
  start();
};
beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'maws-design-migrate-'));
});
afterEach(() => {
  stop();
  rmSync(userData, { recursive: true, force: true });
});

/** The committed state as a fresh replica holds it. */
function stateOf(id: string): Doc {
  const doc = newDoc();
  applyV2(doc, documents.service.readState(id).state);
  return doc;
}

describe('ensureMigrated on a design an earlier build stored as generic files', () => {
  it('migrates once, in one row credited to the triggering actor, before it resolves; again, after a restart, writes nothing', async () => {
    const { id } = await makeLegacyDesign(userData);
    start();
    expect(logRows(userData, id).map((r) => r.actor)).toEqual(['session:app-legacy']);
    await documents.store.ensureMigrated(id, OTHER);
    const rows = logRows(userData, id); // committed by the time it resolved
    expect(rows.map((r) => r.actor)).toEqual(['session:app-legacy', 'session:app-other']);
    const doc = stateOf(id);
    expect(readFiles(doc)).toEqual({}); // the generic root emptied, not deleted
    expect(slideOrder(doc)).toEqual(['phone', 'poster']);
    expect(boardFrame(doc, 'poster')).toEqual({ x: 500, y: 0, w: 1080, h: 10_000 });
    expect(Object.keys(designFiles(doc))).toEqual([CANVAS_PATH, boardPath('phone'), boardPath('poster')]);

    const revision = documents.store.revision(id);
    await documents.store.ensureMigrated(id, HUMAN);
    restart();
    await documents.store.ensureMigrated(id, HUMAN);
    expect(logRows(userData, id)).toEqual(rows);
    expect(documents.store.revision(id)).toBe(revision);
  });

  it('shares one migration among concurrent accesses, credited to the first', async () => {
    const { id } = await makeLegacyDesign(userData);
    start();
    await Promise.all([documents.store.ensureMigrated(id, OTHER), documents.store.ensureMigrated(id, HUMAN), documents.store.ensureMigrated(id, AGENT)]);
    expect(logRows(userData, id).map((r) => r.actor)).toEqual(['session:app-legacy', 'session:app-other']);
  });
});

describe('a restore that brings a legacy state back', () => {
  it('migrates it inside the restore’s own frame as the restorer, keeping the conversation since the version', async () => {
    const { id, versionId } = await makeLegacyDesign(userData, { version: true });
    start();
    await documents.store.ensureMigrated(id, AGENT);
    await documents.service.writeAs(id, HUMAN, (doc) => addThread(doc, { threadId: 't1', slideId: 'phone', elementId: 't', quote: 'Sign in', by: HUMAN, at: 1, body: 'Bigger?' }));
    await documents.service.writeAs(id, OTHER, (doc) => reply(doc, 't1', { id: 't1:m1', by: OTHER, at: 2, body: 'Done.' }));
    const before = logRows(userData, id).length;

    const restored = await documents.store.restore(id, versionId!, HUMAN);
    const rows = logRows(userData, id);
    // the revert and its after-effects (the migration among them) in the restore's one frame, as the restorer
    expect(rows.slice(before).map((r) => r.actor)).toEqual(rows.slice(before).map(() => 'human'));
    expect(rows.at(-1)!.seq).toBe(restored.revision);
    const doc = stateOf(id);
    expect(readFiles(doc)).toEqual({});
    expect(slideOrder(doc)).toEqual(['phone', 'poster']);
    const [thread] = threadStates(doc);
    expect(thread).toMatchObject({ id: 't1', orphan: false, slideId: 'phone', elementId: 't' });
    expect(thread!.messages.map((m) => m.body)).toEqual(['Bigger?', 'Done.']);
    // the version the restore wrote reads the model, and a later access writes nothing
    await documents.store.ensureMigrated(id, OTHER);
    expect(logRows(userData, id)).toEqual(rows);
  });
});
