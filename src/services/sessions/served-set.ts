// The set of MAWS's tools a launch attempt serves (board ticket 421; docs/doperpowers/plans/2026-11-23-tool-choice.md,
// Interfaces §E, D1 and D8): answered once per attempt, before the record, the supplement and the launch line are made
// from it, so all three say the same. The full set is served by any engine host. Any other set needs a host whose welcome
// lists `engine.mawsTools`; on an older one a new session is served the full set, which is what that host serves (its
// record then holds none, and says so), while a session that already has a set of its own (a resume's record, a fork's
// source) is refused: the engine holds a conversation to the tools it was first sent, so it never runs under another list.
// Such a host exists only across an update or after a downgrade.
import type { SessionId } from '@shared/graph/ids';
import { ENGINE_MAWS_TOOLS_CAPABILITY, ENGINE_QUESTION_SHEET_CAPABILITY } from '@shared/host/socket-protocol';
import { FULL_MAWS_TOOL_SET, isFullSet, type MawsToolSet } from '@shared/maws/tool-set';
import type { SheetRecordRead } from '@shared/sheet/model';
import { sheetHolds } from '@shared/sheet/read';
import type { SessionStore } from '../index/sessions';
import type { Setup } from './setup-steps';

export const MAWS_TOOLS_UNSUPPORTED = "This session's tools need a newer MAWS on this machine.";

// `new`: an intent's own set, chosen before its first launch; `kept`: a set the conversation already has (a resume's
// record's, a fork's or a side thread's source record's), each read `?? FULL_MAWS_TOOL_SET`.
export type WantedSet = { kind: 'new' | 'kept'; set: MawsToolSet };

export async function servedSet(s: Pick<Setup, 'hostLists'>, wanted: WantedSet): Promise<{ set: MawsToolSet } | { refused: string }> {
  if (isFullSet(wanted.set) || (await s.hostLists(ENGINE_MAWS_TOOLS_CAPABILITY))) return { set: wanted.set };
  return wanted.kind === 'new' ? { set: FULL_MAWS_TOOL_SET } : { refused: MAWS_TOOLS_UNSUPPORTED };
}

// The question sheet's C5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, F5, §R): a resume of a
// session whose record already holds a sheet (an open or hidden question, a pending outcome, a queued line) is launched
// with the sheet for that launch, on a host that makes it a sheet launch, whatever its stored question tool: the set
// served is the record's with `question: 'engine'`. Nothing is written back (D1 stores a set once; the stored `maws`
// goes on meaning `ask` for every launch that finds no sheet). Asked once per attempt, before `servedSet`, by a resume
// alone: a new session and a fork have no sheet. No record, or one that holds nothing, leaves the set as given; a record
// this build cannot read, one read as `busy` (whose last verified model may be stale) and a read that fails leave it too,
// logged: what the record holds now is not known.
// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, N3, N22): a
// session the record names a predecessor (its conversation went on in another session) is launched without the sheet's
// proof whatever its stored tool and whatever the record holds (`proof: false`: no sminos home is named), so it has what
// a launch without the proof has: `ask` for a stored `maws`, the engine's built-in for a stored Default. The record is
// read for a stored Default too, for that alone. Where the read fails, sminos refuses the proof to a predecessor itself.
// A predecessor is known two ways, and the first is asked first: what the index holds of the session's own transcript
// (N14's session whose transcript ends in a row naming another, whose record no successor has adopted yet, so the record
// alone still names it its keeper), then the record's role once one has.
export type SheetLaunch = { set: MawsToolSet; proof: boolean };
type SheetLaunchSetup = Pick<Setup, 'hostLists' | 'sheet' | 'log'> & { sessions: Pick<SessionStore, 'summaryOfTranscript' | 'continuationFrom'> };

/**
 * C8 (N3, N14): the session a session's conversation went on in, as the index holds it: its transcript's summary names a
 * successor by a counting `continued-in` row with nothing written after it (board 940's rule, `summarize.ts`), or, where
 * no row describes its transcript any more (its row re-pointed), a joined edge from it. Null for a session that went on
 * nowhere, or wrote again after its row.
 */
export function movedOn(sessions: SheetLaunchSetup['sessions'], engineSessionId: SessionId): SessionId | null {
  const summary = sessions.summaryOfTranscript(engineSessionId);
  if (summary !== null) return summary.continuedIn !== undefined && summary.continuedThenWrote === false ? summary.continuedIn : null;
  const edge = sessions.continuationFrom(engineSessionId);
  return edge !== null && edge.state === 'joined' ? edge.to : null;
}

export async function sheetOverride(s: SheetLaunchSetup, set: MawsToolSet, engineSessionId: SessionId | null): Promise<SheetLaunch> {
  const as: SheetLaunch = { set, proof: true };
  if (engineSessionId === null || s.sheet === null) return as;
  if (!(await s.hostLists(ENGINE_QUESTION_SHEET_CAPABILITY))) return as;
  const successor = movedOn(s.sessions, engineSessionId);
  if (successor !== null) {
    s.log(`the conversation of ${engineSessionId} went on in ${successor}: launched without the sheet, its stored question tool (${set.question}) kept`);
    return { set, proof: false };
  }
  const kept = (why: string): SheetLaunch => (s.log(`the sheet of ${engineSessionId} ${why}; the session keeps its stored question tool`), as);
  let read: SheetRecordRead;
  try {
    read = await s.sheet.read(engineSessionId);
  } catch (error) {
    return kept(`could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (read.status === 'predecessor') {
    s.log(`the sheet of ${engineSessionId} is kept by ${read.keeper}, where its conversation went on: launched without the sheet, its stored question tool (${set.question}) kept`);
    return { set, proof: false };
  }
  if (set.question !== 'maws') return as;
  if (read.status === 'busy') return kept('was busy, its files moving at every read');
  if (read.status === 'unreadable') return kept(`could not be read: ${read.why}`);
  if (read.status === 'none' || !sheetHolds(read.model)) return as;
  s.log(`the sheet of ${engineSessionId} holds questions or answers: launched with the sheet, its stored question tool (maws) kept`);
  return { set: { ...set, question: 'engine' }, proof: true };
}

/**
 * A resume's set and sminos home (C5's F4 and F5, C8's N22), as `runResume` launches it: the override, the set the host
 * serves, and the home only where the override gave the proof and the served question tool is the engine's.
 */
export async function resumeSheetLaunch(s: SheetLaunchSetup, stored: MawsToolSet, engineSessionId: SessionId | null): Promise<{ set: MawsToolSet; sminosHome: string | null } | { refused: string }> {
  const kept = await sheetOverride(s, stored, engineSessionId);
  const served = await servedSet(s, { kind: 'kept', set: kept.set });
  if ('refused' in served) return served;
  return { set: served.set, sminosHome: kept.proof ? await sheetHomeFor(s, served.set) : null };
}

// The question sheet's C5 (F3, F4): the sminos home a launch of `set` names, only where its question tool is the
// engine's and the host lists engine.questionSheet: the home the sheet's reader was created with, or null where there is
// none (no sheet service, a home that could not be resolved, or a host that would make no sheet launch of it, whose
// Default launch stays today's). The one rule for the three spec builders, so a prestart's spec and its Send's agree.
export async function sheetHomeFor(s: Pick<Setup, 'hostLists' | 'sheet'>, set: MawsToolSet): Promise<string | null> {
  if (set.question !== 'engine' || s.sheet === null) return null;
  if (!(await s.hostLists(ENGINE_QUESTION_SHEET_CAPABILITY))) return null;
  return s.sheet.home().catch(() => null);
}
