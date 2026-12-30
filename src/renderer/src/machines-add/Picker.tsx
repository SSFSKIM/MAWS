// Add machine…'s picker (board ticket 934: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M6, §1 to §3,
// A1 to A7; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7). One
// dialog, "Add a machine": a search field holding the keyboard, the SSH Config group (one row per alias of
// ~/.ssh/config, its literal details muted after it, A6), "+ Connect to SSH Host…" (the field then takes a typed
// target, A7) and "Enroll with a code…" (today's enrollment sheet). Opening it reads the hosts and starts nothing (A5).
//
// - A row whose alias this Mac added as a machine the org still lists reads "Enrolled as {name}" (A4). Picked from a
//   chat while that machine is among the machine menu's ready choices (read again as the roster changes), it is chosen
//   for the chat as the menu chooses (`chooseSpawnTarget`: the machine already chosen keeps its place and setup);
//   otherwise it can't be picked, with the menu's reason where the menu greys it. A machine the menu does not list (not
//   up) reads "Not connected" in that slot. Its Update MAWS…, while main offers it (../stores/upkeep.ts), is an
//   option of its own on the same line: the hosts' read is a snapshot, the offers follow the machine. It asks first
//   (../machine/update.ts), in this dialog's place, and what is begun is told on the machine's page.
// - Any other row, or a typed target confirmed, starts the run (start.ts), whose sheet replaces this dialog. A typed
//   target main refuses, and the org's refusals, are said under the field; a call that failed, under what sent it (§13).
// - The list is a listbox the field's keyboard drives as the machine menu's submenu does: ↓ enters it, ↑ from the first
//   option returns, Esc clears a non-empty field before it closes.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { SshHosts } from '@shared/ipc/schema/ssh';
import { ipc } from '../ipc/client';
import { closeDialog, openDialog, type AddMachineChat } from '../sessions/dialogs';
import type { MachineRef } from '@shared/machine/ref';
import { closedNow, NOT_LINKED } from '@shared/machine/condition';
import { PRESS_LABELS } from '@shared/machine/update-words';
import { closedFor, useCondition } from '../machine/condition';
import { readMachines, tabProject } from '../sessions/remote-setup';
import type { SpawnTarget } from '../sessions/spawn-target';
import { chooseSpawnTarget } from '../sessions/remote-spawn';
import { Sheet, SheetForm } from '../sessions/Sheet';
import { PRIMARY } from '../sessions/ui';
import { INPUT } from '../settings-tab/parts';
import { useMachines } from '../stores/machines';
import { useSessions } from '../stores/sessions';
import { useUpkeep } from '../stores/upkeep';
import { openUpdate, updateOffered } from '../machine/update';
import { ADD } from './copy';
import { startRun, unanswered } from './start';

type Host = SshHosts['hosts'][number];
/** What sent a start: a row's pick or its Update MAWS… (by alias), or the typed target's Connect. */
type Sender = { alias: string } | 'typed';

/** A6: what an alias's own block writes of where it leads, `user@hostname` (`:port` when not 22); empty where it writes none. */
function hostDetail({ literal }: Pick<Host, 'literal'>): string {
  if (literal.hostname === null && literal.user === null) return literal.port === null || literal.port === 22 ? '' : `:${literal.port}`;
  const at = literal.user === null ? (literal.hostname ?? '') : `${literal.user}@${literal.hostname ?? ''}`;
  return literal.port === null || literal.port === 22 ? at : `${at}:${literal.port}`;
}

const OPTION = 'flex min-h-7 min-w-0 cursor-default items-center gap-2 rounded-sm px-2 py-1 text-left outline-none select-none hover:bg-bg-hover focus-visible:bg-bg-hover aria-disabled:hover:bg-transparent';

/**
 * The menu's choices for the chat's project, read as the picker opens and again as the roster changes; null with no chat,
 * and null while a read of the roster now is pending, so a choice read before a machine went down is never offered.
 */
