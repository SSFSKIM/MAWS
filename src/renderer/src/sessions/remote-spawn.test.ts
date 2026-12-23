// "+ Session" on another machine (P5 O7 M4, "The machine menu" A5, "`session.spawn`"; the M4b report's order): the
// machine chosen per New chat tab (P5 O7 M9: which machines the menu offers is remote-setup.test.ts's), and the spawn itself: its fields, the tab
// moving to the new session's address, the local intent discarded, refusals in words, and with attachments no brief,
// the composer's document handed to the new session's composer, which uploads and sends once.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { tabId } from '@shared/ipc/schema/layout';
import { addressOf } from '@shared/machine/address';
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
import { resetSpawnedHere, useSpawnedHere } from './spawned-here';
import { firstSendPending, queueFirstSend, resetRemoteSpawn, sendFirstOnce, spawnErrorWords, spawnOnMachine, SPAWN_WORDS, restoreHeldAttempts, spawnTargetOf, spawnUnconfirmed, takeFirstSend, useRemoteSpawn, type SpawnTarget } from './remote-spawn';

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

  it('says a home chat’s refusals as the home’s: untrusted offers its card, and an endpoint that predates it says so', async () => {
    const home: SpawnTarget = { machine: OTHER_MACHINE, name: 'mini', checkout: HOME_CHECKOUT, key: null };
    const fake = fakeClient({ 'session.spawn': { status: 'refused', reason: 'untrusted' } });
    const doc = docOf([paragraph(textNode('hi'))]);
    const s = serializeDraft(doc, { sessionId: null, cwd: '' });
    const intent = { model: null, effort: null, location: null };
    await expect(spawnOnMachine({ from: LOCAL_TAB, target: home, s, doc, intent, mode: 'default' }, fake.client)).resolves.toEqual({ started: false, words: SPAWN_WORDS.untrustedHome('mini'), again: null, trust: true });
    const older = fakeClient({ 'session.spawn': { status: 'refused', reason: 'unknown-checkout' } });
    await expect(spawnOnMachine({ from: LOCAL_TAB, target: home, s, doc, intent, mode: 'default', fresh: true }, older.client)).resolves.toMatchObject({ started: false, words: SPAWN_WORDS.noHome('mini') });
    expect(spawnErrorWords({ code: 'internal', message: 'refused', issues: { refusal: 'unknown-checkout' } }, 'mini', true)).toBe(SPAWN_WORDS.noHome('mini'));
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

  it('says each refusal in words a person can act on, and leaves the tab where it was', async () => {
    const answers: [unknown, string][] = [
      [{ status: 'refused', reason: 'unknown-checkout' }, SPAWN_WORDS.unknownCheckout('mini')],
      [{ status: 'refused', reason: 'worktree-exists' }, SPAWN_WORDS.worktreeExists('mini')],
      [{ status: 'refused', reason: 'the launch profile is missing' }, 'Not started on mini: the launch profile is missing'],
    ];
    for (const [value, words] of answers) {
      const fake = fakeClient({ 'session.spawn': value });
      const doc = docOf([paragraph(textNode('go'))]);
      await expect(spawnOnMachine({ from: LOCAL_TAB, target, s: serializeDraft(doc, { sessionId: null, cwd: '' }), doc, intent: { model: null, effort: null, location: null }, mode: 'default' }, fake.client), words).resolves.toEqual({ started: false, words, again: 'retry' });
      expect(tabOpen(LOCAL_TAB)).toBe(true);
      expect(fake.invoked('session.intent.discard')).toEqual([]);
      expect(useSpawnedHere.getState().leading.size, 'a refused spawn leads nothing').toBe(0);
    }
    const fake = fakeClient();
    const doc = docOf([paragraph(textNode('go'))]);
    const run = spawnOnMachine({ from: LOCAL_TAB, target, s: serializeDraft(doc, { sessionId: null, cwd: '' }), doc, intent: { model: null, effort: null, location: null }, mode: 'default' }, fake.client);
    await Promise.resolve();
    await fake.fail('session.spawn', 'Not sent: mini is offline', 'host_unavailable');
    await expect(run).resolves.toEqual({ started: false, words: 'Not sent: mini is offline', again: 'retry' }); // main's own words pass through
    expect(tabOpen(LOCAL_TAB)).toBe(true);
  });

  // P5 O7 M9 ("Remote setup"): the machine's trust card, answered here, goes as the spawn's `trust: 'accepted'`
  it('sends the trust the person accepted on the machine’s trust card, and offers that card when the machine refuses an untrusted checkout', async () => {
    const doc = docOf([paragraph(textNode('go'))]);
    const ask = (to: SpawnTarget, client: ReturnType<typeof fakeClient>['client']) => spawnOnMachine({ from: LOCAL_TAB, target: to, s: serializeDraft(doc, { sessionId: null, cwd: '' }), doc, intent: { model: null, effort: null, location: null }, mode: 'default' }, client);
    const refused = fakeClient({ 'session.spawn': { status: 'refused', reason: 'untrusted' } });
    await expect(ask(target, refused.client)).resolves.toEqual({ started: false, words: SPAWN_WORDS.untrusted('mini'), again: null, trust: true });
    expect(refused.invoked('session.spawn')).toEqual([{ checkout: '/srv/app', permission_mode: 'default', brief: 'go' }]);
    resetRemoteSpawn();
    const trusted = fakeClient({ 'session.spawn': { status: 'ok', appSessionId: addressOf(OTHER_MACHINE, 'app-new' as AppSessionId) }, 'session.intent.discard': undefined });
    await expect(ask({ ...target, trust: 'accepted' }, trusted.client)).resolves.toEqual({ started: true });
    expect(trusted.invoked('session.spawn')).toEqual([{ checkout: '/srv/app', permission_mode: 'default', brief: 'go', trust: 'accepted' }]);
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

  it('names the tab it is made from, and keeps the start it is checking on across a reload of the page', async () => {
    const fake = fakeClient();
    const doc = docOf([paragraph(textNode('go'))]);
    const run = spawnOnMachine({ from: LOCAL_TAB, target, s: serializeDraft(doc, { sessionId: null, cwd: '' }), doc, intent: { model: null, effort: null, location: null }, mode: 'default' }, fake.client);
    await Promise.resolve();
    expect(fake.sessions('session.spawn')).toEqual([LOCAL_TAB]); // main keeps the attempt by the tab
    await fake.fail('session.spawn', 'mini took the request but hasn’t confirmed it', 'timeout');
    await run;
    // what a reload keeps: the window's session storage, not this module's memory
    expect(Object.keys(sessionStorage).filter((key) => key.startsWith('maws.spawn.unconfirmed:'))).toEqual([`maws.spawn.unconfirmed:${LOCAL_TAB}`]);
    expect(spawnUnconfirmed(LOCAL_TAB)).toBe(true);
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

    it('lets the attempt go when the person chooses another machine or this Mac', async () => {
      const fake = fakeClient();
      const run = asker(fake)('go');
      await Promise.resolve();
      await fake.fail('session.spawn', 'mini took the request but hasn’t confirmed it', 'timeout');
      await run;
      useRemoteSpawn.getState().choose(LOCAL_TAB, null);
      reload();
      expect(spawnTargetOf(LOCAL_TAB, KEY)).toBeNull();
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

  it('chooses the held attempt’s machine again on a reload, so the tab’s next Send checks on that start', async () => {
    const fake = fakeClient();
    useRemoteSpawn.getState().choose(LOCAL_TAB, target);
    const doc = docOf([paragraph(textNode('go'))]);
    const run = spawnOnMachine({ from: LOCAL_TAB, target, s: serializeDraft(doc, { sessionId: null, cwd: '' }), doc, intent: { model: null, effort: null, location: null }, mode: 'default' }, fake.client);
    await Promise.resolve();
    await fake.fail('session.spawn', 'mini took the request but hasn’t confirmed it', 'timeout');
    await run;
    useRemoteSpawn.setState({ chosen: new Map() }); // the page reloads: its memory goes
    restoreHeldAttempts(); // what loading the page does
    expect(spawnTargetOf(LOCAL_TAB, KEY)).toEqual(target);
    useRemoteSpawn.getState().choose(addressOf(TEST_MACHINE, 'new-2' as AppSessionId), target); // an ordinary choice
    useRemoteSpawn.setState({ chosen: new Map() });
    restoreHeldAttempts();
    expect(spawnTargetOf(addressOf(TEST_MACHINE, 'new-2' as AppSessionId), KEY)).toBeNull(); // memory only
  });

  it('after a timeout and then a refusal, the next start is a new one', async () => {
    const fake = fakeClient();
    const ask = (text: string) => {
      const d = docOf([paragraph(textNode(text))]);
      return spawnOnMachine({ from: LOCAL_TAB, target, s: serializeDraft(d, { sessionId: null, cwd: '' }), doc: d, intent: { model: null, effort: null, location: null }, mode: 'default' }, fake.client);
    };
    const run = ask('go');
    await Promise.resolve();
    await fake.fail('session.spawn', 'mini took the request but hasn’t confirmed it', 'timeout');
    await run;
    const again = ask('go');
    await Promise.resolve();
    await fake.reply('session.spawn', { status: 'refused', reason: 'untrusted' });
    await expect(again).resolves.toEqual({ started: false, words: SPAWN_WORDS.untrusted('mini'), again: null, trust: true }); // P5 O7 M9: its trust card offered
    const fresh = ask('go now');
    await Promise.resolve();
    await fake.reply('session.spawn', ok);
    await fresh;
    expect(fake.invoked('session.spawn').at(-1)).toEqual({ checkout: '/srv/app', permission_mode: 'default', brief: 'go now' });
  });

  it('words the machine’s and the link’s refusals', () => {
    const refusal = (code: string) => ({ code: 'internal' as const, message: `session.spawn: refused ${code} by machine mini`, issues: { refusal: code } });
    expect(spawnErrorWords(refusal('step-up-cancelled'), 'mini')).toBe(SPAWN_WORDS.cancelled);
    expect(spawnErrorWords(refusal('grade'), 'mini')).toBe(SPAWN_WORDS.grade('mini'));
    expect(spawnErrorWords(refusal('ceiling'), 'mini')).toBe(SPAWN_WORDS.ceiling('mini'));
    expect(spawnErrorWords(refusal('unknown-checkout'), 'mini')).toBe(SPAWN_WORDS.unknownCheckout('mini'));
    expect(spawnErrorWords(refusal('not-offered'), 'mini')).toBe(SPAWN_WORDS.notOffered('mini'));
    expect(spawnErrorWords(refusal('malformed'), 'mini')).toBe(SPAWN_WORDS.malformed('mini'));
    expect(spawnErrorWords({ code: 'timeout', message: 'mini took the request but hasn’t confirmed it' }, 'mini')).toBe('mini took the request but hasn’t confirmed it');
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

  it('releases its mark when the box is gone by the time the restore settles', async () => {
    queueFirstSend(S);
    const { box } = editor(Promise.resolve());
    let current: typeof box | null = box;
    sendFirstOnce(S, () => current);
    current = null;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(firstSendPending(S)).toBe(false);
  });
});
