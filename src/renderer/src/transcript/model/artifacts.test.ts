// E2 (M5, Design §9): the artifact tools in the transcript through the public reducer-to-rows pipeline. An
// `artifact_create` or `artifact_update` call is an artifact row, opened from the call, filled from its result (the first
// JSON text block) and refined by `maws.delivery.artifact`. The recorded `p1-maws-artifacts` journal
// and its exported transcript (the disk path, no events) are pinned in disk.test.ts.
import { describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { presentationOf } from './classify';
import { artifactHeading } from './copy';
import { isPersistentRow, rowsOf, withAllExpanded } from './derive';
import { rowId } from './keys';
import { applyEvents, createState } from './reduce';
import type { Row } from './rows';
import { builder, request, tool, type Builder } from './test-events';

type RowOf<K extends Row['kind']> = Extract<Row, { kind: K }>;
const ofKind = <K extends Row['kind']>(rows: Row[], kind: K) => rows.filter((row): row is RowOf<K> => row.kind === kind);
const expandedRows = (events: Builder['events']) => rowsOf(withAllExpanded(applyEvents(createState(null, null), events)));
const foldedRows = (events: Builder['events']) => rowsOf(applyEvents(createState(null, null), events));

const CREATE = 'mcp__maws__artifact_create';
const UPDATE = 'mcp__maws__artifact_update';
const DELIVERABLE = '10edca26-3f45-406b-b141-781c4e54fe4b';
const json = (value: unknown) => [{ type: 'text', text: JSON.stringify(value, null, 2) }];
const created = (title = 'Dashboard') => json({ status: 'created', id: 'dash', deliverableId: DELIVERABLE, version: 1, title, externalReferences: 0 });
const updated = (version: number, title = 'Dashboard') => json({ status: 'updated', id: 'dash', deliverableId: DELIVERABLE, version, title, externalReferences: 0 });

describe('the artifact row', () => {
  it('opens from the call, pending, and fills the deliverable id, version and title from the result', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('toolu_c', CREATE, { id: 'dash', html_path: 'dashboard.html', title: 'Dashboard' });
    const [pending] = ofKind(expandedRows(b.events), 'artifact');
    expect(pending).toEqual({
      id: rowId.artifact(tool('toolu_c')), turnId: 'turn:u1', at: pending.at, kind: 'artifact', toolUseId: 'toolu_c', action: 'create', artifactId: 'dash', title: 'Dashboard',
      htmlPath: 'dashboard.html', deliverableId: null, version: null, error: null, answered: false,
    });
    b.result('toolu_c', created());
    expect(ofKind(expandedRows(b.events), 'artifact')[0]).toMatchObject({ deliverableId: DELIVERABLE, version: 1, title: 'Dashboard', error: null, answered: true });
  });

  // P3-L M6b fix wave 2: the revision the call wrote, from the result (a session read from disk) or the event, rides the
  // row beside E2's ordinal; an E2 answer names none
  it('carries the revision the call wrote, from the result or the event; none from an answer that names none', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('toolu_p', UPDATE, { id: 'dash', html_path: 'dashboard.html' });
    b.result('toolu_p', json({ status: 'published', id: 'dash', deliverableId: DELIVERABLE, version: 2, title: 'Dashboard', revision: 41 }));
    expect(ofKind(expandedRows(b.events), 'artifact')[0]).toMatchObject({ version: 2, revision: 41 });
    const live = builder();
    live.turn('u1');
    live.toolUse('toolu_q', UPDATE, { id: 'dash', html_path: 'dashboard.html' });
    live.emit('maws.delivery.artifact', { toolUseId: tool('toolu_q'), requestId: request('r1'), action: 'update', artifactId: 'dash', deliverableId: DELIVERABLE, version: 3, title: 'Dashboard', revision: 57 });
    expect(ofKind(expandedRows(live.events), 'artifact')[0]).toMatchObject({ version: 3, revision: 57 });
    const e2 = builder();
    e2.turn('u1');
    e2.toolUse('toolu_e', UPDATE, { id: 'dash', html_path: 'dashboard.html' });
    e2.result('toolu_e', updated(2));
    expect(ofKind(expandedRows(e2.events), 'artifact')[0]).not.toHaveProperty('revision');
  });

  it('a refused call reads its error, a result that is not the tool’s JSON answers the row without a version, and a call with no result is unanswered', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('toolu_n', UPDATE, { id: 'nope', html_path: 'dashboard.html' });
    b.result('toolu_n', 'artifact_update: no artifact "nope" in this session; use artifact_create', { isError: true });
    b.toolUse('toolu_x', CREATE, { id: 'x', html_path: 'x.html', title: 'X' });
    b.result('toolu_x', 'something else');
    b.toolUse('toolu_w', CREATE, { id: 'w', html_path: 'w.html', title: 'W' });
    expect(ofKind(expandedRows(b.events), 'artifact').map((row) => [row.artifactId, row.deliverableId, row.version, row.error, row.answered])).toEqual([
      ['nope', null, null, 'artifact_update: no artifact "nope" in this session; use artifact_create', true],
      ['x', null, null, null, true],
      ['w', null, null, null, false],
    ]);
  });

  it('an event arriving after the turn closed and another turn ran refines the row, in its own turn', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('toolu_c', CREATE, { id: 'dash', html_path: 'dashboard.html', title: 'Dashboard' });
    b.end(['u1']);
    b.turn('u2', 'something else');
    b.end(['u2']);
    let state = applyEvents(createState(null, null), b.events);
    expect(ofKind(rowsOf(state), 'artifact')[0]).toMatchObject({ version: null, turnId: 'turn:u1' });
    const later = builder(new Date(b.at).toISOString());
    later.emit('maws.delivery.artifact', { toolUseId: tool('toolu_c'), requestId: request('r1'), action: 'create', artifactId: 'dash', deliverableId: DELIVERABLE, version: 1, title: 'Dashboard' }, { id: 'late-1' });
    state = applyEvents(state, later.events);
    expect(ofKind(rowsOf(state), 'artifact')[0]).toMatchObject({ deliverableId: DELIVERABLE, version: 1, turnId: 'turn:u1' });
  });

  it('stays in view when its turn folds', () => {
    const b = builder();
    b.turn('u1');
    b.text('m0', 0, 'Registering it.');
    b.toolUse('toolu_c', CREATE, { id: 'dash', html_path: 'dashboard.html', title: 'Dashboard' });
    b.result('toolu_c', created());
    b.text('m1', 0, 'Done.');
    b.end(['u1']);
    const rows = foldedRows(b.events);
    expect(rows.filter((row) => row.kind !== 'time').map((row) => row.kind)).toEqual(['user', 'artifact', 'assistant_text', 'divider']);
    expect(isPersistentRow(ofKind(rows, 'artifact')[0])).toBe(true);
  });

  // P2-E1 (D10): a side thread's update of an ancestor's artifact names the record's session on its row
  it("a side thread's update of its parent's artifact carries the owner, from the event and from the result alone; its own carries none", () => {
    const PARENT = 'app-parent' as AppSessionId;
    const announced = builder();
    announced.turn('u1');
    announced.toolUse('toolu_t', UPDATE, { id: 'dash', html_path: 'dashboard.html' });
    announced.emit('maws.delivery.artifact', { toolUseId: tool('toolu_t'), requestId: request('r1'), action: 'update', artifactId: 'dash', deliverableId: DELIVERABLE, version: 2, title: 'Dashboard', ownerAppSessionId: PARENT });
    announced.result('toolu_t', json({ status: 'updated', id: 'dash', deliverableId: DELIVERABLE, version: 2, title: 'Dashboard', externalReferences: 0, ownerAppSessionId: PARENT }));
    expect(ofKind(expandedRows(announced.events), 'artifact')[0]).toMatchObject({ deliverableId: DELIVERABLE, version: 2, ownerAppSessionId: PARENT });

    // the disk path: the call and its result, no host event
    const disk = builder();
    disk.turn('u1');
    disk.toolUse('toolu_t', UPDATE, { id: 'dash', html_path: 'dashboard.html' });
    disk.result('toolu_t', json({ status: 'updated', id: 'dash', deliverableId: DELIVERABLE, version: 3, title: 'Dashboard', externalReferences: 0, ownerAppSessionId: PARENT }));
    expect(ofKind(expandedRows(disk.events), 'artifact')[0]).toMatchObject({ version: 3, ownerAppSessionId: PARENT });

    const own = builder();
    own.turn('u1');
    own.toolUse('toolu_o', UPDATE, { id: 'dash', html_path: 'dashboard.html' });
    own.result('toolu_o', updated(2));
    expect(ofKind(expandedRows(own.events), 'artifact')[0]).not.toHaveProperty('ownerAppSessionId');
  });
});

