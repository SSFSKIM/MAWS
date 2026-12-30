// What each press that @shared/machine/condition names does, the one table of them (docs/doperpowers/specs/
// 2026-12-30-rw11-h1-machine-page-design.md, "Presses"): a name that isn't here, or isn't offered for the machine now, draws
// no button, and the page says in words what to do there. A restart isn't here: it asks what stops before it does anything
// (./Restart.tsx).
import type { Press } from '@shared/machine/condition';
import { isRestart } from '@shared/machine/press';
import { LOOK, PRESS_LABELS } from '@shared/machine/update-words';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../ipc/client';
import { useLayout } from '../stores/layout';
import { openDialog } from '../sessions/dialogs';
import { useMachines } from '../stores/machines';
import { useTerminals } from '../stores/terminals';
import { offerOf, useUpkeep } from '../stores/upkeep';
import { chatsHeldOn } from './there';
import { canTypeOn } from './setup/may';
import { lookOverSsh, openUpdate, updateOffered } from './update';

export interface PressAct {
  label: string;
  terminal?: true;
  /** While it is out. */
  going?: string;
  offered?(machine: MachineRef): boolean;
  /** What to say where it came to nothing; null where it did, or another place tells it. */
  run(machine: MachineRef, name: string): Promise<string | null>;
}

const openOrg = (target?: 'resign'): null => {
  useLayout.getState().openSettings('org', target);
  return null;
};
/** Looks at the machine, also at the terminals of older services there, or asks its link to try now where none stands; whether it answered. */
export async function checkMachine(machine: MachineRef): Promise<boolean> {
  const chats = chatsHeldOn(machine, useTerminals.getState().terminals);
  const result = await ipc.invoke('machines.check', { machine, ...(chats.length > 0 && { chats }) });
  if (!result.ok) console.warn('[machine] machines.check failed', result.error.code);
  return result.ok && result.value.answered;
}

/** RW11 H2: done in a terminal there, with the line typed: the add sheet's last step, opened at that row. */
const inTerminal = (press: Press, label: string): PressAct => ({
  label,
  terminal: true,
  offered: (machine) => {
    const entry = useMachines.getState().machines.get(machine);
    return entry !== undefined && canTypeOn(entry);
  },
  async run(machine) {
    openDialog({ kind: 'setUpMachine', machine, press });
    return null;
  },
});

export const PRESSES: Partial<Record<Press, PressAct>> = {
  try: { label: 'Try now', going: 'Trying…', run: async (machine, name) => ((await checkMachine(machine)) ? null : `${name} still doesn’t answer.`) },
  check: { label: 'Check again', going: 'Checking…', run: async (machine, name) => ((await checkMachine(machine)) ? null : `${name} didn’t answer that check.`) },
  'hub-sign-in': {
    label: 'Sign in again',
    going: 'Signing in…',
    async run() {
      const result = await ipc.invoke('org.signIn', undefined);
      return result.ok && result.value.ok ? null : openOrg(); // one that didn't start is told by the Org settings
    },
  },
  'org-settings': { label: 'Open Org settings', run: async () => openOrg() },
  'org-renew': { label: 'Open Org settings', run: async () => openOrg('resign') },
  'install-claude': inTerminal('install-claude', 'Install Claude Code…'),
  'sign-in-claude': inTerminal('sign-in-claude', 'Sign in…'),
  'install-sminos': inTerminal('install-sminos', 'Set up sminos…'),
  'start-sminos': inTerminal('start-sminos', 'Start sminos…'),
  'update-maws': {
    label: PRESS_LABELS.update,
    going: 'Asking…',
    offered: (machine) => updateOffered(useUpkeep.getState(), machine),
    run: (machine, name) => openUpdate(machine, name),
  },
  // one more beside what a silent machine's fault offers first, where this Mac has the way (./MachinePage.tsx)
  'look-over-ssh': { label: LOOK.label, going: 'Asking…', offered: (machine) => offerOf(useUpkeep.getState(), machine)?.look != null, run: lookOverSsh },
};

/** The first of a fault's presses that has something behind it for this machine now. */
export const pressFor = (presses: readonly Press[], machine: MachineRef): Press | null =>
  presses.find((name) => isRestart(name) || (PRESSES[name] !== undefined && PRESSES[name].offered?.(machine) !== false)) ?? null;
