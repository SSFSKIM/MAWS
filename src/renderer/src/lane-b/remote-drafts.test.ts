// A lane B session's draft on its machine (P5 O8 M6a, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md,
// Interfaces §P; the architect's ruling 2 on `session.reader.update`; Task 2's item 6): where the machine keeps each
// member's draft it is saved there, one save of a session after another, each on top of the draft it replaces (M6a's
// branch review, F1), and loads back after a relaunch; where it doesn't (`not-offered`), this run's memory keeps it
// exactly as before (`rememberingRemoteDrafts`).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { STALE_DRAFT_WORDS, type Draft } from '@shared/ipc/schema/session';
import { addressOf } from '@shared/machine/address';
import { fakeClient, type FakeClient } from '../../../../test/support/fake-client';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import { overRl2, leaveRl2 } from '../test-support/code-disk';
import { sessionDrafts, ipcDrafts, type DraftPort } from '../composer/editor/controller';
import { docOf, paragraph, textNode } from '../composer/editor/doc';
import { createDraftWriter, rememberingRemoteDrafts, rememberRemoteDraft, resetRemoteDrafts } from '../composer/editor/drafts';
import { readerRowsOf, resetReaderRows } from './reader-rows';
import { draftStore, TIMEOUT } from '../test-support/attach';
import { forgetDraftRecovery, resumeRemoteDraft, checkKept, clearDraftVersion, dropRemoteDraftSaves, readRemoteDraft, REMOTE_DRAFT_RETRY_MS, REMOTE_DRAFT_WORDS, tookRemoteDraft, unsavedRemoteDraft } from './remote-drafts';
import { WITHHELD_ATTACHMENTS } from '@shared/sessions/draft-fit';
import { followIntents, resetIntents } from '../stores/intents';
import { useNotices } from '../stores/notices';
import { useMachines } from '../stores/machines';

const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
const NOT_OFFERED = { refusal: 'not-offered' };
const PAPER = { id: 'a1', name: 'paper.pdf' }; // an attachment a machine's read left there, as WITHHELD_ATTACHMENTS names it
let written = 0; // each draft its own `updatedAt`, as the composer stamps each write
const draft = (text: string): Draft => {
  written += 1;
  return { doc: docOf([paragraph(textNode(text))]), attachments: [], updatedAt: new Date(Date.UTC(2026, 10, 7, 10, 0, 0, written)).toISOString() };
};
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
type Saved = { appSessionId: AppSessionId; draft: Draft | null; replaces: string | null };
const textOf = (d: Draft | null | undefined) => (d === null || d === undefined ? null : JSON.stringify(d.doc).match(/"text":"([^"]*)"/)?.[1]);
const local = () => ({ load: vi.fn(async (): Promise<Draft | null> => null), save: vi.fn() });
const portOf = (fake: FakeClient) => rememberingRemoteDrafts(local(), REMOTE, () => true, fake.client);
const relaunch = () => {
  resetRemoteDrafts();
  resetReaderRows();
};

