// @vitest-environment happy-dom
// The per-session owner (DC9's M3, §9.1 "The subscription moves"): one main transcript per (machine, session) that the
// center's session view and the depth column share while either holds it — opened at the first hold, closed and its
// store key dropped at the last release — with the open-agent request and the session's liveness on it.
import { act, cleanup, renderHook } from '@testing-library/react';
import type { SubagentMeta } from 'desk-hub/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { createTranscriptStore, useTranscriptStore } from '../../../../../src/renderer/src/stores/transcript';
import type { SubagentRef } from '../../../../../src/renderer/src/transcript/model/rows';
import { FakePlane, mount, settle } from '../../../../../src/renderer/src/lane-a/test-support/fake-plane';
import { readRecording, scriptOf } from '../../../../../src/renderer/src/lane-a/test-support/session-stream';
import type { DeskSession } from '../../shell/sessions';
import { transcriptServed } from '../../shell/transcript-served';
import { holdOwner, sessionOwner, useSessionOwner } from './session-owner';

const recording = readRecording();
const metas: SubagentMeta[] = recording.subagents.map(({ agentId, meta }) => ({ agentId, meta }));
const script = scriptOf(recording.session, null);

const session = (over: Partial<DeskSession> = {}): DeskSession =>
  ({
    project: 'proj',
    session: 'sess-1',
    alias: 'maws-45',
    machine: 'mini',
    cwd: null,
    worktree: null,
    seat: '',
    title: null,
    member: true,
    ended: null,
    charge: null,
    status: null,
    state: null,
    joinedAt: 0,
    group: 'working',
    presence: { record: { status: 'busy' }, bridge: true },
    machineOnline: true,
    ...over,
  }) as DeskSession;

afterEach(() => cleanup());

describe('the per-session owner', () => {
  it('a view handing the owner to another in one pass (a release and a hold together) keeps its one subscription', async () => {
    const plane = new FakePlane('proj', metas);
    const where = { project: 'proj', machine: 'mini', session: 'sess-1', plane, store: createTranscriptStore() };
    const owner = sessionOwner(where);
    const release = holdOwner(owner);
    release();
    const again = holdOwner(owner);
    await settle();
    expect(plane.subs).toHaveLength(1);
    expect(plane.current.closed).toBe(false);
    expect(sessionOwner(where)).toBe(owner);
    again();
    await settle();
    expect(plane.current.closed).toBe(true);
  });

  it("holds through the hook: two views, one subscription, the session's liveness told once to the store", async () => {
    const plane = new FakePlane('proj', metas);
    const center = renderHook(({ s }) => useSessionOwner('proj', s, plane), { initialProps: { s: session() } });
    const column = renderHook(({ s }) => useSessionOwner('proj', s, plane), { initialProps: { s: session() } });
    expect(column.result.current).toBe(center.result.current);
    expect(plane.subs).toHaveLength(1);
    const key = center.result.current.main.key;
    expect(useTranscriptStore.getState().live[key]).toBe(true);

    // The session ends: its liveness is read from presence, and the subscription stays (an ended session pages).
    center.rerender({ s: session({ presence: { record: null, bridge: false }, group: 'ended' }) });
    column.rerender({ s: session({ presence: { record: null, bridge: false }, group: 'ended' }) });
    expect(useTranscriptStore.getState().live[key]).toBe(false);
    expect(plane.current.closed).toBe(false);

    center.unmount();
    await act(settle);
    expect(plane.current.closed).toBe(false);
    expect(useTranscriptStore.getState().live[key]).toBe(false);
    column.unmount();
    await act(settle);
    expect(plane.current.closed).toBe(true);
    expect(key in useTranscriptStore.getState().live).toBe(false);
  });
});

describe('whether the machine serves the transcript (what Resume waits on)', () => {
  const where = { project: 'proj', machine: 'mini', session: 'sess-1' };

  it('is not known until the subscription says; a snapshot of rows says it is served, through a later disruption, until the last release', async () => {
    const plane = new FakePlane('proj', metas);
    const owner = sessionOwner({ ...where, plane, store: createTranscriptStore() });
    const release = holdOwner(owner);
    expect(transcriptServed(where)).toBeNull(); // subscribed, nothing answered yet
    plane.snapshot(script, 6);
    expect(transcriptServed(where)).toBe('served');
    plane.current.listener.end({ reason: 'machine-offline' });
    expect(transcriptServed(where)).toBe('served'); // the machine went away; the transcript it served did not
    release();
    await settle();
    expect(transcriptServed(where)).toBeNull(); // forgotten with the subscription: a later view learns it anew
  });

  it("is none once the machine ends the subscription at n 0 with session-ended, held through a retry until a snapshot comes", async () => {
    const plane = new FakePlane('proj', metas);
    const owner = sessionOwner({ ...where, plane, store: createTranscriptStore() });
    const release = holdOwner(owner);
    plane.current.listener.end({ reason: 'session-ended' });
    expect(transcriptServed(where)).toBe('none');
    owner.main.resubscribe();
    expect(owner.main.state.getState().phase).toBe('loading');
    expect(transcriptServed(where)).toBe('none'); // a retry under way does not flicker back to not known
    plane.snapshot(script, 6);
    expect(transcriptServed(where)).toBe('served');
    release();
    await settle();
  });

  it('an empty snapshot says neither: the plane sends one for a running session whose transcript it cannot find; rows that follow it say served', async () => {
    const plane = new FakePlane('proj', metas);
    const store = createTranscriptStore();
    const owner = sessionOwner({ ...where, plane, store });
    const release = holdOwner(owner);
    const unmount = mount(owner.main, store);
    plane.snapshot(script, 0);
    expect(owner.main.state.getState().phase).toBe('live');
    expect(transcriptServed(where)).toBeNull(); // so a session that ends with its view open is still not offered Resume
    plane.play(script.slice(0, script.findIndex((item) => item.kind === 'row') + 1));
    await settle();
    expect(transcriptServed(where)).toBe('served');
    unmount();
    release();
    await settle();
  });
});

describe('the open-agent request', () => {
  const agentRef = (over: Partial<SubagentRef>): SubagentRef => ({ kind: 'agent', taskId: '' as never, agentId: null, toolUseId: null, name: '', glyph: 0, subagentType: null, ...over });

  it("resolves a row whose ref still holds its call's id through the tree, and asks for the tree when it cannot", async () => {
    const plane = new FakePlane('proj', metas);
    const owner = sessionOwner({ project: 'proj', machine: 'mini', session: 'sess-1', plane, store: createTranscriptStore() });
    const release = holdOwner(owner);
    plane.snapshot(script, script.length);
    const toolUseId = String(metas[0].meta.toolUseId);
    owner.openSubagent(agentRef({ taskId: toolUseId as never, toolUseId: toolUseId as never }));
    expect(owner.takeAgentRequest()).toEqual({ agentId: metas[0].agentId });
    owner.openSubagent(agentRef({ taskId: 'toolu_unknown' as never, toolUseId: 'toolu_unknown' as never }));
    expect(owner.takeAgentRequest()).toEqual({ agentId: null });
    owner.openSubagent(agentRef({ kind: 'workflow', taskId: 'wf-1' as never }));
    expect(owner.takeAgentRequest()).toBeNull(); // a workflow is not an agent of the tree
    release();
  });
});
