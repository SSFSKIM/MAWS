// The presses that change another machine's MAWS over SSH, as the windows send them (RW11 H5; @shared/machine/update says
// their order): main is asked for the question, a dialog draws it (./UpkeepQuestion.tsx), and what is begun is told on the
// machine's page (./UpkeepPart.tsx).
import { linuxUpdate } from '@shared/machine/install-line';
import type { MachineRef } from '@shared/machine/ref';
import type { Found, UpdateFacts, UpkeepAct, UpkeepStatus, Way } from '@shared/machine/update';
import { askRefusal, beginRefusal } from '@shared/machine/update-words';
import { ipc } from '../ipc/client';
import { openDialog } from '../sessions/dialogs';
import { useTerminals } from '../stores/terminals';
import { offerOf } from '../stores/upkeep';
import { chatsHeldOn } from './there';

declare const __MAWS_SOURCE__: { sha: string; committedAt: string } | null;
/** This app's own line for a Linux machine; null: a build that names no commit has none. */
export const ownLine = (): string | null => (typeof __MAWS_SOURCE__ === 'undefined' || __MAWS_SOURCE__ === null ? null : linuxUpdate(__MAWS_SOURCE__));
/**
 * Whether a press helps: over the link from here, or with a line to run there, which is given only with what running it
 * stops. A Mac is told in words, as is a machine that hasn't said what it is where there is no line for it.
 */
export const isPressed = (way: Way): boolean => way.by === 'ssh' || (way.by !== 'there' && ownLine() !== null);

/** Whether main offers this machine's update, and a press of it helps. */
export const updateOffered = (status: UpkeepStatus, machine: MachineRef): boolean => {
  const update = offerOf(status, machine)?.update ?? null;
  return update !== null && isPressed(update.way);
};

/** `found`: what a look found there, where the question comes from one. `question` null: a Mac's, which nothing is asked of. */
export type UpkeepAsk = { act: 'update'; question: string | null; facts: UpdateFacts; found: Found['is'] | null } | { act: 'restart'; question: string };

export async function askUpdate(machine: MachineRef, name: string): Promise<{ ask: UpkeepAsk } | { words: string }> {
  const chats = chatsHeldOn(machine, useTerminals.getState().terminals);
  const result = await ipc.invoke('ssh.upkeep.ask', { machine, ...(chats.length > 0 && { chats }) });
  if (!result.ok) return { words: failed('ssh.upkeep.ask', result.error.code) };
  const asked = result.value;
  return asked.answered ? { ask: { act: 'update', question: asked.question, facts: asked.facts, found: null } } : { words: askRefusal(asked.why, name) };
}
/** Asks and shows the question; the words of why there is none. `gone`: who asked is no longer there to see it. */
export async function openUpdate(machine: MachineRef, name: string, { shows = false, gone = () => false }: { shows?: boolean; gone?(): boolean } = {}): Promise<string | null> {
  const asked = await askUpdate(machine, name);
  if (gone()) return null;
  if ('words' in asked) return asked.words;
  openDialog({ kind: 'upkeep', machine, name, ask: asked.ask, shows });
  return null;
}

/** `why`: main's word; null: the call itself failed. */
export type NotBegun = { why: string | null; words: string };
/** Null: it was begun. */
export async function begin(machine: MachineRef, name: string, act: UpkeepAct, question: string): Promise<NotBegun | null> {
  const result = await ipc.invoke('ssh.upkeep.begin', { machine, question });
  if (!result.ok) return { why: null, words: failed('ssh.upkeep.begin', result.error.code) };
  return result.value.is === 'begun' ? null : { why: result.value.why, words: beginRefusal(result.value.why, name, act) };
}
export async function lookOverSsh(machine: MachineRef, name: string): Promise<string | null> {
  const result = await ipc.invoke('ssh.upkeep.look', { machine });
  if (!result.ok) return failed('ssh.upkeep.look', result.error.code);
  return result.value.is === 'begun' ? null : beginRefusal(result.value.why, name, 'look');
}

export function failed(command: string, code: string): string {
  console.warn(`[machine] ${command} failed`, code);
  return 'MAWS couldn’t do that. Try again.';
}
