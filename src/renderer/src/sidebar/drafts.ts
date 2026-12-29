// The chats not started yet that hold something of the person's (session tabs, 2026-12-22, "The rest of the behavior"): one
// with a draft, a first message held back, or a tab beside it has a row among the working sessions, titled by its draft,
// until it is sent or discarded, so it is always reachable, whether or not its space is shown. A chat with nothing in it
// and nothing beside it has none; it goes by itself. RW9 F2: a folder chosen on another machine is no more than that until
// something is opened or typed there; Open folder opens its files, so it has a row at once.
import { useMemo } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { SetupIntent } from '@shared/sessions/intent';
import { plainTextOf } from '../composer/editor/serialize';
import type { ComposerDoc } from '../composer/editor/doc';
import { readable, useWhileShown } from '../app/shown';
import { sessionRow, useUnstartedRevision, hasBeside } from '../keymap/actions-runtime';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../ipc/client';
import { elsewhereFor } from '../ipc/place'; // RW9 F2
import { folderNameOf, localFolderNameOf } from '../sessions/place-name';
import { useRemoteSpawn, type SpawnTarget } from '../sessions/spawn-target';
import { isEmptyDraft } from '../sessions/setup-actions';
import { NEW_CHAT } from '../sessions/title';
import { useSetup } from '../sessions/store';
import { useLayout } from '../stores/layout';
import { useMachines } from '../stores/machines';
import { useStarts } from '../stores/starts';
import { selectRowRecords, useSessions } from '../stores/sessions';
import { CHATS, type GroupKey } from '../triage/places';

const sessionsStore = readable(useSessions);

export interface DraftAt { id: AppSessionId; title: string; group: GroupKey; at: number }

const firstLine = (text: string): string => text.split('\n').map((line) => line.trim()).find((line) => line !== '')?.slice(0, 200) ?? '';

function draftWords({ draft, message }: Pick<SetupIntent, 'draft' | 'message'>): string | null {
  const typed = draft === null ? '' : firstLine(plainTextOf(draft.doc as ComposerDoc));
  return typed || firstLine(message?.display ?? '') || null;
}

export interface DraftName { title: string; words: string | null; machine: { ref: MachineRef; name: string } | null }
/**
 * What the row says of it: its first line, or what holds one place for it, the folder it works in. RW9 F2: one set to a
 * folder on another machine goes by the folder and that machine until it is sent, `words` its first line beside them.
 */
export function draftName(intent: Pick<SetupIntent, 'draft' | 'message' | 'projectId' | 'location'>, target: SpawnTarget | null, project: { name: string } | undefined, home: string | undefined): DraftName {
  const words = draftWords(intent);
  if (target === null) return { title: words ?? localFolderNameOf(intent, project, home) ?? NEW_CHAT, words: null, machine: null };
  const machine = { ref: target.machine, name: target.name };
  const folder = folderNameOf(target);
  return folder === null ? { title: words ?? NEW_CHAT, words: null, machine } : { title: folder, words, machine };
}
/** The same of a chat in this window, as it stands. */
export function draftNameOf(id: AppSessionId): DraftName | null {
  const intent = useSetup.getState().intents.get(id);
  if (intent === undefined) return null;
  const project = intent.projectId === null ? undefined : useSessions.getState().projects.get(intent.projectId);
  return draftName(intent, elsewhereFor(id), project, useMachines.getState().machines.get(ipc.localMachine)?.home);
}

// A side thread's and another machine's request are no chats the person left.
const own = (intent: SetupIntent): boolean => intent.kind === 'create' && intent.lineage === undefined && intent.launchedBy === undefined;

// `filedBy`: what files a chat under its project, read by `sessionRow` from the stores and so named here as an input: the
// compiler asks again only for what a call is given
function draftsOf(intents: ReadonlyMap<AppSessionId, SetupIntent>, records: ReadonlyMap<AppSessionId, unknown>, beside: string, filedBy: readonly unknown[]): readonly DraftAt[] {
  void filedBy;
  const kept = new Set(beside.split('\n'));
  return [...intents.values()]
    .filter((intent) => own(intent) && !records.has(intent.appSessionId) && (!isEmptyDraft(intent.draft) || intent.message !== null || kept.has(intent.appSessionId)))
    .map((intent) => ({ id: intent.appSessionId, title: draftNameOf(intent.appSessionId)?.title ?? NEW_CHAT, group: (sessionRow(intent.appSessionId) ?? CHATS) as GroupKey, at: Date.parse(intent.updatedAt) }))
    .sort((a, b) => b.at - a.at);
}

/** Every such chat, the one touched last first. */
export function useDrafts(): readonly DraftAt[] {
  const all = useSetup((s) => s.intents);
  // RW9 F6: one whose chat is there already has that chat's row
  const started = useStarts((s) => [...s.starts.values()].filter(({ stands }) => stands === 'started').map(({ tab }) => tab).join('\n'));
  const intents = useMemo(() => (started === '' ? all : new Map([...all].filter(([id]) => !started.split('\n').includes(id)))), [all, started]);
  const records = useWhileShown(sessionsStore, selectRowRecords); // which session has a record, which no append moves
  const beside = useLayout((s) => [...intents.values()].flatMap((intent) => (own(intent) && hasBeside(intent.appSessionId, s) ? [intent.appSessionId] : [])).join('\n'));
  const projects = useWhileShown(sessionsStore, (s) => s.projects);
  const registry = useWhileShown(sessionsStore, (s) => s.registry);
  const unstarted = useWhileShown(sessionsStore, (s) => s.unstarted);
  const loaded = useMachines((s) => s.loaded);
  const chosen = useRemoteSpawn((s) => s.chosen); // RW9 F2: another machine's folder
  const revision = useUnstartedRevision(); // a project chosen in a chat
  return useMemo(() => draftsOf(intents, records, beside, [projects, registry, unstarted, loaded, chosen, revision]), [intents, records, beside, projects, registry, unstarted, loaded, chosen, revision]);
}
