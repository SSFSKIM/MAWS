import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { useTranscriptStore } from '../../stores/transcript';
import { useNotices } from '../../stores/notices';
import { docOf, paragraph, textNode } from './doc';
import { serializeDraft, type Serialized } from './serialize';
import { expectNoGrantSent, TYPED_CONSENT } from '../../../../../test/support/grant-readers';
import { appendHistory, submitMessage, submitSerialized } from './submit';
import { leaveRl2, overRl2 } from '../../test-support/code-disk'; // ticket 627
import { addressOf } from '@shared/machine/address'; // board 525
import { fakeClient } from '../../../../../test/support/fake-client'; // RW6
import { remoteRow } from '../../../../../test/support/builders'; // board 525
import { OTHER_MACHINE } from '../../../../../test/support/machine'; // board 525
import type { SessionControls } from '../../session/controls/types'; // board 525
import { resetReader } from '../../sessions/share/reader'; // board 525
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

describe('filing an accepted prompt', () => {
  it('a bridge that closed as a message was accepted cannot turn a history failure into a failed send', async () => {
    const { bridge } = client();
    vi.mocked(bridge.invoke).mockImplementation(() => { throw new Error('bridge closed'); });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(await submitSerialized(bridge, APP, serialized({}), 'send', null, { dispatch: async () => null })).toBe(true);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('appends nothing for a terminal or a prompt whose conversation is unknown', () => {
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

// Board 525: another machine's terminal session has no record, and a send it can't take is said all the same, never nothing.
describe('a session on another machine with no record', () => {
  const REMOTE = addressOf(OTHER_MACHINE, 'eng-r' as AppSessionId);
  const port = (result: object) => ({ send: vi.fn(async () => result) }) as unknown as SessionControls;
  const actions = () => useNotices.getState().notices.map((n) => n.actions.map((a) => a.label));
  beforeEach(() => {
    resetReader();
    useSessions.setState({ records: new Map(), listed: new Map([[REMOTE, { ...remoteRow(OTHER_MACHINE, 'eng-r', { lane: 'A', owners: ['member-ana'], mine: false }), appId: REMOTE }]]), member: 'member-me' });
  });

  it('does not send just the words of a restored draft with an upload that a terminal cannot take', async () => {
    const fake = fakeClient();
    const controls = port({ disposition: 'sent', started: false });
    const doc = docOf([paragraph(textNode('read'))], [{ id: 'f', kind: 'file', name: 'notes.txt', data: 'aGk=', mediaType: 'text/plain', bytes: 2, persisted: true }]);
    const s = serializeDraft(doc, { cwd: '/', sessionId: null });
    expect(await submitMessage(fake.client, { appSessionId: REMOTE, s, doc, cwd: '/', controls, conversation: null, draft: null, box: { back: vi.fn() } })).toBe(false);
    expect(controls.send).not.toHaveBeenCalled();
    expect(toasts()).toContainEqual(expect.stringMatching(/images.*PDFs/));
  });

  // RW6: refused before anything was handed to main, so the words stay in the box and no line is drawn
  it('says why its message can’t go, and leaves the words in the box', async () => {
    const { client, intents } = fakeClient();
    const back = vi.fn();
    const message = { appSessionId: REMOTE, s: serialized({}), doc: docOf([paragraph(textNode('hi'))]), cwd: '/', controls: port({ disposition: 'refused', started: false, reason: 'This Mac can’t act on it' }), conversation: null, draft: null, box: { back } };
    expect(await submitMessage(client, message)).toBe(false);
    expect(toasts()).toEqual(['This Mac can’t act on it']);
    expect(actions()).toEqual([[]]);
    expect([intents.intents.size, back.mock.calls.length]).toEqual([0, 0]);
  });
});
