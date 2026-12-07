import { afterEach, describe, expect, it, vi } from 'vitest';
import { AttentionItemSchema, type AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, RequestId } from '@shared/graph/ids';
import { ControlRequestFrameSchema, type ControlRequestFrame } from '@shared/wire/frames';
import type { JournalRow } from '@shared/wire/journal';
import { loadJournal, loadUxwaveJournal } from '../../test/support/fixtures';
import { PermissionBroker, type BrokerDeps } from './broker';
import { JOIN_ONE } from '../../test/support/plugin-join-frames'; // board ticket 1120

const APP = 'app-b' as AppSessionId;
const rid = (s: string) => s as RequestId;

function canUseTool(id: string, extra: Record<string, unknown> = {}): ControlRequestFrame {
  return {
    type: 'control_request', request_id: id,
    request: { subtype: 'can_use_tool', tool_name: 'Bash', display_name: 'Bash', input: { command: 'touch granted.txt', description: 'Create granted.txt file' }, description: 'Create granted.txt file', tool_use_id: `toolu_${id}`, ...extra },
  };
}
const elicitation = (id: string, extra: Record<string, unknown> = {}): ControlRequestFrame => ({ type: 'control_request', request_id: id, request: { subtype: 'elicitation', mcp_server_name: 'maws-elicit', message: 'pick', mode: 'form', ...extra } });
const dialog = (id: string, kind: string): ControlRequestFrame => ({ type: 'control_request', request_id: id, request: { subtype: 'request_user_dialog', dialog_kind: kind, payload: { a: 1 } } });
const toolResult = (toolUseId: string) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: 'ok' }] }, parent_tool_use_id: null, session_id: 's' });
const result = (extra: Record<string, unknown> = {}) => ({ type: 'result', subtype: 'success', session_id: 's', is_error: false, duration_ms: 1, num_turns: 1, total_cost_usd: 0, usage: {}, permission_denials: [], terminal_reason: 'completed', ...extra });

function setup(opts: { failWrites?: boolean; exiting?: boolean } = {}) {
  const responses: { requestId: string; response: unknown; preface?: Record<string, unknown>[] }[] = [];
  const meta: Record<string, unknown>[] = [];
  const lists: AttentionItem[][] = [];
  const grants: unknown[][] = [];
  let exiting = opts.exiting ?? false;
  const deps: BrokerDeps = {
    appSessionId: APP,
    sessionId: () => null,
    client: {
      respond: async (requestId, response, respondOpts) => {
        if (opts.failWrites) throw new Error('EPIPE');
        responses.push({ requestId, response, ...(respondOpts?.preface ? { preface: respondOpts.preface } : {}) });
      },
    },
    meta: (frame) => meta.push(frame),
    onAttention: (items) => {
      for (const item of items) AttentionItemSchema.parse(item);
      lists.push(items);
    },
    onGrant: (updates) => grants.push(updates),
    isExiting: () => exiting,
    now: () => '2026-09-28T12:00:00.000Z',
  };
  const broker = new PermissionBroker(deps);
  return { broker, responses, meta, lists, grants, setExiting: (v: boolean) => (exiting = v), last: () => lists.at(-1) ?? [] };
}

