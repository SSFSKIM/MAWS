// The sheet of a run over SSH (board ticket 934: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M6, §4,
// §11 to §13, A9, A21, A22, A30, A34; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990
// at 5fc131cb7). It draws only what main's status says (`ssh.add.status`, stores/ssh-add.ts) and holds no rule of the
// run: the steps with each one's own mark, the quiet line under the running one, the name step (A9, A22), the keys once
// they matched, Approve… after a cancelled confirmation (A30), how the run ended, and a failure's card on the step that
// failed, with A34's words for what a run stopped after the code left. ssh's questions open over it (Question.tsx).
//
// Cancel and the sheet's close send `ssh.add.cancel`: main drops a run before the code, stops one after it or while it
// installs (the sheet then stays on its end until it is closed again), and clears one that ended. The sheet closes once
// its run has left the status. Try again starts the same run anew (start.ts) in this same sheet.
import { useEffect, useId, useRef, useState } from 'react';
import type { SshAddStartInput, SshAddStatus, StepId } from '@shared/ipc/schema/ssh';
import { ChevronDownIcon } from '../app/IconButton';
import { ipc } from '../ipc/client';
import { closeDialog, type AddMachineChat } from '../sessions/dialogs';
import { Sheet, SheetForm } from '../sessions/Sheet';
import { PRIMARY } from '../sessions/ui';
import { ORG } from '../settings-tab/copy';
import { Disclosure, useDisclosed } from '../settings-tab/org/parts';
import { INPUT, TEXT_ACTION } from '../settings-tab/parts';
import { useSshAdd } from '../stores/ssh-add';
import { SPINNER } from '../ui/spinner';
import { ADD, failureWords, leftWords, megabytes, pendingWords } from './copy';
import { Question } from './Question';
import { startRun, unanswered } from './start';

type Status = NonNullable<SshAddStatus>;
type Mark = Status['steps'][number]['state'];

/** Try again: the start sent again, the sheet moving on to the run main started; the refusal's lines, or null. */
type Retry = (input: SshAddStartInput) => Promise<readonly string[] | null>;

/**
 * The status this sheet shows: its run's, once main says it. `run` null takes up whichever run main holds once the store
 * has read it. Closes the sheet once that run has left the status, or when main holds no such run; never while the store
 * has not read the status yet, and never while a Try again waits for main's answer (main replaces the ended run before it
 * answers, so the old run leaves first). Until the new run is heard, the last status drawn stays.
 */
function useOwnRun(run: number | null, chat: AddMachineChat | null): { status: Status | null; retry: Retry } {
  const status = useSshAdd((s) => s.status);
  const [mine, setMine] = useState<number | null>(run ?? (status == null ? null : status.run));
  if (mine === null && run === null && status != null) setMine(status.run); // the store read after the sheet opened
  const [replacing, setReplacing] = useState(false);
  const [seen, setSeen] = useState<number | null>(null); // the run whose status this sheet has drawn
  const [last, setLast] = useState<Status | null>(null);
  const shown = status != null && status.run === mine ? status : null;
  if (shown !== null && seen !== mine) setSeen(mine);
  if (shown !== null && last !== shown) setLast(shown);
  useEffect(() => {
    if (replacing || shown !== null || status === undefined) return;
    if (mine === null || seen === mine) return closeDialog();
    // not heard yet: main answers its status, and a sheet whose run main no longer holds closes
    let live = true;
    void ipc.invoke('ssh.add.status', undefined).then((result) => {
      if (!live) return;
      if (result.ok && result.value?.run === mine) useSshAdd.setState({ status: result.value });
      else closeDialog();
    });
    return () => {
      live = false;
    };
  }, [replacing, shown, status, mine, seen]);
  const retry: Retry = async (input) => {
    setReplacing(true);
    try {
      return await startRun(input, chat, (next) => setMine(next));
    } finally {
      setReplacing(false);
    }
  };
  return { status: shown ?? last, retry };
}

/**
 * The start Try again sends. An add starts again the way main says it was started (`status.target`); an update by the
 * machine it was pressed for, which only the start that opened the sheet carries (none after the sheet was reopened).
 */
function againOf(status: Status, again: SshAddStartInput | null): SshAddStartInput | null {
  if (status.target !== null) return { target: status.target, purpose: 'add' };
  return again !== null && again.purpose === 'update' ? again : null;
}

