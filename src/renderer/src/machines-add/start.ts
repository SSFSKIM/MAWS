// Starting a run over SSH from the window (board ticket 934: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M6, §1, §11, A5, A7; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7):
// the picker's pick, a typed target, the Org row's and the picker's Update mawsd, and the sheet's Try again all go
// through `startRun`, which opens the sheet on the run main started, or answers the words of its refusal. Main judges
// everything: a typed target that is not one is main's `invalid_input` (A7, one parser), the org's refusals are
// `org.enroll.start`'s own words, and `sign-pending` is §12's. A failed IPC call in these dialogs is logged and says
// "MAWS couldn’t do that. Try again." under the control that sent it (never the Org page's words).
import type { IpcError, MawsBridge } from '@shared/ipc/schema';
import type { SshAddStartInput } from '@shared/ipc/schema/ssh';
import { ipc } from '../ipc/client';
import { ORG } from '../settings-tab/copy';
import { openDialog, type AddMachineChat } from '../sessions/dialogs';
import { refreshLinks, useSshAdd } from '../stores/ssh-add';
import { ADD, failureWords } from './copy';

/** An IPC failure in the picker, the sheet or a question: logged; its words, for under the control that sent it. */
export function unanswered(command: string, error: IpcError): readonly [string] {
  console.warn(`[ssh-add] ${command} failed`, error.code, error.message);
  return [ADD.couldNot];
}

/** A run main still holds that has not ended: its sheet is the one to show. */
const liveRun = (): number | null => {
  const status = useSshAdd.getState().status;
  return status == null || status.step === 'failed' || status.step === 'done' ? null : status.run;
};

/**
 * Where a run's sheet opens: by default the dialog host; the sheet's own Try again moves itself on instead. `started`:
 * the run is the one this start began, not this Mac's other run a `busy` refusal opens.
 */
export type OpenRun = (run: number, started: boolean) => void;
const openSheet =
  (chat: AddMachineChat | null): OpenRun =>
  (run) =>
    openDialog({ kind: 'sshAdd', chat, run });

/**
 * What answers a start: `open` the run's sheet (by default the dialog host's), and `linkGone` an update refused `no-link`
 * (by default nothing: only the picker that sent it closes itself, while it is still the one open).
 */
export type StartHandlers = { open?: OpenRun; linkGone?: () => void };

/**
 * Starts `input`'s run; null once its sheet is open, else the lines that say why it did not start. A start refused
 * `busy` while this Mac's own run over SSH is under way opens that run's sheet instead: the sheet reopened finds its run
 * (§4). An update refused `no-link` lost its link between the mark and the press: the links are read again and
 * `linkGone` runs, with no words.
 */
export async function startRun(input: SshAddStartInput, chat: AddMachineChat | null, on: StartHandlers = {}, client: MawsBridge = ipc): Promise<readonly string[] | null> {
  const open = on.open ?? openSheet(chat);
  const result = await client.invoke('ssh.add.start', input);
  if (!result.ok) {
    if (result.error.code === 'invalid_input') return [ADD.typedRefused];
    return unanswered('ssh.add.start', result.error);
  }
  const answer = result.value;
  if (answer.ok) {
    open(answer.run, true);
    return null;
  }
  const live = liveRun();
  if (answer.reason === 'busy' && live !== null) {
    open(live, false);
    return null;
  }
  if (answer.reason === 'sign-pending') {
    const words = failureWords({ reason: 'sign-pending', values: {} }, '');
    return [words.title, words.fix ?? ''];
  }
  if (answer.reason === 'no-link') {
    void refreshLinks(client);
    on.linkGone?.();
    return null;
  }
  return [ORG.enrollRefusals[answer.reason]];
}
