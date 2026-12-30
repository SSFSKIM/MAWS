// RW9 F6: a New chat's start on another machine in this window (./start-chat.ts), over main's part of it as this file
// plays it: what leaves at the press and in which order, that all which was opened goes along once the chat is there, and
// where the person's words are after each way it can end.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { CommandName } from '@shared/ipc/schema';
import type { Draft } from '@shared/ipc/schema/session';
import type { ChatStart, ChatStartInput } from '@shared/ipc/schema/intent';
import { FOLDER_STARTS_CAPABILITY } from '@shared/ipc/remote-unavailable';
import { tabId } from '@shared/ipc/schema/layout';
import { addressOf } from '@shared/machine/address';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { attachmentsOf, docOf, paragraph, textNode, type Attachment, type ComposerDoc } from '../composer/editor/doc';
import { draftOf, registerLiveDraft, resetRemoteDrafts } from '../composer/editor/drafts';
import { forgetSubmissions, STORED_LOOK_MS } from '../composer/editor/controller';
import { folderStandingOf, forgetFolders } from '../ipc/place';
import { openChosenFolder } from './chosen-folder';
import { loadRemoteDraft, unsavedRemoteDraft } from '../lane-b/remote-drafts';
import { applyRemoteSession, resetRemoteLaneBStore } from '../lane-b/remote-session';
import { isStarting, useComposerStore } from '../stores/composer';
import { applyIntent, followIntents, intentOf, resetIntents } from '../stores/intents';
import { useLayout } from '../stores/layout';
import { useHubAccess } from '../stores/hub-access';
import { heldTabs } from '../stores/spaces';
import { useNotices } from '../stores/notices';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { startOf } from '../stores/starts';
import { intent, putIntent, resetSetupStore } from '../test-support/setup-intents';
import { listingKey, useFiles } from '../tools/code/files/store';
import { treeOf, useTreeState } from '../tools/code/files/tree-state';
import { resetRemoteSpawn, SPAWN_WORDS, useRemoteSpawn, type SpawnTarget } from './remote-spawn';
import { resetSpawnedHere } from './spawned-here';
import { setChatReader } from './chat-member';
import { useSetup } from './store';
import { connectStarts, modeOfStart, resetStarts, SHOWN_FIRST_MS, startChat, UNSAVED_WORDS, useUnsent } from './start-chat';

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
/** The New chat's intent on this Mac's disk, as its patch answers. */
const store = async (draft: Draft | null) => (kept.push(draft), putIntent(intent({ appSessionId: TAB, elsewhere: target, draft })), { ok: true });
const press = (over: Partial<Parameters<typeof startChat>[0]> = {}) => startChat({ from: TAB, target, doc: doc('build it'), intent: { model: null, effort: null, location: null }, mode: 'default', keep: store, ...over }, fake.client);
const shows = (id: AppSessionId) => JSON.stringify(useLayout.getState().main).includes(tabId({ kind: 'session', appSessionId: id }));
const saved = () => (fake.invoked('session.drafts.set') as { draft: { doc: ComposerDoc } | null }[]).map(({ draft }) => JSON.stringify(draft?.doc.content));

beforeEach(() => {
  vi.useFakeTimers();
  kept.length = 0;
  resetSetupStore();
  forgetFolders();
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
  resetIntents(); // what still waits for a message's end is done
  await pass(20_000);
  offs.forEach((off) => off());
  useLayout.getState().dropSession(TAB);
  useLayout.getState().dropSession(CHAT);
  useSessions.setState({ records: new Map(), listedMachines: new Set() });
  useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
  vi.useRealTimers();
});