beforeEach(() => {
  relaunch();
  useNotices.setState({ notices: [] });
  useMachines.getState().applyRoster([{ ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-11-07T10:00:00.000Z', generation: 1, carrier: 'relay' }]);
});

describe('a machine that keeps each member’s draft', () => {
  // The machine's index: this member's own draft, which outlives the app's run. What a late, a stale or a cleared save
  // leaves there is test/lane-b/drafts-enumerated.test.ts's, over the real index.
  function machineKeeping() {
    let kept: Draft | null = null;
    let answered = 0;
    const fake = fakeClient({ 'session.drafts.get': () => kept });
    const saved = () => fake.invoked('session.drafts.set') as Saved[];
    return {
      fake,
      saved,
      kept: () => kept,
      /** The oldest save out lands. */
      take: async () => {
        const input = saved()[answered]!;
        answered += 1;
        kept = input.draft;
        await fake.reply('session.drafts.set', undefined);
        await flush();
      },
      /** The oldest save out never reaches the machine. */
      lose: async () => {
        answered += 1;
        await fake.fail('session.drafts.set', 'Not sent: mini doesn’t answer', 'host_unavailable');
      },
    };
  }

  it('saves a stranded terminal edit once its view is verified again, without another keystroke', async () => {
    const machine = machineKeeping();
    const port = portOf(machine.fake);
    port.save(draft('before the cut'));
    await flush();
    await machine.take();
    port.save(draft('typed offline'));
    await flush();
    await machine.lose();
    await flush();
    resumeRemoteDraft(machine.fake.client, REMOTE);
    await flush();
    expect(machine.fake.pending('session.drafts.set')).toBe(1);
    await machine.take();
    relaunch();
    expect(textOf(await portOf(machine.fake).load())).toBe('typed offline');
  });

  it.each(['box', 'send'])('uses the terminal’s clear receipt for the next edit without another read: %s', async (where) => {
    const id = addressOf(OTHER_MACHINE, 'engine-t' as AppSessionId);
    overRl2(id, {}, 'A');
    try {
      const prior = draft('before clear');
      const fake = fakeClient({ 'session.drafts.get': prior, 'session.terminalDraft.set': { cleared: 'clear-receipt' }, 'session.drafts.set': undefined });
      const port = sessionDrafts(fake.client, id);
      port.took?.((await port.load()) as Draft);
      if (where === 'box') await port.save(null);
      else await clearDraftVersion(fake.client, id, prior.updatedAt, 0);
      await flush();
      await port.save(draft('after clear'));
      await flush();
      expect(fake.invoked('session.drafts.get')).toHaveLength(1);
      expect(fake.invoked('session.terminalDraft.set')).toContainEqual({ session: 'engine-t', draft: null, replaces: prior.updatedAt });
      expect(fake.invoked('session.drafts.set').at(-1)).toMatchObject({ replaces: 'clear-receipt' });
    } finally {
      leaveRl2();
    }
  });

  it('keeps the second coalesced edit when access is lost after the first was taken', async () => {
    const machine = machineKeeping();
    const port = portOf(machine.fake);
    port.save(draft('first'));
    const latest = draft('second');
    port.save(latest);
    await flush();
    await machine.take();
    expect(machine.fake.pending('session.drafts.set')).toBe(1);
    forgetDraftRecovery((id) => id === REMOTE);
    await machine.lose();
    await flush();
    resumeRemoteDraft(machine.fake.client, REMOTE);
    expect(await port.load()).toEqual(latest);
    expect(machine.saved()).toHaveLength(2);
  });

  it('keeps a new edit apart when the prerequisite read after a clear failed offline', async () => {
    const fake = fakeClient();
    const port = portOf(fake);
    const prior = draft('cleared');
    tookRemoteDraft(REMOTE, prior);
    port.save(null);
    await fake.reply('session.drafts.get', prior);
    await flush();
    await fake.reply('session.drafts.set', undefined);
    await flush();
    const latest = draft('after clearing');
    port.save(latest);
    await flush();
    await fake.fail('session.drafts.get', 'offline', 'host_unavailable');
    await flush();
    resumeRemoteDraft(fake.client, REMOTE);
    await flush();
    expect(fake.pending('session.drafts.get')).toBe(1);
    await fake.reply('session.drafts.get', { ...draft('clear'), doc: null });
    await flush();
    expect(fake.pending('session.drafts.set')).toBe(0);
    expect(fake.invoked('intent.unkept')).toContainEqual({ to: REMOTE, held: true });
    expect(useNotices.getState().notices.at(-1)?.text).toContain("couldn't check the draft on mini");
    expect(await port.load()).toEqual(latest);
  });

  it('keeps the reconnect base through a timeout and never revives an intervening clear', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const fake = fakeClient();
      const port = portOf(fake);
      const latest = draft('before the cut');
      port.save(latest);
      await fake.reply('session.drafts.get', null);
      await flush();
      await fake.fail('session.drafts.set', 'offline', 'host_unavailable');
      await flush();
      resumeRemoteDraft(fake.client, REMOTE);
      await flush();
      await fake.fail('session.drafts.get', 'still slow', 'timeout');
      await flush();
      await vi.advanceTimersByTimeAsync(REMOTE_DRAFT_RETRY_MS);
      await fake.reply('session.drafts.get', { ...draft('clear'), doc: null });
      await flush();
      expect(fake.pending('session.drafts.set')).toBe(0);
      expect(await port.load()).toEqual(latest);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a recovery read in flight cannot become the next signed-in member’s base', async () => {
    const fake = fakeClient();
    const port = portOf(fake);
    port.save(draft('member one'));
    await fake.reply('session.drafts.get', null);
    await flush();
    await fake.fail('session.drafts.set', 'offline', 'host_unavailable');
    await flush();
    resumeRemoteDraft(fake.client, REMOTE);
    await flush();
    expect(fake.pending('session.drafts.get')).toBe(1);
    relaunch();
    await fake.reply('session.drafts.get', draft('member one on another device'));
    await flush();
    portOf(fake).save(draft('member two'));
    await flush();
    expect(fake.pending('session.drafts.get')).toBe(1);
    expect(fake.pending('session.drafts.set')).toBe(0);
  });

  it.each(['edit', 'clear', 'sign-in', 'access lost'])('never overwrites a different reader or version after reconnect: %s', async (change) => {
    let kept: Draft | null = null;
    const fake = fakeClient({ 'session.drafts.get': () => kept });
    const port = portOf(fake);
    const mine = draft('typed offline');
    port.save(mine);
    await flush();
    await fake.fail('session.drafts.set', 'offline', 'host_unavailable');
    await flush();
    if (change === 'edit') kept = draft('changed elsewhere');
    if (change === 'clear') kept = { ...draft('gone'), doc: null };
    if (change === 'sign-in') relaunch();
    if (change === 'access lost') forgetDraftRecovery((id) => id === REMOTE);
    resumeRemoteDraft(fake.client, REMOTE);
    await flush();
    expect(fake.invoked('session.drafts.set')).toHaveLength(1);
    if (change !== 'sign-in') expect(await port.load()).toEqual(mine);
  });

  it('sends one session’s saves one after another, the newest of those waiting, and loads what was typed meanwhile', async () => {
    const machine = machineKeeping();
    const port = portOf(machine.fake);
    port.save(draft('one'));
    port.save(draft('one two'));
    port.save(draft('one two three'));
    await flush();
    expect(machine.fake.pending('session.drafts.set')).toBe(1); // the next waits for the machine's answer
    const reads = machine.fake.invoked('session.drafts.get').length;
    expect(textOf(await portOf(machine.fake).load())).toBe('one two three'); // a remount while they go
    expect(machine.fake.invoked('session.drafts.get')).toHaveLength(reads);
    await machine.take();
    expect(machine.saved().map((input) => [textOf(input.draft), input.replaces])).toEqual([['one', null], ['one two three', machine.saved()[0]!.draft!.updatedAt]]);
    await machine.take();
    expect(textOf(machine.kept())).toBe('one two three');
    expect(machine.fake.pending('session.drafts.set')).toBe(0);
    expect(textOf(await portOf(machine.fake).load())).toBe('one two three'); // read from the machine again
    expect(machine.fake.invoked('session.drafts.get')).toHaveLength(reads + 1);
  });

  it('keeps a save the machine couldn’t take for this run’s loads, until a later one is taken', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const machine = machineKeeping();
    const port = portOf(machine.fake);
    port.save(draft('not lost'));
    await flush();
    await machine.lose();
    expect(warn).toHaveBeenCalledOnce();
    expect(readerRowsOf(REMOTE)).toBe('kept'); // its read before the save was answered
    const reads = machine.fake.invoked('session.drafts.get').length;
    expect(textOf(await portOf(machine.fake).load())).toBe('not lost');
    expect(machine.fake.invoked('session.drafts.get')).toHaveLength(reads);
    port.save(draft('not lost, and more'));
    await flush();
    await machine.take();
    expect(textOf(machine.kept())).toBe('not lost, and more');
    expect(textOf(await portOf(machine.fake).load())).toBe('not lost, and more');
    warn.mockRestore();
  });

  // M6a's branch review, F3: the composer keeps up to 4 MiB of attachments in a draft, base64 in its document, past what
  // one act carries; the text is kept there whatever they weigh, and what doesn't fit stays in this run, said once
  it('keeps the text there and a 3 MiB PDF in this run, saying so once', async () => {
    const machine = machineKeeping();
    const port = portOf(machine.fake);
    const pdf = { id: 'a1', kind: 'document', name: 'paper.pdf', mediaType: 'application/pdf', bytes: 3 * 1024 * 1024, data: 'A'.repeat(4 * 1024 * 1024), persisted: true };
    const withPdf = (text: string): Draft => { const d = draft(text); return { ...d, doc: { ...(d.doc as object), attrs: { attachments: [pdf] } } }; };
    const typed = withPdf('read this');
    expect(new TextEncoder().encode(JSON.stringify({ appSessionId: REMOTE, draft: typed })).length).toBeGreaterThan(4 * 1024 * 1024); // the case that was refused
    port.save(typed);
    await flush();
    const sent = machine.saved()[0]!.draft!;
    expect([textOf(sent), (sent.doc as { attrs: { attachments: unknown[] } }).attrs.attachments]).toEqual(['read this', []]);
    await machine.take();
    expect(textOf(machine.kept())).toBe('read this');
    expect(await portOf(machine.fake).load()).toEqual(typed); // this run: whole
    expect(useNotices.getState().notices.map((n) => n.text)).toEqual([REMOTE_DRAFT_WORDS.keptHere(['paper.pdf'], 'mini')]);
    port.save(withPdf('read this, please'));
    await flush();
    await machine.take();
    expect(useNotices.getState().notices).toHaveLength(1); // said once for the same attachments
    relaunch();
    expect(textOf(await portOf(machine.fake).load())).toBe('read this, please'); // the text outlives the run
  });

  it('says which attachments a draft read from the machine left there', async () => {
    const fake = fakeClient();
    const load = portOf(fake).load();
    const kept = draft('read this');
    await fake.reply('session.drafts.get', { ...kept, doc: { ...(kept.doc as object), attrs: { attachments: [], [WITHHELD_ATTACHMENTS]: [PAPER] } } });
    const loaded = await load;
    expect([textOf(loaded), (loaded!.doc as { attrs: Record<string, unknown> }).attrs]).toEqual(['read this', { attachments: [] }]);
    expect(useNotices.getState().notices.map((n) => n.text)).toEqual([REMOTE_DRAFT_WORDS.leftThere(['paper.pdf'], 'mini')]);
  });

  it('loads first the document a spawn handed the session, which its first save replaces there', async () => {
    const machine = machineKeeping();
    rememberRemoteDraft(REMOTE, docOf([paragraph(textNode('handed'))]));
    expect(textOf(await portOf(machine.fake).load())).toBe('handed');
    expect(machine.fake.invoked('session.drafts.get')).toEqual([]);
    portOf(machine.fake).save(draft('handed, edited'));
    await flush();
    await machine.take();
    expect(textOf(await portOf(machine.fake).load())).toBe('handed, edited');
  });
});

describe('a machine older than M6a, which offers no drafts', () => {
  // Task 3's review, H1: another session's refusal teaches the machine's before this session's own save hears its own; a
  // save made after that goes to memory, and the queue's late refusal must not put an older draft over it
  it('keeps the newest save over a refusal heard late by a save before it', async () => {
    const fake = fakeClient();
    const port = portOf(fake);
    const other = rememberingRemoteDrafts(local(), addressOf(OTHER_MACHINE, 'app-s' as AppSessionId), () => true, fake.client);
    const loaded = port.load(); // the composer's load at its mount: nothing kept there
    await fake.reply('session.drafts.get', null);
    await loaded;
    port.save(draft('first'));
    port.save(draft('second')); // waiting behind the first
    const otherLoad = other.load();
    await fake.fail('session.drafts.get', 'refused', 'internal', NOT_OFFERED);
    await otherLoad;
    expect(readerRowsOf(REMOTE)).toBe('refused');
    expect(textOf(await port.load())).toBe('second'); // the newest handed to save, still unsaved
    const last = draft('new text');
    port.save(last); // into memory: the machine is known to refuse
    expect(await port.load()).toEqual(last);
    await fake.fail('session.drafts.set', 'refused', 'internal', NOT_OFFERED); // the first save's own refusal, late
    expect(await port.load()).toEqual(last);
    expect(fake.invoked('session.drafts.set')).toHaveLength(1);
  });

  it('an older host keeps a terminal draft here without disabling its app drafts', async () => {
    const terminal = addressOf(OTHER_MACHINE, 'engine-t' as AppSessionId);
    overRl2(terminal, {}, 'A');
    try {
      const fake = fakeClient();
      const port = sessionDrafts(fake.client, terminal);
      const pending = port.load();
      await fake.fail('session.drafts.get', 'refused', 'internal', NOT_OFFERED);
      expect(await pending).toBeNull();
      expect(readerRowsOf(REMOTE)).toBeNull();
      const mine = draft('still on this Mac');
      await port.save(mine);
      expect(await sessionDrafts(fake.client, terminal).load()).toEqual(mine);
      expect(fake.invoked('session.drafts.set')).toEqual([]);
      expect(useNotices.getState().notices.at(-1)?.text).toContain('this window');
    } finally {
      leaveRl2();
    }
  });

  it('keeps the draft in this run’s memory as before, asking nothing more once it refused, and forgets it at a relaunch', async () => {
    const fake = fakeClient();
    const port = portOf(fake);
    port.save(draft('first'));
    port.save(draft('first, then'));
    await fake.fail('session.drafts.get', 'refused', 'internal', NOT_OFFERED); // what is kept there, read before the first save
    expect(readerRowsOf(REMOTE)).toBe('refused');
    expect(textOf(await port.load())).toBe('first, then'); // the newest, which never went
    port.save(draft('more'));
    expect(textOf(await portOf(fake).load())).toBe('more');
    expect(fake.invoked('session.drafts.set')).toEqual([]);
    expect(fake.invoked('session.drafts.get')).toHaveLength(1);
    relaunch();
    const load = portOf(fake).load();
    await fake.fail('session.drafts.get', 'refused', 'internal', NOT_OFFERED);
    expect(await load).toBeNull();
  });
});

// UX wave U4a (decision 13; M3's review, finding 1): a take-back's save goes once, in the session's order with its
// ordinary saves: after those handed before it, before those handed after it, and never waiting on one handed after it
describe('a take-back’s save among the session’s ordinary saves', () => {
  const CLAIM = 'claim:no-document';
  const sent = (fake: FakeClient) => (fake.invoked('session.drafts.set') as Saved[]).map((input) => (input.replaces === CLAIM ? `claim ${textOf(input.draft)}` : textOf(input.draft)));
  const portThere = (fake: FakeClient) => rememberingRemoteDrafts(local(), REMOTE, () => true, fake.client);

  it('waits for an ordinary save out, and goes before one handed after it', async () => {
    const fake = fakeClient({ 'session.drafts.get': null });
    const port = portThere(fake);
    port.save(draft('typed'));
    await flush();
    const claim = port.save(draft('staged'), CLAIM);
    port.save(draft('typed more'));
    await flush();
    expect(sent(fake)).toEqual(['typed']);
    await fake.reply('session.drafts.set', undefined);
    await flush();
    expect(sent(fake)).toEqual(['typed', 'claim staged']);
    await fake.reply('session.drafts.set', undefined);
    await flush();
    expect(await claim).toBe(true);
    expect(sent(fake)).toEqual(['typed', 'claim staged', 'typed more']);
  });

  it.each([
    ['refused (the machine offers no drafts)', async (fake: FakeClient) => fake.fail('session.drafts.set', 'refused', 'internal', NOT_OFFERED)],
    ['dropped (a newer save went to memory)', async (fake: FakeClient) => {
      dropRemoteDraftSaves(fake.client, REMOTE);
      await fake.reply('session.drafts.set', undefined);
    }],
  ])('goes once the ordinary save before it ends %s', async (_name, end) => {
    const fake = fakeClient({ 'session.drafts.get': null });
    const port = portThere(fake);
    port.save(draft('typed'));
    await flush();
    const claim = port.save(draft('staged'), CLAIM);
    await flush();
    expect(sent(fake)).toEqual(['typed']);
    await end(fake);
    await flush();
    expect(sent(fake)).toEqual(['typed', 'claim staged']);
    await fake.reply('session.drafts.set', undefined);
    expect(await claim).toBe(true);
  });
});

// the branch panel's finding 2: a take-back's save that is taken supersedes this window's older save still pending, and
// its sending again, so the older one never lands over the message it put there
describe('a take-back’s save taken over an older save past main’s bound', () => {
  it('retires the older save and its retry: the settled message stays', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true }); // the fake client's settling, on real time
    try {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const fake = fakeClient({ 'session.drafts.get': null });
      const port = rememberingRemoteDrafts(local(), REMOTE, () => true, fake.client);
      port.save(null); // the emptied box
      await flush();
      await fake.fail('session.drafts.set', 'mini took the request but hasn’t confirmed it', 'timeout');
      await flush();
      const stage = draft('the message');
      const claim = port.save(stage, 'claim:no-document');
      await flush();
      await fake.reply('session.drafts.set', undefined);
      expect(await claim).toBe(true);
      const settled = draft('the message');
      const settle = port.save(settled, `settle:${stage.updatedAt}`);
      await flush();
      await fake.reply('session.drafts.set', undefined);
      expect(await settle).toBe(true);
      const sent = fake.invoked('session.drafts.set').length;
      await vi.advanceTimersByTimeAsync(2 * REMOTE_DRAFT_RETRY_MS);
      expect(fake.invoked('session.drafts.set')).toHaveLength(sent); // the older null is not sent again
      expect(unsavedRemoteDraft(REMOTE)).not.toBeNull(); // no older save stands for this session's draft
      warn.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });
});

