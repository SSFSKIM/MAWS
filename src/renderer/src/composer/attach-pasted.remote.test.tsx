// "Attach selection to chat" for a session on another machine (UX wave U6b-5a, M2; S1 and decision 33; findings 3 and 4
// and the re-check): the document a round appends to is the newest this window holds that the machine has not taken
// (`unsavedRemoteDraft`), else what the machine answered; the revision it names is always the machine's answer in that
// round; the write goes once, in the session's order (`saveRemoteDraftOnce`); and the last read is judged on the
// machine's own answer, only with no save of the session still out. A send that outlives its composer is followed
// through the real remote queue (`lane-b/remote-drafts.ts`).
import { cleanup, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { Draft } from '@shared/ipc/schema/session';
import { addressOf } from '@shared/machine/address';
import { OTHER_MACHINE } from '../../../../test/support/machine';
import { heardReaderRows, resetReaderRows } from '../lane-b/reader-rows';
import { REMOTE_DRAFT_RETRY_MS, saveRemoteDraftOnce, unsavedRemoteDraft } from '../lane-b/remote-drafts';
import { resetRemoteLaneBStore, useRemoteLaneB } from '../lane-b/remote-session';
import { leaveRl2, overRl2 } from '../test-support/code-disk';
import { resetCatalogStore } from '../stores/catalog';
import { resetComposerStore } from '../stores/composer';
import { attachedIn, attachOf, draftStore, heldSends, holdsOnce, mountComposer, NOT_OFFERED, settle, textOf, TIMEOUT, type DraftStoreFake } from '../test-support/attach';
import type { AttachOutcome } from './attach-pasted';
import { forgetSubmissions, ipcDrafts } from './editor/controller';
import { docOf, paragraph, textNode, type ComposerDoc } from './editor/doc';
import type { Serialized } from './editor/serialize';
import { DRAFT_DELAY_MS, rememberingRemoteDrafts, resetRemoteDrafts } from './editor/drafts';

const R = addressOf(OTHER_MACHINE, 'app-attach-there' as AppSessionId);
const R2 = addressOf(OTHER_MACHINE, 'app-attach-there-too' as AppSessionId);
const SET = 'session.drafts.set' as const;
const GET = 'session.drafts.get' as const;
const EARLIER = docOf([paragraph(textNode('earlier words'))]);
const TYPED = ' typed words';
const added: AttachOutcome = { kind: 'added' };
const unconfirmed: AttachOutcome = { kind: 'unconfirmed' };
const refused = (why: Extract<AttachOutcome, { kind: 'refused' }>['why']): AttachOutcome => ({ kind: 'refused', why });
const attach = (store: DraftStoreFake, session: AppSessionId = R) => attachOf(store, session);
const over = (session: AppSessionId = R) => draftStore(session, { overLink: true });
const fakeClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

beforeEach(() => {
  resetComposerStore();
  resetCatalogStore();
  resetRemoteDrafts();
  resetReaderRows();
  useRemoteLaneB.setState({ states: new Map([[R, {} as never], [R2, {} as never]]) }); // lane B sessions on another machine
});
afterEach(() => {
  cleanup();
  forgetSubmissions();
  resetRemoteLaneBStore();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a session on another machine (finding 4)', () => {
  it('with a draft never written there, names none and is taken', async () => {
    const store = over();
    expect(await attach(store).done).toEqual(added);
    expect(store.writes().map((write) => write.replaces)).toEqual([null]);
    holdsOnce(store.doc());
  });

  it('after an ordinary save that failed, appends to the window’s newer document, names the machine’s revision, and retires that save', async () => {
    fakeClock();
    vi.spyOn(console, 'warn').mockImplementation(() => {}); // the queue says it was not kept, as it does
    const store = over();
    store.put(EARLIER);
    const kept = store.revision();
    const port = rememberingRemoteDrafts(ipcDrafts(store.client, R), R, () => true, store.client);
    port.took?.((await port.load()) as Draft);
    store.hold(SET);
    void port.save({ doc: docOf([paragraph(textNode('newer words'))]), attachments: [], updatedAt: '2026-11-17T10:30:00.000Z' });
    await settle();
    await store.held(SET)[0]!.answer(TIMEOUT); // not taken there: the window holds the newer document, and will send it again
    expect(unsavedRemoteDraft(R)).not.toBeUndefined();
    const a = attach(store);
    await settle();
    expect(await a.done).toEqual(added);
    const ours = store.writes().at(-1)!;
    expect(ours.replaces).toBe(kept);
    holdsOnce(store.doc(), 'newer words');
    await vi.advanceTimersByTimeAsync(REMOTE_DRAFT_RETRY_MS * 2);
    expect(store.writes()).toHaveLength(2); // the failed save is not sent again after it
    holdsOnce(store.doc(), 'newer words');
  });

  // RW6, "Two devices, one draft"
  it.each(['wrote over', 'cleared'] as const)('with unsaved words here and a draft another device %s, leaves that one whole, or saves both where none is kept', async (elsewhere) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = over();
    store.put(EARLIER);
    const port = rememberingRemoteDrafts(ipcDrafts(store.client, R), R, () => true, store.client);
    port.took?.((await port.load()) as Draft);
    store.hold(SET);
    void port.save({ doc: docOf([paragraph(textNode('newer words'))]), attachments: [], updatedAt: '2026-11-17T10:30:00.000Z' });
    await settle();
    await store.held(SET)[0]!.answer(TIMEOUT); // never landed
    store.put(elsewhere === 'cleared' ? null : docOf([paragraph(textNode('from another device'))]));
    expect(await attach(store).done).toEqual(elsewhere === 'cleared' ? added : refused('unsaved'));
    if (elsewhere === 'cleared') return holdsOnce(store.doc(), 'newer words');
    expect(textOf(store.doc())).toBe('from another device');
    const here = (await port.load()) as Draft;
    holdsOnce(here.doc as ComposerDoc, 'newer words');
  });

  it('after a stale answer asks the machine again in the next round, one read a round', async () => {
    const store = over();
    store.put(EARLIER);
    let device: string | null = null;
    store.afterNextRead(() => {
      store.put(docOf([paragraph(textNode('from another device'))]));
      device = store.revision();
    });
    expect(await attach(store).done).toEqual(added);
    expect(store.reads()).toBe(2);
    expect(store.writes()).toHaveLength(2);
    expect(store.writes()[1]!.replaces).toBe(device); // what the machine answered in that round, not this window's memory
    holdsOnce(store.doc(), 'from another device');
  });

  it('a machine that keeps no drafts for this member is no-store, with nothing sent; the control is taken', async () => {
    const store = over();
    heardReaderRows(R, NOT_OFFERED as never);
    expect(await attach(store).done).toEqual(refused('no-store'));
    expect(store.reads()).toBe(0);
    expect(store.writes()).toEqual([]);
    resetReaderRows();
    expect(await attach(store).done).toEqual(added);
    const refusing = over(R2);
    refusing.refuseDrafts(); // learnt from the read itself
    expect(await attach(refusing, R2).done).toEqual(refused('no-store'));
    expect(refusing.writes()).toEqual([]);
  });
});