describe('permission broker states and the approvals-lost rule', () => {
  it('pending at accept, delivered when the write resolves, confirmed at the tool_result, retired at the turn result', async () => {
    const { broker, last } = setup();
    broker.accept(canUseTool('r1'));
    expect(broker.item(rid('r1'))?.attention.state).toBe('pending');
    expect(last()).toMatchObject([{ id: 'app-b:r1', kind: 'permission', state: 'pending', summary: 'Bash: touch granted.txt', request: { requestId: 'r1', toolUseId: 'toolu_r1', taskId: null, agentId: null } }]);
    expect(await broker.answer(rid('r1'), { kind: 'permission', decision: 'allow', scope: 'once' })).toBe('delivered');
    expect(broker.item(rid('r1'))).toMatchObject({ attention: { state: 'delivered' }, deliveredAt: '2026-09-28T12:00:00.000Z', confirmedAt: null, retiredReason: null });
    broker.observe({ type: 'stream_event', event: { type: 'message_stop' }, session_id: 's' });
    expect(broker.item(rid('r1'))?.attention.state).toBe('delivered');
    broker.observe(toolResult('toolu_r1'));
    expect(broker.item(rid('r1'))).toMatchObject({ attention: { state: 'confirmed' }, confirmedAt: '2026-09-28T12:00:00.000Z' });
    broker.observe(result());
    expect(broker.item(rid('r1'))).toBeUndefined(); // retired: only a tombstone (request id and reason) remains
    expect(broker.retiredReason(rid('r1'))).toBe('answered');
    expect(last()).toEqual([]);
    expect(broker.processExited()).toEqual({ lost: 0 });
  });

  it('confirms by tool_progress, a hook_callback, system/permission_denied or result.permission_denials', async () => {
    const frames: Record<string, unknown> = {
      a: { type: 'tool_progress', tool_use_id: 'toolu_a', tool_name: 'Bash', parent_tool_use_id: null, elapsed_time_seconds: 1, session_id: 's' },
      b: { type: 'control_request', request_id: 'h1', request: { subtype: 'hook_callback', callback_id: 'x', input: { hook_event_name: 'PostToolUse', tool_use_id: 'toolu_b' } } },
      c: { type: 'system', subtype: 'permission_denied', tool_name: 'Bash', tool_use_id: 'toolu_c', session_id: 's' },
      d: result({ num_turns: 0, terminal_reason: undefined, permission_denials: [{ tool_name: 'Bash', tool_use_id: 'toolu_d', tool_input: {} }] }),
      // E1 M5: an SDK MCP server's tools/call names the tool use it runs (E0a seq 71), so it proves the allow arrived
      // before the tool's result, which a blocking `maws` ask holds until the human answers its sheet
      e: { type: 'control_request', request_id: 'm1', request: { subtype: 'mcp_message', server_name: 'maws', message: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'ask', arguments: {}, _meta: { 'claudecode/toolUseId': 'toolu_e' } } } } },
    };
    for (const [id, frame] of Object.entries(frames)) {
      const { broker } = setup();
      broker.accept(canUseTool(id));
      await broker.answer(rid(id), { kind: 'permission', decision: 'deny' });
      broker.observe(frame);
      expect(broker.item(rid(id))?.attention.state).toBe('confirmed');
    }
  });

  // E1 M5: only a tools/call naming the tool use confirms; any other SDK MCP message, or a call without the tool use in
  // its _meta, proves nothing about the allow
  it('an mcp_message that is not a tools/call, or a tools/call without _meta["claudecode/toolUseId"], leaves a delivered permission delivered', async () => {
    const mcp = (message: Record<string, unknown>) => ({ type: 'control_request', request_id: 'm1', request: { subtype: 'mcp_message', server_name: 'maws', message: { jsonrpc: '2.0', id: 2, ...message } } });
    const frames = {
      list: mcp({ method: 'tools/list', params: { _meta: { 'claudecode/toolUseId': 'toolu_list' } } }),
      bare: mcp({ method: 'tools/call', params: { name: 'ask', arguments: {} } }),
      other: mcp({ method: 'tools/call', params: { name: 'ask', arguments: {}, _meta: { progressToken: 2 } } }),
    };
    for (const [id, frame] of Object.entries(frames)) {
      const { broker } = setup();
      broker.accept(canUseTool(id));
      expect(await broker.answer(rid(id), { kind: 'permission', decision: 'allow', scope: 'once' })).toBe('delivered');
      broker.observe(frame);
      expect(broker.item(rid(id))?.attention.state, id).toBe('delivered');
    }
  });

  it('a confirming frame is ignored while the answer has not flushed: only a delivered item confirms (the session orders frames after the flush)', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const lists: AttentionItem[][] = [];
    const broker = new PermissionBroker({ appSessionId: APP, client: { respond: () => gate }, meta: () => {}, onAttention: (items) => lists.push(items), now: () => 'T' });
    broker.accept(canUseTool('r1'));
    broker.accept(elicitation('e1'));
    const answering = broker.answer(rid('r1'), { kind: 'permission', decision: 'allow', scope: 'once' });
    const answeringE = broker.answer(rid('e1'), { kind: 'elicitation', action: 'decline' });
    broker.observe(toolResult('toolu_r1'));
    broker.observe(result());
    expect(broker.item(rid('r1'))?.attention.state).toBe('pending');
    expect(broker.item(rid('e1'))?.attention.state).toBe('pending'); // an unflushed id-less answer does not retire at a result
    release();
    expect(await answering).toBe('delivered');
    expect(await answeringE).toBe('delivered');
    expect(lists.at(-1)!.map((i) => i.state)).toEqual(['delivered', 'delivered']);
  });

  it('retired tombstones are bounded to the last 1,000 per process', () => {
    const { broker } = setup();
    for (let i = 0; i < 1_001; i += 1) {
      broker.accept(canUseTool(`t${i}`));
      broker.observe({ type: 'control_cancel_request', request_id: `t${i}` });
    }
    expect(broker.retiredReason(rid('t0'))).toBeNull();
    expect(broker.retiredReason(rid('t1'))).toBe('abort');
    expect(broker.retiredReason(rid('t1000'))).toBe('abort');
  });

  it('a control_cancel_request for a pending id retires it with abort; answering it afterwards is not_pending', async () => {
    const { broker, last, responses } = setup();
    broker.accept(canUseTool('r1'));
    broker.observe({ type: 'control_cancel_request', request_id: 'r1' });
    expect(broker.item(rid('r1'))).toBeUndefined();
    expect(broker.retiredReason(rid('r1'))).toBe('abort');
    expect(last()).toEqual([]);
    expect(await broker.answer(rid('r1'), { kind: 'permission', decision: 'deny' })).toBe('not_pending');
    expect(responses).toEqual([]);
  });

  it('processExited with two pending and one delivered item returns lost 3 and retires them; with none, lost 0', async () => {
    const { broker, last } = setup();
    broker.accept(canUseTool('r1'));
    broker.accept(canUseTool('r2'));
    broker.accept(elicitation('r3'));
    await broker.answer(rid('r3'), { kind: 'elicitation', action: 'accept', content: { color: 'teal' } });
    expect(broker.live).toBe(3);
    expect(broker.processExited()).toEqual({ lost: 3 });
    expect(['r1', 'r2', 'r3'].map((id) => broker.retiredReason(rid(id)))).toEqual(['exit', 'exit', 'exit']);
    expect(last()).toEqual([]);
    expect(setup().broker.processExited()).toEqual({ lost: 0 });
  });

  it('a request that arrives while the process is exiting is retired at once, unanswered, and counts as lost', () => {
    const { broker, responses, last } = setup({ exiting: true });
    broker.accept(canUseTool('r1'));
    expect(broker.retiredReason(rid('r1'))).toBe('exit');
    expect(last()).toEqual([]);
    expect(responses).toEqual([]);
    expect(broker.processExited()).toEqual({ lost: 1 });
  });

  it('answers not_pending for an unknown or already delivered id, write_failed when the write rejects (the item stays pending)', async () => {
    const { broker } = setup();
    expect(await broker.answer(rid('nope'), { kind: 'permission', decision: 'deny' })).toBe('not_pending');
    broker.accept(canUseTool('r1'));
    expect(await broker.answer(rid('r1'), { kind: 'permission', decision: 'deny' })).toBe('delivered');
    expect(await broker.answer(rid('r1'), { kind: 'permission', decision: 'deny' })).toBe('not_pending');
    const failing = setup({ failWrites: true });
    failing.broker.accept(canUseTool('r2'));
    expect(await failing.broker.answer(rid('r2'), { kind: 'permission', decision: 'deny' })).toBe('write_failed');
    expect(failing.broker.item(rid('r2'))?.attention.state).toBe('pending');
  });

  it('refuses an answer of the wrong kind', async () => {
    const { broker } = setup();
    broker.accept(canUseTool('r1'));
    await expect(broker.answer(rid('r1'), { kind: 'question', answers: {} })).rejects.toThrow(/permission/);
  });

  it('skips a question with a plain permission deny, written as pass3/question-deny recorded it; no other cross-kind answer', async () => {
    const journal = loadJournal('pass3', 'question-deny');
    const request = journal.find((r) => r.seq === 108)!.frame as ControlRequestFrame;
    const recorded = journal.find((r) => r.seq === 110)!.frame as { response: { response: unknown } };
    expect(request.request).toMatchObject({ subtype: 'can_use_tool', tool_name: 'AskUserQuestion' });
    const { broker, responses } = setup();
    broker.accept(request);
    for (const refused of [{ kind: 'permission', decision: 'allow', scope: 'once' }, { kind: 'permission', decision: 'deny_and_stop' }, { kind: 'plan', outcome: 'implement', feedback: null }] as const) {
      await expect(broker.answer(rid(request.request_id), refused)).rejects.toThrow(/question request/);
    }
    expect(await broker.answer(rid(request.request_id), { kind: 'permission', decision: 'deny' })).toBe('delivered');
    expect(responses.map((r) => r.response)).toEqual([recorded.response.response]);
  });

  it('re-accepts the requests an initialize response carries in pending_permission_requests, once', () => {
    const { broker, last } = setup();
    const envelope = { type: 'control_response', response: { subtype: 'success', request_id: 'init-1', response: {}, pending_permission_requests: [canUseTool('r9')], pending_user_dialog_requests: [] } };
    broker.observe(envelope);
    broker.observe(envelope);
    expect(last()).toMatchObject([{ id: 'app-b:r9', kind: 'permission', state: 'pending' }]);
  });

  it('an undeclared request_user_dialog kind stays pending with a warning notice journaled as a meta row', () => {
    const { broker, meta, last, responses } = setup();
    broker.accept(dialog('d1', 'auto_mode_server_fallback'));
    broker.accept(dialog('d2', 'something_new'));
    expect(meta).toEqual([{ event: 'notice', level: 'warning', key: 'dialog:undeclared:d2', text: expect.stringContaining('something_new') }]);
    expect(last().map((i) => [i.id, i.state, i.summary])).toEqual([['app-b:d1', 'pending', 'auto_mode_server_fallback'], ['app-b:d2', 'pending', 'something_new']]);
    expect(responses).toEqual([]);
  });

  it('an answer for an undeclared dialog kind is refused like a wrong-kind answer; the item stays pending and nothing is written', async () => {
    const { broker, responses } = setup();
    broker.accept(dialog('d2', 'something_new'));
    for (const behavior of ['completed', 'cancelled'] as const) {
      await expect(broker.answer(rid('d2'), { kind: 'dialog', behavior })).rejects.toThrow(/something_new/);
    }
    expect(broker.item(rid('d2'))?.attention.state).toBe('pending');
    expect(responses).toEqual([]);
    expect(await broker.answer(rid('d2'), { kind: 'elicitation', action: 'cancel' }).catch((e: unknown) => (e as Error).name)).toBe('BrokerAnswerMismatch');
  });

  it('a retired item keeps only a tombstone, and a re-delivery of its request id is not re-accepted', () => {
    const { broker, last } = setup();
    broker.accept(canUseTool('r1'));
    broker.observe({ type: 'control_cancel_request', request_id: 'r1' });
    broker.accept(canUseTool('r1'));
    expect(broker.item(rid('r1'))).toBeUndefined();
    expect(last()).toEqual([]);
  });

  it('summaries: the first question, the plan, the MCP server name', () => {
    const { broker, last } = setup();
    const question = loadJournal('pass1', 'question-roundtrip').find((r) => r.seq === 137)!.frame as ControlRequestFrame;
    broker.accept(question);
    broker.accept({ type: 'control_request', request_id: 'p1', request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: { plan: '# Plan' }, tool_use_id: 'toolu_p' } });
    broker.accept(elicitation('e1'));
    expect(last().map((i) => [i.kind, i.summary])).toEqual([['question', 'Which color do you prefer?'], ['plan', 'Plan ready for review'], ['elicitation', 'maws-elicit']]);
  });
});