// Fix wave 3 (the delta review's H2): a bridge that throws leaves the queue able to take the next save.
describe('one queue for each session’s saves', () => {
  function machineKeepingOne() {
    let kept: Draft | null = null;
    let answered = 0;
    const fake = fakeClient({ 'session.drafts.get': () => kept });
    const saved = () => fake.invoked('session.drafts.set') as Saved[];
    return {
      fake,
      kept: () => kept,
      take: async () => {
        const input = saved()[answered]!;
        answered += 1;
        kept = input.draft;
        await fake.reply('session.drafts.set', undefined);
        await flush();
      },
    };
  }

  it('a bridge that throws is a failed write: the queue is not left out, and takes the next save', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const machine = machineKeepingOne();
    let throws = true;
    const client = {
      ...machine.fake.client,
      invoke: (name: string, input: unknown, opts?: unknown) => {
        if (name === 'session.drafts.set' && throws) {
          throws = false;
          return Promise.reject(new Error('the bridge failed'));
        }
        return (machine.fake.client.invoke as (n: string, i: unknown, o?: unknown) => Promise<unknown>)(name, input, opts);
      },
    } as typeof machine.fake.client;
    const port = rememberingRemoteDrafts(local(), REMOTE, () => true, client);
    port.save(draft('one'));
    await flush();
    await flush();
    expect(textOf(unsavedRemoteDraft(REMOTE))).toBe('one'); // not taken, still this window's
    port.save(draft('one two'));
    await flush();
    await machine.take();
    expect(textOf(machine.kept())).toBe('one two');
    expect(unsavedRemoteDraft(REMOTE)).toBeUndefined();
  });
});

