// P3-E1 M3 (X32's lifetime rule): a design tab's state is C's deck tab state (../presentation/tab-state.test.ts) with the
// workbench's view beside it, on which the header's Zoom to fit acts.
import { TEST_MACHINE } from '../../../../../test/support/machine';
import { Awareness } from '@y/protocols/awareness';
import { describe, expect, it, vi } from 'vitest';
import type { ArtifactHost, DocumentHandle, DocumentState } from '@artifacts/host';
import { newDoc, transact } from '@artifacts/yjs';
import { writeBoardEntry, writeCanvasKeys } from '@artifacts/design/model';
import { importSlide } from '@artifacts/slides/model';
import { loadSlide } from '@artifacts/slides/parse';
import { DesignTabState } from './tab-state';

function designDoc() {
  const doc = newDoc();
  transact(doc, () => {
    writeCanvasKeys(doc, { v: 1, title: 'Screens', boards: {}, order: [] });
    [
      { id: 'phone', frame: { x: 0, y: 0, w: 390, h: 844 } },
      { id: 'poster', frame: { x: 500, y: 0, w: 1080, h: 9000 } },
    ].forEach((b, i) => {
      const l = loadSlide(`<section id="${b.id}"><p id="p">Hi</p></section>`, { fileId: b.id });
      if (!l.ok) throw new Error('fixture');
      importSlide(doc, l.slide, `a${i}`);
      writeBoardEntry(doc, b.id, b.frame);
    });
  });
  return doc;
}

async function opened(): Promise<DesignTabState> {
  const doc = designDoc();
  const live: DocumentState = { phase: 'live', synced: true, unsaved: 0, revision: 1, integrated: 0, readOnly: false };
  const handle = { doc, awareness: new Awareness(doc), state: () => live, subscribe: () => () => {}, onRestored: () => () => {}, onProvisional: () => () => {}, holdRemote() {}, close() {} } as unknown as DocumentHandle;
  const host = { open: vi.fn(async () => handle), assetUrl: () => '', identity: () => ({ actor: { kind: 'human' }, name: 'You', color: '--author-2' }) } as unknown as ArtifactHost;
  const state = new DesignTabState({ artifactId: 'design-1', machine: TEST_MACHINE, kind: 'design', surface: 'main' }, { host, log: () => {}, confirmDiscard: async () => true });
  await vi.waitFor(() => expect(state.snapshot().session).not.toBeNull());
  return state;
}

describe('a design tab’s state', () => {
  it('(design-workbench scalpel-2#2) leaves the hidden live view where it was when Zoom to fit lands while the history shows a version or a comparison', async () => {
    const state = await opened();
    state.view.setRoom({ w: 1000, h: 800 });
    state.view.setViewport({ zoom: 0.5, x: 10, y: 20 });
    for (const shown of [{ versionId: 3, board: 'phone', label: 'phone' }, 'compare'] as const) {
      state.view.showVersion(shown);
      state.fitAll();
      expect(state.view.snapshot().viewport).toEqual({ zoom: 0.5, x: 10, y: 20 });
    }
    state.view.showVersion(null);
    state.fitAll();
    expect(state.view.snapshot().viewport!.zoom).toBeCloseTo((800 - 96) / 9000, 6); // the live design again: every board
    state.dispose();
  });
});
