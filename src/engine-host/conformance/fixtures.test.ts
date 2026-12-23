import { describe, expect, it } from 'vitest';
import { SessionEventSchema, type SessionEvent } from '@shared/graph/events';
import { ReloadPluginsResponseSchema } from '@shared/wire/control';
import { FIXTURE_PASSES, listJournals, loadJournal, type FixturePass } from '../../../test/support/fixtures';
import { replayFixture, type ConformanceRun } from './harness';

// A `system` subtype or frame type the fixtures may carry without an X1 mapping. Empty: every fixture frame maps to
// an event or to a "none" row of the table, and a new subtype in a future recording fails here, never silently.
// (R0 admitted the remote-surface pushes here on 2026-10-01; R1 maps them to `plugin.*`.)
// E0a (P1 spec §9, spikes/protocol-probe/findings-pass3-p1-extension.txt) admitted two frames the way R0 did; E1 maps
// the SDK MCP round trip (`control_request/mcp_message`), and E3 maps the side question's progress frame (`none`).
const UNKNOWN_ALLOWLIST: ReadonlySet<string> = new Set([]);

// Outbound requests the probe issued that the engine refused, or that the recording ended before answering.
const EXPECTED_REQUEST_FAILURES: Record<string, { subtype: string; code: string }[]> = {
  'pass2/auto-haiku': [{ subtype: 'set_permission_mode', code: 'auto_mode_model' }],
  'pass2/auto-routed': [{ subtype: 'set_permission_mode', code: 'auto_mode_model' }],
  'pass2/auto-unrouted': [{ subtype: 'set_permission_mode', code: 'auto_mode_model' }],
  'pass2/resume-live-bg': [{ subtype: 'initialize', code: 'exited' }], // the engine refused the resume on stderr and exited 1 before answering
  'pass3/mods-gate-served-off': [{ subtype: 'ui_render', code: 'unknown' }], // R0: with the rollout served off, 2.1.287 answers "Unsupported control request subtype: ui_render" with no error code
  // E0a: a bad-typed fork_conversation is refused with "fork_conversation: title must be a string" (E3 corrected the
  // side_question schema to the `{response, synthetic}` 2.1.290 answers, so its three answers parse)
  'pass3/p1-fork-start': [{ subtype: 'fork_conversation', code: 'unknown' }],
  // P5 E337: the host's checked tell to an agent id no task holds is refused by the mod (TELL_REFUSED) on 2.1.337, and on
  // 2.1.327, whose engine would not load the mod, by the engine ("MCP server not connected: maws-tell")
  'pass3/p5-e337-floor': [{ subtype: 'mcp_call', code: 'unknown' }],
  'pass3/p5-e337-floor-2-1-327': [{ subtype: 'mcp_call', code: 'unknown' }],
};

// The control client's warnings a fixture is expected to raise (the same schema failures as above, worded by the client;
// request ids are the harness's, minted in order).
const EXPECTED_CLIENT_WARNINGS: Record<string, string[]> = {};

const runs = new Map<string, Promise<ConformanceRun>>();
function run(pass: FixturePass, name: string): Promise<ConformanceRun> {
  const key = `${pass}/${name}`;
  let pending = runs.get(key);
  if (!pending) {
    pending = replayFixture(loadJournal(pass, name), { label: key });
    runs.set(key, pending);
  }
  return pending;
}

const ofKind = <K extends SessionEvent['kind']>(events: SessionEvent[], kind: K) => events.filter((e): e is Extract<SessionEvent, { kind: K }> => e.kind === kind);
const seq = (event: SessionEvent | undefined): number => event?.seq ?? -1; // every live event has a row; -1 only if a pin's lookup missed

