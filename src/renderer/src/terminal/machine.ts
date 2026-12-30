// The machine a terminal runs on (P5 O7 M3): its session's, as the session's address names it. A bare id (a fixture
// outside the page's addresses) is this machine's.
import type { AppSessionId } from '@shared/graph/ids';
import { isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';

export const terminalMachine = (appSessionId: AppSessionId, local: MachineRef): MachineRef => (isAddress(appSessionId) ? machineOf(appSessionId) : local);

/** RW9 F5: the folder a chat's next terminal starts in, or why there is none, in words. */
export type StartIn = { machine: MachineRef; cwd: string; binding: string; /** The machine's refusal, told to the chat; in words. */ refused(reason: string): string } | { words: string };

/** Whose terminals a machine is asked for: a session's, or those of a chat that hasn't started (`chat`), which starts another through `start`. */
export interface Holder {
  appSessionId: AppSessionId;
  machine: MachineRef;
  chat: string | null;
  start?(): Promise<StartIn>;
}

/** A session's own terminals, on its machine. */
export const sessionHolder = (appSessionId: AppSessionId, local: MachineRef): Holder => ({ appSessionId, machine: terminalMachine(appSessionId, local), chat: null });
