import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, EventId, MessageUuid, SessionId } from '@shared/graph/ids';
import type { NewHostEntry } from '@shared/ipc/schema/channel';
import { LaneBSource } from './lane-b';

describe('LaneBSource: subagent relayed messages (doperpowers #852)', () => {
  const APP = 'app-1' as AppSessionId;
  const ENGINE = 'eng-1' as SessionId;

  function makeEvent(
    id: string,
    payload: Omit<Extract<SessionEvent, { kind: 'notice.posted' }>, 'id' | 'appSessionId' | 'sessionId' | 'at' | 'seq' | 'parentToolUseId' | 'agentId'>,
  ): SessionEvent {
    return {
      ...payload,
      id: id as EventId,
      appSessionId: APP,
      sessionId: ENGINE,
      at: '2026-12-13T10:00:00.000Z',
      seq: 1,
      parentToolUseId: null,
      agentId: null,
    };
  }

  it('exports notice.posted with relayed to the channel sink and skips subagentReply (Desktop only)', () => {
    const recorded: NewHostEntry[] = [];
    const seen = new Set<string>();
    const source = new LaneBSource({
      place: () => ({ project: 'doperpowers', engineSessionId: ENGINE }),
      record: (entry) => {
        recorded.push(entry);
        seen.add(entry.src);
      },
      recorded: (src) => seen.has(src),
      sheetPlace: () => null,
      log: () => {},
    });

    source.onEvents(APP, [
      makeEvent('e1', {
        kind: 'notice.posted',
        level: 'info',
        text: 'Found two bugs.',
        key: 'to-human.relayed',
        relayed: { messageUuid: 'u-rel' as MessageUuid, from: 'Review diff', agentId: null, agentType: null },
      }),
      makeEvent('e2', {
        kind: 'notice.posted',
        level: 'info',
        text: 'Please fix both.',
        key: 'to-human.reply',
        subagentReply: { messageUuid: 'u-rep' as MessageUuid, to: 'Review diff', agentId: null, replyTo: 'u-rel' },
      }),
    ]);

    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      project: 'doperpowers',
      kind: 'message',
      text: 'From subagent "Review diff":\n\nFound two bugs.',
      src: 'doperpowers/lane-b/app-1/relayed/u-rel',
    });
  });
});
