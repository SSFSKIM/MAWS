import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { useTranscriptStore } from '../../stores/transcript';
import { useNotices } from '../../stores/notices';
import { docOf, emptyDoc, paragraph, textNode, type Attachment } from './doc';
import { sameMessage, sameWords } from './unsettled';
import { serializeDraft, type Serialized } from './serialize';
import { expectNoGrantSent, TYPED_CONSENT } from '../../../../../test/support/grant-readers';
import { appendHistory, submitHumanSerialized, submitSerialized } from './submit';
import { leaveRl2, overRl2 } from '../../test-support/code-disk'; // ticket 627
import { addressOf } from '@shared/machine/address'; // board 525
import { remoteRow } from '../../../../../test/support/builders'; // board 525
import { OTHER_MACHINE } from '../../../../../test/support/machine'; // board 525
import type { SessionControls } from '../../session/controls/types'; // board 525
import { learnReaderGrade, resetReader } from '../../sessions/share/reader'; // board 525
import { useSessions } from '../../stores/sessions'; // board 525

const APP = 'app-1' as AppSessionId;

function client() {
  const calls: [string, unknown][] = [];
  const bridge = {
    invoke: vi.fn(async (name: string, input: unknown) => {
      calls.push([name, input]);
      return { ok: true, value: name === 'session.memoryAppend' ? { path: '/repo/CLAUDE.md', created: false } : undefined };
    }),
    on: () => () => {},
    pathForFile: () => '',
  } as unknown as MawsBridge;
  return { bridge, calls };
}

const serialized = (over: Partial<Serialized>): Serialized => ({ mode: 'send', text: 'hi', content: 'hi', display: 'hi', pastedContents: {}, omitted: 0, empty: false, ...over });
const toasts = () => useNotices.getState().notices.map((n) => n.text);

beforeEach(() => useNotices.setState({ notices: [] }));

describe('the editor submits by mode and records history', () => {
  it('only an accepted prompt restores transcript follow, not a refusal or a memory save', async () => {
    const store = useTranscriptStore.getState();
    await store.attach(APP, { key: APP, snapshot: async () => [], subscribe: () => () => {} });
    const { bridge } = client();
    try {
      store.setFollowing(APP, false);
      const request = useTranscriptStore.getState().entries[APP].sendFollowRequest;
      await submitSerialized(bridge, APP, serialized({}), 'send', null, { dispatch: async () => 'refused' });
      expect(useTranscriptStore.getState().entries[APP].following).toBe(false);
      expect(useTranscriptStore.getState().entries[APP].sendFollowRequest).toBe(request);
      await submitSerialized(bridge, APP, serialized({ mode: 'memory' }), 'send', null);
      await submitSerialized(bridge, APP, serialized({ mode: 'bash' }), 'send', null);
      expect(useTranscriptStore.getState().entries[APP].following).toBe(false);
      expect(useTranscriptStore.getState().entries[APP].sendFollowRequest).toBe(request);
      await submitSerialized(bridge, APP, serialized({}), 'send', null);
      expect(useTranscriptStore.getState().entries[APP].following).toBe(true);
      expect(useTranscriptStore.getState().entries[APP].sendFollowRequest).toBe(request + 1);
      await submitSerialized(bridge, APP, serialized({}), 'steer', null);
      expect(useTranscriptStore.getState().entries[APP].sendFollowRequest).toBe(request + 2);
    } finally { store.drop(APP); }
  });

  it('the one-writer rule: a draft holding the consent sentence is sent reading no grant, and kept in history as typed', async () => {
    const { bridge, calls } = client();
    const s = serializeDraft(docOf([paragraph(textNode('Go on.')), paragraph(textNode(TYPED_CONSENT))]), { sessionId: 'sid-1', cwd: '/repo' });
    expect(await submitSerialized(bridge, APP, s, 'send', null)).toBe(true);
    const [[name, input], [, history]] = calls as [[string, { content: string }], [string, { display: string }]];
    expect(name).toBe('session.send');
    expectNoGrantSent(input.content);
    expect(history.display).toBe(`Go on.\n${TYPED_CONSENT}`);
  });

  it('runs a shell command through the engine and saves a memory note, each into history as typed', async () => {
    const { bridge, calls } = client();
    await submitSerialized(bridge, APP, serialized({ mode: 'bash', text: 'ls -la', content: 'ls -la', display: '!ls -la' }), 'send', null);
    await submitSerialized(bridge, APP, serialized({ mode: 'memory', text: 'note', content: 'note', display: '#note' }), 'send', { kind: 'path', path: '/repo/docs/CLAUDE.md' });
    expect(calls).toEqual([
      ['session.bash', { appSessionId: APP, command: 'ls -la' }],
      ['session.history.append', { appSessionId: APP, display: '!ls -la', pastedContents: {} }],
      ['session.memoryAppend', { appSessionId: APP, text: 'note', target: { kind: 'path', path: '/repo/docs/CLAUDE.md' } }],
      ['session.history.append', { appSessionId: APP, display: '#note', pastedContents: {} }],
    ]);
    expect(toasts()).toEqual(['Saved to /repo/CLAUDE.md']);
  });

  it('refuses an oversized message before writing and reports left-out pasted segments', async () => {
    const { bridge, calls } = client();
    expect(await submitSerialized(bridge, APP, serialized({ content: 'x'.repeat(1024 * 1024 + 1) }), 'send', null)).toBe(false);
    expect(calls).toEqual([]);
    expect(toasts()[0]).toMatch(/^Message too large/);
    await submitSerialized(bridge, APP, serialized({ omitted: 1 }), 'send', null);
    await submitSerialized(bridge, APP, serialized({ omitted: 2 }), 'send', null);
    expect(toasts().slice(1)).toEqual(['1 pasted segment was unavailable and was left out', '2 pasted segments were unavailable and were left out']);
  });
});

