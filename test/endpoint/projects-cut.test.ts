// RW10 X8: `session.projects.list` over the link. Who owns the machine or may start work there is answered its folders
// whole; any other member those a session they may list is in, and nothing that says there are more.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { keyId, signRecord, SIGNING_DOMAINS, type Grant } from 'org-protocol';
import { commands } from '@shared/ipc/schema';
import { iso } from './org-fixtures';
import { laneAMember, makeOrg, openRemote, ORG, sminos, startEndpoint, stopAll, waitFor, type Fixture, type Msg, type Org, type Remote } from './sub-harness';

let org: Org;
const started: Fixture[] = [];
beforeAll(async () => {
  org = await makeOrg();
});
afterEach(() => stopAll(started));
afterAll(() => stopAll(started));

const T1 = '5eed0000-0000-4000-8000-0000000000e1';
const T2 = '5eed0000-0000-4000-8000-0000000000e2';
const project = (id: string, order: number, more: Record<string, unknown> = {}) => ({ id, name: id, directory: `/Users/a/${id}`, order, createdAt: '2026-01-01T00:00:00.000Z', ...more });
/** Folders of the machine: nobody's, a terminal's, one MAWS runs a session in, one removed from its sidebar, a private one's, an archived one's. */
const FOLDERS = [project('taxes', 0), project('term', 3), project('run', 7), project('put-away', 8, { hidden: true }), project('secret', 9), project('old', 12)];
const NOBODY = { access: 'private', shares: [] };

async function machine() {
  const f = await startEndpoint(org, started, { sheetBindings: { ready: () => true, of: () => null } });
  f.spine.handle('session.projects.list', () => ({ projects: FOLDERS, revision: 4711, rows: FOLDERS }));
  f.spine.handle('session.list', () => ({ sessions: [...f.spine.records.values()], revision: 4711 }));
  const record = (app: string, engine: string | null, projectId: string | null, more: Record<string, unknown> = {}) => f.spine.set(app, engine, { appId: app, projectId, archived: false, ...more });
  record('app-term', T1, 'term');
  record('app-term-private', T2, 'secret');
  record('app-run', 'eng-run', 'run');
  record('app-away', 'eng-away', 'put-away');
  record('app-private', 'eng-private', 'secret');
  record('app-old', 'eng-old', 'old', { archived: true });
  record('app-loose', 'eng-loose', null);
  record('app-unstarted', null, 'taxes');
  record('app-unheld', 'eng-unheld', 'taxes'); // the index's alone: sminos holds no record of it
  const s = await sminos(f, [laneAMember({ session: T1, access: 'listed' }), laneAMember({ session: T2, ...NOBODY })]);
  const run = (session: string, app: string, policy: Record<string, unknown> = {}) => f.records.set({ lane: 'B', session, owners: ['@machine'], ...policy } as never, app);
  run('eng-run', 'app-run');
  run('eng-away', 'app-away');
  run('eng-private', 'app-private', NOBODY);
  run('eng-old', 'app-old');
  run('eng-loose', 'app-loose');
  return { f, s, run, record, a: await openRemote(f, org.a1, org.A), b: await openRemote(f, org.b1, org.B) };
}
async function folders(r: Remote): Promise<Msg> {
  const id = `c${r.inbox.length}-${Math.random().toString(36).slice(2, 8)}`;
  await r.channel.send({ t: 'call', id, name: 'session.projects.list', input: null });
  return waitFor(r, (m) => m.t === 'result' && m.id === id, 'the folders');
}
type Answer = { projects: Array<{ id: string; order: number }>; rows: Array<{ id: string }>; revision: number };
const named = async (r: Remote) => ((await folders(r)).output as Answer).projects.map((p) => p.id);

