// The acts on a session and taking them back (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "Stored
// state"), against an index that answers as src/services/triage/store.ts does.
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import { addressOf, bareOf } from '@shared/machine/address';
import { digest, item, project, record, remoteRow } from '../../../../test/support/builders';
import { at, OTHER_MACHINE } from '../../../../test/support/machine';
import { closeDialog, useDialogs } from '../sessions/dialogs';
import { useAttention } from '../stores/attention';
import { useFleet } from '../fleet-page/store';
import { useMachines } from '../stores/machines';
import { useNotices } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { resetShellStores } from '../test-support/shell-stores';
import { runEdit } from '../keymap/edit-claimants';
import { archive, complete, completeOrArchive, completeTeam, connectTriageUndo, moveToWorking, snooze, takeBackToAttention, undoLast } from './acts';
import { TOLD } from './copy';
import { placesStore } from './places';
import { useTriage } from './store';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('../ipc/client', async () => ({ ipc: { localMachine: (await import('../../../../test/support/machine')).TEST_MACHINE, invoke, on: () => () => {} } }));

const ID = at('one' as AppSessionId);
const placeNow = () => placesStore.getState().of.get(ID)?.placed.place;
const toastNow = () => useNotices.getState().notices.at(-1)?.text;
const ok = (value: unknown) => Promise.resolve({ ok: true, value });
let kept: Record<string, unknown> | null;

beforeEach(() => {
  connectTriageUndo()(); // no act of an earlier case to undo
  resetShellStores();
  closeDialog();
  useNotices.setState({ notices: [] });
  kept = null;
  invoke.mockReset();
  invoke.mockImplementation((name: string, input: Record<string, unknown>) => {
    if (name === 'triage.act') {
      const revision = ((kept?.revision as number | undefined) ?? 0) + 1;
      kept = { session: input.session, state: input.state, until: input.until, covers: input.covers, at: new Date().toISOString(), revision, undoable: true };
      return ok({ entry: kept, changed: true });
    }
    if (name === 'triage.undo') {
      if (kept?.revision !== input.revision) return ok({ entry: kept, undone: false });
      kept = { ...kept, state: 'none', until: null, revision: (kept!.revision as number) + 1, undoable: false };
      return ok({ entry: kept, undone: true });
    }
    if (name === 'session.archive') return ok({ archived: true });
    return ok(undefined);
  });
  useSessions.setState({ records: new Map([[ID, record(ID, { title: { text: 'Orchard', source: 'user' } })]]), digests: new Map([[ID, digest(ID, { lastTurnEndedAt: new Date().toISOString() })]]) });
});

describe('an act', () => {
  it('is drawn before it is answered, names the session as the index does, and is told', async () => {
    const done = complete(ID);
    expect(placeNow()).toBe('completed');
    await done;
    expect(invoke).toHaveBeenCalledWith('triage.act', expect.objectContaining({ session: bareOf(ID), state: 'completed', standing: null }));
    expect(placeNow()).toBe('completed');
    expect(useTriage.getState().acting.size).toBe(0);
    expect(toastNow()).toBe(TOLD.completed('Orchard'));
  });

  it('goes back to where the session was when it is refused, with the reason', async () => {
    invoke.mockResolvedValue({ ok: false, error: { code: 'internal', message: 'The index is read-only' } });
    await complete(ID);
    expect(placeNow()).toBe('working');
    expect(toastNow()).toBe('The index is read-only');
  });

  it('covers the question that was open', async () => {
    const question = item(ID, 'question', new Date().toISOString());
    useAttention.setState({ bySession: new Map([[ID, [question]]]) });
    await snooze(ID, null);
    expect((kept!.covers as { waits: string[] }).waits).toHaveLength(1);
    expect(placeNow()).toBe('snoozed');
  });

  it('is refused into Working while the session waits for an answer', async () => {
    useAttention.setState({ bySession: new Map([[ID, [item(ID, 'question', new Date().toISOString())]]]) });
    expect(await moveToWorking(ID)).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
    expect(toastNow()).toBe(TOLD.waits);
  });
});