// P3-A (M6; X25): `artifact_publish` replaced E2's update, and its row reads as the update's did; an E2 journal's
// `artifact_update` keeps reading as it was written.
describe('the artifact row of a publish (P3-A)', () => {
  const PUBLISH = 'mcp__maws__artifact_publish';
  const published = (version: number) =>
    json({ status: 'published', artifactId: DELIVERABLE, kind: 'html', title: 'Dashboard', revision: 4, changed: ['index.html'], kept: [], removed: [], id: 'dash', deliverableId: DELIVERABLE, version, externalReferences: 0 });

  it('names the artifact the call named and fills the version from an html publish’s answer; a file kind’s answer leaves none', () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('toolu_p', PUBLISH, { artifact: 'dash', baseRevision: 3, files: { 'index.html': '<p/>' } });
    expect(ofKind(expandedRows(b.events), 'artifact')[0]).toMatchObject({ action: 'update', artifactId: 'dash', title: null, version: null, answered: false });
    b.result('toolu_p', published(2));
    expect(ofKind(expandedRows(b.events), 'artifact')[0]).toMatchObject({ action: 'update', artifactId: 'dash', title: 'Dashboard', deliverableId: DELIVERABLE, version: 2, answered: true });
    b.toolUse('toolu_f', PUBLISH, { artifact: 'site', baseRevision: 3, files: { 'a.css': 'x' } });
    b.result('toolu_f', json({ status: 'published', artifactId: DELIVERABLE, kind: 'design', title: 'Site', revision: 5, changed: ['a.css'], kept: [], removed: [] }));
    expect(ofKind(expandedRows(b.events), 'artifact')[1]).toMatchObject({ artifactId: 'site', deliverableId: null, version: null, answered: true });
  });
});

