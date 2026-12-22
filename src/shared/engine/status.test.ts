import { describe, expect, it } from 'vitest';
import { SessionRecordSchema, type SessionRecord } from '../graph/session';
import { EngineSessionStatusSchema, HardReasonSchema /* C12 */, toSessionRecordPatch, type EngineSessionStatus } from './status';

const status = (over: Partial<EngineSessionStatus> = {}): EngineSessionStatus =>
  EngineSessionStatusSchema.parse({
    appSessionId: 'app-1', engineSessionId: '33333333-3333-4333-8333-333333333333', pid: 42, launchId: 'L1', launchedAt: '2026-09-28T10:00:00.000Z', taskListId: null, cwd: '/w', pendingPlan: null,
    process: 'ready', exit: null, engineState: 'idle', activity: null, turn: null, model: { requested: 'sonnet', resolved: 'claude-sonnet-5' }, effort: 'high',
    permissionMode: { requested: 'auto', effective: 'auto', refusal: null }, prePlanMode: null,
    gateway: { mode: 'gateway', baseUrl: 'http://127.0.0.1:8641', verified: 'routed', autoModeServer: 'enabled', localLane: null },
    subagentModel: null, modelOverrides: {}, engineVersion: '2.1.283', fileCheckpointing: true, bin: '/b/claude',
    fastMode: { state: null, disabledReason: null }, plugins: [], pluginErrors: [], pluginWarnings: [], pluginsObservedAt: null /* P2-A */,
    backgroundTasks: [], grants: [], mcpServers: [], heldPeerMessages: [], pendingRequests: 0, queue: { length: 0, paused: false }, keepAlive: [], busy: false, lastUsedAt: '2026-09-28T10:00:00.000Z', /* C12 */
    memory: { rssKiB: null, treeRssKiB: null, sampledAt: null }, journalPath: '/j', hostHooks: [], lastEventSeq: 0, trust: { attested: false, recorded: null } /* C10 */, ...over,
  });

const record = (): SessionRecord =>
  SessionRecordSchema.parse({
    appId: 'app-1', engineSessionId: null, projectId: null, directory: '/w', additionalDirectories: [], worktree: null, branch: null, title: { text: 'Untitled', source: 'none' },
    pinned: false, archived: false, holder: { kind: 'none' }, lastSeen: { messageUuid: null, at: null }, unread: false, engineVersion: null,
    gateway: { routed: false, baseUrl: null, autoModeServer: 'unknown' }, model: { requested: null, resolved: null }, effort: null,
    permissionMode: { requested: 'default', effective: 'default', refusal: null }, lineage: null, createdAt: '2026-09-28T10:00:00.000Z', updatedAt: '2026-09-28T10:00:00.000Z',
  });

