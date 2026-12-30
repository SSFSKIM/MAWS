// A member learns nothing of a session they can't view, in any artifact answer (P5 O7 M5a2 fix wave 1; the architect's
// ruling on the task review's first finding). An artifact the member views may name sessions they don't: its creator, its
// last editor (linked to it or not), the sessions that touched it, a version's author. Every metadata-bearing answer of
// the artifact rows goes through one projection as it is sent: a hidden session in an actor field becomes the one
// withheld session (WITHHELD_SESSION, the same for every hidden session, so none can be counted or told apart, and never
// the human), and leaves every list of sessions with nothing in its place, its title with it. The machine's owners are held to
// it too: they hold every artifact, not a member's private session. What the member may view widens and narrows as their rights move. The scene: S1 (`visible`), B's own; S2
// (`private`), the machine's, the creator and last editor; B holds `view` on an artifact linked to both.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod';
import { WITHHELD_SESSION } from 'org-protocol';
import { commands } from '@shared/ipc/schema';
import { OFFERS } from '../../src/endpoint/offers';
import { SESSION_NAMING } from '../../src/endpoint/session-safe';
import { act, done, makeOrg, openRemote, startEndpoint, stopAll, waitFor, type Fixture, type Msg, type Org, type Remote } from './sub-harness';

let org: Org;
const started: Fixture[] = [];

beforeAll(async () => {
  org = await makeOrg();
});
afterEach(() => stopAll(started));
afterAll(() => stopAll(started));

async function call(r: Remote, name: string, input: unknown): Promise<Msg> {
  const id = `c${r.inbox.length}-${Math.random().toString(36).slice(2, 8)}`;
  await r.channel.send({ t: 'call', id, name, input });
  return waitFor(r, (m) => m.t === 'result' && m.id === id, `the result of ${name}`);
}
const outputOf = async (r: Remote, name: string, input: unknown) => {
  const answer = await call(r, name, input);
  expect(answer).toMatchObject({ ok: true });
  return answer.output as Record<string, unknown>;
};
const session = (appSessionId: string) => ({ kind: 'session', appSessionId });
const WITHHELD = session(WITHHELD_SESSION);

/** S1 B's own, S2 the machine's (and the creator and last editor of an artifact linked to both); a third, unlinked. */
async function scene(f?: Fixture) {
  f ??= await startEndpoint(org, started);
  for (const [app, owners] of [['visible', [org.B]], ['private', ['@machine']], ['third', ['@machine']]] as const) {
    const s = f.host.add(app);
    f.spine.set(app, s.engineSessionId, { appId: app });
    f.records.set({ lane: 'B', session: s.engineSessionId!, owners: [...owners], access: 'private' }, app);
  }
  const id = randomUUID();
  const space = { id: randomUUID(), name: 'Private studio work' };
  const row = f.host.artifact(id, ['private', 'visible'], { createdBy: session('private'), spaceId: space.id });
  f.host.reads.set('artifacts.list', () => ({ artifacts: [row] }));
  const libraryRow = (lastEditor = 'private') => ({
    ...row,
    space,
    lastEditor: session(lastEditor),
    lastEditedAt: 5,
    lastEditorTitle: lastEditor === 'visible' ? 'Visible work' : 'Secret acquisition',
    sessions: [
      { appSessionId: 'private', title: 'Secret acquisition', roles: ['created'], lastAt: 5 },
      { appSessionId: 'visible', title: 'Visible work', roles: ['edited'], lastAt: 3 },
    ],
  });
  f.spine.handle('library.get', () => ({ row: libraryRow() }));
  f.spine.handle('library.list', () => ({ rows: [libraryRow()], counts: { document: 1 } }));
  f.host.reads.set('artifacts.versions', () => ({
    versions: [
      { id: 3, seq: 3, at: 5, actor: session('private'), kind: 'turn', assetRefs: [] },
      { id: 2, seq: 2, at: 4, actor: session('third'), kind: 'turn', assetRefs: [] },
      { id: 1, seq: 1, at: 3, actor: session('visible'), kind: 'turn', assetRefs: [] },
      { id: 4, seq: 4, at: 6, actor: { kind: 'human' }, kind: 'named', label: 'Mine', assetRefs: [] },
    ],
  }));
  const [a, b] = [await openRemote(f, org.a1, org.A), await openRemote(f, org.b1, org.B)];
  return { f, id, row, libraryRow, space, a, b };
}