function useChoices(chat: AddMachineChat | null): SpawnTarget[] | null {
  const registry = useSessions((s) => (chat === null ? null : (s.unstarted.get(chat.appSessionId)?.registry ?? null)));
  const roster = useMachines((s) => s.machines);
  const [read, setRead] = useState<{ of: typeof roster; choices: SpawnTarget[] } | null>(null);
  useEffect(() => {
    if (chat === null) return;
    let live = true;
    void readMachines(tabProject(chat.projectId, registry)).then((found) => live && setRead({ of: roster, choices: found }));
    return () => {
      live = false;
    };
  }, [chat, registry, roster]);
  return read !== null && read.of === roster ? read.choices : null;
}

export function Picker({ chat }: { chat: AddMachineChat | null }) {
  const [hosts, setHosts] = useState<SshHosts | null>(null);
  const [hostsFailed, setHostsFailed] = useState<string | null>(null); // the read itself failed, not the config
  const [typed, setTyped] = useState(false);
  const [text, setText] = useState('');
  const [refusal, setRefusal] = useState<readonly string[] | null>(null); // under the field
  const [failed, setFailed] = useState<{ from: Sender; line: string } | null>(null); // a call that failed: under its sender
  const [starting, setStarting] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // Who held the keyboard as the picker opened: given it back before the sheet opens, so the sheet hands it back there.
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  const choices = useChoices(chat);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  const groupId = useId();
  const refusalId = useId();

  useEffect(() => {
    let live = true;
    void ipc.invoke('ssh.hosts', undefined).then((result) => {
      if (!live) return;
      if (result.ok) setHosts(result.value);
      else {
        setHostsFailed(unanswered('ssh.hosts', result.error)[0]);
        setHosts({ hosts: [], problem: null });
      }
    });
    return () => {
      live = false;
    };
  }, []);

  const start = async (input: Parameters<typeof startRun>[0], from: Sender) => {
    if (starting) return;
    setStarting(true);
    setRefusal(null);
    setFailed(null);
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    // tied to this picker: once it went (closed, or a code chosen) the answer opens nothing; a run it started is
    // cancelled, as no sheet the person holds shows it, and this Mac's other run a `busy` names is left alone
    const refused = await startRun(input, chat, {
      open: (run, started) => {
        if (!gone.current) return openDialog({ kind: 'sshAdd', chat, run });
        if (started) void ipc.invoke('ssh.add.cancel', { run }).then((result) => !result.ok && unanswered('ssh.add.cancel', result.error));
      },
    });
    setStarting(false);
    if (refused === null) return;
    if (refused[0] === ADD.couldNot) setFailed({ from, line: ADD.couldNot });
    else setRefusal(refused);
    field.current?.focus({ preventScroll: true });
  };
  const update = async ({ ref, name }: NonNullable<Host['machine']>, alias: string) => {
    if (starting) return;
    setStarting(true);
    setRefusal(null);
    setFailed(null);
    const back = document.activeElement;
    if (opener?.isConnected) opener.focus({ preventScroll: true }); // the question hands the keyboard back there
    const words = await openUpdate(ref, name, { shows: true, gone: () => gone.current });
    setStarting(false);
    if (words === null) return;
    setFailed({ from: { alias }, line: words });
    if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
  };
  const choose = (machine: NonNullable<Host['machine']>) => {
    const choice = choices?.find((c) => c.machine === machine.ref);
    // asked again as it is pressed: the machine may have gone down since the choices were read
    if (chat === null || choice === undefined || closedFor(choice.machine, 'chat') !== null) return;
    chooseSpawnTarget(chat.appSessionId, chat.projectKey, choice);
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    closeDialog();
  };
  const withCode = () => {
    if (opener?.isConnected) opener.focus({ preventScroll: true });
    openDialog({ kind: 'enrollMachine', chat });
  };
  const toTyped = () => {
    setTyped(true);
    setRefusal(null);
    setFailed(null);
    field.current?.focus();
  };

  const q = text.trim().toLowerCase();
  const shown = typed ? [] : (hosts?.hosts ?? []).filter((host) => host.alias.toLowerCase().includes(q) || hostDetail(host).toLowerCase().includes(q));
  const options = () => [...(list.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];

  // The field's keys: ↓ into the list; Enter confirms a typed target (the form's submit) or picks the only match.
  const fieldKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'ArrowDown' || typed) return;
    event.preventDefault();
    options()[0]?.focus();
  };
  // The list's keys: ↑ and ↓ between options, ↑ from the first back to the field, Enter and Space pick.
  const listKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    const all = options();
    const at = all.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? all[at + 1] : at === 0 ? field.current : all[at - 1];
      next?.focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      (event.key === 'Home' ? all[0] : all.at(-1))?.focus();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      (event.target as HTMLElement).click();
    }
  };
  // Esc clears a non-empty field before it closes the picker.
  const escape = (event: globalThis.KeyboardEvent) => {
    if (text === '') return;
    event.preventDefault();
    setText('');
    setRefusal(null);
    setFailed(null);
    field.current?.focus();
  };
  const submitTyped = () => {
    if (text.trim() === '') return;
    void start({ target: { typed: text.trim() }, purpose: 'add' }, 'typed');
  };

  const failedFrom = (alias: string | null) => (failed !== null && (failed.from === 'typed' ? alias === null : failed.from.alias === alias) ? failed.line : null);
  const typedFailed = failedFrom(null);
  const emptyLine = hosts === null ? null : hostsFailed !== null ? hostsFailed : hosts.problem !== null ? ADD.unread : hosts.hosts.length === 0 ? ADD.noHosts : shown.length === 0 ? ADD.noMatch : null;

  return (
    <Sheet title={ADD.pickerTitle} width="w-[min(480px,90vw)]" onEscapeKeyDown={escape} data-add-machine-picker="">
      <SheetForm
        canSubmit={typed && text.trim() !== '' && !starting}
        onSubmit={submitTyped}
        submitLabel={typed ? ADD.connectButton : undefined}
        submitClass={PRIMARY}
        after={typedFailed !== null && <FailedLine line={typedFailed} />}
      >
        <div className="flex flex-col gap-2 text-ui-sm">
          <input
            ref={field}
            autoFocus
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setRefusal(null);
              setFailed(null);
            }}
            onKeyDown={fieldKeys}
            placeholder={typed ? ADD.typedPlaceholder : ADD.search}
            aria-label={typed ? ADD.typedPlaceholder : ADD.search}
            aria-invalid={refusal !== null || undefined}
            aria-describedby={refusal === null ? undefined : refusalId}
            spellCheck={false}
            autoComplete="off"
            className={INPUT}
          />
          {refusal !== null && (
            <div id={refusalId} role="alert" className="flex flex-col text-warning">
              {refusal.map((line) => (
                <p key={line} className="m-0">
                  {line}
                </p>
              ))}
            </div>
          )}
          {!typed && (
            <div ref={list} role="listbox" aria-label={ADD.pickerTitle} onKeyDown={listKeys} className="-mx-1 flex max-h-[min(320px,45vh)] flex-col overflow-y-auto">
              <div role="group" aria-labelledby={groupId} className="flex flex-col">
                <span id={groupId} role="presentation" className="px-2 pt-1 pb-0.5 text-ui-sm font-medium text-fg-muted">
                  {ADD.group}
                </span>
                {shown.map((host) => (
                  <HostRow
                    key={host.alias}
                    host={host}
                    chat={chat}
                    choices={choices}
                    failed={failedFrom(host.alias)}
                    onPick={() => void start({ target: { alias: host.alias }, purpose: 'add' }, { alias: host.alias })}
                    onChoose={choose}
                    onUpdate={(machine) => void update(machine, host.alias)}
                  />
                ))}
                {emptyLine !== null && <p className="m-0 px-2 py-1 text-fg-muted">{emptyLine}</p>}
              </div>
              <div role="presentation" className="my-1 h-px shrink-0 bg-border" />
              <div role="option" aria-selected={false} tabIndex={-1} onClick={toTyped} className={`${OPTION} text-fg`}>
                {ADD.connect}
              </div>
              <div role="option" aria-selected={false} tabIndex={-1} onClick={withCode} className={`${OPTION} text-fg`}>
                {ADD.withCode}
              </div>
            </div>
          )}
        </div>
      </SheetForm>
    </Sheet>
  );
}

