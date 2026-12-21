// What a session said to the person since they looked, read from its events (the status beside a project's list).
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import { messagesSince } from './unread';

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
