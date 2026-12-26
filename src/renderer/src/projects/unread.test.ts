// What a session said to the person since they looked, read from its events (the status beside a project's list).
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { record } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { at as address } from '../../../../test/support/machine';
import { useSessions } from '../stores/sessions';
import { resetShellStores } from '../test-support/shell-stores';
import { clearUnread, messagesSince, unreadSince, useUnread } from './unread';

const at = (minute: number) => `2026-12-22T10:${String(minute).padStart(2, '0')}:00.000Z`;
let n = 0;
const event = (kind: string, minute: number, more: object = {}): SessionEvent =>
  ({ id: `e${++n}`, seq: null, kind, at: at(minute), agentId: null, parentToolUseId: null, ...more }) as unknown as SessionEvent;
const turn = (origin: string | null, minute: number) => event('turn.started', minute, { origin, userMessageUuid: `u${minute}` });
const says = (text: string, minute: number, more: object = {}) => event('assistant.block.complete', minute, { block: { type: 'text', text }, messageUuid: `m${minute}`, blockIndex: 0, isApiErrorMessage: false, aborted: false, ...more });
const ended = (minute: number, more: object = {}) => event('turn.ended', minute, { isError: false, numTurns: 1, resultText: null, ...more });
const tells = (text: string, minute: number, id: string, isError = false) => [
  event('tool.use', minute, { toolName: 'mcp__to-human__message', toolUseId: id, input: { text, final: false } }),
  event('tool.result', minute, { toolUseId: id, isError }),
];
const words = (events: SessionEvent[], since: number, running = false) => messagesSince(events, Date.parse(at(since)), running).map(({ text }) => text);

const LONG = `# Findings\n\n${'한글과 long words, line after line.\n'.repeat(400)}\nThe last line.`;

describe('messagesSince', () => {
  it('gives a message sent through the message tool whole, whoever started the turn', () => {
    expect(words([turn('peer', 1), ...tells(LONG, 2, 't1'), ended(3)], 0)).toEqual([LONG]);
  });

  it('gives a subagent’s message to the person, saying whose it is, and not what agents say to each other', () => {
    const message = (more: object) => event('subagent.message', 2, { direction: 'from_child', fromAgentId: 'a1', toAgentId: null, text: 'Two are off.', ...more });
    expect(words([message({ task: 'Count the gauges' }), message({})], 0)).toEqual(['From subagent "Count the gauges":\n\nTwo are off.']);
  });

  it('gives the end of a turn of the person’s, and not what was said between its tools', () => {
    const events = [turn('human', 1), says('Looking at the file.', 2), event('tool.use', 3, { toolName: 'Read', toolUseId: 'r', input: {} }), event('tool.result', 3, { toolUseId: 'r', isError: false }), says('It is fixed.', 4), ended(5)];
    expect(words(events, 0)).toEqual(['It is fixed.']);
  });

  it('gives nothing of a turn another agent started that ended without a message', () => {
    expect(words([turn('task-notification', 1), says('Noted, waiting on.', 2), ended(3)], 0)).toEqual([]);
  });

  it('gives a marked question of any turn, with its choices, and not the words around it', () => {
    expect(words([turn('peer', 1), says('Work notes.\n\n<need-input>Which port?\n<choice>8080</choice>\n<choice>9090</choice></need-input>', 2), ended(3)], 0)).toEqual(['Which port?\n\n- 8080\n- 9090']);
  });

  it('leaves out what was said before the person looked, a refused message and a subagent’s words', () => {
    const events = [turn('human', 1), says('Old.', 2), ended(3), turn('peer', 4), ...tells('Refused', 5, 'a', true), ...tells('New', 6, 'b'), says('<message>Mine, of a subagent</message>', 7, { parentToolUseId: 'x' }), ended(8)];
    expect(words(events, 3)).toEqual(['New']);
  });

  it('reads a last answer with no end of turn written after it, unless the turn still runs', () => {
    const events = [turn('human', 1), says('All done.', 2)];
    expect(words(events, 0)).toEqual(['All done.']);
    expect(words(events, 0, true)).toEqual([]);
  });

  it('gives a failed turn no answer', () => {
    expect(words([turn('human', 1), says('API Error: 529', 2, { isApiErrorMessage: true }), ended(3, { isError: true })], 0)).toEqual([]);
  });
});

describe('useUnread', () => {
  const ID = address('app-1' as AppSessionId);
  type Page = { events: SessionEvent[]; complete: boolean; earlier?: string; provisional?: true };
  const NEWEST: Page = { events: [event('tool.use', 40, { toolName: 'Read', toolUseId: 'r', input: {} })], complete: false, earlier: 'c1', provisional: true };
  // `older`: each window before the newest, by its cursor
  const reading = (older: Record<string, Page | undefined>) =>
    fakeClient({ 'session.events': (input: unknown) => {
      const { before } = input as { before?: string };
      return before === undefined ? NEWEST : { ...older[before]!, lastSeq: 0 };
    } });
  beforeEach(() => {
    resetShellStores();
    clearUnread();
    act(() => useSessions.setState({
      loaded: true,
      records: new Map([[ID, record(ID, { lastSeen: { messageUuid: null, at: at(5) }, person: { v: 1, promptAt: at(2), presentAt: null, addressed: { uuid: 'u' as never, at: at(20) }, error: null, unsure: null, script: false } })]]),
    }));
    expect(unreadSince(ID), 'the session has something unread').not.toBeNull();
  });
  afterEach(cleanup);
  const read = async (fake: ReturnType<typeof fakeClient>) => {
    const { result } = renderHook(() => useUnread(ID, true, fake.client));
    await waitFor(() => expect(['read', 'failed']).toContain(result.current.status), { timeout: 3000 });
    return result.current;
  };

  it('reads back past a long run of tools to where the person last looked', async () => {
    const fake = reading({
      c1: { events: [...tells('Which layout?', 20, 't1')], complete: false, earlier: 'c2' },
      c2: { events: [turn('peer', 3), says('Old.', 4)], complete: false, earlier: 'c3' },
    });
    expect(await read(fake)).toMatchObject({ status: 'read', said: [{ text: 'Which layout?' }], more: false });
    expect(fake.invoked('session.events').map((input) => (input as { before?: string }).before)).toEqual([undefined, 'c1', 'c2']);
  });

  it('stops after a bounded number of windows and says that there may be more', async () => {
    const tools: Page = { events: [event('tool.use', 30, { toolName: 'Read', toolUseId: 'r', input: {} })], complete: false, earlier: 'c1' };
    const fake = reading({ c1: tools });
    expect(await read(fake)).toMatchObject({ status: 'read', said: [], more: true });
    expect(fake.invoked('session.events').length).toBeLessThan(10);
  });
});
