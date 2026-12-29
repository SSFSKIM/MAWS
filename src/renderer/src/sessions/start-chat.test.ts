// RW9 F6: a New chat's start on another machine in this window (./start-chat.ts), over main's part of it as this file
// plays it: what leaves at the press and in which order, that all which was opened goes along once the chat is there, and
// where the person's words are after each way it can end.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { CommandName } from '@shared/ipc/schema';
import type { ChatStart, ChatStartInput } from '@shared/ipc/schema/intent';
import { FOLDER_STARTS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { tabId } from '@shared/ipc/schema/layout';
import { addressOf } from '@shared/machine/address';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { docOf, paragraph, textNode, type Attachment, type ComposerDoc } from '../composer/editor/doc';
import { draftOf, registerLiveDraft, resetRemoteDrafts } from '../composer/editor/drafts';
import { forgetSubmissions } from '../composer/editor/controller';
import { folderStandingOf } from '../ipc/place';
import { applyRemoteSession, resetRemoteLaneBStore } from '../lane-b/remote-session';
import { isStarting, useComposerStore } from '../stores/composer';
import { followIntents, resetIntents } from '../stores/intents';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { startOf } from '../stores/starts';
import { intent, putIntent, resetSetupStore } from '../test-support/setup-intents';
import { listingKey, useFiles } from '../tools/code/files/store';
import { treeOf, useTreeState } from '../tools/code/files/tree-state';
import { resetRemoteSpawn, useRemoteSpawn, type SpawnTarget } from './remote-spawn';
import { resetSpawnedHere } from './spawned-here';
import { connectStarts, resetStarts, SHOWN_FIRST_MS, startChat, useUnsent } from './start-chat';

const TAB = addressOf(TEST_MACHINE, 'new-1' as AppSessionId);
const CHAT = addressOf(OTHER_MACHINE, 'app-9' as AppSessionId);
const target: SpawnTarget = { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/site', key: null, label: 'site', folder: { path: '/srv/site', id: 'i', binding: 'f1.x' } };
const doc = (text: string, files: Attachment[] = []): ComposerDoc => docOf([paragraph(textNode(text))], files);
const pdf: Attachment = { id: 'a1', kind: 'document', name: 'spec.pdf', mediaType: 'application/pdf', bytes: 3, data: 'JVBE', persisted: true };

/** Main's part: the start it holds, and whose page may move its words. */
class Main {
  start: ChatStart | null = null;
  input: ChatStartInput | null = null;
  taken = false;
  fake!: FakeClient;
  readonly order: string[] = [];
  answers = {
    'folder.entry': () => (this.order.push('entry'), { status: 'stands', word: 'w.w' }) as unknown,
    'intent.starts': () => ({ starts: this.start === null ? [] : [this.start] }),
    'intent.startChat': (input: ChatStartInput) => {
      this.order.push('start');
      if (this.start !== null && this.start.stands === 'going') return { joined: true };
      this.input = input;
      const { spawn: _spawn, ...asked } = input;
      void _spawn;
      this.say({ ...asked, stands: 'going', asking: false, cut: false, session: null, why: null });
      return { joined: false };
    },
    'intent.startTake': () => {
      const won = !this.taken && this.start?.stands === 'started';
      this.taken = true;
      return { won, sends: won && !this.start!.cut };
    },
    'intent.startOver': () => this.gone(),
    'session.intent.discard': () => (this.order.push('discard'), { leftover: null }),
    'browser.tabs.handOver': () => undefined,
    'layout.get': () => ({ value: null }),
    'layout.set': () => undefined,
  };
  say(change: Partial<ChatStart>): void {
    this.start = { ...this.start!, ...change };
    this.fake.event('intent.startChanged', { start: this.start });
  }
  gone(): void {
    this.start = null;
    this.fake.event('intent.startGone', { tab: TAB });
  }
}

let main: Main;
let fake: FakeClient;
let offs: (() => void)[];
const pass = (ms = 1) => vi.advanceTimersByTimeAsync(ms);
const reply = async (name: CommandName, value: unknown) => {
  void fake.reply(name, value);
  await pass();
};
const hasRecord = () => useSessions.setState((s) => ({ records: new Map(s.records).set(CHAT, { appId: CHAT, engineSessionId: 'e-1', directory: '/srv/site', worktree: null, archived: false, holder: { kind: 'self' } } as unknown as SessionRecord), listedMachines: new Set(s.listedMachines).add(OTHER_MACHINE) }));
const kept: unknown[] = [];
const press = (over: Partial<Parameters<typeof startChat>[0]> = {}) => startChat({ from: TAB, target, doc: doc('build it'), intent: { model: null, effort: null, location: null }, mode: 'default', keep: async (draft) => kept.push(draft), ...over }, fake.client);
const shows = (id: AppSessionId) => JSON.stringify(useLayout.getState().main).includes(tabId({ kind: 'session', appSessionId: id }));
const saved = () => (fake.invoked('session.drafts.set') as { draft: { doc: ComposerDoc } | null }[]).map(({ draft }) => JSON.stringify(draft?.doc.content));

beforeEach(() => {
  vi.useFakeTimers();
  kept.length = 0;
  resetSetupStore();
  resetIntents();
  resetStarts();
  resetRemoteSpawn();
  resetRemoteDrafts();
  resetSpawnedHere();
  forgetSubmissions();
  main = new Main();
  fake = main.fake = fakeClient(Object.fromEntries((Object.keys(main.answers) as (keyof Main['answers'])[]).map((name) => [name, (input: never) => main.answers[name](input)])));
  useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00.000Z', generation: 1, carrier: 'relay', capabilities: [FOLDER_STARTS_CAPABILITY] }] as never);
  putIntent(intent({ appSessionId: TAB, elsewhere: target, draft: draftOf(doc('build it'), 'v1') }));
  useRemoteSpawn.setState({ chosen: new Map([[TAB, target]]) });
  useLayout.getState().openTab({ kind: 'session', appSessionId: TAB });
  offs = [followIntents(fake.client), connectStarts(fake.client)];
});
afterEach(async () => {
  await pass(20_000);
  offs.forEach((off) => off());
  useLayout.getState().dropSession(TAB);
  useLayout.getState().dropSession(CHAT);
  useSessions.setState({ records: new Map(), listedMachines: new Set() });
  useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
  vi.useRealTimers();
});

describe('the press', () => {
  it('says so in its own step, holds the box, and starts in the folder its machine gave a word for, the message left out', async () => {
    void press();
    expect(startOf(TAB)).toMatchObject({ stands: 'going', name: 'mini' });
    expect(isStarting(useComposerStore.getState(), TAB)).toBe(true);
    await pass();
    expect(fake.machines('folder.entry')).toEqual([OTHER_MACHINE]);
    expect(main.input!.spawn).toEqual({ checkout: '/srv/site', permission_mode: 'default', folder: 'w.w', until: 'ready' });
    expect(JSON.stringify(main.input)).not.toContain('build it');
    expect(kept).toHaveLength(1); // the words are stored first
    expect(fake.invoked('folder.open')).toEqual([]);
  });

  it('starts nothing where another folder is by now, and every tool of the chat hears which', async () => {
    main.answers['folder.entry'] = () => ({ status: 'refused', reason: 'replaced' });
    await press();
    expect(startOf(TAB)).toMatchObject({ stands: 'not-started', why: { from: 'folder', reason: 'replaced' } });
    expect(folderStandingOf(TAB)).toEqual({ at: 'refused', reason: 'replaced' });
    expect([fake.invoked('intent.startChat'), isStarting(useComposerStore.getState(), TAB), shows(TAB)]).toEqual([[], false, true]);
  });

  it('joins the start another window made of the chat, whose words are that one’s', async () => {
    main.start = { tab: TAB, machine: OTHER_MACHINE, name: 'mini', message: 'theirs', pressedAt: 1, stands: 'going', asking: false, cut: false, session: null, why: null };
    await press();
    await pass();
    expect(startOf(TAB)?.message).toBe('theirs');
  });

  it('is let go when the chat is set elsewhere, once nothing runs or its machine is away for long', async () => {
    void press();
    await pass();
    const elsewhere = () => useRemoteSpawn.setState({ chosen: new Map([[TAB, { ...target, checkout: '/srv/other' }]]) });
    elsewhere();
    expect(startOf(TAB)).toBeDefined();
    useRemoteSpawn.setState({ chosen: new Map([[TAB, target]]) });
    main.say({ asking: true, cut: true });
    expect(isStarting(useComposerStore.getState(), TAB)).toBe(false); // the box is the person's again
    elsewhere();
    await pass();
    expect([startOf(TAB), main.start]).toEqual([undefined, null]);
  });
});

describe('the chat is there', () => {
  const started = async (over: Partial<ChatStart> = {}) => {
    void press();
    await pass();
    hasRecord();
    main.say({ stands: 'started', session: CHAT, ...over });
    await pass();
  };

  it('sends the first message under the id it was written down with, and the New chat goes once main has let the start go', async () => {
    await started();
    expect(fake.intents.intents.get(main.input!.message)).toMatchObject({ to: CHAT, text: 'build it' });
    expect(fake.invoked('session.send')).toEqual([expect.objectContaining({ content: 'build it' })]);
    main.gone(); // in the write that has the message
    await reply('session.send', { messageUuid: 'u' });
    await pass(400);
    expect([shows(CHAT), shows(TAB)]).toEqual([true, false]);
    expect(fake.invoked('session.send')).toHaveLength(1);
    expect(fake.invoked('session.intent.discard')).toEqual([{ appSessionId: TAB }]);
    expect(useUnsent.getState().unsent.size).toBe(0);
  });

  it('keeps the words in the New chat until they have their line', async () => {
    await started();
    expect(shows(TAB)).toBe(true);
    await pass(300);
    expect([shows(TAB), shows(CHAT)]).toEqual([false, true]);
    expect(main.order).not.toContain('discard'); // it may not have gone yet
  });

  it('takes the tree and what it had listed along', async () => {
    const listing = { status: 'ok' as const, value: { root: '/srv/site', path: '/srv/site', entries: [], truncated: false } };
    useFiles.setState({ listings: new Map([[listingKey(TAB, '/srv/site'), listing]]) });
    await useTreeState.getState().load();
    useTreeState.getState().toggle(TAB, '/srv/site');
    await started({ cut: true });
    await pass(SHOWN_FIRST_MS);
    expect(useFiles.getState().listing(CHAT, '/srv/site')).toBe(listing);
    expect([...treeOf(useTreeState.getState(), CHAT).expanded]).toEqual(['/srv/site']);
  });

  it('whose sending was cut off has the words and the files in its box, says so, and sends nothing', async () => {
    void press({ doc: doc('read this', [pdf]) });
    await pass();
    hasRecord();
    main.say({ asking: true, cut: true });
    main.say({ stands: 'started', session: CHAT, asking: false });
    await pass(SHOWN_FIRST_MS + 10);
    expect(shows(CHAT)).toBe(true);
    expect(useUnsent.getState().unsent.get(CHAT)).toMatchObject({ machine: 'mini', why: null });
    expect(main.start, 'until the chat’s store has them').not.toBeNull();
    await reply('session.drafts.get', null);
    expect(saved()[0]).toContain('read this');
    expect(JSON.stringify(fake.invoked('session.drafts.set'))).toContain('spec.pdf');
    expect(main.order).not.toContain('discard');
    await reply('session.drafts.set', undefined);
    expect(main.start).toBeNull();
    expect(main.order).toContain('discard');
    expect(fake.invoked('session.send')).toEqual([]);
  });

  it('takes what was changed meanwhile, never what was pressed', async () => {
    void press();
    await pass();
    hasRecord();
    main.say({ asking: true, cut: true });
    const off = registerLiveDraft(TAB, () => doc('build it, but smaller'));
    main.say({ stands: 'started', session: CHAT, asking: false });
    await pass(10);
    await reply('session.drafts.get', null);
    expect(saved()[0]).toContain('but smaller');
    off();
  });

  it('refused before it went has its words in the box, with why', async () => {
    void press();
    await pass();
    hasRecord();
    applyRemoteSession({ address: CHAT, link: {}, stream: 'live', controls: { send: { available: false, reason: 'its owner closed it' } } } as never);
    main.say({ stands: 'started', session: CHAT });
    await pass(11_000);
    await reply('session.drafts.get', null);
    expect(saved()[0]).toContain('build it');
    expect(fake.invoked('session.send')).toEqual([]);
    expect(useUnsent.getState().unsent.get(CHAT)).toMatchObject({ why: 'its owner closed it' });
    resetRemoteLaneBStore();
  });
});

describe('after a quit', () => {
  const left = { tab: TAB, machine: OTHER_MACHINE, name: 'mini', message: '11111111-1111-4111-8111-111111111111', pressedAt: 1, stands: 'started' as const, asking: false, cut: true, session: CHAT, why: null };
  const load = async () => {
    offs.forEach((off) => off());
    resetStarts();
    main.start = left;
    hasRecord();
    offs = [followIntents(fake.client), connectStarts(fake.client)];
    await pass(SHOWN_FIRST_MS + 10);
  };

  it('the stored words are in the chat’s box, unsent', async () => {
    await load();
    await reply('session.drafts.get', null); // whether an earlier run put them there
    expect(shows(CHAT)).toBe(true);
    await reply('session.drafts.get', null);
    expect(saved()[0]).toContain('build it');
    expect([fake.invoked('session.send'), useUnsent.getState().unsent.has(CHAT)]).toEqual([[], true]);
  });

  it('puts them there once, though the last run ended before it could say so', async () => {
    await load();
    await reply('session.drafts.get', draftOf(doc('build it'), 'v2'));
    expect([saved(), main.start]).toEqual([[], null]);
    expect(main.order).toContain('discard');
  });
});
