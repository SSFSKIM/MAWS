import { expect, it } from 'vitest';
import { SessionEventSchema } from './events';
import { pieceText, withPieceText } from './history-place';

it('indexes all prompt text across pictures, and thought text rather than signatures', () => {
  const base = { sessionId: 'e', id: 'i', at: '2026-01-01T00:00:00Z', seq: null, agentId: null, parentToolUseId: null, messageUuid: 'm' };
  const user = SessionEventSchema.parse({
    ...base, kind: 'user.message', origin: null, isReplay: false, isSynthetic: false, bash: null,
    content: [{ type: 'text', text: 'one' }, { type: 'image', data: 'big' }, { type: 'text', text: 'two' }],
  });
  const thought = SessionEventSchema.parse({
    ...base, kind: 'assistant.block.complete', apiMessageId: 'api', model: 'test', blockIndex: 3,
    aborted: false, supersedes: [], userMessageUuids: [], block: { type: 'thinking', thinking: 'onetwo', signature: 'big' },
  });
  for (const event of [user, thought]) {
    expect(pieceText(event)).toBe('onetwo');
    const piece = withPieceText(event, 'et');
    expect(pieceText(SessionEventSchema.parse(piece))).toBe('et');
    expect(piece.id).toBe(event.id);
    expect(JSON.stringify(piece)).not.toContain('big');
    expect(pieceText(event)).toBe('onetwo');
  }
});
