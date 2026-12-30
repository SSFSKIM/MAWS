// RW6 (docs/doperpowers/specs/2026-12-27-rw6-intent-report.md): this window's mirror of what main keeps of each message a
// person sent, from the press to its end (`intent.list`, then `intent.changed` and `intent.gone`), and what is a window's
// own matter beside it: whether a message's line is drawn here, and that a Cancel came too late.
//
// A line stands from 300 ms after the press, if the message has not ended by then, and from there to the message's end,
// whatever it passes through. The window that pressed says when (../intents/press.ts: the words leave the box in that
// step); any other window goes by the clock. One already there when the window loads stands at once.
//
// A message's words may be the session's stored draft too, under the version its record names (`draft`). Such a version
// is no draft: whoever reads drafts asks here first (`recordOfDraft`). Whoever writes one says here what its store
// answered, each thing of one version: it keeps it (`draftStored`), it has it no more (`draftGone`). A record names its
// version until then: a save that never lands leaves it on the disk, where a box would take it for a draft.
import { create } from 'zustand';
import type { MawsBridge } from '@shared/ipc/schema';
import type { Intent } from '@shared/ipc/schema/intent';
import { forgetWriter, lineVisible, onChatReader } from '../sessions/chat-member';
import { LINE_AFTER_MS } from '@shared/intent/words';

export interface IntentsStore {
  intents: ReadonlyMap<string, Intent>;
  standing: ReadonlySet<string>; // the messages whose line stands in this window
  tooLate: ReadonlySet<string>; // those whose Cancel lost
}

const empty = (): IntentsStore => ({ intents: new Map(), standing: new Set(), tooLate: new Set() });
export const useIntents = create<IntentsStore>()(empty);

/** The presses of this window: their box or field says when their line stands. */
const mine = new Set<string>();
// A New chat's first message may still have a line in an otherwise shared session.
const withheld = new Map<string, Intent>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let listing: Promise<void> | null = null;
// Both initial snapshots are asked in the same turn. A first message can be identified only by its start.
let starts: Promise<void> | undefined;
export function beforeLines(known: Promise<void>): () => void {
  starts = known;
  return () => { if (starts === known) starts = undefined; };
}
/** Records first heard of without their document, which the list then has. */
const docless = new Set<string>();

/** By session, the last of its messages that has not been handed to main yet, or could not be (../intents/press.ts). */
export const handing = new Map<string, Promise<void>>();

/** Tests, and nothing else: a window that has just loaded. */
export function resetIntents(): void {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  mine.clear();
  withheld.clear();
  inPart.clear();
  docless.clear();
  handing.clear();
  listing = null;
  useIntents.setState(empty());
}

export const intentOf = (id: string): Intent | undefined => useIntents.getState().intents.get(id);
export const pressedHere = (id: string): boolean => mine.has(id);

/** Nothing of it is still to be said by a line: the session has it, or the person let it go. */
const OVER = (intent: Intent): boolean => intent.stands === 'landed' || intent.hidden;

/** A press of this window's, before main has a record of it. */
export const pressHere = (id: string): void => void mine.add(id);

/** The record of a press this window has just made, until main's own word of it comes. */
export function beganHere(intent: Intent): void {
  if (!useIntents.getState().intents.has(intent.id)) applyIntent(intent);
}

/** The message's line stands from now on. */
export function standLine(id: string): void {
  if (!useIntents.getState().standing.has(id)) useIntents.setState((s) => ({ standing: new Set(s.standing).add(id) }));
}

export function applyIntent(intent: Intent): void {
  if (!lineVisible(intent.id)) {
    withheld.set(intent.id, intent);
    return;
  }
  useIntents.setState((s) => ({
    intents: new Map(s.intents).set(intent.id, intent),
    ...(s.tooLate.has(intent.id) && intent.stands !== 'out' && { tooLate: without(s.tooLate, intent.id) }),
  }));
  if (intent.kind !== 'message' || mine.has(intent.id) || timers.has(intent.id) || useIntents.getState().standing.has(intent.id)) return;
  const due = () => {
    timers.delete(intent.id);
    const now = intentOf(intent.id);
    if (now !== undefined && !OVER(now)) standLine(intent.id);
  };
  timers.set(intent.id, setTimeout(due, Math.max(0, intent.pressedAt + LINE_AFTER_MS - Date.now())));
}

export function forgetIntent(id: string): void {
  const timer = timers.get(id);
  if (timer !== undefined) clearTimeout(timer);
  timers.delete(id);
  useIntents.setState((s) => {
    if (!s.intents.has(id)) return s;
    const intents = new Map(s.intents);
    intents.delete(id);
    return { intents, standing: without(s.standing, id), tooLate: without(s.tooLate, id) };
  });
}

export const cancelLost = (id: string): void => useIntents.setState((s) => ({ tooLate: new Set(s.tooLate).add(id) }));

function without(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  if (!set.has(id)) return set;
  const next = new Set(set);
  next.delete(id);
  return next;
}

function applyList(intents: readonly Intent[], changedSince: ReadonlySet<string>): void {
  for (const intent of intents) {
    if (changedSince.has(intent.id)) {
      // an event since says it newer, or that it is gone; its document, where that left it out, is here
      const now = intentOf(intent.id) ?? withheld.get(intent.id);
      if (docless.delete(intent.id) && now !== undefined) applyIntent({ ...now, doc: intent.doc });
      continue;
    }
    applyIntent(intent);
    if (intent.kind === 'message' && !mine.has(intent.id)) standLine(intent.id);
  }
}