// RW6 (docs/doperpowers/specs/2026-12-27-rw6-operations-design.md, "Two devices, one draft"): a save names the version
// its text started from and is never put over a newer one, whichever machine keeps the draft: this Mac's own row is the
// machine's owners', which an owner's other Mac writes over the link.
describe.each([['another machine', true], ['this Mac', false]] as const)('a draft another device changed meanwhile, kept on %s', (_where, overLink) => {
  const id = overLink ? REMOTE : addressOf(TEST_MACHINE, 'app-h' as AppSessionId);
  const doc = (text: string) => docOf([paragraph(textNode(text))]);
  const setup = () => {
    const store = draftStore(id, { overLink });
    const port = (): DraftPort => (overLink ? rememberingRemoteDrafts(ipcDrafts(store.client, id), id, () => true, store.client) : ipcDrafts(store.client, id));
    const open = async () => {
      const loaded = (await port().load()) as Draft | null;
      port().took?.(loaded); // as the box does with the draft it takes in
      return textOf(loaded);
    };
    const save = async (d: Draft | null) => {
      void port().save(d);
      await flush();
    };
    return { store, open, save, kept: () => store.doc() && textOf({ doc: store.doc()!, attachments: [], updatedAt: '' }) };
  };
  const said = () => useNotices.getState().notices.map((n) => n.text);
  const reload = () => {
    const page = Object.keys(sessionStorage).map((key) => [key, sessionStorage.getItem(key)!] as const);
    relaunch();
    for (const [key, value] of page) sessionStorage.setItem(key, value);
  };

  it('a read made for a save with no base does not grant permission to replace a draft', async () => {
    const { store, open, save, kept } = setup();
    store.put(doc('unseen'));
    await save(draft('prefill'));
    expect(kept()).toBe('unseen');
    expect(await open()).toBe('prefill');
    expect(said()).toEqual([REMOTE_DRAFT_WORDS.changedThere]);
  });

  function simultaneous(first: string, second: string) {
    const stamped = (text: string) => {
      let result!: Draft;
      const writer = createDraftWriter((draft) => { result = draft!; });
      writer.change(doc(text));
      writer.flush();
      return result;
    };
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      return [stamped(first), stamped(second)] as const;
    } finally {
      vi.useRealTimers();
    }
  }

  it('a late Send with the box closed does not clear identical words saved anew by another device', async () => {
    const { store, open } = setup();
    const [sent, another] = simultaneous('go on', 'go on');
    store.put(doc('go on'), sent.updatedAt);
    expect(await open()).toBe('go on');
    relaunch();
    store.put(doc('go on'), another.updatedAt);
    await clearDraftVersion(store.client, id, sent.updatedAt);
    expect(await open()).toBe('go on');
  });

  it.each(['edit', 'clear'])('a lost save and another device’s save in the very same millisecond are different on the next %s', async (next) => {
    const { store, open, save, kept } = setup();
    await open();
    const [ours, theirs] = simultaneous('ours', 'theirs');
    store.hold('session.drafts.set');
    await save(ours);
    store.put(doc('theirs'), theirs.updatedAt);
    await store.held('session.drafts.set')[0]!.answer(TIMEOUT);
    await save(next === 'edit' ? draft('newer') : null);
    expect(kept()).toBe('theirs');
    expect(await open()).toBe(next === 'edit' ? 'newer' : 'theirs');
  });

  it('keeps both whole: theirs there, this window’s here, over more typing and a reload, until this one is sent', async () => {
    const { store, open, save, kept } = setup();
    store.put(doc('first'));
    expect(await open()).toBe('first');
    store.put(doc('theirs'));
    await save(draft('first, and ours'));
    expect(kept()).toBe('theirs');
    expect(said()).toEqual([REMOTE_DRAFT_WORDS.changedThere]);
    expect(await open()).toBe('first, and ours'); // the box closed and opened again
    await save(draft('first, and more of ours'));
    expect(kept()).toBe('theirs');
    expect(said()).toHaveLength(1);
    // RW6: words kept nowhere else are what a quit asks about, once told, and again by the page that has them after a reload
    const unkept = () => vi.mocked(store.client.invoke).mock.calls.filter(([name]) => name === 'intent.unkept').map(([, input]) => input);
    expect(unkept()).toEqual([{ to: id, held: true }]);
    reload();
    expect(await open()).toBe('first, and more of ours');
    expect(unkept().at(-1)).toEqual({ to: id, held: true });
    await save(null); // sent from here
    expect(unkept().at(-1)).toEqual({ to: id, held: false });
    expect(kept()).toBe('theirs');
    reload();
    expect(await open()).toBe('theirs');
    await save(draft('theirs, taken up'));
    expect(kept()).toBe('theirs, taken up');
  });

  it('words typed over a draft sent or cleared there are saved as a new one, which a quit keeps, and said once', async () => {
    const { store, open, save, kept } = setup();
    store.put(doc('first'));
    await open();
    store.put(null);
    await readRemoteDraft(store.client, id);
    await save(draft('first, and ours'));
    await save(draft('first, and more of ours'));
    expect(said()).toEqual([REMOTE_DRAFT_WORDS.clearedThere]);
    relaunch(); // a quit: this window's memory and storage are gone
    expect(await open()).toBe('first, and more of ours');
    store.put(null);
    await save(null); // cleared on both
    expect(kept()).toBeNull();
    expect(said()).toHaveLength(1);
  });

  it('words that stood apart are saved by the next typing once the other draft is sent or cleared, after a reload too', async () => {
    const { store, open, save } = setup();
    store.put(doc('first'));
    await open();
    store.put(doc('theirs'));
    await save(draft('first, and ours'));
    reload();
    await open();
    store.put(null);
    await save(draft('first, and more of ours'));
    expect(said()).toEqual([REMOTE_DRAFT_WORDS.changedThere, REMOTE_DRAFT_WORDS.clearedThere]);
    relaunch(); // a quit
    expect(await open()).toBe('first, and more of ours');
  });

  it('a draft that appears between the clear there and the save here is refused all the same, and stays', async () => {
    const { store, open, save, kept } = setup();
    store.put(doc('first'));
    await open();
    store.put(null);
    store.afterNextRead(() => store.put(doc('theirs'))); // the read that finds none
    await save(draft('first, and ours'));
    expect(kept()).toBe('theirs');
    expect(said()).toEqual([REMOTE_DRAFT_WORDS.changedThere]);
    expect(await open()).toBe('first, and ours');
  });

  it('a send from here does not clear what another device wrote over the draft it sent', async () => {
    const { store, open, save, kept } = setup();
    store.put(doc('first'));
    await open();
    store.put(doc('theirs'));
    await save(null);
    expect(kept()).toBe('theirs');
    expect(said()).toEqual([]); // nothing of this window's is left to say it of
  });
});