describe('the folders of a machine, to another machine’s member', () => {
  it('its owner has them whole', async () => {
    const { a } = await machine();
    expect((await folders(a)).output).toEqual({ projects: FOLDERS, revision: 4711, rows: FOLDERS });
  });

  it('who may only list has those of the sessions they may list, a terminal’s and MAWS’s, and no sign of the others', async () => {
    const { b } = await machine();
    const answer = (await folders(b)).output as Answer;
    const theirs = [project('term', 0), project('run', 1), project('put-away', 2, { hidden: true })];
    expect(answer).toEqual({ projects: theirs, revision: 0, rows: theirs });
    expect(commands['session.projects.list'].output.safeParse(answer).success).toBe(true);
  });

  it('a session closed to them, put away or gone takes its folder along; a share brings it', async () => {
    const { b, s, run } = await machine();
    run('eng-run', 'app-run', NOBODY);
    s.send({ t: 'member', session: T1, gone: true });
    await expect.poll(() => named(b)).toEqual(['put-away']);
    run('eng-private', 'app-private', { access: 'private', shares: [{ member: org.B, grade: 'list' }] });
    expect(await named(b)).toEqual(['put-away', 'secret']);
    run('eng-old', 'app-old', { access: 'private', shares: [{ member: org.B, grade: 'approve' }] });
    expect(await named(b)).toEqual(['put-away', 'secret']); // archived: listed to who manages it alone
    run('eng-old', 'app-old', { owners: [org.B] });
    expect(await named(b)).toEqual(['put-away', 'secret', 'old']);
  });

  it('is judged as it is sent, at every session its record was seen to name', async () => {
    const { f, b, run, record } = await machine();
    f.spine.handle('session.list', () => {
      const sessions = [...f.spine.records.values()].map((r) => ({ ...r }));
      queueMicrotask(() => {
        run('eng-next', 'app-run', NOBODY);
        f.host.emitMachine('session.changed', { record: record('app-run', 'eng-next', 'run'), cause: 'facts', revision: 2 });
      });
      return { sessions, revision: 4711 };
    });
    expect(await named(b)).toEqual(['term', 'put-away']);
  });

  // what happens to its session between the machine's answer and the endpoint's
  const between = async (change: (m: Awaited<ReturnType<typeof machine>>) => void) => {
    const m = await machine();
    m.f.spine.handle('session.list', () => {
      const sessions = [...m.f.spine.records.values()].map((r) => ({ ...r }));
      queueMicrotask(() => change(m));
      return { sessions, revision: 4711 };
    });
    return named(m.b);
  };
  const told = (m: Awaited<ReturnType<typeof machine>>, projectId: string, more: Record<string, unknown> = {}) => m.f.host.emitMachine('session.changed', { record: m.record('app-run', 'eng-run', projectId, more), cause: 'facts', revision: 4712 });
  it('a session archived, moved to another folder or removed meanwhile brings no folder', async () => {
    expect(await between((m) => told(m, 'run', { archived: true }))).toEqual(['term', 'put-away']);
    expect(await between((m) => told(m, 'taxes'))).toEqual(['term', 'put-away']); // its new folder's path here is from before it was there
    expect(await between((m) => m.f.host.emitMachine('session.removed', { appSessionId: 'app-run', revision: 4712 }))).toEqual(['term', 'put-away']);
  });

  it('a session told of as it was before the answer is not taken back to that', async () => {
    const m = await machine();
    m.f.spine.handle('session.list', () => {
      told(m, 'run'); // heard late: the answer has it archived
      m.record('app-run', 'eng-run', 'run', { archived: true });
      return { sessions: [...m.f.spine.records.values()], revision: 4711 };
    });
    expect(await named(m.b)).toEqual(['term', 'put-away']);
  });

  it('a listed terminal’s folder is theirs whatever the index says of its record', async () => {
    const { b, record } = await machine();
    record('app-term', T1, 'term', { archived: true });
    expect(await named(b)).toEqual(['term', 'run', 'put-away']);
  });

  it('joins a folder and a session of one state of the index alone, asking again for it', async () => {
    const { f, b } = await machine();
    let revision = 4711;
    f.spine.handle('session.projects.list', () => ({ projects: [project('run', 0, { directory: `/Users/a/at-${revision}` })], revision, rows: [] }));
    f.spine.handle('session.list', () => ({ sessions: [...f.spine.records.values()], revision: (revision = 4712) }));
    expect(((await folders(b)).output as { projects: unknown }).projects).toEqual([project('run', 0, { directory: '/Users/a/at-4712' })]);
    f.spine.handle('session.list', () => ({ sessions: [...f.spine.records.values()], revision: (revision += 1) }));
    expect((await folders(b)).error).toEqual({ code: 'unavailable' });
  });

  it('says that it can’t be answered, and nothing else, where the machine can’t say what sessions there are', async () => {
    const { f, a, b } = await machine();
    f.spine.handle('session.list', () => {
      throw new Error('the index is closed: /Users/a/taxes');
    });
    expect((await folders(b)).error).toEqual({ code: 'unavailable' });
    expect(await named(a)).toHaveLength(FOLDERS.length);
    f.spine.handle('session.projects.list', () => {
      throw new Error('row 3 is no folder: /Users/a/taxes');
    });
    expect((await folders(b)).error).toEqual({ code: 'unavailable' });
  });

  it('who was given the right to start work there has them whole, from the grant on', async () => {
    const { f, b } = await machine();
    const body: Grant = { org: ORG, machine: f.ref, machineKey: await keyId(f.key.pub), member: org.B, rights: ['spawn'], version: 1, issued: iso(Date.now()) };
    await f.endpoint.cli('grant', ['-'], JSON.stringify(await signRecord(SIGNING_DOMAINS.grant, body, org.a1.stepUp.privateKey, org.a1.stepUp.pub)));
    expect((await folders(b)).output).toEqual({ projects: FOLDERS, revision: 4711, rows: FOLDERS });
  });
});