/** A first message can arrive before the start that identifies its writer. Check both arrival orders. */
export function checkLine(id: string): void {
  const shown = intentOf(id);
  if (shown !== undefined && !lineVisible(id)) {
    withheld.set(id, shown);
    forgetIntent(id);
  } else if (withheld.has(id) && lineVisible(id)) {
    const intent = withheld.get(id)!;
    withheld.delete(id);
    applyIntent(intent);
    standLine(id);
  }
}

/** Main's records followed from now on; the returned function ends it. */
export function followIntents(client: MawsBridge): () => void {
  const since = new Set<string>();
  let on = true;
  const offs = [
    onChatReader(() => {
      for (const id of [...useIntents.getState().intents.keys(), ...withheld.keys()]) checkLine(id);
    }),
    client.on('intent.changed', ({ intent, sameDoc }) => {
      since.add(intent.id);
      const held = intentOf(intent.id) ?? withheld.get(intent.id);
      if (!sameDoc) docless.delete(intent.id); // a newer document supersedes the one still coming in the list
      else if (held === undefined) docless.add(intent.id);
      applyIntent(sameDoc && held !== undefined ? { ...intent, doc: held.doc } : intent);
    }),
    client.on('intent.gone', ({ id }) => {
      since.add(id);
      forgetWriter(id);
      withheld.delete(id);
      forgetIntent(id);
    }),
  ];
  listing = read(client, since, () => on);
  return () => {
    on = false; // a list still out is of events nobody hears any more
    offs.forEach((off) => off());
  };
}

async function read(client: MawsBridge, since: ReadonlySet<string>, current: () => boolean = () => true): Promise<void> {
  const result = await client.invoke('intent.list', undefined);
  if (starts !== undefined) await starts;
  if (!current()) return;
  if (result.ok) applyList(result.value.intents, since);
  else console.warn('[intents] the messages on their way could not be read', result.error.message);
}

/** Settles once this window has main's records: what a reader of drafts waits for. */
export const intentsListed = (client: MawsBridge): Promise<void> => (listing ??= read(client, new Set()));

/** The session's messages whose line stands, oldest first: one the conversation or the queue has is `seen` and has none. */
export function linesOf(s: IntentsStore, to: string): readonly Intent[] {
  const lines = [...s.intents.values()].filter((intent) => intent.kind === 'message' && intent.to === to && !intent.seen && !intent.hidden && s.standing.has(intent.id));
  return lines.sort((a, b) => a.pressedAt - b.pressedAt);
}

// ---- the stored draft a message's words are ---------------------------------------------------------------------------

/** What became of a message's words, told to main and held here at once; `of`: said of that version, and nothing where the record names another. */
export async function tellWords(client: MawsBridge, id: string, words: { of?: string; draft?: string | null; stored?: boolean; text?: string; doc?: unknown; less?: true; remaining?: { text: string; doc: unknown } }): Promise<void> {
  const held = intentOf(id);
  const { of, draft, text, doc, less } = words;
  if (held !== undefined && (of === undefined || held.draft === of)) applyIntent({ ...held, ...(draft !== undefined && { draft }), ...(text !== undefined && { text, doc }), ...(less && { less }) });
  const result = await client.invoke('intent.words', { id, ...words });
  if (!result.ok) console.warn('[intents] a message’s words could not be told', result.error.message);
}

/** The session's messages that may arrive yet without another press, or have, as the person sees them, and those a terminal has whose line was let go. */
export const arriving = (s: IntentsStore, to: string): readonly Intent[] => [
  ...linesOf(s, to).filter((intent) => intent.stands !== 'not-sent' && intent.stands !== 'asks'),
  ...[...s.intents.values()].filter((intent) => intent.to === to && intent.hidden && intent.stands === 'taken'),
];

/**
 * Whether a message of the session's waited for its machine and came back, and the person hasn't decided yet: this Mac's
 * own knowledge, read where a session's mark is drawn and never where sessions are placed or counted, since what a
 * place's act covers is kept for the person's other devices.
 */
export const useMessageBack = (to: string): boolean => useIntents((s) => [...s.intents.values()].some((intent) => intent.to === to && intent.back && !intent.hidden));

/** Whether the message's line stands in this window. */
export const lineStands = (id: string): boolean => useIntents.getState().standing.has(id);

/** The versions that hold a message's words but not all its files: main is never told that one is stored. */
const inPart = new Set<string>();
export const holdsInPart = (version: string): void => void inPart.add(version);

/** The session's messages whose words are, or are about to be, its stored draft. */
export const draftsNamed = (to: string): Intent[] => [...useIntents.getState().intents.values()].filter((intent) => intent.kind === 'message' && intent.to === to && intent.draft !== null);

/** A co-owner can read the same draft row. A first message withheld from this window is still not a box draft. */
export const withheldDraft = (to: string, version: string): boolean => [...withheld.values()].some((one) => one.to === to && one.draft === version);

/** The message whose words are the session's stored draft of that version. */
export const recordOfDraft = (to: string, version: string): Intent | null => draftsNamed(to).find((intent) => intent.draft === version) ?? null;

/** What the session's store has answered of that version of its draft: it has it no more, or never will. */
export function draftGone(client: MawsBridge, to: string, version: string): void {
  for (const intent of draftsNamed(to)) if (intent.draft === version) void tellWords(client, intent.id, { of: version, draft: null });
}
/** It keeps that version, with every file (one that holds its message's words in part is not said to be). */
export function draftStored(client: MawsBridge, to: string, version: string): void {
  if (inPart.has(version)) return;
  for (const intent of draftsNamed(to)) if (intent.draft === version) void tellWords(client, intent.id, { of: version, stored: true });
}
/** From here nobody can say that it still keeps another version than this (null: any). */
export function draftDoubted(client: MawsBridge, to: string, kept: string | null): void {
  for (const intent of draftsNamed(to)) if (intent.draft !== kept) void tellWords(client, intent.id, { of: intent.draft!, stored: false });
}