describe('id-less requests retire at the turn\'s end', () => {
  it('a delivered elicitation is never confirmed and retires turn_ended at the next main-lane result; echo receipts and child results do not count', async () => {
    const { broker } = setup();
    broker.accept(elicitation('e1'));
    await broker.answer(rid('e1'), { kind: 'elicitation', action: 'decline' });
    broker.observe(toolResult('toolu_other'));
    broker.observe(result({ num_turns: 0, terminal_reason: undefined })); // an echo receipt
    broker.observe(result({ parent_tool_use_id: 'toolu_parent' }));
    expect(broker.item(rid('e1'))?.attention.state).toBe('delivered');
    broker.observe(result());
    expect(broker.item(rid('e1'))).toBeUndefined();
    expect(broker.retiredReason(rid('e1'))).toBe('turn_ended');
  });

  it('a pending id-less item survives the result (only delivery starts the clock) and an elicitation_complete retires it', () => {
    const { broker } = setup();
    broker.accept(elicitation('e1', { elicitation_id: 'el-1' }));
    broker.observe(result());
    expect(broker.item(rid('e1'))?.attention.state).toBe('pending');
    broker.observe({ type: 'system', subtype: 'elicitation_complete', mcp_server_name: 'maws-elicit', elicitation_id: 'el-1', session_id: 's' });
    expect(broker.retiredReason(rid('e1'))).toBe('answered');
  });
});

