// Starting a run over SSH from the window (board ticket 934: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M6, §1, §11, A5, A7; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7):
// the picker's pick, a typed target, the Org row's and the picker's Update mawsd, and the sheet's Try again all go
// through `startRun`, which opens the sheet on the run main started, or answers the words of its refusal. Main judges
// everything: a typed target that is not one is main's `invalid_input` (A7, one parser), the org's refusals are
// `org.enroll.start`'s own words, and `sign-pending` is §12's.
import type { MawsBridge } from '@shared/ipc/schema';
import type { SshAddStartInput } from '@shared/ipc/schema/ssh';
import { ipc } from '../ipc/client';
import { failed } from '../settings-tab/org/parts';
import { ORG } from '../settings-tab/copy';
import { openDialog, type AddMachineChat } from '../sessions/dialogs';
import { useSshAdd } from '../stores/ssh-add';
import { ADD, failureWords } from './copy';

/** A run main still holds that has not ended: its sheet is the one to show. */
const liveRun = (): number | null => {
  const status = useSshAdd.getState().status;
  return status == null || status.step === 'failed' || status.step === 'done' ? null : status.run;
};

/**
 * Starts `input`'s run; null once its sheet is open, else the lines that say why it did not start. A start refused
 * `busy` while this Mac's own run over SSH is under way opens that run's sheet instead: the sheet reopened finds its run
 * (§4).
 */
export async function startRun(input: SshAddStartInput, chat: AddMachineChat | null, client: MawsBridge = ipc): Promise<readonly string[] | null> {
  const result = await client.invoke('ssh.add.start', input);
  if (!result.ok) {
    if (result.error.code === 'invalid_input') return [ADD.typedRefused];
    failed(result.error);
    return null;
  }
  const answer = result.value;
  if (answer.ok) {
    openDialog({ kind: 'sshAdd', chat, run: answer.run, again: input });
    return null;
  }
  const live = liveRun();
  if (answer.reason === 'busy' && live !== null) {
    openDialog({ kind: 'sshAdd', chat, run: live, again: null });
    return null;
  }
  if (answer.reason === 'sign-pending') {
    const words = failureWords({ reason: 'sign-pending', values: {} }, '');
    return [words.title, words.fix ?? ''];
  }
  if (answer.reason === 'no-link') return [answer.detail]; // the link went between the mark and the press: main's own words
  return [ORG.enrollRefusals[answer.reason]];
}