// Board 525: another machine's terminal session has no record, and a send it refused is said all the same, never
// nothing; one refused at the member's grade there offers no Retry.
// Ticket 627: a session on another machine over RL2 keeps its own prompt history, a terminal's (lane A) as lane B's
describe('the prompt history of a session on another machine', () => {
  it('appends nothing for a session over RL2, in either lane', () => {
    const { bridge, calls } = client();
    for (const lane of ['B', 'A'] as const) {
      const elsewhere = addressOf(OTHER_MACHINE, `app-${lane}` as AppSessionId);
      overRl2(elsewhere, {}, lane);
      appendHistory(bridge, elsewhere, serialized({}));
    }
    expect(calls).toEqual([]);
    leaveRl2();
  });
});

describe('a session on another machine with no record', () => {
  const REMOTE = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
  const port = (result: object) => ({ send: vi.fn(async () => result) }) as unknown as SessionControls;
  const actions = () => useNotices.getState().notices.map((n) => n.actions.map((a) => a.label));
  beforeEach(() => {
    resetReader();
    useSessions.setState({ records: new Map(), listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, 'eng-r', { lane: 'A', owners: ['member-ana'], mine: false }), appId: REMOTE }]]), member: 'member-me' });
  });

  it('says a refused send, with Retry, and without it once the member’s grade there refused it', async () => {
    const { bridge } = client();
    const retry = () => {};
    expect(await submitHumanSerialized(port({ disposition: 'refused', started: false, reason: 'mini isn’t reachable' }), bridge, REMOTE, serialized({}), retry)).toBe(false);
    expect(toasts()).toEqual(['mini isn’t reachable']);
    expect(actions()[0]).toHaveLength(1);
    useNotices.setState({ notices: [] });
    learnReaderGrade(REMOTE, 'view');
    await submitHumanSerialized(port({ disposition: 'refused', started: false, reason: 'Not sent: no' }), bridge, REMOTE, serialized({}), retry);
    expect(toasts()).toEqual(['Not sent: no']);
    expect(actions()[0]).toEqual([]);
  });
});

// RW6: a late Send again takes the box only where it holds the whole message, else it would go without its file
it('a box that lost the message’s file holds its words, not the message', () => {
  const sent = emptyDoc([{ id: 'a1' } as Attachment]);
  expect([sameWords(sent, emptyDoc()), sameMessage(sent, emptyDoc()), sameMessage(sent, emptyDoc([{ id: 'a1' } as Attachment]))]).toEqual([true, false, true]);
});
