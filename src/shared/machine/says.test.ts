// A machine's statement as this build reads it, whichever build wrote it (says.ts).
import { describe, expect, it } from 'vitest';
import { readFacts, readSays, saidOf, type MachineSays } from './says';

const says: MachineSays = {
  mark: { start: 'a', at: 3 },
  may: { chat: true, terminal: true, folder: false, manage: true, closed: 'read-only' },
  facts: { platform: 'linux', parts: { maws: { is: 'ok', version: '1.24.0', built: '2026-12-29T00:00:00.000Z' }, claude: { is: 'signed-out', looked: '2026-12-30T00:00:00.000Z', settings: 'other' } }, needs: { chat: ['maws', 'chats', 'claude'] } },
};

describe('a statement', () => {
  it('is read as it was written, and one with no facts as that', () => {
    expect(readSays(JSON.parse(JSON.stringify(says)))).toEqual(says);
    expect(readSays({ mark: says.mark, may: says.may })).toEqual({ mark: says.mark, may: says.may });
  });

  it('from a later build: a state it doesn’t know is not known, a reason, a part and a field it doesn’t know are left out', () => {
    const later = { ...says, more: 1, facts: { ...says.facts, parts: { chats: { is: 'dreaming', why: 'tired', cores: 4 }, gpu: { is: 'down' } }, needs: { chat: ['maws', 'gpu'], paint: ['gpu'] } } };
    expect(readSays(later)?.facts).toEqual({ platform: 'linux', parts: { chats: { is: 'unknown' } }, needs: { chat: ['maws', 'gpu'] } });
  });

  it('what is no statement is none', () => {
    for (const bad of [null, 'x', {}, { may: says.may }, { ...says, may: { chat: true } }, { ...says, facts: 7 }, { ...says, facts: { parts: 3, needs: {} } }]) expect(readSays(bad)).toBeNull();
    expect(readFacts([])).toBeNull();
  });

  it('two say the same whenever they were cut', () => {
    expect(saidOf(says)).toBe(saidOf({ ...says, mark: { start: 'b', at: 9 } }));
    expect(saidOf(says)).not.toBe(saidOf({ mark: says.mark, may: says.may }));
  });
});
