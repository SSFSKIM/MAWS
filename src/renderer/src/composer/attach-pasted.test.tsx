// "Attach selection to chat", the hand-over (UX wave U6b-5a, M2; docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5-rest-
// of-keyboard.md, S1, decisions 8 and 30 to 33), for a session on this Mac. One attach's block goes to whoever is the
// authority over the session's draft (a mounted composer, else the store), at most once, keeping what the person typed,
// and says `added` only once the authority holds it. Each case that holds an answer open uses a store with the real
// store's rule for `replaces` (`test-support/attach.tsx`), so a write the test lets land changes what a later read
// answers; each ends on the three claims: the authority's final document holds exactly one block of the attach, it holds
// what the person typed, and the outcome was said once, at the end, and not before.
import { cleanup, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { DRAFT_CLAIM, STALE_DRAFT_WORDS, type Draft } from '@shared/ipc/schema/session';
import { REQUEST_TIMEOUT_MS } from '@shared/host/host-supervisor';
import { at } from '../../../../test/support/machine';
import { resetReaderRows } from '../lane-b/reader-rows';
import { queueFirstSend, takeFirstSend } from '../sessions/remote-spawn';
import { useSetup } from '../sessions/store';
import { resetCatalogStore } from '../stores/catalog';
import { resetComposerStore } from '../stores/composer';
import { useSessions } from '../stores/sessions';
import { attachedIn, attachOf, draftStore, heldSends, heldWrite, holdsOnce, mountComposer, settle, staleRounds, textOf, TIMEOUT, type DraftStoreFake } from '../test-support/attach';
import { ATTACH_ROUNDS, attachDeadlineMs, COMMAND_BOUND_HERE_MS, type AttachOutcome } from './attach-pasted';
import { applyIntent, resetIntents } from '../stores/intents';
import { forgetSubmissions, ipcDrafts } from './editor/controller';
import { docOf, paragraph, textNode, type ComposerDoc } from './editor/doc';
import { resetRemoteDrafts } from './editor/drafts';

const S = at('app-attach-here' as AppSessionId);
const S2 = at('app-attach-control' as AppSessionId);
const SET = 'session.drafts.set' as const;
const GET = 'session.drafts.get' as const;
const EARLIER = docOf([paragraph(textNode('earlier words'))]);
const TYPED = ' typed words';
const STALE = { ok: false as const, error: { code: 'internal' as const, message: STALE_DRAFT_WORDS } };
const added: AttachOutcome = { kind: 'added' };
const unconfirmed: AttachOutcome = { kind: 'unconfirmed' };
const refused = (why: Extract<AttachOutcome, { kind: 'refused' }>['why']): AttachOutcome => ({ kind: 'refused', why });

const attach = (store: DraftStoreFake, session: AppSessionId = S) => attachOf(store, session);

beforeEach(() => {
  resetComposerStore();
  resetCatalogStore();
  resetRemoteDrafts();
  resetReaderRows();
});
afterEach(() => {
  cleanup();
  forgetSubmissions();
  useSetup.setState({ intents: new Map() });
  useSessions.setState({ records: new Map(), engine: new Map() });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a composer mounted at the press', () => {
  it('where a card holds its box, takes the block at the end and saves at once; the line comes after the port’s answer, not before', async () => {
    const store = draftStore(S);
    store.put(EARLIER);
    const box = mountComposer(S, store.client, { covered: true });
    await box.restored();
    store.hold(SET);
    const a = attach(store);
    const save = await heldWrite(store);
    a.holds((save.input as { draft: Draft }).draft.doc as ComposerDoc, 'earlier words');
    await settle();
    expect(a.said).toBeNull();
    expect(a.lines()).toEqual([]); // held: nothing said before the port's answer
    expect(box.content().contains(document.activeElement)).toBe(false);
    await save.answer();
    expect(await a.done).toEqual(added);
    expect(a.lines()).toHaveLength(1);
    a.holds(store.doc(), 'earlier words');
  });

  it('that is sending ends busy at once, and nothing of the block is written anywhere', async () => {
    const store = draftStore(S);
    store.put(EARLIER);
    const sends = heldSends();
    const box = mountComposer(S, store.client, { onSubmit: sends.onSubmit });
    await box.restored();
    box.send();
    await waitFor(() => expect(sends.sent).toHaveLength(1));
    expect(await attach(store).done).toEqual(refused('busy'));
    expect(store.reads()).toBe(1);
    expect(store.writes()).toEqual([]);
    expect(attachedIn(box.editor().doc())).toEqual([]);
    await sends.answer(false);
  });
});

// RW6: the words of a message on its way, still going to the store as its draft
describe('a message’s words on their way to the store', () => {
  // the defect: they are a draft to it, so the block joins a message that is being sent, and both are the next box's
  it('are no draft to put the block into', async () => {
    const store = draftStore(S);
    const version = new Date().toISOString();
    applyIntent({ id: 'i-1', kind: 'message', to: S, machine: null, pressedAt: 0, stands: 'out', asking: false, hold: null, why: null, code: null, press: 1, hidden: false, after: false, less: false, doubt: false, text: 'being sent', doc: null, draft: version, messageUuid: null, queueId: null, waitable: false, until: null, back: false, seen: false, request: null, appearance: null, lane: null });
    store.hold(SET);
    void ipcDrafts(store.client, S).save({ doc: docOf([paragraph(textNode('being sent'))]), attachments: [], updatedAt: version });
    const save = await heldWrite(store);
    const a = attach(store);
    await save.answer();
    expect(await a.done).toEqual(added);
    expect(JSON.stringify(store.doc())).not.toContain('being sent');
    holdsOnce(store.doc());
    resetIntents();
  });
});

// Finding 2: the store's write held open while a composer for the session mounts and is used.
describe('the hand-over, a write held while a composer comes', () => {
  async function pressedWithWriteHeld() {
    const store = draftStore(S);
    store.put(EARLIER);
    store.hold(SET);
    const a = attach(store);
    const write = await heldWrite(store);
    return { store, a, write };
  }

  it('a composer mounts and the person types in it, the write released after', async () => {
    const { store, a, write } = await pressedWithWriteHeld();
    const box = mountComposer(S, store.client);
    await box.restored();
    await box.type(TYPED);
    await settle();
    expect(a.said).toBeNull();
    await write.answer();
    expect(await a.done).toEqual(added);
    holdsOnce(box.editor().doc(), 'earlier words', TYPED);
    box.unmount();
    holdsOnce(store.doc(), 'earlier words', TYPED);
  });

  it('a composer mounts, the person types and sends (the write released after): the message holds no block, the box holds it after', async () => {
    const { store, a, write } = await pressedWithWriteHeld();
    const sends = heldSends();
    const box = mountComposer(S, store.client, { onSubmit: sends.onSubmit });
    await box.restored();
    await box.type(TYPED);
    box.send();
    await waitFor(() => expect(sends.sent).toHaveLength(1));
    await write.answer();
    await settle();
    expect(a.said).toBeNull(); // a send is in flight: the loop waits for it and says nothing
    await sends.answer(true);
    expect(await a.done).toEqual(added);
    expect(sends.sent[0]!.display).toBe(`earlier words${TYPED}`);
    expect(sends.sent[0]!.pastedContents).toEqual({});
    holdsOnce(box.editor().doc());
    box.unmount();
    holdsOnce(store.doc());
    expect(textOf(store.doc())).not.toContain('typed words'); // sent, so gone from the draft
  });

  it('a composer mounts, the person types, and it unmounts, its flush going after the held write', async () => {
    const { store, a, write } = await pressedWithWriteHeld();
    const box = mountComposer(S, store.client);
    await box.restored();
    await box.type(TYPED);
    box.unmount();
    await write.answer(); // the flush, behind it in the session's order, goes over it, and the attach's next round finds that
    expect(await a.done).toEqual(added);
    expect(a.lines()).toHaveLength(1);
    a.holds(store.doc(), 'earlier words', TYPED);
  });

  // The delta review: a send outlives its composer and writes the draft when it settles.
  it.each([
    ['accepted', true],
    ['refused', false],
  ] as const)('a send that outlives its composer, %s: the loop says nothing while it is held, and the draft ends holding the block once', async (_how, accepted) => {
    const { store, a, write } = await pressedWithWriteHeld();
    const sends = heldSends();
    const box = mountComposer(S, store.client, { onSubmit: sends.onSubmit });
    await box.restored();
    await box.type(TYPED);
    box.send();
    await waitFor(() => expect(sends.sent).toHaveLength(1));
    box.unmount();
    await write.answer(); // accepted: the block is kept, but a send is in flight
    await settle();
    expect(a.said).toBeNull();
    expect(a.lines()).toEqual([]);
    await sends.answer(accepted);
    expect(await a.done).toEqual(added);
    expect(a.lines()).toHaveLength(1);
    if (accepted) {
      a.holds(store.doc());
      expect(textOf(store.doc())).not.toContain('typed words');
    } else a.holds(store.doc(), 'earlier words', TYPED);
  });
});

// Finding 3: a write whose answer is not definite is settled by a read, or the person is told MAWS could not confirm.
describe('an answer that is not definite', () => {
  it('a write that landed and was answered timeout is found by the next read, and not written again', async () => {
    const store = draftStore(S);
    store.put(EARLIER);
    store.hold(SET);
    const a = attach(store);
    const write = await heldWrite(store);
    write.land();
    await write.answer(TIMEOUT);
    expect(await a.done).toEqual(added);
    expect(store.writes()).toHaveLength(1);
    holdsOnce(store.doc(), 'earlier words');
  });

  it('a write that was lost is written again, once; the lost one landing late is refused', async () => {
    const store = draftStore(S);
    store.put(EARLIER);
    store.hold(SET);
    const a = attach(store);
    const write = await heldWrite(store);
    await write.answer(TIMEOUT); // never landed
    expect(await a.done).toEqual(added);
    expect(store.writes()).toHaveLength(2);
    expect(write.land().ok).toBe(false); // it named the revision the second write replaced
    holdsOnce(store.doc(), 'earlier words');
  });

  it('a write answered timeout and not landed, with every later read failing, ends unconfirmed; it lands after all, once', async () => {
    const store = draftStore(S);
    store.put(EARLIER);
    store.hold(SET);
    const a = attach(store);
    const write = await heldWrite(store);
    store.failReads({ ok: false, error: { code: 'host_unavailable', message: 'the service is not running' } });
    await write.answer(TIMEOUT);
    expect(await a.done).toEqual(unconfirmed);
    expect(attachedIn(store.doc())).toEqual([]);
    write.land(); // it lands after all
    holdsOnce(store.doc(), 'earlier words');
  });
});

// The delta review: while a write of the block is unaccounted for, no end is a refusal. The control: the same refusal
// with no write unaccounted for ends as that refusal.
describe('an unaccounted write', () => {
  async function afterAWrite(session: AppSessionId, answer: 'timeout' | 'stale', between: (store: DraftStoreFake) => Promise<void> | void) {
    const store = draftStore(session);
    store.put(EARLIER);
    store.hold(SET);
    const a = attach(store, session);
    const write = await heldWrite(store);
    await between(store);
    await write.answer(answer === 'timeout' ? TIMEOUT : STALE);
    return { store, outcome: await a.done };
  }

  it('the next round’s write is refused because a message is being taken back', async () => {
    const stage = (store: DraftStoreFake) => store.put({ ...EARLIER, attrs: { ...EARLIER.attrs, takeBack: { name: 'n-1', by: 'uuid', at: '2026-11-17T10:00:00.000Z' } } });
    const held = await afterAWrite(S, 'timeout', stage);
    expect(held.outcome).toEqual(unconfirmed);
    const control = await afterAWrite(S2, 'stale', stage);
    expect(control.outcome).toEqual(refused('taking-back'));
    expect(control.store.accepted()).toBe(0);
  });
});

describe('the last read', () => {
  it('after three stale rounds is a fourth read and no fourth write; no block there and none unaccounted for is changed', async () => {
    const store = draftStore(S);
    store.put(EARLIER);
    staleRounds(store, ATTACH_ROUNDS);
    expect(await attach(store).done).toEqual(refused('changed'));
    expect(store.reads()).toBe(ATTACH_ROUNDS + 1);
    expect(store.writes()).toHaveLength(ATTACH_ROUNDS);
    expect(store.accepted()).toBe(0);
    expect(attachedIn(store.doc())).toEqual([]);
  });
});

describe('the store’s round', () => {
  it('appends to a newer draft another writer kept between its read and its write, naming that one', async () => {
    const store = draftStore(S);
    store.put(EARLIER);
    const first = store.revision();
    store.afterNextRead(() => store.put(docOf([paragraph(textNode('newer words'))])));
    const a = attach(store);
    expect(await a.done).toEqual(added);
    const [stale, taken] = store.writes();
    expect(stale!.replaces).toBe(first);
    expect(taken!.replaces).not.toBe(first);
    holdsOnce(store.doc(), 'newer words');
    expect(textOf(store.doc())).not.toContain('earlier words');
  });

  it('names a draft’s revision, and the claim form where none is kept, cleared or never written', async () => {
    const kept = draftStore(S);
    kept.put(EARLIER);
    const revision = kept.revision();
    expect(await attach(kept).done).toEqual(added);
    expect(kept.writes()[0]!.replaces).toBe(revision);

    const never = draftStore(S);
    expect(await attach(never).done).toEqual(added);
    expect(never.writes()[0]!.replaces).toBe(DRAFT_CLAIM);
    holdsOnce(never.doc());

    const cleared = draftStore(S);
    cleared.put(null);
    expect(await attach(cleared).done).toEqual(added);
    expect(cleared.writes()[0]!.replaces).toBe(DRAFT_CLAIM);
    holdsOnce(cleared.doc());
  });
});

// The named question: a terminal can belong to a session that has not started.
describe('a session that has not started', () => {
  const intent = { appSessionId: S } as never;
  const record = { appId: S, title: { text: 'A chat' }, holder: { kind: 'self' } } as never;
  it('while it starts, is refused where the store is the authority, with nothing read', async () => {
    useSetup.setState({ intents: new Map([[S, intent]]) });
    useSessions.setState({ records: new Map([[S, record]]), engine: new Map() });
    const store = draftStore(S);
    expect(await attach(store).done).toEqual(refused('not-started'));
    expect(store.reads()).toBe(0);
    expect(store.writes()).toEqual([]);
    const box = mountComposer(S, store.client, { port: { load: async () => null, save: async () => true } });
    await box.restored();
    expect(await attach(store).done).toEqual({ kind: 'taken' }); // its mounted composer takes it, as a paste
    holdsOnce(box.editor().doc());
  });
});

// The re-check's bound on the whole hand-over, with the suite's fake clock.
describe('the deadline', () => {
  it('counts a command here at main’s own bound on it', () => {
    expect(COMMAND_BOUND_HERE_MS).toBe(REQUEST_TIMEOUT_MS); // main's bound on a host-owned command, which the renderer cannot import
  });

  async function sendingForever(store: DraftStoreFake) {
    const sends = heldSends();
    const box = mountComposer(S, store.client, { onSubmit: sends.onSubmit });
    await box.restored();
    await box.type(TYPED);
    box.send();
    expect(sends.sent).toHaveLength(1); // the submission is handed in the same turn
    return box;
  }

  it('cuts a wait on a send that never settles: busy when no write of the block was sent, said only then', async () => {
    vi.useFakeTimers();
    const store = draftStore(S);
    store.put(EARLIER);
    store.hold(GET);
    const a = attach(store);
    await settle();
    await sendingForever(store);
    await store.held(GET)[0]!.answer(); // a composer came: the round is not believed, and nothing is written
    await vi.advanceTimersByTimeAsync(attachDeadlineMs(false) - 1);
    expect(a.said).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(a.said).toEqual(refused('busy'));
    expect(store.writes()).toEqual([]);
  });
});

// Decision Log 14 (M2's task review): each case loses the block, puts it in twice, or says a false "not added" or
// nothing, without its fix.
describe('the task review’s findings (Decision Log 14)', () => {
  it('(i) a departed composer’s save is not believed: the composer after it, typed in before its restore, ends holding the block once', async () => {
    const store = draftStore(S);
    store.put(EARLIER);
    const first = mountComposer(S, store.client, { covered: true });
    await first.restored();
    store.hold(SET); // the covered composer's immediate save
    const a = attach(store);
    const save = await heldWrite(store);
    first.unmount();
    const second = mountComposer(S, store.client);
    await second.type(TYPED); // before its restore, which is this window's own newest save, still to be taken
    await save.answer(); // the departed composer's save is kept
    await settle();
    expect(await a.done).toEqual(added);
    second.unmount(); // its final flush
    await settle();
    expect(a.lines()).toHaveLength(1);
    a.holds(store.doc(), TYPED);
  });

  it('(ii) a send that carried the block ends added, and the block is not put in again, the write’s reply lost', async () => {
    const store = draftStore(S);
    store.put(EARLIER);
    store.hold(SET);
    const a = attach(store);
    const write = await heldWrite(store);
    write.land(); // the store keeps the block; its reply is held
    const sends = heldSends();
    const box = mountComposer(S, store.client, { onSubmit: sends.onSubmit });
    await box.restored();
    a.holds(box.editor().doc(), 'earlier words'); // restored with the block
    box.send();
    await waitFor(() => expect(sends.sent).toHaveLength(1));
    await sends.answer(true); // the box is cleared, the block sent with the message
    await write.answer(TIMEOUT);
    expect(await a.done).toEqual(added);
    expect(Object.keys(sends.sent[0]!.pastedContents)).toHaveLength(1);
    expect(attachedIn(box.editor().doc())).toEqual([]);
    box.unmount();
    await settle();
    expect(attachedIn(store.doc())).toEqual([]);
    expect(a.lines()).toHaveLength(1);
  });
});

// The branch panel's fix wave, G1: an attach never writes over a draft it has not read, and never says a place holds the
// block that it did not save to. G2: the keyboard goes to the box only where it still can, after the restore.
describe('the branch panel’s fix wave (G1, G2)', () => {
  const NOT_WRITTEN = { ok: false as const, error: { code: 'internal' as const, message: 'the index could not be written' } };

  it('a box whose restore read fails: a failed read is no draft, and nothing is written over the one kept', async () => {
    const store = draftStore(S);
    store.put(EARLIER);
    store.hold(GET); // the box's restore
    mountComposer(S, store.client, { covered: true });
    const a = attach(store);
    await waitFor(() => expect(store.held(GET)).toHaveLength(1));
    await store.held(GET)[0]!.answer(TIMEOUT);
    expect(await a.done).toEqual(refused('failed'));
    expect(store.writes()).toEqual([]);
    expect(store.doc()).toEqual(EARLIER);
    expect(a.lines()).toHaveLength(1);
  });

  it('a box’s save that fails keeps what it holds to save: its unmount saves the typing and the block', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {}); // the port says the draft is not kept, as it does
    const store = draftStore(S);
    store.put(EARLIER);
    const box = mountComposer(S, store.client, { covered: true });
    await box.restored();
    await box.type(TYPED); // a pending write of the box's
    store.hold(SET);
    const a = attach(store);
    const save = await heldWrite(store);
    await save.answer(NOT_WRITTEN);
    expect(await a.done).toEqual(refused('unsaved'));
    box.unmount(); // its flush
    await settle();
    a.holds(store.doc(), 'earlier words', TYPED);
  });

  it('a box taken over by a take-back in hand puts nothing in', async () => {
    const store = draftStore(S);
    store.put(EARLIER);
    const box = mountComposer(S, store.client, { covered: true, takingBack: () => true });
    await box.restored();
    expect(await attach(store).done).toEqual(refused('taking-back'));
    expect(attachedIn(box.editor().doc())).toEqual([]);
    expect(store.writes()).toEqual([]);
  });

  describe('the keyboard after the restore', () => {
    const terminalHasTheKeyboard = () => {
      const terminal = document.createElement('textarea'); // where xterm holds the keyboard
      const sidebar = document.createElement('button');
      document.body.append(terminal, sidebar);
      terminal.focus();
      return { terminal, sidebar };
    };

    it.each(['the person moved the keyboard', 'nothing changed'] as const)('a press whose box restores late, when %s', async (meanwhile) => {
      const store = draftStore(S);
      store.put(EARLIER);
      store.hold(GET);
      const box = mountComposer(S, store.client);
      const { terminal, sidebar } = terminalHasTheKeyboard();
      const a = attach(store);
      await waitFor(() => expect(store.held(GET)).toHaveLength(1));
      if (meanwhile === 'the person moved the keyboard') sidebar.focus();
      await store.held(GET)[0]!.answer();
      const outcome = await a.done;
      if (meanwhile === 'nothing changed') {
        expect(outcome).toEqual({ kind: 'taken' });
        expect(box.content().contains(document.activeElement)).toBe(true);
        expect(a.lines()).toEqual([]);
      } else {
        expect(outcome).toEqual(added); // saved at once, and said
        a.holds(store.doc(), 'earlier words');
        expect(a.lines()).toHaveLength(1);
        expect(document.activeElement).toBe(sidebar);
      }
      terminal.remove();
      sidebar.remove();
    });
  });
});

// The delta review's fix wave, H4: where the keyboard was is read as the attach begins, before any wait.
describe('the keyboard at the press, across a first send’s wait', () => {
  it('a keyboard the person moved while the attach waited is not taken back', async () => {
    const store = draftStore(S);
    store.put(EARLIER);
    const box = mountComposer(S, store.client);
    await box.restored();
    const terminal = document.createElement('textarea');
    const sidebar = document.createElement('button');
    document.body.append(terminal, sidebar);
    terminal.focus();
    queueFirstSend(S); // a first send still to go: the attach waits for it
    const a = attach(store);
    await settle();
    sidebar.focus(); // the person moves on
    takeFirstSend(S); // it went
    expect(await a.done).toEqual(added); // at the end, saved, and said
    expect(document.activeElement).toBe(sidebar);
    a.holds(store.doc(), 'earlier words');
    terminal.remove();
    sidebar.remove();
  });
});
