// The document kind registered with A's real store (M7; D8 of docs/doperpowers/plans/2026-10-12-p3-b-documents.md,
// Decision Log 21): a document's first tab lands in the create's own commit, and the authorship the adapter carries
// reaches every row A persists for a frame (A's per-row attribution, its M4a), checked in the store's committed
// attribution rows, never assumed. The adapter's own rules are src/artifacts/document/adapter.test.ts's.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { transact } from '@artifacts/yjs';
import { documentMirrorWriter } from '@artifacts/document/mirror';
import { mirrorWriterFor } from '@artifacts/library/mirror';
import { createDocument, listTabs } from '@artifacts/document/tabs';
import { applyEdit } from '@artifacts/document/patch-writer';
import { nodeOf } from '@artifacts/document/writer.fixture';
import { HUMAN, liveText, openDocumentWorld, sessionActor, type DocumentWorld } from './document-world.fixture';

const AGENT = sessionActor('app-agent');
let world: DocumentWorld;

beforeEach(() => {
  world = openDocumentWorld();
});
afterEach(() => world.close());

const committed = () => world.service.whenCommitted();
const typeAt = (end: { edit: (change: (doc: import('@artifacts/yjs').Doc) => void, options?: { hold?: boolean }) => Uint8Array }, id: string, at: number, text: string) =>
  end.edit((doc) => transact(doc, () => nodeOf(doc, id).insert(at, text, {})));

describe('the document kind on A’s store', () => {
  // M8 fix wave 1, then M9's fix wave (A's `KindAdapter.initial`, parent Decision Log 48): a document is created with its
  // first tab (the spec's Terms), written by the host as the creator in the create's own commit, so replicas never
  // initialise it and the store announces exactly one `created` (no later write that could fail or be interrupted).
  it('gives a document created empty its first tab in the create’s own commit, titled as the document and credited to its creator', async () => {
    const changes: string[] = [];
    const off = world.store.onChange((change) => changes.push(change.change));
    const artifact = await world.store.create({ kind: 'document', title: 'Launch plan' }, AGENT);
    const tabs = listTabs(world.service.live(artifact.id));
    expect(tabs.map((tab) => tab.title)).toEqual(['Launch plan']); // at once: no write after the create
    await committed();
    await committed();
    expect(changes).toEqual(['created']);
    off();
    const version = await world.store.create({ kind: 'document', title: 'Seeded', initial: (doc) => createDocument(doc, { title: 'Own tab' }) }, HUMAN);
    await committed();
    expect(listTabs(world.service.live(version.id)).map((tab) => tab.title)).toEqual(['Own tab']); // content given: untouched
    const copy = await world.store.duplicate(artifact.id, {}, HUMAN);
    await committed();
    expect(listTabs(world.service.live(copy.id)).map((tab) => tab.id)).toEqual([tabs[0].id]); // a copy keeps the source's
    expect(world.store.lastWrite(artifact.id)?.actor).toEqual(AGENT); // the first tab is the creator's write
  });

  it('registers the document mirror writer while the kind is registered (M8: a linked Space mirrors <slug>.md)', () => {
    expect(mirrorWriterFor('document')).toBe(documentMirrorWriter);
    world.kind.close();
    expect(mirrorWriterFor('document')).toBeUndefined();
  });

  it('A’s per-row attribution: text a person typed into the old copy before an agent replica’s move arrived keeps its author in every persisted row', async () => {
    const id = await world.seeded();
    const agent = world.connect(id, AGENT); // an agent replica that moves before it sees the keystrokes
    const person = world.connect(id, HUMAN);
    const move = agent.edit(
      (doc) => {
        const applied = applyEdit(doc, [{ op: 'move', id: 'p3', after: 'c1' }]);
        world.kind.adapter.registerCarries(id, applied.carries);
      },
      { hold: true },
    );
    typeAt(person, 'p3', 0, 'Late: '); // reaches the host before the move
    await committed();
    agent.send(move); // the move's frame carries the late keystrokes into the moved copy through the agent's host replica
    await committed();
    expect(liveText(world, id, 'p3')).toBe('Late: A plain paragraph the human types into. Words to keep.');
    expect(world.persistedAuthors(id, 'p3')).toEqual(['human']);
  });
});
