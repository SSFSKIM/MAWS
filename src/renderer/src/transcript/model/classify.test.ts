import { describe, expect, it } from 'vitest';
import { classifyTool, continuedAfter, denialDisposition, stoppedMember, type ClassifyContext } from './classify';
import type { SessionEvent } from '@shared/graph/events';
import type { AgentId } from '@shared/graph/ids';
import { api, builder, MODEL, parent, tool, uuid } from './test-events';

const base: ClassifyContext = { denial: null, turn: { closed: false, stopped: false }, continued: false, humanDecision: false, safeguard: 'not_evaluated', imageResult: false, isError: false };

describe('classification overrides', () => {
  // UX wave U2 (decision 23): a refused call stands alone unless it reads stopped by the person's Stop or the engine's
  // interrupt or cancel; automode-unavailable reads stopped and stands alone
  it.each([
    ['permission-rule', { closed: true, stopped: false }, false],
    ['automode-blocked', { closed: true, stopped: false }, false],
    ['automode-parsing-error', { closed: true, stopped: false }, false],
    ['automode-unavailable', { closed: true, stopped: false }, false],
    ['interrupted', { closed: true, stopped: false }, true],
    ['cancelled', { closed: true, stopped: false }, true],
    ['user-rejected', { closed: false, stopped: false }, true],
    ['user-rejected', { closed: true, stopped: true }, true],
    ['user-rejected', { closed: true, stopped: false }, false],
  ] as const)('a %s call in a turn %o joins its run: %s', (kind, turn, member) => {
    const c = classifyTool('Bash', {}, { ...base, denial: { kind, reason: null }, turn });
    expect(c.groupable).toBe(member);
    expect(stoppedMember(c.denial!)).toBe(member);
  });
});

describe('denial disposition', () => {
  type Kind = Parameters<typeof denialDisposition>[0];
  const OPEN = { closed: false, stopped: false };
  const COMPLETED = { closed: true, stopped: false };
  const STOPPED = { closed: true, stopped: true };
  const dispose = (kind: Kind, turn: { closed: boolean; stopped: boolean }, continued = false) =>
    classifyTool('Bash', {}, { ...base, denial: { kind, reason: null }, turn, continued }).denial!;

  // UX wave U2 (decision 23, the architect's ruling R1): a rejected call reads stopped from its result on, on every route;
  // denied only once the model went on after it, or once its turn closed otherwise than stopped
  it.each([
    ['open, nothing after it', OPEN, false, 'stopped', true],
    ['closed as stopped', STOPPED, false, 'stopped', true],
    ['closed otherwise (completed, failed)', COMPLETED, false, 'denied', false],
    ['open, the model went on', OPEN, true, 'denied', false],
    ['closed as stopped after the model went on', STOPPED, true, 'denied', false],
  ] as const)('user-rejected, its turn %s → %s (interruption %s)', (_, turn, continued, disposition, interruption) => {
    expect(dispose('user-rejected', turn, continued)).toMatchObject({ kind: 'user-rejected', disposition, interruption });
    expect(denialDisposition('user-rejected', turn, continued)).toEqual({ disposition, interruption });
  });
});

// UX wave U2 (decision 23): which rejected calls the model went on after, over constructed events (invented content)
describe('continuedAfter', () => {
  const REJECTED = { isError: true, denial: 'user-rejected' as const };
  const rejectedCall = () => {
    const b = builder();
    b.turn('u1');
    b.toolUse('toolu_a', 'Bash', { command: 'make lint' }, 'msg_1', 0);
    b.result('toolu_a', 'The user doesn’t want to proceed with this tool use.', REJECTED);
    return b;
  };

  it('a block of the next API message counts: its delta, its completion or its call', () => {
    const delta = rejectedCall();
    delta.emit('assistant.block.delta', { apiMessageId: api('msg_2'), blockIndex: 0, blockType: 'thinking', textDelta: null, thinkingDelta: '', inputJsonDelta: null, userMessageUuid: null, toolUseId: null, toolName: null });
    expect([...continuedAfter(delta.events, null)]).toEqual([tool('toolu_a')]);
    const text = rejectedCall();
    text.text('msg_2', 0, 'Understood, leaving the linter for now.');
    expect([...continuedAfter(text.events, null)]).toEqual([tool('toolu_a')]);
    const call = rejectedCall();
    call.emit('tool.use', { toolUseId: tool('toolu_b'), toolName: 'Read', input: {}, apiMessageId: api('msg_2'), messageUuid: null });
    expect([...continuedAfter(call.events, null)]).toEqual([tool('toolu_a')]);
  });

  it('a later call of the call’s own message does not count: the engine starts a call before its message is whole', () => {
    const b = rejectedCall();
    b.toolUse('toolu_b', 'Read', { file_path: 'notes.md' }, 'msg_1', 1);
    b.result('toolu_b', 'The user doesn’t want to proceed with this tool use.', REJECTED);
    expect(continuedAfter(b.events, null).size).toBe(0);
  });

  it('another call’s result, the interrupt marker, an API error envelope, a subagent’s block and the turn’s end do not count', () => {
    const b = rejectedCall();
    b.result('toolu_z', 'ok');
    b.emit('user.message', { messageUuid: uuid('marker'), content: '[Request interrupted by user for tool use]', isReplay: false, isSynthetic: true, origin: 'interrupt-marker', bash: null });
    b.text('msg_err', 0, 'API Error: 500 upstream', { isApiErrorMessage: true });
    b.emit('assistant.block.complete', { messageUuid: uuid('child-1'), apiMessageId: api('msg_child'), blockIndex: 0, block: { type: 'text', text: 'child output' }, model: MODEL, supersedes: [], aborted: false, userMessageUuids: [] }, { parentToolUseId: parent('toolu_agent') });
    b.end(['u1'], { terminalReason: 'aborted_tools', isError: true, result: 'error_during_execution' });
    expect(continuedAfter(b.events, null).size).toBe(0);
  });

  // The branch review's first finding: which loop counts is the transcript's. A child agent's own transcript keeps its
  // events' parent attribution (the file's context and the wire's lane name the call that launched it), so its loop is
  // its own agent's events; an agent below it is not its work.
  describe('in a child agent’s own transcript', () => {
    const CHILD = 'agent-child' as AgentId;
    const GRANDCHILD = 'agent-grandchild' as AgentId;
    // the events from `from` on, as an agent's: its id, and the call that launched it as their parent
    const asAgent = (events: readonly SessionEvent[], from: number, agentId: AgentId, launch: string): SessionEvent[] =>
      events.map((event, i) => (i < from ? event : { ...event, agentId, parentToolUseId: parent(launch) }));

    it('the child’s next API message counts, though every event of the child names the call that launched it', () => {
      const b = rejectedCall();
      b.text('msg_2', 0, 'Leaving the linter for now.');
      const events = asAgent(b.events, 0, CHILD, 'toolu_launch');
      expect([...continuedAfter(events, CHILD)]).toEqual([tool('toolu_a')]);
      expect(continuedAfter(events, null).size, 'read as a main loop, they are a child’s events').toBe(0);
    });

    it('an agent below the child does not count: its blocks are its own loop’s', () => {
      const b = rejectedCall();
      const from = b.events.length;
      b.text('msg_grandchild', 0, 'Grandchild looking.');
      b.toolUse('toolu_g', 'Read', { file_path: 'notes.md' }, 'msg_grandchild', 1);
      const events = asAgent(asAgent(b.events, 0, CHILD, 'toolu_launch'), from, GRANDCHILD, 'toolu_spawned_by_child');
      expect(continuedAfter(events, CHILD).size).toBe(0);
    });
  });
});