describe('normaliser replays every probe fixture into the X1 graph', () => {
  for (const pass of FIXTURE_PASSES) {
    for (const name of listJournals(pass)) {
      it(`${pass}/${name}`, async () => {
        const label = `${pass}/${name}`;
        const result = await run(pass, name);
        const failures: string[] = [];
        for (const event of result.events) {
          const parsed = SessionEventSchema.safeParse(event);
          if (!parsed.success) failures.push(`${label} seq ${event.seq} ${event.kind}: ${parsed.error.issues.map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`).join('; ')}`);
        }
        expect(failures).toEqual([]);
        // every event derives from a row: seq is the row, ids are deterministic and unique
        expect(new Set(result.events.map((e) => e.id)).size).toBe(result.events.length);
        for (const event of result.events) expect(event.id).toBe(`conformance:REPLAY01:${event.seq}:${event.id.split(':').at(-1)}`);
        expect(result.events.filter((e) => e.sessionId === 'unknown').map((e) => `${label} seq ${e.seq} ${e.kind} has no session id`)).toEqual([]);
        // no frame the probe recorded is unknown to the mapping table
        const unknown = ofKind(result.events, 'frame.unknown').filter((e) => !UNKNOWN_ALLOWLIST.has(e.subtype ? `${e.frameType}/${e.subtype}` : e.frameType));
        expect(unknown.map((e) => `${label} seq ${e.seq}: ${e.frameType}/${e.subtype}`)).toEqual([]);
        expect(ofKind(result.events, 'error.raised').filter((e) => e.code === 'invalid_frame').map((e) => `${label}: ${e.message}`)).toEqual([]);
        // the replay advanced only on frames the probe saw
        expect(result.problems.map((p) => `${label}: ${p.message}`)).toEqual([]);
        expect(result.writeErrors.map((e) => `${label}: ${e}`)).toEqual([]);
        expect(result.warnings.filter((w) => w.event === 'block_pairing').map((w) => `${label} seq ${w.seq}: ${JSON.stringify(w.detail)}`)).toEqual([]);
        expect(result.clientWarnings.map((w) => `${label}: ${w}`)).toEqual((EXPECTED_CLIENT_WARNINGS[label] ?? []).map((w) => `${label}: ${w}`));
        // every outbound control the probe issued parsed with its typed schema, except the refusals the probe recorded
        const expectedFailures = EXPECTED_REQUEST_FAILURES[label] ?? [];
        const failed = result.requests.filter((r) => !r.ok).map((r) => ({ subtype: r.subtype, code: r.code ?? 'unknown' }));
        expect(failed).toEqual(expectedFailures);
        expect(result.requests.length).toBe(loadJournal(pass, name).filter((r) => r.direction === 'out' && (r.frame as { type: string }).type === 'control_request').length);
        // the journal replays to the same graph through a fresh normaliser (every event derives from a row)
        const rebuilt = await import('../normalizer').then(({ Normalizer }) => {
          const n = new Normalizer({ appSessionId: 'conformance' as never, launchId: 'REPLAY01', sessionId: result.events[0]?.sessionId ?? null });
          return result.rows.flatMap((row) => n.push(row));
        });
        expect(rebuilt).toEqual(result.events);
      });
    }
  }
});

describe('normaliser: per-fixture graph facts (C2 findings restated)', () => {
  it('pass1/subagent: two subagents, child events attributed to the launch result agentId, two task-notification turns', async () => {
    const { events } = await run('pass1', 'subagent');
    const started = ofKind(events, 'subagent.started');
    expect(started).toHaveLength(2);
    expect(started.map((e) => e.taskId)).toEqual(['ad286defbc77bc090', 'ae75ba6ce5d866acc']);
    const children = events.filter((e) => e.parentToolUseId !== null);
    expect(children.length).toBeGreaterThan(0);
    for (const child of children) expect(started.map((s) => s.taskId as string)).toContain(child.agentId);
    expect(ofKind(events, 'assistant.block.delta').every((d) => d.parentToolUseId === null)).toBe(true);
    const childCompletes = ofKind(events, 'assistant.block.complete').filter((e) => e.parentToolUseId !== null);
    expect(childCompletes.length).toBeGreaterThan(0);
    expect(ofKind(events, 'subagent.finished')).toHaveLength(2);
    expect(ofKind(events, 'turn.ended').map((e) => e.origin)).toEqual(['human', 'task-notification', 'task-notification']);
    expect(ofKind(events, 'turn.started').map((e) => [e.seq, e.origin])).toEqual([[6, 'human'], [355, 'engine'], [425, 'engine']]);
    // block-index rule for both kinds at once
    const starts = new Map<string, { index: number; type: string }[]>();
    for (const row of loadJournal('pass1', 'subagent')) {
      const f = row.frame as { type?: string; event?: { type?: string; index?: number; content_block?: { type: string } }; parent_tool_use_id?: string | null };
      if (row.direction !== 'in' || f.type !== 'stream_event' || f.event?.type !== 'content_block_start') continue;
      const lane = f.parent_tool_use_id ?? 'main';
      starts.set(lane, [...(starts.get(lane) ?? []), { index: f.event.index!, type: f.event.content_block!.type }]);
    }
    const parentCompletes = ofKind(events, 'assistant.block.complete').filter((e) => e.parentToolUseId === null);
    expect(parentCompletes.map((e) => ({ index: e.blockIndex, type: e.block.type }))).toEqual(starts.get('main'));
    expect([...starts.keys()]).toEqual(['main']); // no token-level stream events for children
    for (const complete of parentCompletes) {
      const priorDeltas = ofKind(events, 'assistant.block.delta').filter((d) => seq(d) < seq(complete) && d.apiMessageId === complete.apiMessageId && d.blockIndex === complete.blockIndex);
      expect(priorDeltas.length).toBeGreaterThan(0);
      expect(priorDeltas.every((d) => d.blockType === complete.block.type)).toBe(true);
    }
    const perMessage = new Map<string, number[]>();
    for (const c of childCompletes) perMessage.set(c.apiMessageId, [...(perMessage.get(c.apiMessageId) ?? []), c.blockIndex]);
    for (const indices of perMessage.values()) expect(indices).toEqual(indices.map((_, i) => i));
  });

  // Coordinator ruling after M6 live 3.7: a human turn opens at the engine's `started` lifecycle for its prompt.
  const turnLog = (events: SessionEvent[]) =>
    events.filter((e) => e.parentToolUseId === null && ((e.kind === 'turn.ended' && !e.isEchoReceipt) || e.kind === 'turn.started')).map((e) =>
      e.kind === 'turn.started' ? `start ${e.seq} ${e.origin} ${e.userMessageUuid ?? '-'}` : `end ${e.seq} ${(e as Extract<SessionEvent, { kind: 'turn.ended' }>).origin} ${(e as Extract<SessionEvent, { kind: 'turn.ended' }>).userMessageUuids.join(',') || '-'}`,
    );

  it("pass3/steer-now (live 3.7's passing rerun): a now steer preempts the running turn, the queued prompt is held until the steer's own result, and each reply keeps its own turn", async () => {
    const { events, rows } = await run('pass3', 'steer-now');
    const [count, steer, after] = ['7aa791e4-4261-41a4-9ef3-e1590591dd3c', 'e80149ac-ba3a-486a-8d42-b07a6f987698', '03797d66-6388-4e77-beb2-6f0007014054'];
    expect((rows.find((r) => r.seq === 46)!.frame as { priority?: string }).priority).toBe('now');
    expect(turnLog(events)).toEqual([
      `start 19 human ${count}`, `end 48 human ${count}`, // preempted: aborted_streaming, naming only the counting prompt
      `start 51 human ${steer}`, `end 69 human ${steer}`, // the steer's own started opens its own turn
      `start 77 human ${after}`, `end 92 human ${after}`,
    ]);
    expect(ofKind(events, 'turn.ended').map((e) => e.terminalReason)).toEqual(['aborted_streaming', 'completed', 'completed']);
    expect(ofKind(events, 'turn.ended')[1]!.resultText).toContain('STEERED');
    expect(ofKind(events, 'turn.ended')[2]!.resultText).toContain('AFTER');
    // the hold: the queued prompt's release (seq 74) comes after the steer's result (69), never while the steer is unstarted
    const releases = rows.filter((r) => r.direction === 'meta' && (r.frame as { event?: string; action?: string }).event === 'queue' && (r.frame as { action?: string }).action === 'release');
    expect(releases.map((r) => [r.seq, (r.frame as { trigger: string }).trigger])).toEqual([[15, 'send'], [74, 'turn_ended']]);
    expect(ofKind(events, 'user.message').filter((e) => e.origin === 'human').map((e) => [e.seq, e.messageUuid])).toEqual([[16, count], [46, steer], [75, after]]);
  });

  it('pass3/engine-turn-release (live 3.10): a pending task-notification turn runs ahead of a prompt released at idle, and each reply keeps its own turn', async () => {
    const { events } = await run('pass3', 'engine-turn-release');
    const [first, a, b] = ['458685fe-08d6-4f66-82c0-0ad0a63245ae', '562abf01-f74a-4656-b617-4166196def6e', '1a5ce608-758a-47bf-95c1-d259be2ca524'];
    expect(turnLog(events)).toEqual([
      `start 19 human ${first}`, `end 91 human ${first}`,
      `start 99 human ${a}`, `end 116 human ${a}`,
      'start 124 engine -', 'end 150 task-notification -',
      'start 154 engine -', 'end 175 task-notification -', // B was written at 152; the second notification ran first
      `start 176 human ${b}`, `end 193 human ${b}`,
    ]);
    expect(ofKind(events, 'task.notification').map((e) => e.status)).toEqual(['completed', 'completed']);
  });

  // UX wave U11h (tracker row 9 of docs/doperpowers/plans/2026-11-14-ux-wave-U11h-plugin-connectors.md): the status
  // tracker takes a reload's server list as the session's servers, observed with its plugins, which holds only while the
  // pinned engine's reload answer carries that list; a move of the pin that drops it fails here
  it('typed responses: p2-no-prompt-resume-1 reload_plugins answers its MCP servers, each with a name and a status', async () => {
    const reload = (await run('pass3', 'p2-no-prompt-resume-1')).requests.find((r) => r.subtype === 'reload_plugins');
    const answer = ReloadPluginsResponseSchema.parse(reload?.response);
    expect(answer.mcpServers).toEqual([expect.objectContaining({ name: 'maws', status: 'connected' })]);
  });
});

// R2 (charter D-9 as amended 2026-10-01): the attached desktop surface on the installed 2.1.287 (pass3/mods-surface-*,
// findings-pass3-agent-work.md, R2 section): the pushes and the engine's requests as X1, every ui_* answer typed.
describe('normaliser: the attached surface (R2, pass3/mods-surface-*)', () => {
  it('panes: the focus ring and the window moves a plugin made, and the roster through show, focus and close', async () => {
    const { events } = await run('pass3', 'mods-surface-panes');
    expect(ofKind(events, 'plugin.focus').map(({ component, instanceId, plugin, key }) => ({ component, instanceId, plugin, key }))).toEqual([{ component: 'Pane', instanceId: 'mods-probe-pane', plugin: 'mods-probe', key: 'pick' }]);
    expect(ofKind(events, 'plugin.scroll').map(({ offset, followEnd }) => ({ offset, followEnd }))).toEqual([{ offset: 16, followEnd: false }, { offset: 16, followEnd: true }]);
    expect(ofKind(events, 'plugin.panes').map((e) => [e.panes.length, e.focusedId])).toEqual([[0, null], [0, null], [1, null], [1, null], [1, 'mods-probe-pane'], [1, null], [0, null]]);
  });
});