// RW6 (docs/doperpowers/specs/2026-12-27-rw6-intent-report.md, "Where the words are"): a message's record names the stored
// version its words are, and lets go of it only once the store has said of that very one that it is gone.
describe('a stored draft that is a message’s words', () => {
  const [ONE, TWO] = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'] as const;
  let fake: FakeClient;
  let off: () => void;
  let kept: Draft | null;
  beforeEach(() => {
    resetIntents();
    kept = null;
    fake = fakeClient({ 'session.drafts.get': () => kept });
    off = followIntents(fake.client);
  });
  afterEach(() => off());
  const named = (id: string) => fake.intents.intents.get(id)?.draft;

  // the defect: the version is let go of as the save sets out; it fails, and the next box takes a sent message for a draft
  it('is no draft again when a save over it fails', async () => {
    kept = draft('sent already');
    fake.intents.add({ id: ONE, to: REMOTE, stands: 'unknown', text: 'sent already', draft: kept.updatedAt });
    const port: DraftPort = portOf(fake);
    port.took?.((await port.load()) as Draft | null);
    void port.save(draft('typed since'));
    await flush();
    await fake.fail('session.drafts.set', 'Not sent: mini doesn’t answer', 'host_unavailable');
    await flush();
    relaunch();
    expect(await portOf(fake).load()).toBeNull();
    expect(named(ONE)).toBe(kept.updatedAt);
  });

  // the defect: the late answer about one message's draft lets go of the next one's too, whose save then comes back as a draft
  it('of one message, found replaced, leaves another message its own', async () => {
    fake.intents.add({ id: ONE, to: REMOTE, stands: 'landed', draft: 'v-1' });
    fake.intents.add({ id: TWO, to: REMOTE, stands: 'out', text: 'the next', draft: 'v-2' });
    void clearDraftVersion(fake.client, REMOTE, 'v-1');
    await flush();
    await fake.fail('session.drafts.set', STALE_DRAFT_WORDS);
    await flush();
    expect([named(ONE) ?? null, named(TWO)]).toEqual([null, 'v-2']);
  });

  // the defect: the files of a sent message, too large for its machine and so kept here, are a draft again once it is cleared
  it('takes what this window alone kept of it along', async () => {
    const pdf = { id: 'a1', kind: 'document', name: 'paper.pdf', mediaType: 'application/pdf', bytes: 3 * 1024 * 1024, data: 'A'.repeat(4 * 1024 * 1024), persisted: true };
    const whole = draft('read this');
    const port = portOf(fake);
    void port.save({ ...whole, doc: { ...(whole.doc as object), attrs: { attachments: [pdf] } } });
    await flush();
    await fake.reply('session.drafts.set', undefined);
    await flush();
    expect(unsavedRemoteDraft(REMOTE)).toBeDefined();
    void clearDraftVersion(fake.client, REMOTE, whole.updatedAt);
    await flush();
    await fake.reply('session.drafts.set', undefined);
    await flush();
    expect(await port.load()).toBeNull();
  });

  // the defect: a message's words, saved as another device kept a draft of its own, are in the box again once it was sent
  it('takes the words along that stood apart from another device’s draft, which stays', async () => {
    kept = draft('theirs');
    const mine = draft('sent from here');
    const port: DraftPort = portOf(fake);
    void port.load();
    await flush();
    tookRemoteDraft(REMOTE, null); // the box had none as it was typed
    void port.save(mine);
    await flush();
    expect(unsavedRemoteDraft(REMOTE)?.updatedAt).toBe(mine.updatedAt);
    void clearDraftVersion(fake.client, REMOTE, mine.updatedAt);
    await flush();
    await fake.fail('session.drafts.set', STALE_DRAFT_WORDS);
    await flush();
    expect(unsavedRemoteDraft(REMOTE)).toBeUndefined();
    expect(kept).toMatchObject({ doc: draft('theirs').doc });
  });

  // the defect: another device has saved over it, and a quit lets words go that only main still has
  it('is not said to be stored any more once the store keeps another device’s', async () => {
    const mine = draft('on its way');
    kept = draft('theirs');
    fake.intents.add({ id: ONE, to: REMOTE, stands: 'out', text: 'on its way', draft: mine.updatedAt });
    await checkKept(fake.client, REMOTE);
    expect(fake.invoked('intent.words')).toEqual([{ id: ONE, of: mine.updatedAt, stored: false }]);
  });
});
