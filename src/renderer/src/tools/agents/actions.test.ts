// The notice opens the same Log as the background work list, by path here and reference elsewhere.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId, SessionId, TaskId, ToolUseId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { record } from '../../../../../test/support/builders';
import { at, OTHER_MACHINE } from '../../../../../test/support/machine';
import { useSessions } from '../../stores/sessions';
import { outputAction } from './actions';

const openLog = vi.hoisted(() => vi.fn(() => 'log-tab'));
vi.mock('./log/LogTool', () => ({ openLog }));

const RUN = at('run' as AppSessionId); // a session MAWS runs on this Mac
const ELSEWHERE = addressOf(OTHER_MACHINE, 'far' as AppSessionId); // one MAWS runs on another machine
const TERMINAL = at('term' as AppSessionId);
const SEAT = at('seat' as AppSessionId);
const OUTPUT = { taskId: null, path: '/tmp/work/bt1.output', title: 'Background command "count files" completed (exit code 0)' };

beforeEach(() =>
  useSessions.setState({
    records: new Map([
      [RUN, record(RUN)],
      [TERMINAL, record(TERMINAL, { holder: { kind: 'terminal', pid: 42 } as never })],
      [SEAT, record(SEAT, { holder: { kind: 'background_job' } as never })],
    ]),
    listed: new Map(),
  }),
);
afterEach(() => {
  openLog.mockClear();
  useSessions.setState({ records: new Map(), listed: new Map() });
});

describe('outputAction', () => {
  it('keeps the session on notices without a job id so Log can refuse a nonlocal path', () => {
    outputAction(RUN)!(OUTPUT);
    outputAction(ELSEWHERE)!(OUTPUT);
    expect(openLog.mock.calls).toEqual([
      [RUN, OUTPUT.path, OUTPUT.title],
      [ELSEWHERE, OUTPUT.path, OUTPUT.title],
    ]);
  });

  it('binds Open output to the notice’s own conversation and call for both kinds of remote session', () => {
    const remoteTerminal = addressOf(OTHER_MACHINE, 'pane' as AppSessionId);
    useSessions.setState({ listed: new Map([[remoteTerminal, { lane: 'A' } as never]]) });
    const task = { ...OUTPUT, conversation: 'original' as SessionId, taskId: 'bt1' as TaskId, toolUseId: 'tool' as ToolUseId };
    for (const session of [ELSEWHERE, remoteTerminal]) {
      expect(outputAction(session)).not.toBeNull();
      outputAction(session)!(task);
      expect(openLog).toHaveBeenLastCalledWith(session, OUTPUT.path, OUTPUT.title, { of: { conversation: 'original' }, item: { is: 'job', taskId: 'bt1', toolUseId: 'tool' } });
    }
  });

  it('leaves local terminal sessions and rows with no session alone', () => {
    expect([outputAction(TERMINAL), outputAction(SEAT), outputAction(null)]).toEqual([null, null, null]);
    expect(openLog).not.toHaveBeenCalled();
  });
});