describe('plan outcomes map to the wire', () => {
  const plan = (id: string): ControlRequestFrame => ({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: { plan: '# Plan\n1. do it', planFilePath: '/p.md' }, tool_use_id: `toolu_${id}` } });

  it('implement is a bare allow with the request input; keep_planning denies with the feedback; clear_and_implement denies with the contract message and interrupts the turn', async () => {
    const { broker, responses } = setup();
    for (const id of ['p1', 'p2', 'p3', 'p4']) broker.accept(plan(id));
    await broker.answer(rid('p1'), { kind: 'plan', outcome: 'implement', feedback: null });
    await broker.answer(rid('p2'), { kind: 'plan', outcome: 'keep_planning', feedback: 'Add tests first.' });
    await broker.answer(rid('p3'), { kind: 'plan', outcome: 'keep_planning', feedback: null });
    await broker.answer(rid('p4'), { kind: 'plan', outcome: 'clear_and_implement', feedback: null });
    expect(responses.map((r) => r.response)).toEqual([
      { behavior: 'allow', updatedInput: { plan: '# Plan\n1. do it', planFilePath: '/p.md' } },
      { behavior: 'deny', message: 'Add tests first.' },
      { behavior: 'deny', message: 'Keep planning.' },
      // interrupt: a live run (M6) showed the model reading the bare deny as approval and implementing in plan mode
      { behavior: 'deny', message: 'Plan approved; MAWS is clearing context and will restart with the plan.', interrupt: true },
    ]);
  });
});

// UX wave U1a §F: an approved plan may name the mode the session is in afterwards, as the terminal's own approval does
// (findings-uxwave-u1-plan-next-mode.txt: the engine applied a `setMode` update beside the allow before the tool's result).
// Only the modes that check ran are written; the update is no grant, so the grant snapshot is not told.
describe('a plan approved in a named mode', () => {
  const plan = (id: string): ControlRequestFrame => ({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: { plan: '# Plan\n1. do it', planFilePath: '/p.md' }, tool_use_id: `toolu_${id}` } });

  it('writes each mode of PLAN_NEXT_MODES as a setMode update for the session beside the allow, and grants nothing', async () => {
    const { broker, responses, grants } = setup();
    for (const id of ['p1', 'p2']) broker.accept(plan(id));
    expect(await broker.answer(rid('p1'), { kind: 'plan', outcome: 'implement', feedback: null, mode: 'acceptEdits' })).toBe('delivered');
    expect(await broker.answer(rid('p2'), { kind: 'plan', outcome: 'implement', feedback: null, mode: 'default' })).toBe('delivered');
    expect(responses.map((r) => r.response)).toEqual([
      { behavior: 'allow', updatedInput: { plan: '# Plan\n1. do it', planFilePath: '/p.md' }, updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] },
      { behavior: 'allow', updatedInput: { plan: '# Plan\n1. do it', planFilePath: '/p.md' }, updatedPermissions: [{ type: 'setMode', mode: 'default', destination: 'session' }] },
    ]);
    expect(grants).toEqual([]);
  });

  it.each(['auto', 'bypassPermissions', 'dontAsk', 'plan'] as const)('refuses %s, a mode the check did not run, writing nothing and leaving the item pending', async (mode) => {
    const { broker, responses } = setup();
    broker.accept(plan('p1'));
    expect(await broker.answer(rid('p1'), { kind: 'plan', outcome: 'implement', feedback: null, mode }).catch((e: unknown) => (e as Error).name)).toBe('BrokerAnswerMismatch');
    expect(broker.item(rid('p1'))?.attention.state).toBe('pending');
    expect(responses).toEqual([]);
    expect(await broker.answer(rid('p1'), { kind: 'plan', outcome: 'implement', feedback: null })).toBe('delivered'); // still answerable
  });

  it('writes today’s response, whole, for an implement that names no mode', async () => {
    const { broker, responses, grants } = setup();
    broker.accept(plan('p1'));
    await broker.answer(rid('p1'), { kind: 'plan', outcome: 'implement', feedback: null });
    expect(responses).toEqual([{ requestId: 'p1', response: { behavior: 'allow', updatedInput: { plan: '# Plan\n1. do it', planFilePath: '/p.md' } } }]);
    expect(grants).toEqual([]);
  });
});