describe('an artifact answer to a member who can’t view all its sessions', () => {
  it('goes through the projection for every artifact row whose answer’s schema names a session (its bytes aside)', () => {
    // A stream row's (P5 O7 M5b: `artifacts.fetch`, `documents.open`) answer is the artifact's own bytes, no registry output.
    const rows = Object.entries(OFFERS.commands).filter(([name, row]) => (row.target === 'artifact' && row.kind !== 'stream') || name === 'library.list');
    // P5 O7 M5c: or a session by another name (a connector call's `via.sessionId`)
    const naming = rows.map(([name]) => name).filter((name) => /"(appSessionId|sessionId)"/.test(JSON.stringify(z.toJSONSchema(commands[name as keyof typeof commands].output as z.ZodType, { unrepresentable: 'any' }))));
    expect(naming.sort()).toEqual([...SESSION_NAMING].sort());
  });

  it('keeps the Space off shared rows, but gives its name and id to the member owner', async () => {
    const { id, a, b, space } = await scene();
    for (const [name, input] of [
      ['library.list', {}], ['library.get', { artifactId: id }],
      ['artifacts.list', { filter: { appSessionId: 'visible' } }], ['artifacts.get', { artifactId: id }],
    ] as const) {
      const answer = JSON.stringify(await outputOf(b, name, input));
      expect(answer).toContain(id);
      expect(answer).not.toContain(space.name);
      expect(answer).not.toContain(space.id);
    }
    expect(await outputOf(a, 'library.list', { filter: { spaceId: space.id } })).toMatchObject({ rows: [{ id, space, spaceId: space.id }] });
    expect(await outputOf(a, 'artifacts.get', { artifactId: id })).toMatchObject({ artifact: { id, spaceId: space.id } });
  });

  it('refuses a Space filter before looking up the Space, even for a chat manager', async () => {
    const { space, b } = await scene();
    for (const spaceId of [space.id, randomUUID(), null]) {
      expect((await call(b, 'library.list', { filter: { spaceId } })).error).toEqual({ code: 'owners-only' });
      if (spaceId !== null) expect((await call(b, 'artifacts.list', { filter: { spaceId, appSessionId: 'visible' } })).error).toEqual({ code: 'owners-only' });
    }
  });

  it('refuses a chat manager’s moves before reaching the store, including a move to General', async () => {
    const { id, f, b, a, space } = await scene();
    for (const spaceId of [space.id, randomUUID(), null]) {
      expect(await act(b, b.device.action({ machine: f.ref, action: 'artifacts.update', args: { artifactId: id, spaceId } }))).toBe('owners-only');
    }
    expect(f.host.artifactRuns).toEqual([]);
    expect(await act(a, a.device.action({ machine: f.ref, action: 'artifacts.update', args: { artifactId: id, spaceId: space.id } }))).toBe('ok');
  });

  it('cuts a library row to the sessions the member views, the hidden last editor withheld with no title', async () => {
    const { id, b, a, libraryRow } = await scene();
    const row = (await outputOf(b, 'library.get', { artifactId: id })).row as Record<string, unknown>;
    expect(row).toMatchObject({ createdBy: WITHHELD, lastEditor: WITHHELD, sessions: [{ appSessionId: 'visible', title: 'Visible work', roles: ['edited'], lastAt: 3 }] });
    expect(row.sessions).toHaveLength(1);
    expect(row).not.toHaveProperty('lastEditorTitle');
    expect(JSON.stringify(row)).not.toContain('Secret acquisition');
    expect(JSON.stringify(row)).not.toContain('private');
    // The machine's owner views the machine's sessions (`private`), not B's own (`visible`), whose part goes.
    expect((await outputOf(a, 'library.get', { artifactId: id })).row).toEqual({ ...libraryRow(), sessions: [libraryRow().sessions[0]] });
  });

  it('withholds each hidden version author as the same session, and keeps the viewed one’s and the human’s', async () => {
    const { id, b } = await scene();
    const { versions } = (await outputOf(b, 'artifacts.versions', { artifactId: id })) as { versions: Array<{ actor: unknown }> };
    // Two hidden sessions (`private` and `third`, never linked) are one withheld actor: none can be told from another.
    expect(versions.map((v) => v.actor)).toEqual([WITHHELD, WITHHELD, session('visible'), { kind: 'human' }]);
  });

  it('withholds a hidden creator in an act’s result and in a query of it', async () => {
    const { f, id, b, space } = await scene();
    const action = b.device.action({ machine: f.ref, action: 'artifacts.update', args: { artifactId: id, title: 'renamed' } });
    const from = b.inbox.length;
    expect(await act(b, action)).toBe('ok');
    const outcome = await done(b, action, from);
    expect(JSON.stringify(outcome)).not.toContain(space.id);
    expect(outcome).toMatchObject({ state: 'done', result: { artifact: { title: 'renamed', createdBy: WITHHELD } } });
    await b.channel.send({ t: 'query', opId: action.opId, opCreated: action.opCreated, executor: 'engine-host' });
    const queried = await waitFor(b, (m) => m.t === 'queried' && m.opId === action.opId, 'the query');
    expect(JSON.stringify(queried.outcome)).not.toContain(space.id);
    expect(queried.outcome).toMatchObject({ state: 'done', result: { artifact: { createdBy: WITHHELD } } });
  });

  it('widens as the member comes to view a hidden session, and narrows again as that goes', async () => {
    const { f, id, b } = await scene();
    expect(await outputOf(b, 'artifacts.get', { artifactId: id })).toMatchObject({ artifact: { createdBy: WITHHELD } });
    f.records.set({ lane: 'B', session: 'eng-private', owners: ['@machine'], access: 'private', shares: [{ member: org.B, grade: 'view' }] }, 'private');
    expect(await outputOf(b, 'artifacts.get', { artifactId: id })).toMatchObject({ artifact: { createdBy: session('private') } });
    expect(((await outputOf(b, 'library.get', { artifactId: id })).row as { sessions: unknown[] }).sessions).toHaveLength(2);
    f.records.set({ lane: 'B', session: 'eng-private', owners: ['@machine'], access: 'private' }, 'private');
    expect(await outputOf(b, 'artifacts.get', { artifactId: id })).toMatchObject({ artifact: { createdBy: WITHHELD } });
  });
});