describe('dropped back on Needs attention', () => {
  it('wakes a session that was put away', async () => {
    await complete(ID);
    expect(await takeBackToAttention(ID)).toBe(true);
    expect(kept).toMatchObject({ state: 'open' });
  });

  it('says so of a session at work, which has nothing for the person', async () => {
    expect(await takeBackToAttention(ID)).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
    expect(toastNow()).toBe(TOLD.nothingNew);
  });

  it('says of one on a machine that hasn’t reported only that', async () => {
    const mini = { ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up' as const, since: new Date().toISOString(), generation: 1, owner: true };
    useMachines.getState().applyRoster([mini]);
    onTestFinished(() => useMachines.setState({ roster: 'unread', machines: new Map(), named: new Map() }));
    await takeBackToAttention(addressOf(OTHER_MACHINE, 'far') as AppSessionId);
    expect(toastNow()).toBe('mini hasn’t reported');
  });
});

describe('taking it back', () => {
  it('undoes the last act, once', async () => {
    await complete(ID);
    expect(undoLast()).toBe(true);
    await vi.waitFor(() => expect(placeNow()).toBe('working'));
    expect(undoLast()).toBe(false);
  });

  it('changes nothing after a newer act elsewhere, and says so', async () => {
    await complete(ID);
    kept = { ...kept, state: 'snoozed', revision: 9 };
    undoLast();
    await vi.waitFor(() => expect(toastNow()).toBe(TOLD.changedSince('Orchard')));
    expect(placeNow()).toBe('snoozed');
  });

  it('answers ⌘Z only while no text field has the keyboard', async () => {
    const off = connectTriageUndo();
    await complete(ID);
    const native = { invoke: vi.fn(() => ok(undefined)) } as never;
    const field = document.body.appendChild(document.createElement('input'));
    field.focus();
    runEdit('undo', native);
    expect(placeNow()).toBe('completed');
    field.remove();
    runEdit('undo', native);
    await vi.waitFor(() => expect(placeNow()).toBe('working'));
    off();
  });
});

describe('completing twice', () => {
  const archived = () => invoke.mock.calls.filter(([name]) => name === 'session.archive').map(([, input]) => input);
  const answer = (name: string, value: () => unknown) => {
    const usual = invoke.getMockImplementation()!;
    invoke.mockImplementation((asked: string, input: unknown) => (asked === name ? value() : usual(asked, input)));
  };

  it('archives a completed session where nothing is under way, and undo brings it back', async () => {
    await completeOrArchive(ID);
    await completeOrArchive(ID);
    expect(archived()).toEqual([{ appSessionId: ID, unlessWorking: true }]);
    expect(toastNow()).toBe(TOLD.archived('Orchard'));
    undoLast();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('session.update', { appSessionId: ID, patch: { archived: false } }));
  });

  it('goes by what the service finds, not by what this window saw', async () => {
    useSessions.setState({ digests: new Map([[ID, digest(ID, { phase: 'working', turnStartedAt: new Date().toISOString() })]]) });
    expect(await archive(ID)).toBe(true); // the turn had ended
    expect(useDialogs.getState().open).toBeNull();
  });

  it('asks first where a service of an earlier build cannot say', async () => {
    answer('session.archive', () => ({ ok: false, error: { code: 'invalid_input', message: 'Unrecognized key: "unlessWorking"' } }));
    expect(await archive(ID)).toBe(false);
    expect(useDialogs.getState().open).toEqual({ kind: 'archive', appSessionId: ID });
  });

  it('asks nothing of a session a terminal holds, and says where to archive it', async () => {
    answer('session.archive', () => ok({ status: 'held', holder: { kind: 'terminal', pid: 4 } }));
    expect(await archive(ID)).toBe(false);
    expect(useDialogs.getState().open).toBeNull();
    expect(toastNow()).toContain('archive it where it runs');
  });

  it('asks first where the service finds work this window did not see', async () => {
    answer('session.archive', () => ok({ status: 'skipped_live', holder: { kind: 'self' } }));
    await completeOrArchive(ID);
    expect(await completeOrArchive(ID)).toBe(false);
    expect(useDialogs.getState().open).toEqual({ kind: 'archive', appSessionId: ID });
    expect(toastNow()).toBe(TOLD.completed('Orchard'));
  });

  it('asks first of another machine’s session too', async () => {
    const there = addressOf(OTHER_MACHINE, 'far' as AppSessionId);
    useSessions.setState({ listed: new Map([[there, { ...remoteRow(OTHER_MACHINE, 'far', { state: 'idle' }), appId: there }]]) });
    answer('session.archive', () => ok({ status: 'skipped_live', holder: { kind: 'self' } }));
    expect(await archive(there)).toBe(false);
    expect(useDialogs.getState().open).toEqual({ kind: 'archive', appSessionId: there });
  });

  it('archives nothing when the completion still on its way is refused', async () => {
    let refuse!: (answer: unknown) => void;
    answer('triage.act', () => new Promise((resolve) => (refuse = resolve)));
    const first = completeOrArchive(ID);
    const second = completeOrArchive(ID);
    await Promise.resolve();
    expect(archived()).toEqual([]);
    refuse({ ok: false, error: { code: 'internal', message: 'Sessions are still being read' } });
    expect(await Promise.all([first, second])).toEqual([false, false]);
    expect(archived()).toEqual([]);
    expect(placeNow()).toBe('working');
  });

  it('archives once the completion on its way is made', async () => {
    const first = completeOrArchive(ID);
    const second = completeOrArchive(ID);
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(archived()).toHaveLength(1);
  });

  it('archives nothing when a question brought the session back meanwhile', async () => {
    const first = completeOrArchive(ID);
    const second = completeOrArchive(ID);
    useAttention.setState({ bySession: new Map([[ID, [item(ID, 'question', new Date().toISOString())]]]) });
    expect(await Promise.all([first, second])).toEqual([true, false]);
    expect(archived()).toEqual([]);
  });
});