describe('permission answers on the wire', () => {
  it('allow once, session (suggestion rewritten to session, else built from the request), local_settings, deny and deny_and_stop', async () => {
    const { broker, responses, grants } = setup();
    const withSuggestions = loadJournal('pass2', 'grant-reapply-start').find((r) => r.seq === 30)!.frame as ControlRequestFrame;
    const recorded = loadJournal('pass2', 'grant-reapply-start').find((r) => r.seq === 32)!.frame as { response: { response: unknown } };
    broker.accept(withSuggestions);
    await broker.answer(rid(withSuggestions.request_id), { kind: 'permission', decision: 'allow', scope: 'session' });
    const [first] = responses;
    expect(first!.response).toEqual({ ...(recorded.response.response as object), decisionClassification: 'user_permanent' });
    expect(grants).toEqual([[{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'touch granted.txt' }], behavior: 'allow', destination: 'session' }]]);

    broker.accept(canUseTool('s2', { tool_name: 'Read', input: { file_path: '/x' } }));
    await broker.answer(rid('s2'), { kind: 'permission', decision: 'allow', scope: 'session' });
    expect(responses[1]!.response).toEqual({ behavior: 'allow', updatedInput: { file_path: '/x' }, decisionClassification: 'user_permanent', updatedPermissions: [{ type: 'addRules', rules: [{ toolName: 'Read' }], behavior: 'allow', destination: 'session' }] });

    broker.accept(canUseTool('s3'));
    await broker.answer(rid('s3'), { kind: 'permission', decision: 'allow', scope: 'session' });
    expect((responses[2]!.response as { updatedPermissions: unknown }).updatedPermissions).toEqual([{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'touch granted.txt' }], behavior: 'allow', destination: 'session' }]);

    broker.accept(withSuggestions.request_id === 'l1' ? withSuggestions : { ...withSuggestions, request_id: 'l1' });
    await broker.answer(rid('l1'), { kind: 'permission', decision: 'allow', scope: 'local_settings', updatedInput: { command: 'touch granted.txt' } });
    expect(responses[3]!.response).toEqual({ behavior: 'allow', updatedInput: { command: 'touch granted.txt' }, decisionClassification: 'user_permanent', updatedPermissions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'touch granted.txt' }], behavior: 'allow', destination: 'localSettings' }] });

    broker.accept(canUseTool('o1'));
    await broker.answer(rid('o1'), { kind: 'permission', decision: 'allow', scope: 'once' });
    expect(responses[4]!.response).toEqual({ behavior: 'allow', updatedInput: { command: 'touch granted.txt', description: 'Create granted.txt file' }, decisionClassification: 'user_temporary' });

    broker.accept(canUseTool('d1'));
    broker.accept(canUseTool('d2'));
    await broker.answer(rid('d1'), { kind: 'permission', decision: 'deny' });
    await broker.answer(rid('d2'), { kind: 'permission', decision: 'deny_and_stop', message: 'Stop here.' });
    expect(responses.slice(5).map((r) => r.response)).toEqual([
      { behavior: 'deny', message: 'Denied by the user in MAWS.', decisionClassification: 'user_reject' },
      { behavior: 'deny', message: 'Stop here.', decisionClassification: 'user_reject', interrupt: true },
    ]);
    expect(grants).toHaveLength(4); // every updatedPermissions sent (three session, one localSettings); nothing for once or deny
  });

  it('an ask-rule prompt never gets an always-allow scope: downgraded to once, the note journaled before the answer', async () => {
    for (const [extra, note] of [
      [{ decision_reason_type: 'rule' }, 'scope downgraded: ask rule'],
      [{ matched_ask_rule: { source: 'userSettings', toolName: 'Bash', ruleContent: 'git log:*' } }, 'scope downgraded: ask rule'],
      [{ suppress_always_allow_rule: true }, 'scope downgraded: always-allow suppressed'],
    ] as const) {
      const { broker, responses, meta, grants } = setup();
      broker.accept(canUseTool('r1', extra));
      expect(await broker.answer(rid('r1'), { kind: 'permission', decision: 'allow', scope: 'session' })).toBe('delivered');
      expect(responses[0]!.response).toEqual({ behavior: 'allow', updatedInput: { command: 'touch granted.txt', description: 'Create granted.txt file' }, decisionClassification: 'user_temporary' });
      expect(responses[0]!.preface).toEqual([{ event: 'answer_note', requestId: 'r1', note }]); // journaled with the flushed answer only
      expect(meta).toEqual([]);
      expect(grants).toEqual([]);
    }
  });

  it('question answers ride updatedInput keyed by the exact question strings of pass1/question-roundtrip', async () => {
    const { broker, responses } = setup();
    const journal = loadJournal('pass1', 'question-roundtrip');
    const request = journal.find((r) => r.seq === 137)!.frame as ControlRequestFrame;
    const recorded = journal.find((r) => r.seq === 138)!.frame as { response: { response: unknown } };
    broker.accept(request);
    await broker.answer(rid(request.request_id), { kind: 'question', answers: { 'Which color do you prefer?': 'Red', 'Which fruits do you like?': 'Apple, Pear' } });
    expect(responses[0]!.response).toEqual(recorded.response.response);
  });

  it('dialogs and elicitations answer verbatim (pass2/dialogs seq 43)', async () => {
    const { broker, responses } = setup();
    const journal = loadJournal('pass2', 'dialogs');
    const request = journal.find((r) => r.seq === 41)!.frame as ControlRequestFrame;
    const recorded = journal.find((r) => r.seq === 43)!.frame as { response: { response: unknown } };
    broker.accept(request);
    broker.accept(dialog('d1', 'refusal_fallback_prompt'));
    await broker.answer(rid(request.request_id), { kind: 'elicitation', action: 'accept', content: { color: 'teal' } });
    await broker.answer(rid('d1'), { kind: 'dialog', behavior: 'cancelled' });
    expect(responses.map((r) => r.response)).toEqual([recorded.response.response, { behavior: 'cancelled' }]);
  });
});