/**
 * One alias. With no machine: an option that starts the run. With one (A4): chosen for the chat when the menu offers it
 * ready, else drawn as the menu draws a machine that can't be chosen, with the menu's reason; and its Update MAWS….
 */
function HostRow({
  host,
  chat,
  choices,
  failed,
  onPick,
  onChoose,
  onUpdate,
}: {
  host: Host;
  chat: AddMachineChat | null;
  choices: SpawnTarget[] | null;
  failed: string | null;
  onPick(): void;
  onChoose(machine: NonNullable<Host['machine']>): void;
  onUpdate(machine: NonNullable<Host['machine']>): void;
}) {
  const aliasId = useId();
  const reasonId = useId();
  const detail = hostDetail(host);
  const machine = host.machine;
  const found = useCondition((machine?.ref ?? '') as MachineRef);
  const update = useUpkeep((s) => machine !== null && updateOffered(s, machine.ref));
  const fault = found === null ? null : closedNow(found.condition, 'chat');
  const ready = machine !== null && chat !== null && found !== null && fault === null && choices?.some((c) => c.machine === machine.ref) === true;
  // the coordinator's ruling: "Enrolled as {name} · Not connected", in the condition's own short words where the app knows the machine
  const beside = machine === null ? null : found === null ? NOT_LINKED : (fault?.short ?? null);
  const reason = fault !== null && fault.short === null ? fault.words : null;
  const closed = machine !== null && !ready;
  const label = (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="flex min-w-0 items-baseline gap-2">
        <span id={aliasId} className={`shrink-0 ${closed ? 'text-fg-muted' : 'text-fg'}`}>
          {host.alias}
        </span>
        {detail !== '' && <span className="min-w-0 truncate text-fg-muted">{detail}</span>}
        {machine !== null && (
          <span className="ml-auto shrink-0 text-fg-muted">
            {ADD.enrolledAs(machine.name)}
            {beside !== null && (
              <>
                {' · '}
                <span id={reasonId}>{beside}</span>
              </>
            )}
          </span>
        )}
      </span>
      {reason !== null && (
        <span id={reasonId} className="text-fg-muted">
          {reason}
        </span>
      )}
    </span>
  );
  return (
    <>
      <div role="presentation" data-ssh-host={host.alias} className="flex min-w-0 items-center gap-1 px-1">
        <div
          role="option"
          aria-selected={false}
          aria-disabled={closed || undefined}
          aria-describedby={reason === null && beside === null ? undefined : reasonId}
          tabIndex={-1}
          onClick={() => (machine === null ? onPick() : ready ? onChoose(machine) : undefined)}
          className={`${OPTION} flex-1`}
        >
          {label}
        </div>
        {machine !== null && update && (
          <div role="option" aria-selected={false} aria-describedby={aliasId} tabIndex={-1} onClick={() => onUpdate(machine)} className={`${OPTION} shrink-0 text-fg-muted hover:text-fg`}>
            {PRESS_LABELS.update}
          </div>
        )}
      </div>
      {failed !== null && <FailedLine line={failed} indent />}
    </>
  );
}

/** §13: a call that failed, under the control that sent it. */
function FailedLine({ line, indent = false }: { line: string; indent?: boolean }) {
  return (
    <p role="alert" data-failed-line="" className={`m-0 text-ui-sm text-warning ${indent ? 'px-3 pb-1' : ''}`}>
      {line}
    </p>
  );
}