// UX wave U10b (M5; docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md §C.4): an agent's `artifact_delete` is the
// artifact row's third action. It names the artifact by the call's reference until the answer, then by the answer's id
// and title; a refusal reads in the person's words by the `why` of its JSON, never with the tool's name or "the user".
describe('the artifact row of an agent’s delete', () => {
  const DELETE = 'mcp__maws__artifact_delete';
  const DRAFT = '6b0f6b2e-1d7a-4c35-9a59-2f1c0c4f7a11';
  const deleteRows = (configure: (b: Builder) => void) => {
    const b = builder();
    b.turn('u1');
    b.toolUse('toolu_d', DELETE, { artifact: 'draft-plan' });
    configure(b);
    return ofKind(expandedRows(b.events), 'artifact');
  };
  const refused = (sentence: string, json: Record<string, unknown>) => (b: Builder) => b.result('toolu_d', `${sentence} ${JSON.stringify(json)}`, { isError: true });

  it('is an artifact row, "Deleting <reference>…" until the answer, then "Deleted <title>" by the answer’s id and title', () => {
    expect(presentationOf(DELETE)).toBe('artifact');
    const [pending] = deleteRows(() => {});
    expect(pending).toMatchObject({ kind: 'artifact', action: 'delete', artifactId: 'draft-plan', title: null, error: null, answered: false });
    expect(artifactHeading(pending)).toBe('Deleting draft-plan…');
    const [deleted] = deleteRows((b) => b.result('toolu_d', json({ status: 'deleted', artifactId: DRAFT, kind: 'document', title: 'Draft plan' })));
    expect(deleted).toMatchObject({ action: 'delete', artifactId: DRAFT, title: 'Draft plan', error: null, answered: true, deliverableId: null, version: null });
    expect(deleted).not.toHaveProperty('why');
    expect(artifactHeading(deleted)).toBe('Deleted Draft plan');
  });

  it('reads a refusal by its `why` in the person’s words, with neither the tool’s name nor "the user"', () => {
    const [row] = deleteRows(refused('artifact_delete: "Budget" was created by the user; ask them to delete it in the Library', { reason: 'invalid', why: 'byUser' }));
    expect(row).toMatchObject({ action: 'delete', why: 'byUser', answered: true });
    expect(artifactHeading(row)).toBe('Could not delete draft-plan: you made it. Delete it from the Library.');
  });

  it('a refusal it has no words for (a newer machine’s) is drawn as the refusal reader leaves the agent’s sentence', () => {
    const [newer] = deleteRows(refused('artifact_delete: "Budget" is pinned by a newer rule', { reason: 'invalid', why: 'pinnedElsewhere' }));
    expect(newer.why).toBe('pinnedElsewhere');
    expect(artifactHeading(newer)).toBe('Could not delete draft-plan: "Budget" is pinned by a newer rule');
    const [plain] = deleteRows((b) => b.result('toolu_d', 'artifact_delete: invalid arguments: artifact: Required', { isError: true }));
    expect(plain).not.toHaveProperty('why');
    expect(artifactHeading(plain)).toBe('Could not delete draft-plan: invalid arguments: artifact: Required');
  });

  // Fix wave 1 (review item 1): the artifact family's E11 form, a delete whose turn closed before its answer
  it('a delete whose turn closed with no answer reads "No answer to deleting <title>" (the word cut, N122)', () => {
    const [closed] = deleteRows((b) => b.emit('process.exited', { code: null, signal: 'SIGKILL', reason: 'crash', lostAttentionCount: 0, budget: null }));
    expect(closed).toMatchObject({ action: 'delete', error: null, answered: false, neverAnswered: true });
    expect(artifactHeading(closed)).toBe('No answer to deleting draft-plan');
  });
});