// The re-check: a send that outlives its composer, through the real queue. The send's answer and the save it makes when
// it settles are held apart, that save answered timeout and sent again by the queue. The assertions are made after every
// resend has been released.
describe('a send that outlives its composer, on another machine', () => {
  it.each([
    ['accepted', true],
    ['refused', false],
  ] as const)('%s, its save resent', async (_how, accepted) => {
    fakeClock();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = over();
    store.put(EARLIER);
    store.hold(SET);
    const a = attach(store);
    await settle();
    const write = store.held(SET)[0]!;
    const sends = heldSends();
    const box = mountComposer(R, store.client, { overLink: true, onSubmit: sends.onSubmit });
    await box.restored();
    await box.type(TYPED);
    box.send();
    expect(sends.sent).toHaveLength(1);
    box.unmount();
    await write.answer(); // taken there; a composer came, and a send is in flight
    await settle();
    expect(a.said).toBeNull();
    expect(a.lines()).toEqual([]);
    store.hold(SET); // the save the send makes when it settles
    store.hold(GET); // the next round's read, answered after the queue has sent the save again
    await sends.answer(accepted);
    const save = store.held(SET)[1]!;
    expect((save.input as { draft: Draft | null }).draft === null).toBe(accepted);
    await save.answer(TIMEOUT);
    await vi.advanceTimersByTimeAsync(REMOTE_DRAFT_RETRY_MS);
    await settle();
    await store.held(GET)[0]!.answer();
    await settle();
    await settle();
    expect(await a.done).toEqual(added);
    await vi.advanceTimersByTimeAsync(REMOTE_DRAFT_RETRY_MS * 4); // every resend the queue still had
    expect(a.lines()).toHaveLength(1);
    if (accepted) {
      a.holds(store.doc());
      expect(textOf(store.doc())).not.toContain('typed words');
    } else a.holds(store.doc(), 'earlier words', TYPED);
  });
});

