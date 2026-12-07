// The scale gate's host seam (M9 of docs/doperpowers/plans/2026-10-12-p3-b-documents.md; Acceptance 6): requested only
// under MAWS_E2E=1 and MAWS_DOCUMENT_PERF=1; it seeds a document over the host's first tab, runs agent sessions' document
// tools through their real `call` (the read, then batches from the revision the session last saw), measures the host's
// event loop around each call, answers the heap after a collection, and ends a session's replicas; commands arrive as
// files in `<userData>/document-perf/in` and are answered in `out`.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedDoc, TAB } from '@artifacts/document/writer.fixture';
import { DECK_PATH } from '@artifacts/slides/deck';
import type { AppSessionId, RequestId } from '@shared/graph/ids';
import { registerDashboards } from '../../dashboards';
import { registerPresentations } from '../../presentations';
import { ArtifactSession } from '../../tool-server/artifact-context';
import { artifactCreateTool } from '../../tool-server/artifact-tools';
import { documentCreateTool, DocumentToolSession } from '../../tool-server/documents';
import type { McpToolResult } from '../../tool-server/server';
import { listTabs } from '@artifacts/document/tabs';
import { DocIndex } from '@artifacts/document/block-index';
import { stateV2 } from '@artifacts/yjs';
import { HUMAN, openDocumentWorld, type DocumentWorld } from './document-world.fixture';
import { DocumentPerfSeam, documentPerfSeamRequested, type CallAnswer } from './document-perf';
import { hostWorkBetween } from '../host-work'; // P4-R6