// Board ticket 1120: an engine confirm (the engine's own question, tool-use id `confirm_<uuid>`: pass3/mods-consent seq 7;
// the install-join question of 2.1.337) names no tool use the engine ever reports, so its item settles at its write.
describe('an engine confirm settles at its write', () => {
  const answerOne = { kind: 'question' as const, answers: { [(JOIN_ONE.request.input as { questions: { question: string }[] }).questions[0]!.question]: 'Turn it on' } };

  it('the person’s answer: pending, delivered, then retired answered at once; the exit loses nothing', async () => {
    const { broker, lists } = setup();
    broker.accept(JOIN_ONE);
    expect(lists.at(-1)).toMatchObject([{ kind: 'question', state: 'pending' }]);
    expect(await broker.answer(rid('join-1'), answerOne)).toBe('delivered');
    expect(lists.slice(-2).map((list) => list.map((item) => item.state))).toEqual([['delivered'], []]);
    expect(broker.retiredReason(rid('join-1'))).toBe('answered');
    expect(broker.processExited()).toEqual({ lost: 0 });
  });

  it('a quiet item, answered by MAWS itself: listed nowhere, its answer written with its preface; a failed write lists it pending', async () => {
    const { broker, lists, responses } = setup();
    broker.accept(JOIN_ONE, { quiet: true });
    expect(lists).toEqual([]);
    expect(broker.snapshot()).toEqual([]);
    expect(broker.live).toBe(0); // the engine host's own: no approval of the person's to lose
    expect(await broker.answer(rid('join-1'), answerOne, { preface: [{ event: 'plugin_join_answered', requestId: 'join-1', plugins: ['e8-probe@e8-scratch'] }] })).toBe('delivered');
    expect(lists).toEqual([]);
    expect(responses).toEqual([{ requestId: 'join-1', response: { behavior: 'allow', updatedInput: { ...(JOIN_ONE.request.input as object), answers: answerOne.answers } }, preface: [{ event: 'plugin_join_answered', requestId: 'join-1', plugins: ['e8-probe@e8-scratch'] }] }]);
    expect(broker.retiredReason(rid('join-1'))).toBe('answered');

    const failing = setup({ failWrites: true });
    failing.broker.accept(JOIN_ONE, { quiet: true });
    expect(await failing.broker.answer(rid('join-1'), answerOne)).toBe('write_failed');
    expect(failing.lists).toMatchObject([[{ kind: 'question', state: 'pending', request: { requestId: 'join-1' } }]]);
  });

  it('restored from a journal that holds its answer, it is settled, not delivered', () => {
    const { broker } = setup();
    broker.restore({ direction: 'in', at: '2026-12-06T10:00:01.000Z', frame: JOIN_ONE });
    broker.restore({ direction: 'out', at: '2026-12-06T10:00:02.000Z', frame: { type: 'control_response', response: { subtype: 'success', request_id: 'join-1', response: { behavior: 'allow' } } } });
    expect(broker.item(rid('join-1'))).toBeUndefined();
    expect(broker.retiredReason(rid('join-1'))).toBe('answered');
  });
});

