// Starting a session from the field at the foot of a project's block, as a new chat's first Send does (`startIntent`), in the
// project's usual folder with the person's defaults. The person stays on the page. The chat comes to them only where the
// start needs an answer or did not go, and then it holds the words: what was typed is never lost.
import { create } from 'zustand';
import { neutraliseGrant } from '@shared/engine/grant';
import type { AppSessionId } from '@shared/graph/ids';
import { ipc } from '../ipc/client';
import { makeChat, newChat, showChat, type ViewedPlace } from '../keymap/actions-runtime';
import { firstMessageOf } from '../sessions/first-message';
import { startIntent } from '../sessions/setup-actions';
import { failureOf, useSetup } from '../sessions/store';
import { prefillComposer } from '../stores/composer';
import { placeOf as viewedPlace, useLayout } from '../stores/layout';
import { toast } from '../stores/notices';
import { localProjectOfSet } from '../stores/org-projects';
import { useSessions } from '../stores/sessions';
import type { GroupKey } from '../triage/places';
import { START } from './copy';
import { isProject } from './grid';

interface Words { value: string; starting: boolean }
const NONE: Words = { value: '', starting: false };

// kept by project, so a look at another page loses nothing typed
const useWords = create<{ of: ReadonlyMap<GroupKey, Words> }>(() => ({ of: new Map() }));
export const useStartWords = (project: GroupKey): Words => useWords((s) => s.of.get(project) ?? NONE);
export const clearStartWords = (): void => useWords.setState({ of: new Map() });
const wordsOf = (project: GroupKey): Words => useWords.getState().of.get(project) ?? NONE;
const change = (project: GroupKey, by: Partial<Words>): void => useWords.setState(({ of }) => ({ of: new Map(of).set(project, { ...wordsOf(project), ...by }) }));
export const writeStart = (project: GroupKey, value: string): void => change(project, { value });

const notStarted = (text: string = START.notStarted): void => void toast({ level: 'danger', text, actions: [], dismissible: true });

// what the composer reads as a command of its own: only it can answer one
const isCommand = (text: string): boolean => /^\s*[/!#]/.test(text);

/** Opens a new chat of the project in the full composer, with the field's words in it. */
export async function openFull(project: GroupKey): Promise<void> {
  const { value, starting } = wordsOf(project);
  if (starting) return;
  change(project, { starting: true });
  const id = await newChat({ row: isProject(project) ? project : null, ...(value.trim() !== '' && { carries: true as const }) }).catch(() => null);
  change(project, { starting: false });
  if (id === null) return notStarted();
  if (value.trim() !== '') prefillComposer(id, { text: value });
  if (wordsOf(project).value === value) writeStart(project, '');
}

/** Starts a session of the project with the field's words. */
export async function startHere(project: GroupKey): Promise<void> {
  const { value, starting } = wordsOf(project);
  if (starting || value.trim() === '') return;
  const here = isProject(project) ? localProjectOfSet(useSessions.getState(), project, ipc.localMachine) : null;
  // a command, or a project whose folder is on another machine: the composer's to go on with
  if (isCommand(value) || here === undefined || here?.hidden === true) return openFull(project);
  const front = viewedPlace(useLayout.getState());
  change(project, { starting: true });
  const id = await makeChat(here?.id ?? null);
  change(project, { starting: false, ...(id !== null && wordsOf(project).value === value && { value: '' }) });
  if (id === null) return notStarted();
  const sent = await startIntent(id, firstMessageOf(neutraliseGrant(value)), null).catch((error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : START.notStarted }));
  if (!sent.ok) {
    prefillComposer(id, { text: value });
    showChat(id, front);
    notStarted(sent.error);
  } else if (useSetup.getState().cards.has(id)) showChat(id, front);
  else watch(id, front);
}

// A start main took can still wait or fail: its chat, which holds the message and says why, comes then. It is over once
// the setup is ready or its intent is gone.
function watch(id: AppSessionId, front: ViewedPlace): void {
  const settled = (): boolean => {
    const setup = useSetup.getState();
    if (setup.cards.has(id) || failureOf(setup, id) !== null) {
      showChat(id, front);
      return true;
    }
    return setup.phases.get(id)?.phase === 'ready' || !setup.intents.has(id);
  };
  if (settled()) return;
  const off = useSetup.subscribe(() => {
    if (settled()) off();
  });
}