describe('toSessionRecordPatch', () => {
  it('maps a live routed status onto the X1 session record, holder self, and the patched record validates', () => {
    const patch = toSessionRecordPatch(status());
    expect(patch).toEqual({
      engineSessionId: '33333333-3333-4333-8333-333333333333', engineVersion: '2.1.283', gateway: { routed: true, baseUrl: 'http://127.0.0.1:8641', autoModeServer: 'enabled' },
      model: { requested: 'sonnet', resolved: 'claude-sonnet-5' }, effort: 'high', permissionMode: { requested: 'auto', effective: 'auto', refusal: null }, holder: { kind: 'self' },
    });
    expect(SessionRecordSchema.parse({ ...record(), ...patch })).toMatchObject(patch);
  });

  it('leaves the holder out once the process has exited, and the gateway out while it is unverified', () => {
    const patch = toSessionRecordPatch(status({ process: 'exited', gateway: { mode: 'gateway', baseUrl: null, verified: 'pending', autoModeServer: 'unknown', localLane: null } }));
    expect(patch).not.toHaveProperty('holder');
    expect(patch).not.toHaveProperty('gateway');
    expect(toSessionRecordPatch(status({ gateway: { mode: 'direct', baseUrl: null, verified: 'direct', autoModeServer: 'disabled', localLane: null } })).gateway).toEqual({ routed: false, baseUrl: null, autoModeServer: 'disabled' });
  });

  // P5 O7 M9: a machine-route status writes its legacy fields with legacy values and names what the machine reported
  it("records a machine route's route and observation beside `routed`, which says whether ClaudeUsage carried it", () => {
    const relay = status({ gateway: { mode: 'gateway', baseUrl: 'http://127.0.0.1:8641', verified: 'routed', autoModeServer: 'enabled', localLane: null, route: 'machine', observed: { kind: 'claudeusage', baseUrl: 'http://127.0.0.1:8641' } } });
    expect(toSessionRecordPatch(relay).gateway).toEqual({ routed: true, baseUrl: 'http://127.0.0.1:8641', autoModeServer: 'enabled', route: 'machine', observed: { kind: 'claudeusage', baseUrl: 'http://127.0.0.1:8641' } });
    const host = status({ gateway: { mode: 'direct', baseUrl: 'https://llm.example.com', verified: 'direct', autoModeServer: 'unknown', localLane: null, route: 'machine', observed: { kind: 'host', baseUrl: 'https://llm.example.com' } } });
    const patch = toSessionRecordPatch(host);
    expect(patch.gateway).toEqual({ routed: false, baseUrl: 'https://llm.example.com', autoModeServer: 'unknown', route: 'machine', observed: { kind: 'host', baseUrl: 'https://llm.example.com' } });
    expect(SessionRecordSchema.parse({ ...record(), ...patch }).gateway).toEqual(patch.gateway);
    expect(toSessionRecordPatch(status()).gateway).not.toHaveProperty('route'); // a pre-M9 host's status: nothing added
  });

  it('a mode the engine moved to without a refusal reads as the requested mode, so the record\'s refusal rule holds', () => {
    const patch = toSessionRecordPatch(status({ permissionMode: { requested: 'auto', effective: 'plan', refusal: null } }));
    expect(patch.permissionMode).toEqual({ requested: 'plan', effective: 'plan', refusal: null });
    const refused = toSessionRecordPatch(status({ permissionMode: { requested: 'auto', effective: 'default', refusal: 'auto_mode_model' } }));
    expect(refused.permissionMode).toEqual({ requested: 'auto', effective: 'default', refusal: 'auto_mode_model' });
    expect(SessionRecordSchema.parse({ ...record(), ...patch }).permissionMode.effective).toBe('plan');
  });

  it('the status carries C11\'s fast mode and plugin fields and the per-turn local lane', () => {
    const s = status({
      fastMode: { state: 'off', disabledReason: 'sdk_opt_in_required' }, plugins: [{ name: 'ptc', path: '/p', source: 'ptc@ptc-tool', version: '0.5.0' }],
      pluginErrors: [{ plugin: 'inline[0]', type: 'path-not-found', message: 'missing', path: '/x' }], pluginWarnings: [{ plugin: 'p', type: 'w', message: 'm' }],
      gateway: { mode: 'gateway', baseUrl: null, verified: 'routed', autoModeServer: 'enabled', localLane: { observedInTurn: 'app-1:L1:4:0' as never, at: '2026-09-28T10:00:00.000Z' } },
    });
    expect(EngineSessionStatusSchema.parse(s)).toEqual(s);
    expect(() => EngineSessionStatusSchema.parse({ ...s, gateway: { ...s.gateway, localLaneObserved: true } })).toThrow();
  });

  // C12 start
  it("keepAlive names the amended hard reasons only; busy and lastUsedAt are required; a budget exit carries its release (C12)", () => {
    expect(HardReasonSchema.options).toEqual(['turn', 'busy', 'background_tasks', 'pending_request', 'queued_messages', 'held_peer_message', 'stateful_mcp']);
    const s = status({ keepAlive: ['busy', 'stateful_mcp'], busy: true, process: 'exited', exit: { code: 0, signal: null, reason: 'budget', at: '2026-09-29T10:00:00.000Z', release: { limitKiB: 8_388_608, totalKiB: 9_000_000 } } });
    expect(EngineSessionStatusSchema.parse(s)).toEqual(s);
    expect(() => EngineSessionStatusSchema.parse({ ...s, keepAlive: ['grants'] })).toThrow();
    expect(() => EngineSessionStatusSchema.parse({ ...s, keepAlive: ['mcp_connected'] })).toThrow();
    const without = (key: string) => Object.fromEntries(Object.entries(s).filter(([k]) => k !== key));
    expect(() => EngineSessionStatusSchema.parse(without('busy'))).toThrow();
    expect(() => EngineSessionStatusSchema.parse(without('lastUsedAt'))).toThrow();
    expect(() => EngineSessionStatusSchema.parse({ ...s, exit: { code: 0, signal: null, reason: 'stop', at: '2026-09-29T10:00:00.000Z' } })).toThrow(); // release is required (null when not a release)
  });
  // C12 end

  it('P5 O2 M2: the status may carry the work the engine reports and the keep mark; work.unknown names why work is unreadable', () => {
    const s = status({ work: { crons: [{ id: 'c1', schedule: '*/5 * * * *', recurring: true, prompt: 'check' }], unknown: null }, kept: true });
    expect(EngineSessionStatusSchema.parse(s)).toEqual(s);
    expect(EngineSessionStatusSchema.parse(status({ work: { crons: [], unknown: 'resumed' }, kept: false })).work).toEqual({ crons: [], unknown: 'resumed' });
    expect(EngineSessionStatusSchema.parse(status()).work).toBeUndefined(); // additive: an older host's status still reads
  });

  // The question sheet's C7 (the flip): the set the launch is served, which the record does not take, since the record
  // keeps the set the session started with (D1)
  it('the status may carry the set of MAWS’s tools the launch is served, and toSessionRecordPatch leaves it out', () => {
    const served = { artifacts: true, documents: true, dashboards: true, auxiliary: true, question: 'engine' as const };
    const s = status({ mawsTools: served });
    expect(EngineSessionStatusSchema.parse(s).mawsTools).toEqual(served);
    expect(EngineSessionStatusSchema.parse(status()).mawsTools).toBeUndefined(); // additive: an older host's status still reads
    expect(() => EngineSessionStatusSchema.parse({ ...s, mawsTools: { ...served, artifacts: false } })).toThrow(); // the set's own rule: documents and dashboards need artifacts
    expect(toSessionRecordPatch(s)).not.toHaveProperty('mawsTools');
  });
});