let world: DocumentWorld;
beforeEach(() => {
  world = openDocumentWorld();
});
afterEach(() => world.close());

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** An owner-made document once the host wrote its first tab (the kind's `created` listener). */
async function emptyDocument(): Promise<string> {
  const { id } = await world.store.create({ kind: 'document', title: 'Scale' }, HUMAN);
  for (let k = 0; k < 50 && listTabs(world.service.live(id)).length === 0; k++) await settle();
  expect(listTabs(world.service.live(id))).toHaveLength(1);
  return id;
}

describe('documentPerfSeamRequested', () => {
  it('is requested only under both the e2e mark and the scale flag', () => {
    expect(documentPerfSeamRequested({ MAWS_E2E: '1', MAWS_DOCUMENT_PERF: '1' })).toBe(true);
    expect(documentPerfSeamRequested({ MAWS_E2E: '1' })).toBe(false);
    expect(documentPerfSeamRequested({ MAWS_DOCUMENT_PERF: '1' })).toBe(false);
    expect(documentPerfSeamRequested({ MAWS_E2E: '0', MAWS_DOCUMENT_PERF: '1' })).toBe(false);
  });
});

describe('the seam’s commands', () => {
  it('seeds a document over its first tab: the seed’s tabs only, as the human', async () => {
    const id = await emptyDocument();
    const seam = new DocumentPerfSeam(world.store);
    const answer = await seam.run({ cmd: 'seed', artifactId: id, state: Buffer.from(stateV2(seedDoc())).toString('base64') });
    expect(answer).toMatchObject({ ok: true });
    expect(listTabs(world.service.live(id)).map((tab) => tab.id)).toEqual([TAB]);
    expect((answer as { revision: number }).revision).toBe(world.store.revision(id));
  });

  it('runs a session’s read and a batch from the revision it last saw, measuring the host’s loop around each call', async () => {
    const id = await emptyDocument();
    const seam = new DocumentPerfSeam(world.store);
    await seam.run({ cmd: 'seed', artifactId: id, state: Buffer.from(stateV2(seedDoc())).toString('base64') });
    const read = (await seam.run({ cmd: 'call', session: 'perf-agent-1', tool: 'artifact_read', args: { artifact: id } })) as CallAnswer & { result: { revision: number; markdown: string } };
    expect(read).toMatchObject({ ok: true, isError: false });
    expect(read.result.markdown).toContain('^');
    expect(read.wallMs).toBeGreaterThan(0);
    expect(read.loop.max).toBeGreaterThanOrEqual(0);
    expect(DocIndex.of(world.service.live(id)).find('p1')).toBeTruthy(); // the seed's paragraph the batch inserts after
    const edit = (await seam.run({ cmd: 'call', session: 'perf-agent-1', tool: 'artifact_edit', args: { artifact: id, baseRevision: 'last', ops: [{ op: 'insert', after: 'p1', markdown: 'Inserted by the seam.' }] } })) as CallAnswer & { result: { revision: number } };
    expect(edit).toMatchObject({ ok: true, isError: false });
    expect(edit.result.revision).toBeGreaterThan(read.result.revision);
    expect(world.store.revision(id)).toBe(edit.result.revision);
    // the batch was the session's: its replica exists until the session is released
    const released = await seam.run({ cmd: 'release', session: 'perf-agent-1' });
    expect(released).toMatchObject({ ok: true });
  });

  // P4-R6: a first read's replica applies the whole document from the host after the read, a stretch the record names
  it('records a first read’s replica sync, the whole document applied on the agent’s replica, as the host’s work', async () => {
    const id = await emptyDocument();
    const seam = new DocumentPerfSeam(world.store);
    await seam.run({ cmd: 'seed', artifactId: id, state: Buffer.from(stateV2(seedDoc())).toString('base64') });
    const from = performance.now();
    await seam.run({ cmd: 'call', session: 'perf-agent-1', tool: 'artifact_read', args: { artifact: id } });
    await settle();
    const { work } = hostWorkBetween(from, performance.now());
    expect(work.some((entry) => entry.what === 'replica' && /^step2, \d+ bytes$/.test(entry.detail ?? ''))).toBe(true);
    expect(work.some((entry) => entry.what === 'frame' && /^step1, \d+ bytes from session:perf-agent-1$/.test(entry.detail ?? ''))).toBe(true);
    expect(work.some((entry) => entry.what === 'commit')).toBe(true);
    seam.close();
  });

  it('answers a refusal as the tool’s error text, not a seam failure', async () => {
    const id = await emptyDocument();
    const seam = new DocumentPerfSeam(world.store);
    const answer = (await seam.run({ cmd: 'call', session: 'perf-agent-1', tool: 'artifact_edit', args: { artifact: id, baseRevision: 0, ops: [{ op: 'delete', id: 'nope' }] } })) as CallAnswer;
    expect(answer).toMatchObject({ ok: true, isError: true });
    expect(answer.text).toContain('nope');
  });

  // P4-A2 (X35; R12): a call's input streamed to the session's provisional emitter as the engine's deltas would arrive,
  // then committed by a call under the same tool-use id; another streamed and dropped
  it('streams a call’s input to the document’s ports, then commits it under the same id, or drops it', async () => {
    const id = await emptyDocument();
    const seam = new DocumentPerfSeam(world.store);
    await seam.run({ cmd: 'seed', artifactId: id, state: Buffer.from(stateV2(seedDoc())).toString('base64') });
    const read = (await seam.run({ cmd: 'call', session: 'perf-agent-1', tool: 'artifact_read', args: { artifact: id } })) as CallAnswer & { result: { revision: number } };
    const end = world.connect(id, HUMAN);
    const states = () => end.received.flatMap((frame) => (frame.type === 'provisional' ? [(JSON.parse(frame.json) as { toolUseId: string; state: string }).state] : []));
    const args = { artifact: id, baseRevision: read.result.revision, ops: [{ op: 'insert', after: 'p1', markdown: 'Streamed in by the seam.' }] };
    const text = JSON.stringify(args);
    expect(await seam.run({ cmd: 'stream', session: 'perf-agent-1', toolUseId: 'toolu_seam_1', name: 'artifact_edit', deltas: [text.slice(0, -12), text.slice(-12)] })).toEqual({ ok: true, frames: 2 });
    expect(states()).toEqual(['streaming', 'streaming']);
    const edit = (await seam.run({ cmd: 'call', session: 'perf-agent-1', tool: 'artifact_edit', args: { ...args, toolUseId: 'toolu_seam_1' } })) as CallAnswer & { result: { revision: number } };
    expect(edit).toMatchObject({ ok: true, isError: false });
    expect(states()).toEqual(['streaming', 'streaming', 'committed']);
    await seam.run({ cmd: 'stream', session: 'perf-agent-1', toolUseId: 'toolu_seam_2', name: 'artifact_edit', deltas: [text] });
    expect(await seam.run({ cmd: 'drop', session: 'perf-agent-1', toolUseId: 'toolu_seam_2' })).toEqual({ ok: true });
    expect(states()).toEqual(['streaming', 'streaming', 'committed', 'streaming', 'dropped']);
    seam.close();
  });

  // P4-A2 G2 (G-R9): a deck's and a dashboard's tools as a session, so an e2e drives a publish's layer without a model
  it('reads a deck and streams its publish, committed by the publish under the same id; binds a dashboard’s dataset', async () => {
    const presentations = registerPresentations({ documents: world, chain: null, refresh: () => {} });
    const dashboards = registerDashboards({ documents: world });
    try {
      const owner = { artifacts: () => world.store, session: new ArtifactSession() };
      const ctx = { appSessionId: 'owner' as AppSessionId, cwd: world.dir, toolUseId: null, requestId: 'r-owner' as RequestId, signal: new AbortController().signal, fromSubagent: false };
      const S1 = 'project/slides/s1.html';
      const files = { [DECK_PATH]: JSON.stringify({ v: 4, title: 'Q3', cover: 's1', order: ['s1'] }), [S1]: '<section id="s1">\n<h2 id="title" style="font-size:64px">Plan</h2>\n</section>' };
      const createdId = (result: McpToolResult) => (JSON.parse((result.content[0] as { text: string }).text) as { artifactId: string }).artifactId;
      const deck = createdId(await artifactCreateTool(owner).call({ kind: 'presentation', title: 'Q3', files }, ctx));
      const seam = new DocumentPerfSeam(world.store);
      const read = (await seam.run({ cmd: 'call', session: 'perf-agent-1', tool: 'artifact_read', args: { artifact: deck } })) as CallAnswer & { result: { files: Record<string, string> } };
      expect(read).toMatchObject({ ok: true, isError: false });
      expect(read.result.files[S1]).toContain('Plan');
      const end = world.connect(deck, HUMAN);
      const states = () => end.received.flatMap((frame) => (frame.type === 'provisional' ? [(JSON.parse(frame.json) as { state: string }).state] : []));
      const args = { artifact: deck, baseRevision: 'last', files: { [S1]: read.result.files[S1]!.replace('Plan', 'Plan for Q4') } };
      const text = JSON.stringify(args);
      expect(await seam.run({ cmd: 'stream', session: 'perf-agent-1', toolUseId: 'toolu_seam_deck', name: 'artifact_publish', deltas: [text.slice(0, text.indexOf('for Q4')), text.slice(text.indexOf('for Q4'))] })).toEqual({ ok: true, frames: 2 });
      const published = (await seam.run({ cmd: 'call', session: 'perf-agent-1', tool: 'artifact_publish', args: { ...args, toolUseId: 'toolu_seam_deck' } })) as CallAnswer & { result: { changed: string[] } };
      expect(published).toMatchObject({ ok: true, isError: false, result: { changed: [S1] } });
      expect(states()).toEqual(['streaming', 'streaming', 'committed']);

      const dashboard = { kind: 'dashboard', title: 'Board', content: ':::chart {spec-json=\'{"view":"table"}\'}\nsales\n:::\n^c1' };
      const board = createdId(await documentCreateTool({ artifacts: () => world.store, session: new DocumentToolSession() }, artifactCreateTool(owner)).call(dashboard, ctx));
      writeFileSync(join(world.dir, 'sales.csv'), 'region,sales\nSeoul,120\n');
      await seam.run({ cmd: 'call', session: 'perf-agent-1', tool: 'artifact_read', args: { artifact: board } });
      const bound = (await seam.run({ cmd: 'call', session: 'perf-agent-1', tool: 'artifact_dataset', args: { artifact: board, baseRevision: 'last', id: 'sales', path: join(world.dir, 'sales.csv') } })) as CallAnswer;
      expect(bound).toMatchObject({ ok: true, isError: false, result: { status: 'dataset', id: 'sales', rows: 1 } });
      seam.close();
    } finally {
      dashboards.close();
      presentations.close();
    }
  });
});