export function RunSheet({ chat, run, again }: { chat: AddMachineChat | null; run: number | null; again: SshAddStartInput | null }) {
  const { status, retry } = useOwnRun(run, chat);
  if (status === null) return null;
  return <Drawn key={status.run} status={status} again={again} retry={retry} />;
}

function Drawn({ status, again, retry }: { status: Status; again: SshAddStartInput | null; retry: Retry }) {
  const [typed, setName] = useState<string | null>(null); // null: the prefill, until the person edits it
  const [nameRefusal, setNameRefusal] = useState<string | null>(null);
  const [accepted, setAccepted] = useState<string | null>(null); // the latest name main accepted (A22)
  const [pressed, setPressed] = useState(false);
  const [refused, setRefused] = useState<readonly string[] | null>(null);
  const asked = useRef(0);
  const { run, host } = status;
  const name = typed ?? status.ready?.name ?? '';

  const ready = status.step === 'ready' ? status.ready : null;
  const locked = ready?.nameLocked === true;
  const cancel = () => {
    void ipc.invoke('ssh.add.cancel', { run }).then((result) => !result.ok && unanswered('ssh.add.cancel', result.error));
  };
  // A22: main judges each value, the latest answer only; Install or Enroll waits for its yes. A value past the command's
  // bound is the name's shape refused, and is held. An empty name is held without a word. A locked name is the org's.
  const judge = (trimmed: string) => {
    const mine = ++asked.current;
    if (trimmed === '') return;
    void ipc.invoke('ssh.add.checkName', { run, name: trimmed }).then((result) => {
      if (mine !== asked.current) return;
      if (!result.ok) {
        if (result.error.code === 'invalid_input') setNameRefusal(ORG.enrollRefusals.shape);
        else unanswered('ssh.add.checkName', result.error);
        return;
      }
      if (result.value.ok) setAccepted(trimmed);
      else setNameRefusal(ORG.enrollRefusals[result.value.reason]);
    });
  };
  const typeName = (next: string) => {
    setName(next);
    setNameRefusal(null);
    setAccepted(null);
    judge(next.trim());
  };
  // the prefill is judged as the name step appears, as a typed name is
  const prefill = ready !== null && !locked ? ready.name : null;
  useEffect(() => {
    if (prefill !== null) judge(prefill.trim());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per name step: its prefill
  }, [prefill]);
  const install = () => {
    setPressed(true);
    void ipc.invoke('ssh.add.install', { run, name: locked ? ready!.name : name.trim() }).then((result) => {
      setPressed(false);
      if (!result.ok) return unanswered('ssh.add.install', result.error);
      if (!result.value.ok) {
        setAccepted(null);
        setNameRefusal(ORG.enrollRefusals[result.value.reason]);
      }
    });
  };
  const approve = () => void ipc.invoke('ssh.add.approve', { run }).then((result) => !result.ok && unanswered('ssh.add.approve', result.error));
  const tryAgain = () => {
    const input = againOf(status, again);
    if (input === null) return;
    setRefused(null);
    void retry(input).then(setRefused);
  };

  const failure = status.failure;
  const live = status.step !== 'failed' && status.step !== 'done';
  const form =
    status.step === 'ready' && status.ready !== null
      ? { submit: status.ready.installs ? ADD.install : ADD.enroll, can: (locked || (accepted !== null && accepted === name.trim())) && !pressed, act: install, cancel: ADD.cancel }
      : status.step === 'approving' && status.approval === 'cancelled'
        ? { submit: ADD.approve, can: true, act: approve, cancel: ADD.cancel }
        : status.step === 'done'
          ? { submit: ADD.done, can: true, act: cancel, cancel: undefined }
          : failure !== null
            ? { submit: againOf(status, again) === null ? undefined : ADD.tryAgain, can: true, act: tryAgain, cancel: ADD.close }
            : { submit: undefined, can: false, act: () => {}, cancel: ADD.cancel };

  const title = status.purpose === 'update' ? ADD.updateTitle(host) : ADD.addTitle(host);
  return (
    <Sheet title={title} width="w-[min(520px,90vw)]" onClose={cancel} data-ssh-add-sheet="" data-ssh-add-step={status.step}>
      <SheetForm submitLabel={form.submit} submitClass={PRIMARY} canSubmit={form.can} onSubmit={form.act} cancelLabel={form.cancel ?? ADD.close} focusSubmit={status.step !== 'ready'}>
        <div className="flex flex-col gap-3 text-ui-sm leading-normal">
          <ol aria-label={title} className="m-0 flex list-none flex-col gap-1.5 p-0">
            {status.steps.map((step) => (
              <li key={step.id} data-step={step.id} data-state={step.state} aria-current={step.state === 'running' ? 'step' : undefined} className="flex flex-col gap-1">
                <span className="flex items-center gap-2">
                  <StepMark state={step.state} />
                  <span className={step.state === 'waiting' ? 'text-fg-muted' : 'text-fg'}>{ADD.steps[step.id]}</span>
                </span>
                {step.state === 'running' && <QuietLine status={status} step={step.id} />}
                {step.state === 'failed' && failure !== null && failure.step === step.id && <FailureCard failure={failure} host={host} />}
              </li>
            ))}
          </ol>
          {failure !== null && !status.steps.some((step) => step.id === failure.step && step.state === 'failed') && <FailureCard failure={failure} host={host} />}
          {status.step === 'ready' && status.ready !== null && (
            <NameStep ready={status.ready} host={host} name={name} refusal={nameRefusal} onName={typeName} />
          )}
          {status.keys !== null && <KeysMatch keys={status.keys} />}
          {status.step === 'approving' && <p className="m-0 text-fg-muted">{ORG.pairDurable}</p>}
          {status.outcome !== null && <Outcome outcome={status.outcome} host={host} />}
          {refused !== null && (
            <div role="alert" className="flex flex-col text-warning">
              {refused.map((line) => (
                <p key={line} className="m-0">
                  {line}
                </p>
              ))}
            </div>
          )}
        </div>
      </SheetForm>
      {live && status.prompt !== null && <Question key={status.prompt.id} run={run} host={host} title={title} prompt={status.prompt} />}
    </Sheet>
  );
}

