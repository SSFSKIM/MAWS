// Overview grouping (C5 execution document, Derivations; residue *Overview card* and
// *Needs-you ordering and grouping*). Pure functions over the stores' maps.
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { ProjectRecord, SessionDigest, SessionPhase } from '@shared/ipc/schema';
import { machineOf } from '@shared/machine/address';
import { machineKey, type OrgKey } from '@shared/machine/org-key';
import type { MachineRef } from '@shared/machine/ref';
import { heldLine, isActionable, waitingItem, type NeedsYouRow } from '../attention/derive';
import { glyphFor, IN_BACKGROUND, isTaskGlyph, wordGlyph } from '../attention/glyph';
import { isBoardItem } from '@shared/attention/board-item'; // the Task Board's B3 M3
import { isInBackground, isWorking, listedStateOf } from '../sessions/listed-state'; // P5 O7 M10
import { machineOfRow, machineOrder, orderProjects } from '../stores/org-projects';
import { agentsOf } from '../sessions/activity';
import type { ListedSession } from '../stores/sessions';

const LIVE = new Set<SessionPhase>(['starting', 'working', 'waiting', 'idle', 'failed', 'foreign']);

const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) : Number.NEGATIVE_INFINITY);
const byTitle = (a: SessionRecord, b: SessionRecord) => a.title.text.localeCompare(b.title.text);

export interface OverviewInput {
  records: Map<AppSessionId, SessionRecord>;
  digests: Map<AppSessionId, SessionDigest>;
  projects: Iterable<ProjectRecord>;
  rows: NeedsYouRow[];
  local: MachineRef; // P5 O6 M5: the sessions of no project group by machine, this one's first, each named as its row is
  machineName(machine: MachineRef): string;
  // P5 O7 M6 (M6c fix wave 1): other machines' listed sessions; one with no record is carded in Needs you from its
  // listing and its item (as the toolbar counts it), and in no other group, which needs a record's directory and digest.
  // A record held of such a session has no digest; its listing says whether it is mid-turn (`isWorking`).
  listed?: ReadonlyMap<AppSessionId, ListedSession>;
  // The question sheet's C3 (the branch review of pull request 890): whether the session's sheet holds what the person did on its
  // card (`selectSheetHeld`), which keeps the card on the board, in its own group, so the receipt and Take back stay
  // where the answer was sent (the composite's §8.1). It waits on nobody: it never puts the card in Needs you.
  held?: (appSessionId: AppSessionId) => boolean;
}

export interface CardGroup {
  id: 'needs-you' | ProjectId | OrgKey; // a machine's: `machine:<ref>`
  title: string;
  sessions: AppSessionId[];
}

// §5.2's board is "live or unread": a live process in any phase (a read idle session included), an unread session, or
// one in Needs you. An exited session only when unread, in Needs you or holding a sheet acted on (`held`); archived never.
// Another machine's lane B record has no digest: it is live while its listing says it is mid-turn (`isWorking`).
function eligible(record: SessionRecord, digest: SessionDigest | undefined, kept: boolean, listed: ListedSession | undefined): boolean {
  if (record.archived) return false;
  return kept || record.unread || (digest !== undefined && LIVE.has(digest.phase)) || isWorking(digest, listed);
}

const latestTurn = (record: SessionRecord, digest: SessionDigest | undefined) =>
  time(digest?.turnStartedAt ?? digest?.lastTurnEndedAt ?? record.updatedAt);

export function overviewGroups({ records, digests, projects, rows, local, machineName, listed, held }: OverviewInput): CardGroup[] {
  const waiting = new Set(rows.map((row) => row.appSessionId));
  const carded = (id: AppSessionId) => records.has(id) || (listed?.has(id) ?? false);
  const groups: CardGroup[] = [{ id: 'needs-you', title: 'Needs you', sessions: rows.map((row) => row.appSessionId).filter(carded) }];
  const ordered = orderProjects(projects);
  const byProject = new Map<ProjectId | OrgKey, SessionRecord[]>();
  const known = new Set(ordered.map((p) => p.id));
  for (const record of records.values()) {
    if (waiting.has(record.appId) || !eligible(record, digests.get(record.appId), held?.(record.appId) ?? false, listed?.get(record.appId))) continue;
    const key = record.projectId !== null && known.has(record.projectId) ? record.projectId : machineKey(machineOf(record.appId));
    byProject.set(key, [...(byProject.get(key) ?? []), record]);
  }
  const sorted = (list: SessionRecord[] = []) =>
    [...list]
      .sort((a, b) => latestTurn(b, digests.get(b.appId)) - latestTurn(a, digests.get(a.appId)) || byTitle(a, b))
      .map((r) => r.appId);
  for (const p of ordered) groups.push({ id: p.id, title: p.name, sessions: sorted(byProject.get(p.id)) });
  const machines = [...byProject.keys()].map(machineOfRow).filter((m) => m !== null);
  for (const m of machines.sort(machineOrder(local, machineName))) groups.push({ id: machineKey(m), title: machineName(m), sessions: sorted(byProject.get(machineKey(m))) });
  return groups.filter((group) => group.sessions.length > 0);
}

export function overviewCards(input: OverviewInput): AppSessionId[] {
  return overviewGroups(input).flatMap((group) => group.sessions);
}

// A card's activity line (residue *Overview card*): the holder of a foreign-live session; what a waiting session waits
// for, in words; what a working session is doing; else its state. The last answer is a separate line, so a working
// session shows both. P5 O9 M6 (the owner's Q1): a foreign session MAWS drives through its bridge reads as any session
// (its digest is never `foreign` then); the holder line is one with no live bridge. P5 O7 M10: another machine's lane B
// record, with no digest, says its listing's word (`listedStateOf`) as its glyph does. The word cut: a holder reads who
// runs it, with no pid (W75); an idle session has no activity line (W107), null. The Task Board's B3 M3 (N9): a session
// whose glyph is the task's reads "Task for you" there, a terminal's with no digest too; a task is no request, so the
// words of what else waits are its oldest other item's.
export function cardActivity(record: SessionRecord, digest: SessionDigest | null, pending: AttentionItem[], listed?: ListedSession): string | null {
  const shown = glyphFor(record, digest, pending, listed);
  if (isTaskGlyph(shown)) return shown.label;
  const holder = digest === null || digest.phase === 'foreign' ? heldLine(record) : null;
  if (holder) return holder;
  const waiting = waitingItem(pending.filter((item) => !isBoardItem(item.id)));
  if (waiting && isActionable(waiting.oldest)) {
    return waiting.oldest.kind === 'permission' ? 'Waiting for approval' : shown.label;
  }
  const word = listedStateOf(digest, listed);
  if (word !== null) return wordGlyph(word)?.label ?? null;
  switch (digest?.phase) {
    case 'working':
    case 'starting':
      return digest.activity ?? 'Working';
    case 'waiting':
      return 'Waiting';
    case 'failed':
      return 'Failed';
    case 'exited':
      return 'Done';
  }
  return isInBackground(digest) ? IN_BACKGROUND : null;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

// A card's facts (§5.2): context, cost since the human last looked, running child agents; each only when known. The word
// cut (W110): no footer draws them; they are the card's tooltip and description.
export function cardFacts(digest: SessionDigest | null): string[] {
  if (!digest) return [];
  const parts: string[] = [];
  if (digest.context) parts.push(`ctx ${Math.round(digest.context.percent)}%`);
  if (digest.cost) parts.push(`$${digest.cost.sinceSeenUsd.toFixed(2)} since seen`);
  const agents = agentsOf(digest);
  if (agents > 0) parts.push(plural(agents, 'agent'));
  return parts;
}
