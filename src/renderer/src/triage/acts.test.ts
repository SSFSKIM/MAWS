// The acts on a session and taking them back (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "Stored
// state"), against an index that answers as src/services/triage/store.ts does.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { bareOf } from '@shared/machine/address';
import { digest, item, record } from '../../../../test/support/builders';
import { at } from '../../../../test/support/machine';
import { useAttention } from '../stores/attention';
import { useNotices } from '../stores/notices';
import { useSessions } from '../stores/sessions';
import { resetShellStores } from '../test-support/shell-stores';
import { runEdit } from '../keymap/edit-claimants';
import { archive, complete, completeOrArchive, connectTriageUndo, moveToWorking, snooze, takeBackToAttention, undoLast } from './acts';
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
  it('archives a completed session, and undo brings it back', async () => {
    await completeOrArchive(ID);
    await completeOrArchive(ID);
    expect(invoke).toHaveBeenCalledWith('session.archive', { appSessionId: ID });
    expect(toastNow()).toBe(TOLD.archived('Orchard'));
    undoLast();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('session.update', { appSessionId: ID, patch: { archived: false } }));
  });

  it('asks first while the session runs', async () => {
    useSessions.setState({ digests: new Map([[ID, digest(ID, { phase: 'working', turnStartedAt: new Date().toISOString() })]]) });
    expect(await archive(ID)).toBe(false);
    expect(invoke).not.toHaveBeenCalledWith('session.archive', expect.anything());
  });
});