// Board ticket 1120: a held item, the join question waiting out its grace for a reload answer. It is quiet (listed
// nowhere) until its hold ends, then listed pending as any other; its timer ends with it.
describe('a held item', () => {
  const answerOne = { kind: 'question' as const, answers: { [(JOIN_ONE.request.input as { questions: { question: string }[] }).questions[0]!.question]: 'Turn it on' } };
  afterEach(() => vi.useRealTimers());

  it('is listed nowhere until its hold ends, though it is pending; then it is listed pending', () => {
    vi.useFakeTimers();
    const { broker, lists } = setup();
    broker.accept(JOIN_ONE, { holdMs: 15_000 });
    expect(lists).toEqual([]);
    expect(broker.snapshot()).toEqual([]);
    expect(broker.pending().map((item) => item.attention.request.requestId)).toEqual(['join-1']);
    vi.advanceTimersByTime(14_999);
    expect(lists).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(lists).toMatchObject([[{ kind: 'question', state: 'pending', request: { requestId: 'join-1' } }]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('answered within its hold: never listed, settled, its timer gone', async () => {
    vi.useFakeTimers();
    const { broker, lists } = setup();
    broker.accept(JOIN_ONE, { holdMs: 15_000 });
    expect(await broker.answer(rid('join-1'), answerOne)).toBe('delivered');
    expect(broker.retiredReason(rid('join-1'))).toBe('answered');
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(15_000);
    expect(lists).toEqual([]);
  });

  it('withdrawn by the engine within its hold: retired, its timer gone, never listed', () => {
    vi.useFakeTimers();
    const { broker, lists } = setup();
    broker.accept(JOIN_ONE, { holdMs: 15_000 });
    broker.observe({ type: 'control_cancel_request', request_id: 'join-1' });
    expect(broker.retiredReason(rid('join-1'))).toBe('abort');
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(15_000);
    expect(lists.every((list) => list.length === 0)).toBe(true);
  });

  it('the exit retires a quiet item and counts it lost by nobody (the person never saw it); its timer is gone', () => {
    vi.useFakeTimers();
    const { broker } = setup();
    broker.accept(JOIN_ONE, { holdMs: 15_000 });
    broker.accept(canUseTool('r1'));
    expect(broker.live).toBe(1); // the permission; the held question is the engine host's own
    expect(broker.processExited()).toEqual({ lost: 1 });
    expect(broker.retiredReason(rid('join-1'))).toBe('exit');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('seal (the handover’s freeze, the process exiting) stops every hold: the item stays as it is, for the successor’s fold to list', () => {
    vi.useFakeTimers();
    const { broker, lists } = setup();
    broker.accept(JOIN_ONE, { holdMs: 15_000 });
    broker.seal();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(15_000);
    expect(lists).toEqual([]);
    expect(broker.item(rid('join-1'))?.attention.state).toBe('pending');
  });

  it('once sealed, a quiet item whose answer’s write fails stays unlisted and is lost by nobody; a visible one counts as before', async () => {
    let fail!: (error: Error) => void;
    const gate = new Promise<void>((_, reject) => (fail = reject));
    gate.catch(() => {});
    const lists: AttentionItem[][] = [];
    const broker = new PermissionBroker({ appSessionId: APP, sessionId: () => null, client: { respond: () => gate }, meta: () => {}, onAttention: (items) => lists.push(items), now: () => '2026-12-06T12:00:00.000Z' });
    broker.accept(JOIN_ONE, { quiet: true });
    const answering = broker.answer(rid('join-1'), answerOne);
    broker.accept(canUseTool('r1'));
    broker.seal(); // the write is underway: it settles as it settles
    fail(new Error('EPIPE'));
    expect(await answering).toBe('write_failed');
    expect(lists.flat().map((item) => item.request.requestId)).toEqual(['r1']);
    expect(broker.processExited()).toEqual({ lost: 1 });
  });
});

// P5 O16 M3 (Interfaces §D; D24, D49): an adopter folds the launch's journal into a fresh broker before it consumes
// anything. The requests the human had not answered are pending again, an answer the journal holds delivered its item,
// the engine's own cancellation and the turn's result retire as live, and nothing is published or journaled: the
// adopter publishes the list once, and the engine's redelivery of a pending request is ignored by its id.
describe('a broker restored from a journal', () => {
  const at = (n: number) => `2026-10-31T10:00:0${n}.000Z`;
  const inRow = (n: number, frame: unknown) => ({ direction: 'in', at: at(n), frame });
  const outAnswer = (n: number, id: string) => ({ direction: 'out', at: at(n), frame: { type: 'control_response', response: { subtype: 'success', request_id: id, response: { behavior: 'allow' } } } });

  it('restores pending and delivered items with the journal\'s times, silently, and dedups the redelivery by id', () => {
    const { broker, lists, meta } = setup();
    for (const row of [
      inRow(1, canUseTool('r1')),
      inRow(2, canUseTool('r2')),
      outAnswer(3, 'r2'),
      inRow(4, dialog('d1', 'not_declared_kind')),
      inRow(5, canUseTool('r3')),
      inRow(6, { type: 'control_cancel_request', request_id: 'r3' }),
    ]) broker.restore(row);
    expect(lists).toEqual([]);
    expect(meta).toEqual([]);
    expect(broker.item(rid('r1'))).toMatchObject({ attention: { state: 'pending', createdAt: at(1) } });
    expect(broker.item(rid('r2'))).toMatchObject({ attention: { state: 'delivered' }, deliveredAt: at(3) });
    expect(broker.item(rid('d1'))?.attention.state).toBe('pending');
    expect(broker.item(rid('r3'))).toBeUndefined();
    expect(broker.retiredReason(rid('r3'))).toBe('abort');

    broker.accept(canUseTool('r1')); // the engine's redelivery after the re-initialize
    expect(broker.snapshot().map((i) => [i.id, i.state])).toEqual([['app-b:r1', 'pending'], ['app-b:r2', 'delivered'], ['app-b:d1', 'pending']]);
  });
});

// UX wave U1b, decision 22 (probe 8, spikes/protocol-probe/findings-uxwave-u1b-interrupt-pending.txt, engine 2.1.322):
// Stop's interrupt while a permission request is pending. The engine cancels the main loop's request with
// `control_cancel_request`, so its item retires `abort` on that frame and a late answer is refused; a subagent's request
// gets no cancel and stays answerable, so its item stays pending through the interrupt and the main turn's result, and
// a late allow is written and confirmed. The broker is fed each recorded inbound frame as the session feeds it (an
// engine request accepted, then every frame observed); the window's own interrupt is an outbound row it never sees.
describe('Stop while a permission request is pending (probe 8)', () => {
  type Recorded = { rows: JournalRow[]; request: ControlRequestFrame; requestSeq: number; interruptSeq: number; lateAllow: JournalRow };
  const ACCEPTED = new Set(['can_use_tool', 'elicitation', 'request_user_dialog']); // session.ts's broker subtypes

  function recorded(name: string): Recorded {
    const rows = loadUxwaveJournal(name);
    const frame = (row: JournalRow) => row.frame as Record<string, unknown> & { request?: { subtype?: unknown }; request_id?: unknown; response?: { request_id?: unknown } };
    const requestRow = rows.find((row) => row.direction === 'in' && frame(row).type === 'control_request' && frame(row).request?.subtype === 'can_use_tool')!;
    const request = ControlRequestFrameSchema.parse(requestRow.frame);
    const interrupt = rows.find((row) => row.direction === 'out' && frame(row).type === 'control_request' && frame(row).request?.subtype === 'interrupt')!;
    const lateAllow = rows.find((row) => row.direction === 'out' && frame(row).type === 'control_response' && frame(row).response?.request_id === request.request_id)!;
    expect(requestRow.seq < interrupt.seq && interrupt.seq < lateAllow.seq, `${name}: the request, then Stop's interrupt, then the late allow`).toBe(true);
    return { rows, request, requestSeq: requestRow.seq, interruptSeq: interrupt.seq, lateAllow };
  }

  function feed(broker: PermissionBroker, row: JournalRow): void {
    if (row.direction !== 'in') return;
    const parsed = ControlRequestFrameSchema.safeParse(row.frame);
    if (parsed.success && ACCEPTED.has(parsed.data.request.subtype)) broker.accept(parsed.data);
    broker.observe(row.frame);
  }

  const isMainResult = (row: JournalRow) => {
    const f = row.frame as { type?: unknown; parent_tool_use_id?: unknown };
    return row.direction === 'in' && f.type === 'result' && (f.parent_tool_use_id ?? null) === null;
  };

  it.each(['u1b-intpend-main-r1', 'u1b-intpend-main-r2', 'u1b-intpend-main-r3'])('%s: the main loop\'s request retires as abort on its control_cancel_request, and a late allow is not_pending', async (name) => {
    const { rows, request, interruptSeq, lateAllow } = recorded(name);
    const id = rid(request.request_id);
    expect(request.request.agent_id ?? null, 'the main loop\'s own request').toBeNull();
    const cancel = rows.find((row) => row.direction === 'in' && (row.frame as { type?: unknown; request_id?: unknown }).type === 'control_cancel_request' && (row.frame as { request_id?: unknown }).request_id === request.request_id)!;
    expect(cancel.seq, 'the engine cancels it after Stop').toBeGreaterThan(interruptSeq);
    const { broker, responses, last } = setup();

    for (const row of rows.filter((r) => r.seq < cancel.seq)) feed(broker, row);
    expect(broker.item(id)?.attention.state, 'pending through the interrupt, up to the cancel').toBe('pending');
    expect(last().map((item) => item.id)).toEqual([`app-b:${request.request_id}`]);

    feed(broker, cancel);
    expect(broker.item(id), 'retired at the cancel frame itself').toBeUndefined();
    expect(broker.retiredReason(id)).toBe('abort');
    expect(last()).toEqual([]);

    const after = rows.filter((r) => r.seq > cancel.seq && r.seq < lateAllow.seq);
    expect(after.some(isMainResult), 'the turn\'s result follows').toBe(true);
    for (const row of after) feed(broker, row);
    expect(broker.retiredReason(id), 'the result changes nothing').toBe('abort');

    expect(await broker.answer(id, { kind: 'permission', decision: 'allow', scope: 'once' })).toBe('not_pending');
    expect(responses, 'nothing is written for it').toEqual([]);
    expect(broker.processExited()).toEqual({ lost: 0 });
  });

  it.each(['u1b-intpend-child-r1', 'u1b-intpend-child-r2', 'u1b-intpend-child-r3', 'u1b-intpend-child-r4'])('%s: a subagent\'s request gets no cancel, stays pending through Stop and the main turn\'s result, and a late allow is delivered and confirmed', async (name) => {
    const { rows, request, requestSeq, lateAllow } = recorded(name);
    const id = rid(request.request_id);
    expect(request.request.agent_id, 'a subagent\'s request').toEqual(expect.any(String));
    const { broker, responses, last } = setup();

    const before = rows.filter((r) => r.seq < lateAllow.seq);
    expect(before.some((row) => (row.frame as { type?: unknown }).type === 'control_cancel_request'), 'the recording holds no cancel').toBe(false);
    expect(before.some((row) => row.seq > requestSeq && isMainResult(row)), 'the main turn\'s result comes between the request and the late allow').toBe(true);
    for (const row of before) {
      feed(broker, row);
      if (row.seq >= requestSeq) expect(broker.item(id)?.attention.state, `pending after seq ${row.seq}`).toBe('pending');
    }
    expect(broker.item(id)?.attention).toMatchObject({ state: 'pending', request: { requestId: request.request_id, agentId: request.request.agent_id } });
    expect(last().map((item) => item.id)).toEqual([`app-b:${request.request_id}`]);

    expect(await broker.answer(id, { kind: 'permission', decision: 'allow', scope: 'once' })).toBe('delivered');
    expect(responses.map((r) => [r.requestId, r.response])).toEqual([[request.request_id, expect.objectContaining((lateAllow.frame as { response: { response: object } }).response.response)]]);

    const after = rows.filter((r) => r.seq > lateAllow.seq);
    const toolUseId = request.request.tool_use_id as string;
    const ran = after.find((row) => row.direction === 'in' && JSON.stringify((row.frame as { message?: unknown }).message ?? null).includes(`"tool_use_id":"${toolUseId}"`))!;
    for (const row of after.filter((r) => r.seq <= ran.seq)) feed(broker, row);
    expect(broker.item(id)?.attention.state, 'the child\'s tool ran on the late allow').toBe('confirmed');
    for (const row of after.filter((r) => r.seq > ran.seq)) feed(broker, row);
    expect(broker.item(id)).toBeUndefined();
    expect(broker.retiredReason(id), 'retired at the next main-lane result, answered').toBe('answered');
  });
});
