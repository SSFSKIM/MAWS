// P3-E1 M4 (docs/doperpowers/plans/2026-10-16-p3-e1-design-workbench.md, M4): a design's history after a host restart. The
// store's retained version states, read back by a reopened store, still pair the agent's cross-board moves (derived and
// collision-fallback ids, two hops, written through the design's e2e seam) as moves credited to the session, through the
// store's own provenance.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDesignAdapter } from '@artifacts/design/adapter';
import { CANVAS_PATH } from '@artifacts/design/canvas';
import { designChanges, type ElementMove } from '@artifacts/design/history';
import { moveElementToBoard } from '@artifacts/design/move';
import { publishCanvas } from '@artifacts/design/publish';
import { deckChanges, elementHistory, openDeckDiff } from '@artifacts/slides/history';
import { applyV2, decodeMap, newDoc, type Doc } from '@artifacts/yjs';
import * as Y from '@artifacts/yjs/slides';
import type { Actor } from '@shared/artifacts/actor';
import { DocumentService } from '../documents/service';
import { SqliteDocumentStorage } from '../documents/storage';
import { ArtifactStore } from '../documents/store';
import { runDesignSeamCommand } from './history-seam';

const human: Actor = { kind: 'human' };
const SESSION = '00000000-0000-4000-8000-0000000000e3';
const FILES = {
  [CANVAS_PATH]: JSON.stringify({ v: 1, title: 'T', boards: { a: { x: 0, y: 0, w: 390, h: 844 }, b: { x: 500, y: 0, w: 1440, h: 1024 }, c: { x: 2000, y: 0, w: 800, h: 600 } }, order: ['a', 'b', 'c'] }),
  'project/boards/a.html': '<section id="a"><p id="e1">Moved text</p><p id="e2">Second</p></section>',
  'project/boards/b.html': '<section id="b"><p id="other">Other</p></section>',
  'project/boards/c.html': '<section id="c"><p id="far">Far</p></section>',
};

let dir: string;
let storage: SqliteDocumentStorage;
let service: DocumentService;
let store: ArtifactStore;
const open = () => {
  storage = SqliteDocumentStorage.open(join(dir, 'store.sqlite'), { log: () => {} });
  service = new DocumentService(storage, { log: () => {}, kindOf: (id) => storage.kindOf(id), adapters: [createDesignAdapter()] });
  store = new ArtifactStore(service, storage, { root: dir, log: () => {} });
};
const close = () => {
  store.close();
  service.close();
  storage.close();
};
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maws-design-history-'));
  open();
});
afterEach(() => {
  close();
  rmSync(dir, { recursive: true, force: true });
});

async function seeded(): Promise<string> {
  const design = await store.create({ kind: 'design', title: 'T' }, human);
  await service.writeAs(design.id, human, (doc) => {
    const outcome = publishCanvas(doc, {}, { ...FILES, 'project/boards/desktop.html': null }, true);
    if (outcome.conflicts.length > 0) throw new Error('seed');
  });
  return design.id;
}
const docAt = (state: Uint8Array): Doc => {
  const doc = newDoc();
  applyV2(doc, state);
  return doc;
};
const write = (id: string, edit: Parameters<typeof runDesignSeamCommand>[1]['edit']) => runDesignSeamCommand({ store, service }, { cmd: 'write', artifactId: id, session: SESSION, edit });

describe('a design’s history after a host restart', () => {
  it('still pairs the agent’s derived, collision-fallback and two-hop moves from the retained versions, credited to the session', async () => {
    const id = await seeded();
    const before = (await store.createVersion(id, { kind: 'named', actor: human, label: 'Before' }))!;
    const first = await write(id, { op: 'move', from: 'a', to: 'b', elementId: 'e1' });
    const hop = first.ok ? first.moved! : '';
    // the id the next hop would derive is already on c: C's minter names the moved element instead
    const scratch = docAt(service.readState(id).state);
    const squat = moveElementToBoard(scratch, 'b', 'c', hop).ids.get(hop)!;
    await service.writeAs(id, human, (doc) => Y.createElement(doc, 'c', squat, { tag: 'p', parent: '', order: 'a5' }, [{ type: 'p', inline: [{ text: 'Squatter', marks: {} }] }]));
    const second = await write(id, { op: 'move', from: 'b', to: 'c', elementId: hop });
    const third = await write(id, { op: 'move', from: 'a', to: 'c', elementId: 'e2' });
    const after = (await store.createVersion(id, { kind: 'named', actor: human, label: 'After' }))!;
    close();
    open(); // the restart: a new store over the same file

    const versions = store.listVersions(id);
    const [v0, v1] = [versions.find((v) => v.id === before)!, versions.find((v) => v.id === after)!];
    const diff = openDeckDiff({ prevState: store.versionState(id, v0.id), nextState: store.versionState(id, v1.id), attributions: decodeMap(store.attributions(id, v0.seq, v1.seq)) });
    try {
      const projected = designChanges(diff, deckChanges(diff), (earlier, shown) => elementHistory(diff, earlier, shown));
      const moves = projected.boards.flatMap((b) => b.elements.filter((e): e is ElementMove => e.kind === 'moved').map((e) => ({ board: b.id, ...e })));
      expect(moves.map((m) => [m.board, m.id, m.from, m.by])).toEqual(
        expect.arrayContaining([
          ['c', second.ok ? second.moved : '', { board: 'a', id: 'e1' }, `session:${SESSION}`],
          ['c', third.ok ? third.moved : '', { board: 'a', id: 'e2' }, `session:${SESSION}`],
        ]),
      );
      expect(second.ok && second.moved).not.toBe(squat); // the collision fell back to C's minter
      expect(moves).toHaveLength(2);
    } finally {
      diff.destroy();
    }
  });
});
