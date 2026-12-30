// "+ Session" on another machine (P5 O7 M4, "The machine menu" A5, "`session.spawn`"; the M4b report's order): the
// machine chosen per New chat tab (P5 O7 M9: which machines the menu offers is remote-setup.test.ts's), and the spawn itself: its fields, the tab
// moving to the new session's address, the local intent discarded, refusals in words, and with attachments no brief,
// the composer's document handed to the new session's composer, which uploads and sends once.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { tabId } from '@shared/ipc/schema/layout';
import { addressOf, bareOf } from '@shared/machine/address';
import type { OrgKey } from '@shared/machine/org-key';
import { HOME_CHECKOUT, type Draft } from '@shared/ipc/schema/session';
import { fakeClient } from '../../../../test/support/fake-client';
import { expectNoGrantSent, TYPED_CONSENT } from '../../../../test/support/grant-readers';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { attachmentsOf, docOf, paragraph, textNode, type Attachment } from '../composer/editor/doc';
import { serializeDraft } from '../composer/editor/serialize';
import { rememberingRemoteDrafts, resetRemoteDrafts } from '../composer/editor/drafts';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { browser, resetBrowser } from '../tools/browser/store';
import { browserTab } from '../test-support/browser';
import { resetSpawnedHere, useSpawnedHere } from './spawned-here';
import { firstSendPending, queueFirstSend, resetRemoteSpawn, sendFirstOnce, spawnOnMachine, lowered, SPAWN_WORDS, stricterMode, restoreHeldAttempts, spawnTargetOf, spawnUnconfirmed, takeFirstSend, useRemoteSpawn, type SpawnTarget } from './remote-spawn';
import { setChatReader } from './chat-member';

const LOCAL_TAB = addressOf(TEST_MACHINE, 'new-1' as AppSessionId);
const KEY = 'repo:github.com/acme/app' as OrgKey;
const target: SpawnTarget = { machine: OTHER_MACHINE, name: 'mini', checkout: '/srv/app', key: KEY };

beforeEach(() => {
  resetRemoteSpawn();
  resetRemoteDrafts();
  resetSpawnedHere();
});
afterEach(() => useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() }));

describe('the machine chosen for a New chat tab', () => {
  it('stands, once a place is chosen on the machine itself, whatever the local project', () => {
    const there: SpawnTarget = { machine: OTHER_MACHINE, name: 'mini', checkout: '/Users/mini/notes', key: null, label: 'notes' };
    useRemoteSpawn.getState().choose(LOCAL_TAB, there);
    expect([spawnTargetOf(LOCAL_TAB, null), spawnTargetOf(LOCAL_TAB, KEY), spawnTargetOf(LOCAL_TAB, 'repo:another')]).toEqual([there, there, there]);
  });

  it('is this Mac until another is chosen, and only for the project it was chosen with', () => {
    expect(spawnTargetOf(LOCAL_TAB, KEY)).toBeNull();
    useRemoteSpawn.getState().choose(LOCAL_TAB, target);
    expect(spawnTargetOf(LOCAL_TAB, KEY)).toEqual(target);
    expect(spawnTargetOf(LOCAL_TAB, 'repo:another')).toBeNull(); // the project changed: this Mac again
    useRemoteSpawn.getState().choose(LOCAL_TAB, null);
    expect(spawnTargetOf(LOCAL_TAB, KEY)).toBeNull();
  });
});