// The branch panel's fix wave, G1 (scalpel-2#5): a box over the link says its save was kept only once the machine took it.
describe('a box over the link that saves at once', () => {
  it('a covered terminal waits for the machine’s save and reports a refused write', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    resetRemoteLaneBStore();
    overRl2(R, {}, 'A');
    try {
      const store = over();
      const box = mountComposer(R, store.client, { overLink: true, covered: true });
      await box.restored();
      store.hold(SET);
      const a = attach(store);
      await waitFor(() => expect(store.held(SET)).toHaveLength(1));
      await settle();
      expect(a.said).toBeNull();
      await store.held(SET)[0]!.answer({ ok: false, error: { code: 'host_unavailable', message: 'the machine is offline' } });
      expect(await a.done).toEqual(unconfirmed);
      box.unmount();
    } finally {
      leaveRl2();
    }
  });

  it.each(['takes it', 'does not take it'] as const)('says nothing before the machine answers, then what its read back holds (the machine %s)', async (machine) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {}); // the queue says a save was not kept, as it does
    const store = over();
    store.put(EARLIER);
    const box = mountComposer(R, store.client, { overLink: true, covered: true });
    await box.restored();
    store.hold(SET);
    const a = attach(store);
    await waitFor(() => expect(store.held(SET)).toHaveLength(1));
    await settle();
    expect(a.said).toBeNull();
    expect(a.lines()).toEqual([]);
    await store.held(SET)[0]!.answer(machine === 'takes it' ? undefined : { ok: false, error: { code: 'host_unavailable', message: 'the machine is offline' } });
    expect(await a.done).toEqual(machine === 'takes it' ? added : unconfirmed); // fix wave 3: read back, the window still holding it
    expect(a.lines()).toHaveLength(1);
    box.unmount();
  });
});

// The delta review's fix wave, H1: "Added" only where a document the machine took holds the block. The window's queued
// draft is a document to keep, never proof that it was kept.
describe('a box over the link whose saves the machine refuses', () => {
  it('a covered box that leaves while its save is out, both its save and its flush refused: never added', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {}); // the queue says a save was not kept, as it does
    const OFFLINE = { ok: false as const, error: { code: 'host_unavailable' as const, message: 'the machine is offline' } };
    const store = over();
    store.put(EARLIER);
    const box = mountComposer(R, store.client, { overLink: true, covered: true });
    await box.restored();
    store.hold(SET);
    const a = attach(store);
    await waitFor(() => expect(store.held(SET)).toHaveLength(1));
    box.unmount(); // its flush holds the block, queued behind the save
    store.failWrites(OFFLINE);
    await store.held(SET)[0]!.answer(OFFLINE);
    expect(await a.done).toEqual(unconfirmed);
    expect(store.doc()).toEqual(EARLIER); // the machine took nothing
    expect(a.lines()).toHaveLength(1);
  });
});

// Fix wave 3: every remote draft write goes through the session's one queue, so nothing overtakes and nothing is
// overtaken; "Added" is said on a read-back that holds the block. Each case starts with a write ahead of the box's in the
// session's order (a take-back's, here), held, so the box's saves queue behind it.
describe('one queue for a box over the link', () => {
  async function boxBehindAWrite(store: DraftStoreFake, options: { onSubmit?: (s: Serialized) => Promise<boolean> } = {}) {
    fakeClock();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    store.put(EARLIER);
    const box = mountComposer(R, store.client, { overLink: true, covered: true, ...(options.onSubmit && { onSubmit: options.onSubmit }) });
    await box.restored();
    store.hold(SET);
    void saveRemoteDraftOnce(store.client, R, { doc: EARLIER, attachments: [], updatedAt: '2026-11-17T12:30:00.000Z' }, store.revision());
    await settle();
    expect(store.held(SET)).toHaveLength(1);
    return box;
  }
  const settleAll = async () => {
    for (let i = 0; i < 10; i++) await settle();
  };

  it('a send’s clear is the last word: an attach’s save handed before it never lands after it', async () => {
    const store = over();
    const sends = heldSends();
    const box = await boxBehindAWrite(store, { onSubmit: sends.onSubmit });
    await box.type(TYPED);
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS); // the typing's save, queued
    const a = attach(store);
    await settle();
    box.send();
    await settle();
    expect(sends.sent).toHaveLength(1);
    await sends.answer(true); // the send's clear, queued
    await store.held(SET)[0]!.answer();
    await settleAll();
    await a.done;
    expect(store.doc()).toBeNull(); // cleared: the sent message is not back as a draft
  });

  it('a machine that keeps no drafts hands the newest document to this window, not the attach’s older one', async () => {
    const store = over();
    const box = await boxBehindAWrite(store);
    const a = attach(store);
    await settle();
    await box.type(TYPED); // newer than the attach's save
    await vi.advanceTimersByTimeAsync(DRAFT_DELAY_MS);
    store.refuseDrafts();
    await store.held(SET)[0]!.answer(NOT_OFFERED);
    await settleAll();
    await a.done;
    const kept = await rememberingRemoteDrafts(ipcDrafts(store.client, R), R, () => true, store.client).load();
    const doc = (kept as Draft).doc as ComposerDoc;
    expect(attachedIn(doc)).toHaveLength(1);
    expect(textOf(doc)).toContain(TYPED.trim());
    box.unmount();
  });
});