/** A step's mark, by shape as well as tone: a ring waiting, the spinner running, a check done, a cross failed. */
function StepMark({ state }: { state: Mark }) {
  if (state === 'running') return <span aria-hidden className={SPINNER} />;
  if (state === 'waiting') return <span aria-hidden className="inline-block size-3 shrink-0 rounded-full border border-border-strong" />;
  return (
    <span aria-hidden className={`inline-flex size-3 shrink-0 items-center justify-center text-ui-sm leading-none ${state === 'done' ? 'text-success' : 'text-danger'}`}>
      {state === 'done' ? '✓' : '✕'}
    </span>
  );
}

/** §4: under the running step, one quiet line of what is happening. */
function QuietLine({ status, step }: { status: Status; step: StepId }) {
  const progress = status.progress;
  if (step !== 'installing' || progress === null) return null;
  const of = (words: string) => <p className="m-0 pl-5 text-fg-muted">{words}</p>;
  if (progress.phase === 'install') return of(ADD.installingLine);
  if (progress.total === null) return of(progress.phase === 'download' ? ADD.downloadingSize : ADD.copyingSize(status.host));
  const done = megabytes(progress.done);
  const total = megabytes(progress.total);
  return of(progress.phase === 'download' ? ADD.downloading(done, total) : ADD.copying(status.host, done, total));
}

/** A9 and A22: the name, editable until the press unless the org fixes it, with what will happen. */
function NameStep({ ready, host, name, refusal, onName }: { ready: NonNullable<Status['ready']>; host: string; name: string; refusal: string | null; onName(next: string): void }) {
  const noteId = useId();
  const refusalId = useId();
  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center gap-3">
        <span className="w-16 shrink-0 text-fg-muted">{ORG.machineName}</span>
        <input
          aria-label={ORG.machineName}
          aria-describedby={refusal === null ? noteId : `${refusalId} ${noteId}`}
          aria-invalid={refusal !== null || undefined}
          value={ready.nameLocked ? ready.name : name}
          readOnly={ready.nameLocked}
          onChange={(event) => onName(event.target.value)}
          spellCheck={false}
          autoComplete="off"
          autoFocus={!ready.nameLocked}
          className={`${INPUT} ${ready.nameLocked ? 'text-fg-muted' : ''}`}
        />
      </label>
      {refusal !== null && (
        <p id={refusalId} role="alert" className="m-0 text-warning">
          {refusal}
        </p>
      )}
      <p id={noteId} className="m-0 text-fg-muted">
        {ORG.enrollNameNote}
      </p>
      <p className="m-0 text-fg">{ready.installs ? ADD.willInstall(host) : ADD.nothingInstalled(host)}</p>
      {!ready.claude && <ClaudeNote host={host} />}
    </div>
  );
}