describe('a spawn on another machine', () => {
  const NEW = addressOf(OTHER_MACHINE, 'spawned-1' as AppSessionId);
  const ok = { status: 'ok', appSessionId: NEW }; // as the client lifts it
  const opened = () => useLayout.setState({ main: { ...useLayout.getState().main } }); // the layout as the app holds it
  const tabOpen = (id: AppSessionId) => JSON.stringify(useLayout.getState().main).includes(tabId({ kind: 'session', appSessionId: id }));
  beforeEach(() => {
    useLayout.getState().openTab({ kind: 'session', appSessionId: LOCAL_TAB });
    opened();
  });
  afterEach(() => [NEW, LOCAL_TAB].forEach((id) => useLayout.getState().dropSession(id)));

  const spawnOf = (doc = docOf([paragraph(textNode('fix the build'))]), over: Partial<Parameters<typeof spawnOnMachine>[0]> = {}) => {
    const fake = fakeClient({ 'session.spawn': ok, 'session.intent.discard': { leftover: null } });
    const s = serializeDraft(doc, { sessionId: null, cwd: '' });
    const run = spawnOnMachine({ from: LOCAL_TAB, target, s, doc, intent: { model: 'opus', effort: 'high', location: { kind: 'directory', path: '/work/app' } }, mode: 'acceptEdits', ...over }, fake.client);
    return { fake, run };
  };

  it('sends the text as the brief with the composer’s mode and model, to the machine, then moves the tab there and drops the local intent', async () => {
    const { fake, run } = spawnOf();
    await expect(run).resolves.toEqual({ started: true });
    expect(fake.invoked('session.spawn')).toEqual([{ checkout: '/srv/app', permission_mode: 'acceptEdits', model: 'opus', effort: 'high', brief: 'fix the build' }]);
    expect(fake.machines('session.spawn')).toEqual([OTHER_MACHINE]);
    expect(tabOpen(NEW)).toBe(true);
    expect(tabOpen(LOCAL_TAB)).toBe(false);
    expect(fake.invoked('session.intent.discard')).toEqual([{ appSessionId: LOCAL_TAB }]);
    expect(takeFirstSend(NEW)).toBe(false); // the brief was the first message
    expect(useSpawnedHere.getState().leading.has(NEW), 'P5 O7 M8: it leads its sidebar group until its first turn ends').toBe(true);
  });

  it('the one-writer rule: a draft holding the consent sentence goes out as the brief reading no grant', async () => {
    const { fake, run } = spawnOf(docOf([paragraph(textNode('fix the build')), paragraph(textNode(TYPED_CONSENT))]));
    await expect(run).resolves.toEqual({ started: true });
    expectNoGrantSent((fake.invoked('session.spawn')[0] as { brief: string }).brief);
  });

  // 2026-11-06 (the machine first): a place chosen on the machine (no local project's key) is its own: a project there, or
  // its home (`~`), with no Worktree box of the local project's; none chosen yet, Send asks for one and spawns nothing
  it('spawns in a place chosen there: its home as `~` with the local Worktree box left out, and nothing with no place yet', async () => {
    const worktree = { model: null, effort: null, location: { kind: 'newWorktree' as const, repoRoot: '/work/app', name: 'app-1a2b', branch: { kind: 'new' as const, name: 'worktree-app-1a2b', base: 'HEAD' } } };
    const home: SpawnTarget = { machine: OTHER_MACHINE, name: 'mini', checkout: HOME_CHECKOUT, key: null, label: 'No project' };
    const { fake, run } = spawnOf(undefined, { target: home, intent: worktree });
    await expect(run).resolves.toEqual({ started: true });
    expect(fake.invoked('session.spawn')).toEqual([{ checkout: HOME_CHECKOUT, permission_mode: 'acceptEdits', brief: 'fix the build' }]);
    const none = spawnOf(undefined, { target: { ...home, checkout: null } });
    await expect(none.run).resolves.toEqual({ started: false, words: SPAWN_WORDS.noPlace('mini'), again: null });
    expect(none.fake.invoked('session.spawn')).toEqual([]);
  });

  it('a mode nobody picked, refused by the machine’s own, is asked once more in the stricter one, and that is said; a picked one is refused', async () => {
    const start = async (own: string) => {
      const fake = fakeClient({ 'session.intent.discard': { leftover: null } });
      const doc = docOf([paragraph(textNode('fix the build'))]);
      const run = spawnOnMachine({ from: LOCAL_TAB, target, s: serializeDraft(doc, { sessionId: null, cwd: '' }), doc, intent: { model: null, effort: null, location: null }, mode: 'auto', own }, fake.client);
      await fake.fail('session.spawn', 'refused', 'internal', { refusal: 'ceiling' });
      return { fake, run };
    };
    const picked = await start('default');
    await expect(picked.run).resolves.toEqual({ started: false, words: SPAWN_WORDS.ceiling('mini'), again: 'retry', ceiling: 'auto' });
    expect(picked.fake.invoked('session.spawn')).toHaveLength(1);
    const mine = await start('auto');
    await mine.fake.reply('session.spawn', ok);
    await expect(mine.run).resolves.toEqual({ started: true, note: SPAWN_WORDS.lowered('mini') });
    expect((mine.fake.invoked('session.spawn') as { permission_mode: string }[]).map((input) => input.permission_mode)).toEqual(['auto', 'default']);
  });

  it('is asked no second time once another account reads here', async () => {
    try {
      const doc = docOf([paragraph(textNode('fix the build'))]);
      const fake = fakeClient({ 'session.intent.discard': { leftover: null } });
      const run = spawnOnMachine({ from: LOCAL_TAB, target, s: serializeDraft(doc, { sessionId: null, cwd: '' }), doc, intent: { model: null, effort: null, location: null }, mode: 'auto', own: 'auto' }, fake.client);
      setChatReader('other');
      await fake.fail('session.spawn', 'refused', 'internal', { refusal: 'ceiling' });
      await expect(run).resolves.toEqual({ started: false, words: SPAWN_WORDS.cancelled, again: null });
      expect(fake.invoked('session.spawn')).toHaveLength(1);
    } finally {
      setChatReader(undefined);
      localStorage.clear(); // whose chat it was
    }
  });

  it('a check on a start its machine took tells of that one: refused, nothing else is started by itself', async () => {
    const doc = docOf([paragraph(textNode('fix the build'))]);
    const fake = fakeClient({ 'session.intent.discard': { leftover: null } });
    const send = () => spawnOnMachine({ from: LOCAL_TAB, target, s: serializeDraft(doc, { sessionId: null, cwd: '' }), doc, intent: { model: null, effort: null, location: null }, mode: 'auto', own: 'auto' }, fake.client);
    const first = send();
    await fake.fail('session.spawn', 'late', 'timeout');
    await expect(first).resolves.toMatchObject({ again: 'check' });
    const check = send();
    await fake.fail('session.spawn', 'refused', 'internal', { refusal: 'ceiling' });
    await expect(check).resolves.toMatchObject({ started: false, ceiling: 'auto', checked: true });
    expect(fake.invoked('session.spawn')).toHaveLength(2);
  });

  it('offers a stricter mode than the one refused, and none where the chat is in one by now', () => {
    expect([stricterMode('auto', 'auto'), stricterMode('default', 'default'), stricterMode('default', 'auto'), stricterMode('auto', 'plan'), stricterMode('plan', 'plan'), stricterMode('newer-mode', 'newer-mode')]).toEqual(['default', 'plan', 'plan', null, null, 'default']);
    expect([lowered('default', 'auto'), lowered('default', 'plan'), lowered(undefined, 'auto')]).toEqual(['default', 'plan', 'auto']);
  });

  it('names the worktree a Worktree box asked for', async () => {
    const { fake, run } = spawnOf(undefined, { intent: { model: null, effort: null, location: { kind: 'newWorktree', repoRoot: '/work/app', name: 'app-1a2b', branch: { kind: 'new', name: 'worktree-app-1a2b', base: 'HEAD' } } } });
    await run;
    expect(fake.invoked('session.spawn')).toEqual([{ checkout: '/srv/app', permission_mode: 'acceptEdits', worktree: 'app-1a2b', brief: 'fix the build' }]);
  });

  it('takes the chat’s whole space along, its chat where it stands, and brings nothing forward', async () => {
    const other = addressOf(TEST_MACHINE, 'other-1' as AppSessionId);
    const layout = () => useLayout.getState();
    layout().placeTab(LOCAL_TAB, { id: 't1', kind: 'tool', toolId: 'terminal', pinned: false }, { place: 'main' }, true);
    layout().moveTo(tabId({ kind: 'session', appSessionId: LOCAL_TAB }), { place: 'side' });
    layout().openSession(other);
    await expect(spawnOf().run).resolves.toEqual({ started: true });
    expect([layout().shown, layout().recent]).toEqual([other, [other, NEW]]);
    expect(layout().panelTabsOf(NEW).map((tab) => tab.id)).toEqual([tabId({ kind: 'session', appSessionId: NEW })]);
    expect(layout().spaces.get(NEW)?.main.panes[0].tabs.map((tab) => tab.id)).toEqual(['t1']);
    layout().dropSession(other);
  });

  // RW9 F5: its browser tabs are the session's before its browser there asks for them
  it('gives the chat’s browser tabs to the session, and a page shown as its own tab names it', async () => {
    const page = { kind: 'browser' as const, browserTabId: 'b_0123456789ab' };
    browser.setState({ sessions: new Map([[LOCAL_TAB, { tabs: [browserTab(page.browserTabId, LOCAL_TAB)], selected: page.browserTabId }]]) });
    useLayout.getState().openTab({ ...page, appSessionId: LOCAL_TAB });
    const { fake, run } = spawnOf();
    await expect(run).resolves.toEqual({ started: true });
    expect(fake.invoked('browser.tabs.handOver')).toEqual([{ chat: bareOf(LOCAL_TAB), appSessionId: NEW }]);
    expect(JSON.stringify(useLayout.getState().main)).toContain(tabId({ ...page, appSessionId: NEW }));
    resetBrowser();
  });

  it('with attachments sends no brief, moves the tab, and hands the whole document to the new session’s composer to upload and send once', async () => {
    const pdf: Attachment = { id: 'a1', kind: 'document', name: 'spec.pdf', mediaType: 'application/pdf', bytes: 3, data: 'JVBE', persisted: true };
    const doc = docOf([paragraph(textNode('read this'))], [pdf]);
    const { fake, run } = spawnOf(doc);
    await expect(run).resolves.toEqual({ started: true });
    expect(fake.invoked('session.spawn')).toEqual([{ checkout: '/srv/app', permission_mode: 'acceptEdits', model: 'opus', effort: 'high' }]);
    expect(tabOpen(NEW)).toBe(true);
    const handed = await rememberingRemoteDrafts({ load: async (): Promise<Draft | null> => null, save: async () => true }, NEW, () => true, fakeClient().client).load();
    expect(attachmentsOf(handed!.doc as never)).toEqual([pdf]); // whole, however large: the draft's byte budget is not applied
    expect(takeFirstSend(NEW)).toBe(true);
    expect(takeFirstSend(NEW)).toBe(false); // once
  });

  it('says why it was refused, and leaves the tab where it was', async () => {
    const doc = docOf([paragraph(textNode('go'))]);
    const ask = (client: ReturnType<typeof fakeClient>['client']) => spawnOnMachine({ from: LOCAL_TAB, target, s: serializeDraft(doc, { sessionId: null, cwd: '' }), doc, intent: { model: null, effort: null, location: null }, mode: 'default' }, client);
    const refused = fakeClient({ 'session.spawn': { status: 'refused', reason: 'the launch profile is missing' } });
    await expect(ask(refused.client)).resolves.toEqual({ started: false, words: 'Not started on mini: the launch profile is missing', again: 'retry' });
    expect(tabOpen(LOCAL_TAB)).toBe(true);
    expect(refused.invoked('session.intent.discard')).toEqual([]);
    expect(useSpawnedHere.getState().leading.size, 'a refused spawn leads nothing').toBe(0);
    const fake = fakeClient();
    const run = ask(fake.client);
    await Promise.resolve();
    await fake.fail('session.spawn', 'Not sent: mini doesn’t answer', 'host_unavailable');
    await expect(run).resolves.toEqual({ started: false, words: 'Not sent: mini doesn’t answer', again: 'retry' }); // main's own words pass through
    expect(tabOpen(LOCAL_TAB)).toBe(true);
  });

  it('after a timeout checks on the same start, its input as first sent whatever the text became, and starts one session', async () => {
    const fake = fakeClient();
    const first = docOf([paragraph(textNode('fix the build'))]);
    const ask = (doc: ReturnType<typeof docOf>) => spawnOnMachine({ from: LOCAL_TAB, target, s: serializeDraft(doc, { sessionId: null, cwd: '' }), doc, intent: { model: null, effort: null, location: null }, mode: 'default' }, fake.client);
    const run = ask(first);
    await Promise.resolve();
    expect(useRemoteSpawn.getState().spawning.get(LOCAL_TAB)).toBe(SPAWN_WORDS.starting('mini'));
    await fake.fail('session.spawn', 'mini took the request but hasn’t confirmed it', 'timeout');
    await expect(run).resolves.toEqual({ started: false, words: SPAWN_WORDS.unconfirmed('mini'), again: 'check' });
    expect(spawnUnconfirmed(LOCAL_TAB)).toBe(true);

    const edited = docOf([paragraph(textNode('fix the build and the tests'))]);
    const again = ask(edited);
    await Promise.resolve();
    expect(useRemoteSpawn.getState().spawning.get(LOCAL_TAB)).toBe(SPAWN_WORDS.checking('mini', true));
    await fake.reply('session.spawn', ok);
    await expect(again).resolves.toEqual({ started: true, note: SPAWN_WORDS.editKept('mini') });
    expect(fake.invoked('session.spawn')).toEqual([
      { checkout: '/srv/app', permission_mode: 'default', brief: 'fix the build' },
      { checkout: '/srv/app', permission_mode: 'default', brief: 'fix the build' }, // the same input: main answers it from the same act
    ]);
    expect(tabOpen(NEW)).toBe(true);
    expect(spawnUnconfirmed(LOCAL_TAB)).toBe(false);
    expect(takeFirstSend(NEW)).toBe(false); // the edit is kept, not sent
    const kept = await rememberingRemoteDrafts({ load: async (): Promise<Draft | null> => null, save: async () => true }, NEW, () => true, fakeClient().client).load();
    expect(JSON.stringify(kept?.doc)).toContain('fix the build and the tests');
  });

  it('checks again on a start that can’t be known, under the same key, and starts anew only when the person chooses to', async () => {
    const fake = fakeClient();
    const ask = (text: string, fresh = false) => {
      const d = docOf([paragraph(textNode(text))]);
      return spawnOnMachine({ from: LOCAL_TAB, target, s: serializeDraft(d, { sessionId: null, cwd: '' }), doc: d, intent: { model: null, effort: null, location: null }, mode: 'default', fresh }, fake.client);
    };
    const answer = async (run: Promise<unknown>, fail: () => Promise<void>) => {
      await Promise.resolve();
      await fail();
      return run;
    };
    const unknownAnswer = () => fake.fail('session.spawn', 'Couldn’t confirm whether it started on mini; check again, or check mini’s sessions', 'internal', { refusal: 'unknown' });
    await expect(answer(ask('go'), unknownAnswer)).resolves.toEqual({ started: false, words: SPAWN_WORDS.unknown('mini'), again: 'check' });
    expect(spawnUnconfirmed(LOCAL_TAB)).toBe(true);
    // a plain Send after it is a check too: the same key, the input first sent; still unknown, the choice is offered
    await expect(answer(ask('go, edited'), unknownAnswer)).resolves.toEqual({ started: false, words: SPAWN_WORDS.stillUnknown('mini'), again: 'check', startNew: true });
    expect(fake.sessions('session.spawn')).toEqual([LOCAL_TAB, LOCAL_TAB]);
    expect(fake.invoked('session.spawn')).toEqual([
      { checkout: '/srv/app', permission_mode: 'default', brief: 'go' },
      { checkout: '/srv/app', permission_mode: 'default', brief: 'go' },
    ]);
    // "Start a new session on mini": the next attempt key (this Mac's, the tab's id with its number), the text as it is now
    const fresh = ask('go, edited', true);
    await Promise.resolve();
    await fake.reply('session.spawn', ok);
    await expect(fresh).resolves.toEqual({ started: true });
    expect(fake.sessions('session.spawn').at(-1)).toBe(addressOf(TEST_MACHINE, 'new-1~1' as AppSessionId));
    expect(fake.invoked('session.spawn').at(-1)).toEqual({ checkout: '/srv/app', permission_mode: 'default', brief: 'go, edited' });
    expect(spawnUnconfirmed(LOCAL_TAB)).toBe(false);
  });

  // the milestone re-review: the attempt is the tab's from before it is asked, until the tab moves on or another machine
  // is chosen, never lost because a request failed
  describe('the attempt kept before it is asked', () => {
    const reload = () => {
      useRemoteSpawn.setState({ chosen: new Map() });
      restoreHeldAttempts();
    };
    const asker = (fake: ReturnType<typeof fakeClient>) => (text: string, fresh = false) => {
      const d = docOf([paragraph(textNode(text))]);
      return spawnOnMachine({ from: LOCAL_TAB, target, s: serializeDraft(d, { sessionId: null, cwd: '' }), doc: d, intent: { model: null, effort: null, location: null }, mode: 'default', fresh }, fake.client);
    };
    const unknownAnswer = (fake: ReturnType<typeof fakeClient>) => fake.fail('session.spawn', 'Couldn’t confirm whether it started on mini; check again, or check mini’s sessions', 'internal', { refusal: 'unknown' });
    const TAB1 = addressOf(TEST_MACHINE, 'new-1~1' as AppSessionId);

    it('keeps the first spawn’s machine across a reload made while it is asked, and the next Send checks on it', async () => {
      const fake = fakeClient();
      void asker(fake)('go');
      await Promise.resolve();
      reload(); // while the first spawn is out
      expect(spawnTargetOf(LOCAL_TAB, KEY)).toEqual(target);
      void asker(fake)('go, typed again');
      await Promise.resolve();
      expect(fake.sessions('session.spawn')).toEqual([LOCAL_TAB, LOCAL_TAB]);
      expect(fake.invoked('session.spawn')).toEqual([
        { checkout: '/srv/app', permission_mode: 'default', brief: 'go' },
        { checkout: '/srv/app', permission_mode: 'default', brief: 'go' }, // a check on the first, as main keeps it
      ]);
    });

    it('keeps the new attempt’s key across a reload, and after its refusal', async () => {
      const fake = fakeClient();
      const ask = asker(fake);
      for (const text of ['go', 'go']) {
        const run = ask(text);
        await Promise.resolve();
        await unknownAnswer(fake);
        await run;
      }
      void ask('go anew', true); // "Start a new session on mini"
      await Promise.resolve();
      reload(); // while attempt 1 is asked
      const check = ask('go anew');
      await Promise.resolve();
      expect(fake.sessions('session.spawn')).toEqual([LOCAL_TAB, LOCAL_TAB, TAB1, TAB1]);
      await fake.reply('session.spawn', { status: 'refused', reason: 'untrusted' });
      await fake.reply('session.spawn', { status: 'refused', reason: 'untrusted' });
      await check;
      const next = ask('go once more');
      await Promise.resolve();
      expect(fake.sessions('session.spawn').at(-1)).toBe(TAB1); // still attempt 1, never back to the tab's own key
      expect(fake.invoked('session.spawn').at(-1)).toEqual({ checkout: '/srv/app', permission_mode: 'default', brief: 'go once more' }); // a new start
      await fake.reply('session.spawn', ok);
      await next;
      expect(spawnUnconfirmed(LOCAL_TAB)).toBe(false);
    });
  });

  // The branch review (P2): a place changes on one machine now (2026-11-06), so the held attempt follows the place, not
  // the machine alone: another place chosen lets it go, and the next Send starts there anew, never the old place's input
  it('lets the attempt go when the person chooses another place on the same machine, and starts there anew', async () => {
    const home: SpawnTarget = { machine: OTHER_MACHINE, name: 'mini', checkout: HOME_CHECKOUT, key: null, label: 'No project' };
    const notes: SpawnTarget = { machine: OTHER_MACHINE, name: 'mini', checkout: '/Users/mini/notes', key: null, label: 'notes' };
    const fake = fakeClient();
    const ask = (at: SpawnTarget, text: string) => {
      const d = docOf([paragraph(textNode(text))]);
      return spawnOnMachine({ from: LOCAL_TAB, target: at, s: serializeDraft(d, { sessionId: null, cwd: '' }), doc: d, intent: { model: null, effort: null, location: null }, mode: 'default' }, fake.client);
    };
    useRemoteSpawn.getState().choose(LOCAL_TAB, home);
    const first = ask(home, 'go home');
    await Promise.resolve();
    await fake.fail('session.spawn', 'mini took the request but hasn’t confirmed it', 'timeout');
    await first;
    expect(spawnUnconfirmed(LOCAL_TAB)).toBe(true);
    useRemoteSpawn.getState().choose(LOCAL_TAB, home); // the same place again: still held
    expect(spawnUnconfirmed(LOCAL_TAB)).toBe(true);
    useRemoteSpawn.getState().choose(LOCAL_TAB, notes);
    expect(spawnUnconfirmed(LOCAL_TAB)).toBe(false);
    useRemoteSpawn.setState({ chosen: new Map() });
    restoreHeldAttempts(); // a reload restores no old place
    expect(spawnTargetOf(LOCAL_TAB, null)).toBeNull();
    useRemoteSpawn.getState().choose(LOCAL_TAB, notes);
    const next = ask(notes, 'go to the notes');
    await Promise.resolve();
    expect(fake.invoked('session.spawn').at(-1)).toEqual({ checkout: '/Users/mini/notes', permission_mode: 'default', brief: 'go to the notes' }); // a new start there
    // the final review: under the next attempt key, never the left one's, which main still answers with the home's attempt
    expect(fake.sessions('session.spawn')).toEqual([LOCAL_TAB, addressOf(TEST_MACHINE, 'new-1~1' as AppSessionId)]);
    await fake.reply('session.spawn', { status: 'refused', reason: 'untrusted' });
    await next;
    // a refused attempt's place, left for another: a reload restores none of it either
    useRemoteSpawn.getState().choose(LOCAL_TAB, home);
    useRemoteSpawn.setState({ chosen: new Map() });
    restoreHeldAttempts();
    expect(spawnTargetOf(LOCAL_TAB, null)).toBeNull();
  });
});

