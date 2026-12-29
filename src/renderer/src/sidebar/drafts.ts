// The chats not started yet that hold something of the person's (session tabs, 2026-12-22, "The rest of the behavior"): one
// with a draft, a first message held back, or a tab beside it has a row among the working sessions, titled by its draft,
// until it is sent or discarded, so it is always reachable, whether or not its space is shown. A chat with nothing in it
// and nothing beside it has none; it goes by itself.
import { useMemo } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { SetupIntent } from '@shared/sessions/intent';
import { plainTextOf } from '../composer/editor/serialize';
import type { ComposerDoc } from '../composer/editor/doc';
import { readable, useWhileShown } from '../app/shown';
import { sessionRow, useUnstartedRevision, workOf } from '../keymap/actions-runtime';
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

export function draftTitle({ draft, message }: Pick<SetupIntent, 'draft' | 'message'>): string {
  const typed = draft === null ? '' : firstLine(plainTextOf(draft.doc as ComposerDoc));
  return typed || firstLine(message?.display ?? '') || NEW_CHAT;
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
    .map((intent) => ({ id: intent.appSessionId, title: draftTitle(intent), group: (sessionRow(intent.appSessionId) ?? CHATS) as GroupKey, at: Date.parse(intent.updatedAt) }))
    .sort((a, b) => b.at - a.at);
}

/** Every such chat, the one touched last first. */
export function useDrafts(): readonly DraftAt[] {
  const all = useSetup((s) => s.intents);
  // RW9 F6: one whose chat is there already has that chat's row
  const started = useStarts((s) => [...s.starts.values()].filter(({ stands }) => stands === 'started').map(({ tab }) => tab).join('\n'));
  const intents = useMemo(() => (started === '' ? all : new Map([...all].filter(([id]) => !started.split('\n').includes(id)))), [all, started]);
  const records = useWhileShown(sessionsStore, selectRowRecords); // which session has a record, which no append moves
  const beside = useLayout((s) => [...intents.values()].flatMap((intent) => (own(intent) && workOf(intent.appSessionId, s).length > 0 ? [intent.appSessionId] : [])).join('\n'));
  const projects = useWhileShown(sessionsStore, (s) => s.projects);
  const registry = useWhileShown(sessionsStore, (s) => s.registry);
  const unstarted = useWhileShown(sessionsStore, (s) => s.unstarted);
  const loaded = useMachines((s) => s.loaded);
  const revision = useUnstartedRevision(); // a project chosen in a chat
  return useMemo(() => draftsOf(intents, records, beside, [projects, registry, unstarted, loaded, revision]), [intents, records, beside, projects, registry, unstarted, loaded, revision]);
}