/** A21: Claude Code is checked and never installed; the command to run there, with Copy. */
function ClaudeNote({ host }: { host: string }) {
  const copy = () => {
    void navigator.clipboard.writeText(ADD.claudeCommand).catch((error: unknown) => console.error('[ssh-add] the command was not copied', (error as Error).message));
  };
  return (
    <div data-claude-note className="flex flex-col gap-1">
      <p className="m-0 text-fg">{ADD.noClaude(host)}</p>
      <div className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 rounded-sm border border-border bg-bg-raised px-2 py-1 font-mono break-all text-fg select-all">{ADD.claudeCommand}</span>
        <button type="button" className={TEXT_ACTION} onClick={copy}>
          {ADD.copy}
        </button>
      </div>
    </div>
  );
}

/** A30: the three values the machine and the hub agree on. */
function KeysMatch({ keys }: { keys: NonNullable<Status['keys']> }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="m-0 text-fg">{ADD.keysMatch}</p>
      <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1">
        {(['name', 'ref', 'keyId'] as const).map((field) => (
          <div key={field} className="contents">
            <dt className="text-fg-muted">{ORG.enrollFields[field]}</dt>
            <dd className="m-0 font-mono break-all text-fg select-all">{keys[field]}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** How the run ended well: §13's ends, and A34's done (pending). */
function Outcome({ outcome, host }: { outcome: NonNullable<Status['outcome']>; host: string }) {
  const lines: string[] = [];
  if (outcome.kind === 'added') lines.push(ADD.added(outcome.name), ...(outcome.synced ? [] : [ADD.unsynced]));
  else if (outcome.kind === 'pending') lines.push(...pendingWords(outcome.waits));
  else if (outcome.kind === 'already') lines.push(ADD.already(host, outcome.name));
  else lines.push(outcome.kind === 'current' ? ADD.current(host) : ADD.updated(host));
  return (
    <div role="status" className="flex flex-col gap-2">
      <div className="flex flex-col">
        {lines.map((line, i) => (
          <p key={line} className={`m-0 ${i === 0 ? 'text-fg' : 'text-fg-muted'}`}>
            {line}
          </p>
        ))}
      </div>
      {outcome.kind === 'added' && !outcome.claude && <ClaudeNote host={host} />}
    </div>
  );
}

/** §12: a failure's card on its step: its title, its one fix, A34's words for what was left, and Technical details. */
export function FailureCard({ failure, host }: { failure: NonNullable<Status['failure']>; host: string }) {
  const { title, fix } = failureWords(failure, host);
  const left = failure.left === null ? null : leftWords(failure.left, host, failure.values.name ?? host);
  const details = useDisclosed();
  return (
    <div role="alert" data-failure={failure.reason} className="ml-5 flex flex-col gap-1 rounded-sm border border-border border-l-2 border-l-danger bg-bg-raised px-3 py-2">
      <p className="m-0 font-medium text-fg">{title}</p>
      {fix !== null && <p className="m-0 text-fg">{fix}</p>}
      {left !== null && (
        <div data-left={failure.left} className="flex flex-col">
          {left.map((line) => (
            <p key={line} className="m-0 text-fg-muted">
              {line}
            </p>
          ))}
        </div>
      )}
      <button type="button" aria-expanded={details.open} aria-controls={details.open ? details.id : undefined} onClick={details.toggle} className={`${TEXT_ACTION} -ml-1.5 inline-flex items-center gap-1 self-start`}>
        <ChevronDownIcon className={`size-3 transition-transform motion-reduce:transition-none ${details.open ? '' : '-rotate-90'}`} />
        {ADD.technical}
      </button>
      <Disclosure disclosed={details}>
        <pre className="m-0 max-h-40 w-full overflow-auto font-mono text-ui-sm whitespace-pre-wrap text-fg-muted select-text">{failure.technical}</pre>
      </Disclosure>
    </div>
  );
}