describe('an artifact answer to the machine’s owner', () => {
  it('tells them nothing of a member’s private session they can’t view, though they hold every artifact', async () => {
    const { f, a } = await scene();
    const id = randomUUID();
    // B's private session (`visible`) created the artifact and last edited it.
    const row = f.host.artifact(id, ['visible'], { createdBy: session('visible') });
    const libraryRow = { ...row, lastEditor: session('visible'), lastEditedAt: 1, lastEditorTitle: 'B private launch', sessions: [{ appSessionId: 'visible', title: 'B private launch', roles: ['created'], lastAt: 1 }] };
    f.spine.handle('library.get', () => ({ row: libraryRow }));
    f.spine.handle('library.list', (input) => ((input as { filter?: { appSessionId?: string } }).filter?.appSessionId === 'visible' || (input as { filter?: unknown }).filter === undefined ? { rows: [libraryRow], counts: { document: 1 } } : { rows: [], counts: { document: 0 } }));
    expect((await call(a, 'session.get', { appSessionId: 'visible' })).error).toEqual({ code: 'grade' });
    expect(await outputOf(a, 'artifacts.get', { artifactId: id })).toMatchObject({ artifact: { createdBy: WITHHELD } });
    const got = (await outputOf(a, 'library.get', { artifactId: id })).row;
    expect(got).toMatchObject({ createdBy: WITHHELD, lastEditor: WITHHELD, sessions: [] });
    expect(JSON.stringify(got)).not.toMatch(/visible|B private launch/);
    // Their listing keeps the artifact (they hold it), with nothing of the session; one by the session lists nothing.
    const listed = await outputOf(a, 'library.list', {});
    expect(listed).toMatchObject({ rows: [{ id, createdBy: WITHHELD, lastEditor: WITHHELD, sessions: [] }] });
    expect(JSON.stringify(listed)).not.toMatch(/visible|B private launch/);
    for (const appSessionId of ['visible', randomUUID()]) expect([appSessionId, await outputOf(a, 'library.list', { filter: { appSessionId } })]).toEqual([appSessionId, { rows: [], counts: { document: 0 } }]);
  });
});

describe('a session id, never a capability', () => {
  it('lists nothing by a session the member doesn’t view, as by one nobody minted, though it touched an artifact they view', async () => {
    const { f, b, libraryRow } = await scene();
    // The index answers the rows linked to the session the filter names: `private` touched the artifact B views.
    f.spine.handle('library.list', (input) => (['private', 'visible', undefined].includes((input as { filter?: { appSessionId?: string } }).filter?.appSessionId) ? { rows: [libraryRow()], counts: { document: 1 } } : { rows: [], counts: { document: 0 } }));
    for (const appSessionId of ['private', WITHHELD_SESSION, randomUUID()]) {
      expect([appSessionId, await outputOf(b, 'library.list', { filter: { appSessionId } })]).toEqual([appSessionId, { rows: [], counts: { document: 0 } }]);
    }
    expect(((await outputOf(b, 'library.list', { filter: { appSessionId: 'visible', lineage: true } })).rows as unknown[]).length).toBe(1); // B's own
    expect(((await outputOf(b, 'library.list', {})).rows as unknown[]).length).toBe(1);
  });
});