describe('a whole team', () => {
  const ATLAS = at('atlas' as ProjectId);
  const ids = ['lead', 'works', 'asks', 'done'].map((name) => at(name as AppSessionId)) as [AppSessionId, AppSessionId, AppSessionId, AppSessionId];
  const [LEAD, WORKS, ASKS, DONE] = ids;
  const placeOf = (id: AppSessionId) => placesStore.getState().of.get(id)?.placed.place;
  let index: Map<string, { revision: number; state: string }>;
  const entryOf = (session: string) => ({ session, until: null, covers: { waits: [], addressedAt: null, errorAt: null }, at: new Date().toISOString(), undoable: true, ...index.get(session)! });
  beforeEach(() => {
    const now = new Date().toISOString();
    index = new Map();
    useSessions.setState({
      loaded: true,
      projects: new Map([[ATLAS, project(ATLAS, 0, { name: 'atlas', directory: '/Users/me/code/atlas' })]]),
      records: new Map(ids.map((id) => [id, record(id, { projectId: ATLAS, title: { text: bareOf(id), source: 'user' } })])),
      digests: new Map(ids.map((id) => [id, digest(id, { lastTurnEndedAt: now })])),
    });
    useFleet.setState({ known: true, sessions: new Map(ids.map((id) => [id, { session: id, spawner: id === LEAD ? null : LEAD, former: [], channels: [], joins: 'yes', words: null }])) });
    useAttention.setState({ bySession: new Map([[ASKS, [item(ASKS, 'question', now)]]]) });
    const write = (session: string, state: string) => index.set(session, { state, revision: (index.get(session)?.revision ?? 0) + 1 });
    const answered = invoke.getMockImplementation()!;
    invoke.mockImplementation((name: string, input: { sessions: { session: string }[]; acts: { session: string; revision: number }[] }) => {
      if (name === 'triage.completeAll') {
        for (const { session } of input.sessions) write(session, 'completed');
        return ok({ entries: input.sessions.map(({ session }) => entryOf(session)) });
      }
      if (name !== 'triage.undoAll') return answered(name, input);
      const undone = input.acts.every(({ session, revision }) => index.get(session)!.revision === revision);
      if (undone) for (const { session } of input.acts) write(session, 'none');
      return ok({ entries: input.acts.map(({ session }) => entryOf(session)), undone });
    });
  });

  it('is completed at one press but for the one that waits, and taken back whole', async () => {
    await completeTeam(LEAD);
    expect(invoke.mock.calls.filter(([name]) => name === 'triage.completeAll')).toHaveLength(1);
    expect(ids.map(placeOf)).toEqual(['completed', 'completed', 'attention', 'completed']);
    undoLast();
    await vi.waitFor(() => expect([LEAD, WORKS, DONE].map(placeOf)).toEqual(['working', 'working', 'working']));
  });

  it('stays completed when one of them was acted on since, and says so', async () => {
    await completeTeam(LEAD);
    index.set(bareOf(WORKS), { state: 'open', revision: 7 });
    undoLast();
    await vi.waitFor(() => expect(toastNow()).toBe(TOLD.teamChanged('lead')));
    expect([placeOf(LEAD), placeOf(DONE)]).toEqual(['completed', 'completed']);
    expect(placeOf(WORKS)).toBe('working');
  });
});
