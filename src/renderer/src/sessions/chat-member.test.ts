// The chat is a local setup intent, but the place, the draft and the recovery of its first message are the member's.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppSessionId, AttentionId } from '@shared/graph/ids';
import type { ChatStart } from '@shared/ipc/schema/intent';
import { addressOf } from '@shared/machine/address';
import { fakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { docOf, paragraph, textNode } from '../composer/editor/doc';
import { draftOf, rememberingRemoteDrafts } from '../composer/editor/drafts';
import { serializeDraft } from '../composer/editor/serialize';
import { REGISTERED } from '../settings-tab/org/test-support';
import { useAttention } from '../stores/attention';
import { useMachines } from '../stores/machines';
import { draftNameOf } from '../sidebar/drafts';
import { withoutLine } from '../lane-b/remote-drafts';
import { connectHubAccess, useHubAccess } from '../stores/hub-access';
import { followIntents, intentOf, linesOf, resetIntents, useIntents } from '../stores/intents';
import { storedLayout, useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { startOf } from '../stores/starts';
import { intent, putIntent, resetSetupStore } from '../test-support/setup-intents';
import { heldFiles } from '../tools/code/files/tabs';
import { openDialog, useDialogs } from './dialogs';
import { holdsSend, placeStateOf } from './place-state';
import { firstSendPending, spawnOnMachine, spawnUnconfirmed } from './remote-spawn';
import { connectReaderGrades } from './share/reader-connect';
import { connectElsewhere, resetSpawnTargets, startIsOut, useRemoteSpawn } from './spawn-target';
import { connectStarts, resetStarts, SHOWN_FIRST_MS, useUnsent } from './start-chat';
import { useSetup } from './store';

const TAB = addressOf(TEST_MACHINE, 'new-secret' as AppSessionId);
const HERE = addressOf(TEST_MACHINE, 'new-here' as AppSessionId);
const CHAT = addressOf(OTHER_MACHINE, 'app-secret' as AppSessionId);
const folder = { path: '/private/plan', binding: 'f1.plan', id: 'plan' };
const elsewhere = { machine: OTHER_MACHINE, name: 'studio', checkout: folder.path, key: null, folder };
const kept = intent({ appSessionId: TAB, elsewhere, draft: draftOf(docOf([paragraph(textNode('private draft'))]), 'v1') });
const start: ChatStart = { tab: TAB, machine: OTHER_MACHINE, name: 'studio', message: 'first', pressedAt: 1, stands: 'started', asking: false, cut: true, session: CHAT, why: null };
const offs: (() => void)[] = [];
let fake: ReturnType<typeof fakeClient>;
function windowOpened(disk = new Map<string, unknown>()) {
  useLayout.setState(useLayout.getInitialState(), true);
  useSessions.setState({ member: null, records: new Map() });
  useHubAccess.setState(useHubAccess.getInitialState(), true);
  resetSetupStore();
  resetSpawnTargets();
  resetStarts();
  resetIntents();
  fake = fakeClient({
    'layout.list': { keys: [...disk.keys()] },
    'layout.get': ({ key }: { key: string }) => ({ value: disk.get(key) ?? null }),
    'layout.commit': undefined,
    'intent.starts': { starts: [] },
    'intent.startTake': { won: true, sends: false },
  });
  offs.push(connectHubAccess(fake.client), connectReaderGrades(() => {}), connectElsewhere(), followIntents(fake.client), connectStarts(fake.client));
}
const close = () => offs.splice(0).forEach((off) => off());
const enter = (member: string, org = 'one') => {
  fake.event('org.changed', { state: 'development', org, member, device: 'here' });
  useSessions.setState({ member });
};
const hydrate = () => useLayout.getState().hydrate(fake.client, (id) => useSetup.getState().intents.has(id));
const leaveChat = async () => {
  enter('a');
  await hydrate();
  putIntent(intent({ appSessionId: TAB }));
  useRemoteSpawn.getState().choose(TAB, elsewhere);
  putIntent(kept);
  const layout = useLayout.getState();
  layout.openSession(TAB);
  layout.openTab({ kind: 'file', path: '/private/plan/secret.txt', appSessionId: TAB, machine: OTHER_MACHINE, line: null });
  expect(heldFiles(useLayout.getState())).toHaveLength(1);
  expect(draftNameOf(TAB)?.words).toBe('private draft');
  return storedLayout(useLayout.getState());
};
const view = () => [draftNameOf(TAB), heldFiles(useLayout.getState()), useRemoteSpawn.getState().chosen.get(TAB), startOf(TAB)];

beforeEach(() => {
  vi.useFakeTimers();
  windowOpened();
});
afterEach(() => {
  close();
  localStorage.clear();
  vi.useRealTimers();
});

const registration = { ...REGISTERED, org: 'one', device: 'here', member: { ...REGISTERED.member, id: 'a' } };
it('keeps the writer’s chats while signed out, but not across disagreeing lists or a new sign-in', async () => {
  await leaveChat();
  useMachines.setState({ machines: new Map() }); // the roster has not answered yet
  fake.event('org.changed', { ...registration, session: 'signed-out' });
  expect(view()).toEqual([null, [], undefined, undefined]); // still seeing rows as A
  useSessions.setState({ member: null });
  expect(draftNameOf(TAB)?.words).toBe('private draft');
  expect(heldFiles(useLayout.getState())).toHaveLength(1);
  expect(placeStateOf(TAB)).toMatchObject({ is: 'left', signIn: true });
  expect(holdsSend(placeStateOf(TAB))).toBe(true);
  putIntent(intent({ appSessionId: HERE }));
  useRemoteSpawn.getState().choose(HERE, elsewhere);
  putIntent({ ...kept, appSessionId: HERE });
  expect(draftNameOf(HERE)?.words).toBe('private draft');
  useSessions.setState({ member: 'b' });
  expect(view()).toEqual([null, [], undefined, undefined]);
  enter('b');
  expect(view()).toEqual([null, [], undefined, undefined]);
  expect(draftNameOf(HERE)).toBeNull();
  enter('a');
  expect(draftNameOf(TAB)?.words).toBe('private draft');
  expect(draftNameOf(HERE)?.words).toBe('private draft');
  expect(heldFiles(useLayout.getState())).toHaveLength(1);
});

it.each(['signed-out', 'signed-in'])('brings back the last writer’s New chat from the stored registration on a cold launch, %s with no hub', async (session) => {
  const disk = await leaveChat();
  close();
  windowOpened(disk);
  useSetup.getState().applyIntents([kept]);
  await hydrate();
  expect(view()).toEqual([null, [], undefined, undefined]);
  void fake.reply('org.status', { ...registration, session, hubAccess: 'unreachable' });
  await vi.advanceTimersByTimeAsync(1);
  if (session === 'signed-in') useSessions.setState({ member: 'a' });
  expect(draftNameOf(TAB)?.words).toBe('private draft');
  expect(heldFiles(useLayout.getState())).toHaveLength(1);
  const request = addressOf(OTHER_MACHINE, 'eng-s:req-1' as AttentionId);
  useAttention.getState().setTextDraft(request, 'no, because');
  enter('b');
  expect(useAttention.getState().textDrafts.has(request)).toBe(false);
});

it('takes the trust card naming the folder out of view along with the chat', async () => {
  await leaveChat();
  openDialog({ kind: 'remoteSetup', request: { kind: 'trust', tab: TAB, target: elsewhere } });
  enter('b');
  expect(useDialogs.getState().open).toBeNull();
});

it('takes the whole space and draft out of the next member’s view, even when a late patch answers, and keeps the draft for its writer', async () => {
  await leaveChat();
  putIntent(intent({ appSessionId: HERE }));
  enter('b');
  expect(view()).toEqual([null, [], undefined, undefined]);
  putIntent({ ...kept, updatedAt: 'later' });
  expect(view()).toEqual([null, [], undefined, undefined]);
  expect(useSetup.getState().intents.has(HERE)).toBe(true);
  enter('a');
  expect(draftNameOf(TAB)?.words).toBe('private draft');
});

it.each(['b', 'a'] as const)('after a cold start, shows nothing before the identity or to %s of another org, and moves no recovered words', async (member) => {
  const disk = await leaveChat();
  close();
  windowOpened(disk);
  useSetup.getState().applyIntents([kept]);
  fake.event('intent.startChanged', { start });
  await hydrate();
  expect(view()).toEqual([null, [], undefined, undefined]);
  enter(member, 'two');
  await vi.advanceTimersByTimeAsync(5000);
  expect(view()).toEqual([null, [], undefined, undefined]);
  expect(fake.invoked('intent.startTake')).toEqual([]);
  enter('a');
  expect(draftNameOf(TAB)?.words).toBe('private draft');
  expect(startOf(TAB)?.message).toBe('first');
  expect(heldFiles(useLayout.getState())).toHaveLength(1);
});

it.each([false, true])('gives a pre-update chat to the first signed-in member once (already signed in: %s)', async (signedIn) => {
  const disk = await leaveChat();
  close();
  localStorage.clear(); // the old build kept the intent, layout and start without the account
  windowOpened(disk);
  if (signedIn) enter('first');
  useSetup.getState().applyIntents([kept]);
  fake.event('intent.startChanged', { start });
  await hydrate();
  if (!signedIn) {
    await vi.advanceTimersByTimeAsync(5000);
    expect(view()).toEqual([null, [], undefined, undefined]);
    expect(fake.invoked('intent.startTake')).toEqual([]);
    enter('first');
  }
  expect(draftNameOf(TAB)?.words).toBe('private draft');
  expect(heldFiles(useLayout.getState())).toHaveLength(1);
  expect(startOf(TAB)?.message).toBe('first');
  const keptByFirst = storedLayout(useLayout.getState());
  close();
  windowOpened(keptByFirst);
  enter('second');
  useSetup.getState().applyIntents([kept]);
  fake.event('intent.startChanged', { start });
  await hydrate();
  expect(view()).toEqual([null, [], undefined, undefined]);
  enter('first');
  expect(draftNameOf(TAB)?.words).toBe('private draft');
  expect(heldFiles(useLayout.getState())).toHaveLength(1);
});

it('does not publish an unmarked line from the initial snapshot before its start is known', async () => {
  await leaveChat();
  enter('b');
  const next = fakeClient();
  const id = 'older-line';
  next.intents.add({ id, to: CHAT, text: 'private words', stands: 'unknown' });
  offs.push(followIntents(next.client), connectStarts(next.client));
  await vi.advanceTimersByTimeAsync(310);
  expect(intentOf(id)).toBeUndefined();
  void next.reply('intent.starts', { starts: [{ ...start, message: id }] });
  await vi.advanceTimersByTimeAsync(1);
  expect(intentOf(id)).toBeUndefined();
  enter('a');
  expect(intentOf(id)?.text).toBe('private words');
});

it('withholds a line that arrived before the start identified it as another member’s', async () => {
  await leaveChat();
  enter('b');
  const id = 'before-start';
  fake.intents.add({ id, to: CHAT, text: 'private words', stands: 'unknown' });
  await vi.advanceTimersByTimeAsync(310);
  fake.event('intent.startChanged', { start: { ...start, message: id } });
  expect(intentOf(id)).toBeUndefined();
  expect(linesOf(useIntents.getState(), CHAT)).toHaveLength(0);
  enter('a');
  expect(intentOf(id)?.text).toBe('private words');
});

it('does not put the hidden line back in a co-owner’s box when the same remote draft is read', async () => {
  await leaveChat();
  const id = 'same-owner-draft';
  fake.event('intent.startChanged', { start: { ...start, message: id } });
  fake.intents.add({ id, to: CHAT, text: 'private draft', stands: 'unknown', draft: 'v1' });
  enter('b');
  expect(intentOf(id)).toBeUndefined();
  expect(await withoutLine(fake.client, CHAT, kept.draft)).toBeNull();
  expect(await withoutLine(fake.client, CHAT, { ...kept.draft!, updatedAt: 'v2' })).not.toBeNull();
});

it('keeps a first message on its writer’s line only, even between discarding the intent and retiring the start', async () => {
  await leaveChat();
  const id = start.message;
  fake.event('intent.startChanged', { start });
  fake.intents.add({ id, to: CHAT, text: 'private words', doc: { body: 'private file' }, stands: 'unknown' });
  await vi.advanceTimersByTimeAsync(310);
  expect(linesOf(useIntents.getState(), CHAT)).toHaveLength(1);
  useSetup.getState().applyIntentChanged({ appSessionId: TAB, intent: null });
  enter('b');
  fake.intents.set(id, { stands: 'not-sent' });
  expect(startOf(TAB)).toBeUndefined();
  expect(intentOf(id)).toBeUndefined();
  expect(linesOf(useIntents.getState(), CHAT)).toHaveLength(0);
  enter('a');
  expect(intentOf(id)).toMatchObject({ text: 'private words', doc: { body: 'private file' }, stands: 'not-sent' });
  fake.event('intent.startGone', { tab: TAB });
  enter('b');
  expect(intentOf(id)).toBeUndefined();
  fake.event('intent.gone', { id });
  enter('a');
  expect(intentOf(id)).toBeUndefined();
});

it('withholds an unlabelled layout on a failed first setup read until the first member arrives', async () => {
  const disk = await leaveChat();
  close();
  localStorage.clear();
  windowOpened(disk);
  useSetup.setState({ loaded: false });
  await useLayout.getState().hydrate(fake.client, () => true); // the daemon is restarting: unknown local tabs may exist
  expect(heldFiles(useLayout.getState())).toHaveLength(0);
  useSetup.getState().applyIntents([kept]);
  enter('first');
  expect(heldFiles(useLayout.getState())).toHaveLength(1);
});

it('removes a departed machine’s files from a withheld space in the same write as its mark, but leaves the chat’s words', async () => {
  await leaveChat();
  useLayout.getState().setPanelTabs(TAB, { tabs: [{ id: 'studio-files', toolId: 'files', pinned: false }], activeTabId: 'studio-files' });
  useLayout.setState({ panelParams: { 'studio-files': { file: '/private/plan/extra.txt', line: null, machine: OTHER_MACHINE } } });
  expect(heldFiles(useLayout.getState())).toHaveLength(2);
  enter('b');
  const mark = { version: 7, hash: 'h', certified: {} };
  const lost = useLayout.getState().tellDepartures(new Map([[OTHER_MACHINE, { is: 'removed', name: 'studio' }]]), mark, () => false);
  expect(lost).toEqual([]); // no notice to the other reader
  const disk = storedLayout(useLayout.getState());
  expect(disk.get('machines.departed')).toEqual(mark);
  close();
  windowOpened(disk);
  enter('a');
  useSetup.getState().applyIntents([kept]);
  await hydrate();
  expect(draftNameOf(TAB)?.words).toBe('private draft');
  expect(heldFiles(useLayout.getState())).toHaveLength(0);
});

it('cannot reveal another member’s parked layout when that chat is discarded in a different window', async () => {
  await leaveChat();
  enter('b');
  useSetup.getState().applyIntentChanged({ appSessionId: TAB, intent: null });
  expect(view()).toEqual([null, [], undefined, undefined]);
  enter('a');
  expect(view()).toEqual([null, [], undefined, undefined]);
});

it.each(['brief', 'edit', 'attachment'])('holds a late legacy start for its writer without starting or sending again (%s)', async (kind) => {
  await leaveChat();
  const doc = docOf([paragraph(textNode('private draft'))], kind === 'attachment' ? [{ id: 'file', kind: 'document', name: 'plan.pdf', mediaType: 'application/pdf', bytes: 3, data: 'JVBE', persisted: true }] : []);
  const send = (draft: typeof doc) => spawnOnMachine({ from: TAB, target: elsewhere, doc: draft, s: serializeDraft(draft, { sessionId: null, cwd: '' }), intent: kept, mode: 'default' }, fake.client);
  const result = send(doc);
  enter('b');
  void fake.reply('session.spawn', { status: 'ok', appSessionId: CHAT });
  await vi.advanceTimersByTimeAsync(1);
  await result;
  expect(fake.invoked('session.intent.discard')).toEqual([]);
  expect(fake.invoked('browser.tabs.handOver')).toEqual([]);
  expect(view()).toEqual([null, [], undefined, undefined]);
  expect(firstSendPending(CHAT)).toBe(false);

  enter('a');
  expect(startIsOut(TAB, elsewhere)).toBe(true); // even an upgraded machine must take the legacy path for this check
  const now = kind === 'edit' ? docOf([paragraph(textNode('edited draft'))]) : doc;
  const check = send(now);
  await vi.advanceTimersByTimeAsync(1);
  expect(fake.invoked('session.spawn')).toHaveLength(1); // main consumed the reply; a second ask would start a second session
  await expect(check).resolves.toMatchObject({ started: true });
  expect(useLayout.getState().spaces.has(CHAT)).toBe(true);
  expect(fake.invoked('session.intent.discard')).toEqual([{ appSessionId: TAB }]);
  expect(spawnUnconfirmed(TAB)).toBe(false);
  expect(firstSendPending(CHAT)).toBe(false);
  expect(useUnsent.getState().unsent.has(CHAT)).toBe(kind === 'attachment');
  if (kind !== 'brief') {
    const drafts = rememberingRemoteDrafts({ load: async () => null, save: async () => true }, CHAT, () => true, fake.client);
    await expect(drafts.load()).resolves.toMatchObject({ doc: now });
  }
});

it('does not restore a late legacy start after another window discarded the chat and its writer mark', async () => {
  await leaveChat();
  const doc = docOf([paragraph(textNode('private draft'))]);
  const result = spawnOnMachine({ from: TAB, target: elsewhere, doc, s: serializeDraft(doc, { sessionId: null, cwd: '' }), intent: kept, mode: 'default' }, fake.client);
  enter('b');
  useSetup.getState().applyIntentChanged({ appSessionId: TAB, intent: null });
  void fake.reply('session.spawn', { status: 'ok', appSessionId: CHAT });
  await vi.advanceTimersByTimeAsync(1);
  await result;
  enter('c');
  expect(view()).toEqual([null, [], undefined, undefined]);
  expect(startIsOut(TAB, elsewhere)).toBe(false);
});

it('stops recovery when the member changes while the chat is being found', async () => {
  await leaveChat();
  fake.event('intent.startChanged', { start });
  await vi.advanceTimersByTimeAsync(1);
  enter('b');
  await vi.advanceTimersByTimeAsync(4000 + SHOWN_FIRST_MS);
  expect(fake.invoked('intent.startTake')).toEqual([]);
  expect(fake.invoked('session.intent.discard')).toEqual([]);
});