// UX wave U6e (board ticket 675, the closing wave's item 5): the handed document goes once, from the session's box once
// its draft is restored; a first send abandoned releases its mark, so the box is not left refusing every fill
describe('a spawned session’s first send', () => {
  const S = 'app-first' as AppSessionId;
  beforeEach(() => resetRemoteSpawn());
  const editor = (restored: Promise<void>) => {
    const sent: number[] = [];
    return { sent, box: { restored: () => restored, submit: () => void sent.push(1) } };
  };

  it('goes once, after the restore, and only while it is still to go', async () => {
    queueFirstSend(S);
    const { sent, box } = editor(Promise.resolve());
    sendFirstOnce(S, () => box);
    sendFirstOnce(S, () => box); // the effect again before the restore settled
    expect(firstSendPending(S)).toBe(true); // a fill is refused until it goes
    await Promise.resolve();
    await Promise.resolve();
    expect(sent).toEqual([1]);
    expect(firstSendPending(S)).toBe(false);
  });

  it('releases its mark when there is no box to send from', () => {
    queueFirstSend(S);
    sendFirstOnce(S, () => null);
    expect(firstSendPending(S)).toBe(false);
  });

  it('releases its mark when the restore fails, sending nothing', async () => {
    queueFirstSend(S);
    const { sent, box } = editor(Promise.reject(new Error('the draft could not be read')));
    sendFirstOnce(S, () => box);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(firstSendPending(S)).toBe(false);
    expect(sent).toEqual([]);
  });
});