describe('the press', () => {
  const chosen: SpawnTarget = { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/site', key: null };
  function sendWhileOpening() {
    useRemoteSpawn.setState({ chosen: new Map([[TAB, chosen]]) });
    void openChosenFolder(TAB, {}, fake.client);
    void press({ target: chosen });
  }

  it('waits visibly for the first open and uses that answer for the same press', async () => {
    sendWhileOpening();
    await pass();
    expect(startOf(TAB)?.stands).toBe('going');
    expect(main.input).toBeNull();
    await reply('folder.open', { ...target.folder, status: 'open', name: 'site', repository: null, tools: true });
    expect(fake.invoked('folder.entry')).toEqual([{ binding: 'f1.x' }]);
    expect(main.input!.spawn.folder).toBe('w.w');
    expect(main.order).toEqual(['entry', 'start']);
  });

  it('still starts by path when the machine confirms this person may only start a chat', async () => {
    sendWhileOpening();
    await pass();
    expect(main.input).toBeNull();
    await reply('folder.open', { status: 'refused', reason: 'owners-only' });
    expect(main.input!.spawn.checkout).toBe(chosen.checkout);
    expect(main.input!.spawn.folder).toBeUndefined();
  });

  it.each(['slow', 'unreached', 'changed'])('keeps the words and a late answer starts nothing: %s', async (why) => {
    sendWhileOpening();
    if (why === 'unreached') void fake.fail('folder.open');
    if (why === 'changed') useRemoteSpawn.setState({ chosen: new Map([[TAB, { ...chosen, checkout: '/srv/other' }]]) });
    await pass(5_100);
    expect(startOf(TAB)).toMatchObject({ stands: 'not-started' });
    expect(isStarting(useComposerStore.getState(), TAB)).toBe(false);
    expect(JSON.stringify(kept)).toContain('build it');
    if (why !== 'unreached') await reply('folder.open', { ...target.folder, status: 'open', name: 'site', repository: null, tools: true });
    expect(main.input).toBeNull();
  });

  it('a folder that answers after sleep, before the timer wakes, starts nothing', async () => {
    sendWhileOpening();
    await pass();
    vi.setSystemTime(Date.now() + 6_000);
    await reply('folder.open', { ...target.folder, status: 'open', name: 'site', repository: null, tools: true });
    expect(main.input).toBeNull();
    expect(startOf(TAB)?.stands).toBe('not-started');
  });

  it('another window opening a replacement at the same path cannot answer the pending Send', async () => {
    sendWhileOpening();
    useRemoteSpawn.setState({ chosen: new Map([[TAB, { ...target, folder: { ...target.folder!, id: 'different', binding: 'f1.different' } }]]) });
    await pass();
    await reply('folder.open', { ...target.folder, status: 'open', name: 'site', repository: null, tools: true });
    expect(main.input).toBeNull();
    expect(startOf(TAB)?.stands).toBe('not-started');
  });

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

  it('in a mode nobody picked, refused by the machine’s own, goes once more in the stricter one; a picked one stays refused', async () => {
    const ceiling = { stands: 'not-started', why: { from: 'link', reason: 'ceiling' } } as const;
    putIntent(intent({ appSessionId: TAB, elsewhere: target, permissionMode: 'auto' }));
    void press({ mode: 'auto', own: 'default' });
    await pass();
    main.say(ceiling);
    await pass();
    expect(startOf(TAB)).toMatchObject(ceiling);
    void press({ mode: 'auto', own: 'auto' });
    await pass();
    expect(main.input!.spawn.permission_mode).toBe('auto');
    main.say(ceiling);
    expect(startOf(TAB), 'the box never opens between the two').toMatchObject({ stands: 'going' });
    await pass();
    expect(main.input!.spawn.permission_mode).toBe('default');
    main.say(ceiling); // even that one is too loose there: said, and not asked for ever
    await pass();
    expect(startOf(TAB)).toMatchObject(ceiling);
  });

  it('goes no second time by itself once its press was cut off, and never in a looser mode than the chat is in by then', async () => {
    const ceiling = { stands: 'not-started', why: { from: 'link', reason: 'ceiling' } } as const;
    void press({ mode: 'auto', own: 'auto' });
    await pass();
    main.say({ cut: true });
    main.say(ceiling);
    await pass();
    expect(startOf(TAB)).toMatchObject(ceiling);
    expect(fake.invoked('intent.startChat')).toHaveLength(1);
    expect(modeOfStart(startOf(TAB)!.message)).toBe('auto');
    void press({ mode: 'auto', own: 'auto', keep: async () => ({ ok: true }) });
    await pass();
    putIntent(intent({ appSessionId: TAB, elsewhere: target, permissionMode: 'plan' }));
    main.say(ceiling);
    await pass();
    expect(main.input!.spawn.permission_mode).toBe('plan');
    main.say({ stands: 'started', session: CHAT });
    await pass(20_000);
    expect(JSON.stringify(useNotices.getState()), 'it started in the mode they chose').not.toContain(SPAWN_WORDS.lowered('mini'));
  });

  it('goes no second time for another account, and leaves it nothing of the first one’s', async () => {
    const ceiling = { stands: 'not-started', why: { from: 'link', reason: 'ceiling' } } as const;
    try {
      void press({ mode: 'auto', own: 'auto' });
      await pass();
      setChatReader('other');
      main.say(ceiling);
      await pass();
      expect(fake.invoked('intent.startChat')).toHaveLength(1);
      expect(modeOfStart(main.start!.message)).toBeUndefined();
    } finally {
      setChatReader(undefined);
      localStorage.clear(); // whose chat it was
    }
  });

  it('names the folder by its real path, whatever link it was chosen through', async () => {
    void press({ target: { ...target, checkout: '/srv/link', folder: { ...target.folder!, path: '/srv/site' } } });
    await pass();
    expect(main.input!.spawn.checkout).toBe('/srv/site');
  });

  it('starts nothing where another window discarded the chat meanwhile', async () => {
    main.answers['folder.entry'] = () => (resetSetupStore(), { status: 'stands', word: 'w.w' });
    await press();
    expect([fake.invoked('intent.startChat'), startOf(TAB)]).toEqual([[], undefined]);
  });

  it('starts nothing where the words can’t be stored first', async () => {
    await press({ keep: async () => ({ ok: false }) });
    expect(startOf(TAB)).toMatchObject({ stands: 'not-started', why: { words: UNSAVED_WORDS } });
    expect([fake.invoked('intent.startChat'), isStarting(useComposerStore.getState(), TAB)]).toEqual([[], false]);
  });

  it('stores the files whole, whatever a New chat’s draft may weigh', async () => {
    const big = { ...pdf, bytes: 6 * 1024 * 1024 };
    void press({ doc: doc('read this', [big]) });
    await pass();
    expect(JSON.stringify(kept)).toContain('spec.pdf');
  });

  it('starts nothing where another folder is by now, and every tool of the chat hears which', async () => {
    main.answers['folder.entry'] = () => ({ status: 'refused', reason: 'replaced' });
    await press();
    expect(startOf(TAB)).toBeUndefined(); // the place's line says it, and closes Send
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

  it('sends the first message under the id it was written down with, and the New chat goes once the chat has it', async () => {
    await started();
    expect(fake.intents.intents.get(main.input!.message)).toMatchObject({ to: CHAT, text: 'build it' });
    expect(fake.invoked('session.send')).toEqual([expect.objectContaining({ content: 'build it' })]);
    expect(main.order).not.toContain('discard');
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

  it('has the message’s words stored with the chat before it lets go of the New chat, where nothing is heard of it', async () => {
    await started();
    await pass(400); // its line stands
    const { draft } = fake.intents.intents.get(main.input!.message)!;
    await reply('session.drafts.get', null);
    expect(fake.invoked('session.drafts.set')).toEqual([expect.objectContaining({ appSessionId: CHAT, draft: expect.objectContaining({ updatedAt: draft }) })]);
    expect(saved()[0]).toContain('build it');
    expect([main.start !== null, main.order.includes('discard')]).toEqual([true, false]);
    await reply('session.drafts.set', undefined);
    expect([main.start, main.order.includes('discard')]).toEqual([null, true]);
  });

  it('leaves alone what another device wrote to the chat before the message’s words were stored', async () => {
    await started();
    await pass(400);
    await reply('session.drafts.get', draftOf(doc('from another device'), 'theirs'));
    expect(fake.invoked('session.drafts.set')).toEqual([]);
    expect(main.start).not.toBeNull();
  });

  it('keeps the New chat closed until its tab is the chat’s', async () => {
    await started();
    expect([shows(TAB), isStarting(useComposerStore.getState(), TAB)]).toEqual([true, true]);
    await pass(300);
    expect([shows(TAB), isStarting(useComposerStore.getState(), TAB)]).toEqual([false, true]);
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
    await pass(STORED_LOOK_MS);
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

  it('takes what was changed meanwhile though the New chat’s tab is closed by now, and the files whole where nothing was', async () => {
    for (const changed of [true, false]) {
      void press({ doc: doc('read this', [pdf]) });
      await pass();
      hasRecord();
      main.say({ asking: true, cut: true });
      if (changed) await store(draftOf(doc('read this, but smaller'), 'later'));
      main.taken = false;
      main.say({ stands: 'started', session: CHAT, asking: false });
      await pass(10);
      await reply('session.drafts.get', null);
      const set = JSON.stringify(fake.invoked('session.drafts.set').at(-1));
      expect([set.includes('but smaller'), set.includes('spec.pdf')]).toEqual([changed, !changed]);
      await reply('session.drafts.set', undefined);
      await pass(STORED_LOOK_MS);
      expect(main.start).toBeNull();
      resetRemoteDrafts();
    }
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

  it('puts them there though the chat was written to since, by whomever', async () => {
    fake.intents.intents.set('other', { id: 'other' } as never);
    applyIntent({ id: 'other', kind: 'message', to: CHAT, pressedAt: Date.now(), stands: 'landed', draft: null, hidden: false, seen: true } as never);
    await load();
    await reply('session.drafts.get', null);
    await reply('session.drafts.get', null);
    expect(saved()[0]).toContain('build it');
  });

  it('puts them there again where only the words are, and not the files', async () => {
    putIntent(intent({ appSessionId: TAB, elsewhere: target, draft: draftOf(doc('build it', [pdf]), 'v1') }));
    await load();
    await reply('session.drafts.get', draftOf(doc('build it'), 'v2'));
    await reply('session.drafts.get', draftOf(doc('build it'), 'v2'));
    const { doc: there } = (fake.invoked('session.drafts.set') as { draft: { doc: ComposerDoc } }[]).at(-1)!.draft;
    expect([there.content, attachmentsOf(there).map(({ name }) => name)]).toEqual([doc('build it').content, ['spec.pdf']]); // each once
  });

  it('keeps the New chat while a file has no room in the chat’s stored draft, and lets it go once the person has sent it', async () => {
    const big = { ...pdf, bytes: 6 * 1024 * 1024, data: 'A'.repeat(8 * 1024 * 1024) };
    putIntent(intent({ appSessionId: TAB, elsewhere: target, draft: draftOf(doc('build it', [big]), 'v1', { whole: true }) }));
    await load();
    await reply('session.drafts.get', null);
    await reply('session.drafts.get', null);
    await reply('session.drafts.set', undefined);
    await pass(5_000);
    expect([main.start !== null, main.order.includes('discard')]).toEqual([true, false]);
    const here = unsavedRemoteDraft(CHAT)!.doc as ComposerDoc;
    expect(attachmentsOf(here)).toEqual([big]); // and the next box has it
  });

  it('takes the stored words, whatever this window’s own box of the New chat still shows', async () => {
    const off = registerLiveDraft(TAB, () => docOf([paragraph()]));
    await load();
    await reply('session.drafts.get', null);
    await reply('session.drafts.get', null);
    expect(saved()[0]).toContain('build it');
    off();
  });

  it('lets go of the New chat first, and asks again where that failed', async () => {
    let refuse = true;
    const { invoke } = fake.client;
    fake.client.invoke = ((name: CommandName, ...rest: [never]) => (refuse && name === 'session.intent.discard' ? Promise.resolve({ ok: false, error: { code: 'host_unavailable', message: 'away' } }) : invoke(name, ...rest))) as typeof invoke;
    await load();
    await reply('session.drafts.get', draftOf(doc('build it'), 'v2'));
    expect(main.start).not.toBeNull();
    refuse = false;
    await pass(3_000);
    expect(main.start).toBeNull();
  });

  it('holds on to them while the chat’s store can’t be read', async () => {
    useMachines.setState({ machines: new Map() });
    await load();
    void fake.fail('session.drafts.get', 'away', 'timeout');
    await pass(10_000);
    expect([shows(TAB), shows(CHAT), main.start !== null, main.order.includes('discard')]).toEqual([true, false, true, false]);
  });

  it('accepts a later proof of files missing from the first read of the same revision', async () => {
    putIntent(intent({ appSessionId: TAB, elsewhere: target, draft: draftOf(doc('read it', [pdf]), 'v1') }));
    fake.intents.add({ id: left.message, to: CHAT, stands: 'unknown', text: null, draft: 'v9' });
    await load();
    for (const files of [[], [pdf]]) {
      const read = loadRemoteDraft(fake.client, CHAT, () => null);
      await reply('session.drafts.get', draftOf(doc('read it', files), 'v9'));
      expect(await read).toBeNull();
      expect(main.order.includes('discard')).toBe(files.length > 0);
    }
  });

  it('waits for an unanswered setup snapshot before offering a recovered message for Send again', async () => {
    useSetup.setState({ loaded: false, intents: new Map() });
    fake.intents.add({ id: left.message, to: CHAT, stands: 'unknown', text: null, draft: 'v9' });
    hasRecord();
    main.say(left);
    const read = loadRemoteDraft(fake.client, CHAT, () => null);
    await reply('session.drafts.get', draftOf(doc('read it'), 'v9'));
    expect.soft(intentOf(left.message)?.text).toBeNull();
    useSetup.getState().applyIntents([intent({ appSessionId: TAB, elsewhere: target, draft: draftOf(doc('read it', [pdf]), 'v1') })]);
    await pass(SHOWN_FIRST_MS + 10);
    expect(await read).toBeNull();
    expect(intentOf(left.message)?.doc).toMatchObject({ from: 'box', doc: { attrs: { attachments: [pdf] } } });
  });

  it('uses the chat’s copy once the setup snapshot confirms there is no original', async () => {
    useSetup.setState({ loaded: false, intents: new Map() });
    fake.intents.add({ id: left.message, to: CHAT, stands: 'unknown', text: null, draft: 'v9' });
    hasRecord();
    main.say(left);
    const read = loadRemoteDraft(fake.client, CHAT, () => null);
    await reply('session.drafts.get', draftOf(doc('read it'), 'v9'));
    useSetup.getState().applyIntents([]);
    expect(await read).toBeNull();
    expect(intentOf(left.message)?.text).toBe('read it');
  });

  it('does not offer Send again with a short copy while the New chat is still recovering', async () => {
    useLayout.getState().goTo(CHAT); // the session's box opens first; a window showing New chat has first claim to recovery
    putIntent(intent({ appSessionId: TAB, elsewhere: target, draft: draftOf(doc('read it', [pdf]), 'v1') }));
    fake.intents.add({ id: left.message, to: CHAT, stands: 'unknown', text: null, draft: 'v9' });
    hasRecord();
    main.say(left);
    const read = loadRemoteDraft(fake.client, CHAT, () => null);
    await reply('session.drafts.get', draftOf(doc('read it'), 'v9'));
    expect(await read).toBeNull();
    expect(main.taken).toBe(false);
    expect(intentOf(left.message)?.text).toBeNull(); // no actionable copy, until the window that won the start restores it
    await pass(SHOWN_FIRST_MS + 10);
    expect(intentOf(left.message)?.doc).toMatchObject({ from: 'box', doc: { attrs: { attachments: [pdf] } } });
  });

  it.each(['box first', 'start first', 'kept on host', 'already uploaded'])('only lets go once the chat holds every first attachment (%s)', async (order) => {
    const big = { ...pdf, id: 'a2', name: 'big.pdf', bytes: 6 * 1024 * 1024, data: 'A'.repeat(8 * 1024 * 1024) };
    putIntent(intent({ appSessionId: TAB, elsewhere: target, draft: draftOf(doc('read both', [pdf, big]), 'v1', { whole: true }) }));
    fake.intents.add({ id: left.message, to: CHAT, stands: 'unknown', text: null, draft: 'v9', less: order === 'already uploaded' });
    const loadBox = async () => {
      const read = loadRemoteDraft(fake.client, CHAT, () => null);
      const short = doc('read both', [pdf]);
      if (order === 'kept on host') short.attrs = { ...short.attrs, withheldAttachments: [{ id: big.id, name: big.name }] };
      await reply('session.drafts.get', { doc: short, updatedAt: 'v9' });
      expect(await read).toBeNull();
    };
    if (order !== 'start first') await loadBox();
    await load();
    if (order === 'start first') await loadBox();
    await pass();
    const line = intentOf(left.message)!.doc as { doc: ComposerDoc };
    const held = order === 'kept on host' || order === 'already uploaded';
    expect.soft(main.order.includes('discard')).toBe(held);
    expect(attachmentsOf(line.doc).map(({ id }) => id)).toEqual(order === 'already uploaded' ? [] : ['a1', 'a2']);
    expect(fake.invoked('session.send')).toEqual([]);
    if (!held) {
      fake.intents.set(left.message, { stands: 'landed' });
      await pass();
      expect(main.order).toContain('discard');
    }
  });

  it('sends nothing again where the message had left: its line has the words back, and the New chat goes once it has landed', async () => {
    offs.forEach((off) => off());
    resetIntents();
    resetStarts();
    const gone = { id: left.message, press: 1, kind: 'message', to: CHAT, machine: 'mini', pressedAt: 1, stands: 'out', asking: true, hold: null, why: null, code: null, hidden: false, after: false, less: false, doubt: false, text: null, doc: null, draft: 'v9', messageUuid: null, queueId: null, waitable: false, until: null, back: false, seen: false, request: null, appearance: null, lane: 'B' };
    fake.intents.intents.set(gone.id, gone as never);
    main.start = left;
    hasRecord();
    offs = [followIntents(fake.client), connectStarts(fake.client)];
    await pass(SHOWN_FIRST_MS + 10);
    expect([shows(CHAT), useUnsent.getState().unsent.has(CHAT), fake.invoked('session.send')]).toEqual([true, false, []]);
    expect(intentOf(left.message)?.text).toBe('build it');
    expect([main.start !== null, main.order.includes('discard')]).toEqual([true, false]);
    applyIntent({ ...intentOf(left.message)!, stands: 'landed' });
    await pass();
    expect([main.start, main.order.includes('discard')]).toEqual([null, true]);
  });

  it.each(['unknown', 'grade'])('leaves the New chat the person’s where its machine says it has no such chat (%s)', async (why) => {
    useSessions.setState({ listedMachines: new Set([OTHER_MACHINE]) });
    offs.forEach((off) => off());
    resetStarts();
    main.start = left; // its record isn’t here yet, which says nothing
    offs = [followIntents(fake.client), connectStarts(fake.client)];
    await pass(5_000);
    expect(main.start).not.toBeNull();
    if (why === 'grade') {
      for (let i = 0; i < 3; i++) {
        void fake.fail('session.drafts.get', 'refused grade', 'internal', { refusal: 'grade' });
        await pass(2_100);
      }
    } else {
      void fake.fail('session.drafts.get', 'unknown app session: app-9');
      await pass();
    }
    expect([main.start, main.order.includes('discard'), useUnsent.getState().unsent.size]).toEqual([null, false, 0]);
    expect(isStarting(useComposerStore.getState(), TAB)).toBe(false);
    expect([shows(TAB), shows(CHAT), useRemoteSpawn.getState().chosen.get(TAB)]).toEqual([true, false, target]);
    expect(fake.invoked('browser.tabs.handOver')).toEqual([]);
  });

  it('a window other than the presser never ends a live start or misses the move while waiting on a draft', async () => {
    main.taken = true;
    hasRecord();
    main.say({ ...left, cut: false });
    await pass(5_000);
    expect(fake.invoked('session.drafts.get')).toEqual([]);
    expect(shows(CHAT)).toBe(true);
    expect(main.start).not.toBeNull();
  });

  it.each([true, false])('a second window moves on a recovered start only if the winner released the New chat (released: %s)', async (released) => {
    main.taken = true;
    main.say(left);
    await pass(5_000);
    expect(shows(TAB)).toBe(true);
    if (released) useSetup.getState().applyIntentChanged({ appSessionId: TAB, intent: null });
    main.gone();
    await pass();
    expect([shows(TAB), shows(CHAT)]).toEqual([!released, released]);
    expect(fake.invoked('intent.startOver')).toEqual([]);
  });

  it('another window can use a recovered session while the winner still holds the draft backup', async () => {
    main.taken = true;
    main.say(left);
    await pass(5_000);
    hasRecord();
    await pass();
    expect([shows(CHAT), shows(TAB)]).toEqual([true, false]);
    expect(main.start).not.toBeNull();
    expect(fake.invoked('session.intent.discard')).toEqual([]);
  });

  it('moves the standalone browser tab even if main no longer lists it under New chat', async () => {
    const browserTabId = 'b_aaaaaaaaaaaa';
    useLayout.getState().openTab({ kind: 'browser', appSessionId: TAB, browserTabId });
    main.taken = true;
    main.say({ ...left, cut: false });
    hasRecord();
    await pass();
    expect(heldTabs(useLayout.getState()).map(({ tab }) => tab)).toContainEqual(expect.objectContaining({ kind: 'browser', appSessionId: CHAT, browserTabId }));
  });

  it('treats a missing machine as gone only on a complete roster while signed in', async () => {
    const was = useHubAccess.getState();
    try {
      useHubAccess.setState({ standing: 'signed-out', member: null });
      useMachines.getState().applyRoster([]);
      await load();
      void fake.fail('session.drafts.get', 'not here', 'host_unavailable');
      await pass(2_100);
      expect(main.start).not.toBeNull();
      useHubAccess.setState({ standing: 'signed-in', member: 'owner' });
      useMachines.getState().applyRoster([], true);
      void fake.fail('session.drafts.get', 'not here', 'host_unavailable');
      await pass(2_100);
      expect(main.start).not.toBeNull();
      useMachines.getState().applyRoster([]);
      void fake.fail('session.drafts.get', 'not here', 'host_unavailable');
      await pass();
      expect([main.start, shows(TAB), main.order.includes('discard')]).toEqual([null, true, false]);
    } finally {
      useHubAccess.setState(was);
    }
  });

  it('unlocks the original draft and says why when the machine permanently removed access', async () => {
    await load();
    useNotices.setState({ notices: [] });
    void fake.fail('session.drafts.get', 'No access to this chat', 'internal', { refusal: 'removed' });
    await pass();
    expect(useNotices.getState().notices.at(-1)?.text).toContain('mini');
    expect([main.start, shows(TAB), useRemoteSpawn.getState().chosen.get(TAB)]).toEqual([null, true, target]);
    expect(main.order).not.toContain('discard');
  });

  it('waits out a grade refused while the new session is still being placed', async () => {
    useSessions.setState({ listedMachines: new Set([OTHER_MACHINE]) });
    main.say(left);
    await pass(5_000);
    void fake.fail('session.drafts.get', 'refused grade', 'internal', { refusal: 'grade' });
    await pass(2_100);
    expect(main.start).not.toBeNull();
    expect(shows(TAB)).toBe(true);
    await reply('session.drafts.get', null);
    expect(shows(CHAT)).toBe(true);
  });

  it('does not take three failed reads for a vanished chat', async () => {
    useSessions.setState({ listedMachines: new Set([OTHER_MACHINE]) });
    main.say(left);
    await pass(5_000);
    for (let i = 0; i < 3; i++) {
      void fake.fail('session.drafts.get', 'temporary read failure');
      await pass(2_100);
    }
    expect(main.start).not.toBeNull();
    expect(shows(TAB)).toBe(true);
    await reply('session.drafts.get', null);
    expect(shows(CHAT)).toBe(true);
  });

  it('puts them there once, though the last run ended before it could say so', async () => {
    await load();
    await reply('session.drafts.get', draftOf(doc('build it'), 'v2'));
    expect([saved(), main.start]).toEqual([[], null]);
    expect(main.order).toContain('discard');
  });
});
