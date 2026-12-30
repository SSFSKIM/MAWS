// The last step of adding a machine, over SSH and by code alike, and what a machine's page opens to set something up there
// (RW11 H2, docs/doperpowers/specs/2026-12-30-rw11-hosts-design.md, "Adding ends when it answers"; the drawings 15 to 17).
// Adding doesn't end with a signature. The sheet waits until the machine answered this Mac over the route everything uses,
// looks at it once, and says what is missing before a chat works there; each row's press opens a terminal there with its line
// typed (./run.ts), and what the person ran is looked at again when it ended.
//
// Closing it at any point loses nothing but what runs in its own terminal, which is asked about first.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { closedNow, linkFault, type Condition, type Press } from '@shared/machine/condition';
import { readyOf, type ReadyStep } from '@shared/machine/ready';
import type { MachineRef } from '@shared/machine/ref';
import { closeDialog, type AddMachineChat } from '../../sessions/dialogs';
import { Sheet } from '../../sessions/Sheet';
import { chooseSpawnTarget } from '../../sessions/remote-spawn';
import { readMachines, tabProject } from '../../sessions/remote-setup';
import { PRIMARY, SECONDARY } from '../../sessions/ui';
import { useMachines } from '../../stores/machines';
import { useSessions } from '../../stores/sessions';
import { SPINNER } from '../../ui/spinner';
import { newChatOn } from '../acts';
import { useCondition } from '../condition';
import { MACHINE } from '../copy';
import { openMachine } from '../open';
import { checkMachine } from '../presses';
import { READY } from './copy';
import { canTypeOn } from './may';
import { beginRun, closeSetup, endRun, openSetup, useSetupRuns, type SetupRun } from './run';
import { Line, SetupTerminal } from './SetupTerminal';

/** How often a machine that doesn't answer yet is tried: often while its own looks are, then rarely, and only while this is open. */
export const tryEvery = (waited: number): number => (waited < 60_000 ? 3_000 : 15_000);
/** From here on the wait says that it goes on without this sheet. */
const LONG_MS = 30_000;
/** What sminos has to find MAWS there, once it runs or once the machine was added, before it is called apart. */
const CONNECTS_MS = 60_000;
/** How long the sheet waits to hear that what runs there was ended: a machine that says nothing is owed the end, and holds nobody up. */
const ENDS_MS = 3_000;

/** Whether the machine answered: it is up, and it said of itself what it says, or is too old to. */
export const answers = (condition: Condition | undefined): boolean => condition !== undefined && condition.phase === 'up' && (condition.older || condition.asOf === null);

export function ReadySheet({ machine, name, added, title = added ? READY.addTitle(name) : READY.setUpTitle(name), lead, chat, press, how, onClose = closeDialog }: {
  machine: MachineRef;
  /** What it is called where the roster doesn't name it yet. */
  name: string;
  added: boolean;
  title?: string;
  /** What came of the steps before, where the machine wasn't added by them. */
  lead?: string;
  chat: AddMachineChat | null;
  /** The step to begin with, at once. */
  press?: Press;
  /** What the steps before this one did. */
  how?: ReactNode;
  onClose?(): void;
}) {
  const [opened] = useState(Date.now);
  const [now, setNow] = useState(opened); // moves only while something here counts seconds
  const [answeredAt, setAnsweredAt] = useState<number | null>(null);
  const [asks, setAsks] = useState(false); // to close it would end what runs
  const run = useSetupRuns((s) => s.runs.get(machine));
  const found = useCondition(machine);
  const there = answers(found?.condition);
  if (there && answeredAt === null) setAnsweredAt(now);
  const apart = found?.condition.faults.some((fault) => fault.name === 'sminos-apart') === true;
  const since = Math.max(added ? (answeredAt ?? 0) : 0, run?.press === 'install-sminos' || run?.press === 'start-sminos' ? (run.endedAt ?? 0) : 0);
  const connecting = apart && now - since < CONNECTS_MS;
  const counts = !there || connecting;
  useEffect(() => {
    if (!counts) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [counts]);

  // until it answers its link is asked to try; the first answer is followed by one look
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      void checkMachine(machine);
      if (!there) timer = setTimeout(ask, tryEvery(Date.now() - opened));
    };
    ask();
    return () => clearTimeout(timer);
  }, [machine, there, opened]);

  // somebody may have mended it meanwhile, at the machine or in a browser: coming back to the window looks again
  useEffect(() => {
    if (!there) return;
    const again = () => void checkMachine(machine);
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [machine, there]);

  // what an earlier run of the app left running there is shown again; `press` begins its step
  const ready = found === null || !there ? null : readyOf(found.entry, found.condition, now, { added });
  const may = found !== null && there && canTypeOn(found.entry);
  const looks = ready !== null && may;
  const elsewhere = useSetupRuns((s) => s.elsewhere.has(machine));
  const [able, setAble] = useState(false);
  if (looks && !able) setAble(true);
  const begun = useRef(false);
  useEffect(() => {
    if (!able) return;
    const open = () => void openSetup(machine, () => void checkMachine(machine));
    open();
    const again = () => useSetupRuns.getState().elsewhere.has(machine) && open(); // the other window may be done with it
    window.addEventListener('focus', again);
    return () => {
      window.removeEventListener('focus', again);
      begun.current = false;
      void closeSetup(machine, { keep: true });
    };
  }, [able, machine]);
  useEffect(() => {
    if (!looks || begun.current) return;
    const line = press === undefined ? undefined : ready.steps.find((step) => step.press?.name === press)?.press?.line;
    if (press !== undefined && line === undefined && found?.entry.said?.check === 'asking') return; // the look may still say that it is missing
    begun.current = true;
    if (line !== undefined && line !== '') void beginRun(machine, press!, line);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it is known what there is to do
  }, [looks, found?.entry.said?.check]);

  // what its line was for is there, by it or by somebody else: the terminal has done its work
  const mended = run !== undefined && run.closing === null && ready !== null && run.at !== 'running' && !ready.steps.some((step) => step.press?.name === run.press) && found?.entry.said?.check !== 'asking';
  // and the keyboard goes on to what is next, not to the sheet itself
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (mended) void endRun(machine).then(() => requestAnimationFrame(() => body.current?.querySelector<HTMLElement>('[data-ready-next]')?.focus()));
  }, [mended, machine]);

  const leave = () => {
    void closeSetup(machine);
    onClose();
  };
  const endAndLeave = async () => {
    const refused = endRun(machine).then(() => useSetupRuns.getState().runs.get(machine)?.closing === 'refused');
    if (await Promise.race([refused, new Promise<false>((resolve) => setTimeout(resolve, ENDS_MS, false))])) setAsks(false); // its row says so, and it goes on
    else leave();
  };
  const close = () => (run?.at === 'running' ? setAsks(true) : leave());
  const take = async () => {
    if (chat === null) await newChatOn(machine);
    else {
      const registry = useSessions.getState().unstarted.get(chat.appSessionId)?.registry ?? null;
      const target = (await readMachines(tabProject(chat.projectId, registry))).find((each) => each.machine === machine);
      if (target !== undefined) chooseSpawnTarget(chat.appSessionId, chat.projectKey, target);
    }
    close();
  };
  const startable = found !== null && ready !== null && ready.chat !== 'no' && ready.note === null && closedNow(found.condition, 'chat') === null;
  const well = ready?.chat === 'yes';
  const row = run === undefined ? undefined : ready?.steps.find((step) => step.id === STEP_OF[run.press]);

  return (
    <Sheet
      title={title}
      width="w-[min(520px,90vw)]"
      onClose={close}
      // a key for the program in the terminal is no close of the sheet
      onEscapeKeyDown={(event) => (event.target as HTMLElement | null)?.closest?.('[data-setup-terminal]') && event.preventDefault()}
      data-machine-ready={!there ? 'waiting' : (ready?.chat ?? 'unknown')}
    >
      {/* as high as a short window has room for, with its foot in reach: 18% of it is above, the title and the sheet's own edges take 5.5rem */}
      <div ref={body} className="flex max-h-[calc(82vh-5.5rem)] flex-col gap-3 text-ui-sm leading-normal">
        <div className="-mx-1 flex min-h-0 flex-col gap-3 overflow-y-auto px-1">
          {lead !== undefined && <p className="m-0 text-fg">{lead}</p>}
          <Head well={there} words={ready?.head ?? (added ? READY.added : '') + READY.waiting(name)} how={how} />
          {!there && <Waiting machine={machine} name={name} added={added} waited={now - opened} />}
          {!there && run !== undefined && (
            <div>
              {run.at === 'running' && <p className="m-0 text-fg-muted">{READY.runsOn}</p>}
              <SetupTerminal machine={machine} name={name} />
            </div>
          )}
          {elsewhere && ready !== null && <p className="m-0 text-fg-muted">{READY.elsewhere(name)}</p>}
          {ready?.note != null && <p className="m-0 text-warning" data-ready-note="">{ready.note}</p>}
          {ready !== null && ready.steps.length > 0 && (
            <Steps
              steps={ready.steps}
              grouped={!well}
              row={(step) => (
                <Row
                  key={step.id} step={step} next={!well} machine={machine} name={name} run={run} may={may} elsewhere={elsewhere}
                  checking={found!.entry.said?.check === 'asking'}
                  connecting={step.id === 'sessions' && connecting}
                  begin={() => void beginRun(machine, step.press!.name, step.press!.line)}
                  stop={() => void endRun(machine)}
                />
              )}
            />
          )}
          {/* no row is about it any more, and it runs */}
          {ready !== null && run?.at === 'running' && row === undefined && (
            <ol className="m-0 list-none border-y border-border p-0">
              <Row
                step={{ id: STEP_OF[run.press], state: 'unknown', title: READY.title(run.press), words: '', press: null }}
                next={false} machine={machine} name={name} run={run} may={may} elsewhere={false} checking={false} connecting={false} begin={() => {}} stop={() => void endRun(machine)}
              />
            </ol>
          )}
          {ready?.works != null && run === undefined && <p className="m-0 text-fg-muted">{ready.works}</p>}
        </div>
        {asks && run?.at === 'running' ? (
          <div role="alert" className="flex flex-wrap items-center justify-end gap-2">
            <span className="min-w-0 flex-1 text-fg">{READY.stillRuns(name)}</span>
            <button type="button" className={SECONDARY} onClick={() => setAsks(false)}>{READY.keep}</button>
            <button type="button" className={SECONDARY} disabled={run.closing === 'going'} onClick={() => void endAndLeave()}>{READY.endAndClose}</button>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-ui">
            {found !== null && (
              <button type="button" className="mr-auto cursor-default rounded-sm text-ui-sm text-fg-muted outline-accent hover:text-fg focus-visible:outline-2" onClick={() => (openMachine(machine), close())}>
                {MACHINE.see(name)}
              </button>
            )}
            <button type="button" className={`${SECONDARY} ${found === null ? 'ml-auto' : ''}`} onClick={close}>{READY.done}</button>
            {startable && (
              <button type="button" data-ready-next={well ? '' : undefined} className={well ? PRIMARY : SECONDARY} onClick={() => void take()}>{chat === null ? READY.newChat : READY.useInChat}</button>
            )}
          </div>
        )}
      </div>
    </Sheet>
  );
}

function Head({ well, words, how }: { well: boolean; words: string; how: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <div className="flex items-center gap-2">
        <StepMark state={well ? 'done' : 'running'} />
        <span role="status" className="min-w-0 flex-1 text-ui text-fg">{words}</span>
        {how !== undefined && (
          <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)} className="shrink-0 cursor-default rounded-sm px-1.5 text-fg-muted outline-accent hover:text-fg focus-visible:outline-2">
            {READY.howItWent} <span aria-hidden className={`inline-block transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`}>›</span>
          </button>
        )}
      </div>
      {open && <div id={id} className="pl-5">{how}</div>}
    </>
  );
}

/** Why it doesn't answer, as far as this side knows, and that the wait needs nobody. */
function Waiting({ machine, name, added, waited }: { machine: MachineRef; name: string; added: boolean; waited: number }) {
  const found = useCondition(machine);
  const fault = found?.condition.first;
  // a machine that has not answered since it was added isn't silent: it hasn't been heard from yet
  const why = fault == null || fault.kind === 'service' || fault.kind === 'bridge' ? null : fault.name !== 'silent' ? fault.words : added ? null : (linkFault(found!.condition.phase, name)?.words ?? null);
  if (why === null && waited < LONG_MS) return null;
  return (
    <div className="flex flex-col gap-1">
      {why !== null && <p className="m-0 text-warning">{why}.</p>}
      {added && waited >= LONG_MS && <p className="m-0 text-fg-muted">{READY.goesOn(name)}</p>}
    </div>
  );
}

function Steps({ steps, grouped, row }: { steps: readonly ReadyStep[]; grouped: boolean; row(step: ReadyStep): ReactNode }) {
  const groups = grouped ? [{ label: READY.before, of: steps.filter((step) => step.id !== 'sessions') }, { label: READY.sessions, of: steps.filter((step) => step.id === 'sessions') }] : [{ label: null, of: steps }];
  return (
    <div className="flex flex-col gap-3">
      {groups.map(({ label, of }) => (
        <section key={label ?? 'all'} aria-label={label ?? undefined}>
          {label !== null && <h3 className="m-0 mb-1.5 text-ui-sm font-normal text-fg-muted">{label}</h3>}
          <ol className="m-0 list-none divide-y divide-border border-y border-border p-0">{of.map(row)}</ol>
        </section>
      ))}
    </div>
  );
}

/** The row a line is about, whatever is said of it by now. */
const STEP_OF = { 'install-claude': 'claude', 'sign-in-claude': 'sign-in', 'install-sminos': 'sessions', 'start-sminos': 'sessions' } as Readonly<Record<Press, ReadyStep['id']>>;

function Row({ step, next, machine, name, run, may, elsewhere, checking, connecting, begin, stop }: {
  step: ReadyStep; next: boolean; machine: MachineRef; name: string; run: SetupRun | undefined; may: boolean; elsewhere: boolean; checking: boolean; connecting: boolean; begin(): void; stop(): void;
}) {
  const { press } = step;
  const mine = run !== undefined && STEP_OF[run.press] === step.id;
  const words =
    connecting && run?.at !== 'running' ? READY.connecting
    : !mine ? (step.state === 'unknown' && checking ? READY.checking : step.words)
    : run.closing === 'refused' ? READY.notEnded(name)
    : run.at === 'starting' ? READY.opening
    : run.at === 'running' ? READY.running(name)
    : run.at === 'ended' ? (checking ? READY.checking : READY.ended(run.press))
    : run.at === 'typed' ? READY.pressReturn
    : step.words;
  const mark = connecting || (mine && (run.at === 'running' || (run.at === 'ended' && checking))) || (step.state === 'unknown' && checking) ? 'running' : step.state === 'done' ? 'done' : 'waiting';
  const busy = run?.at === 'running';
  return (
    <li data-ready-step={step.id} data-state={step.state} className="py-2.5">
      <div className="flex items-center gap-2">
        <StepMark state={mark} />
        <div className="min-w-0 flex-1">
          <p className="m-0 text-ui text-fg">{step.title}</p>
          <p role={mine ? 'status' : undefined} className="m-0 text-fg-muted">{words}</p>
        </div>
        {mine && run.at === 'ended' && !checking && press !== null && run.closing === null ? (
          <button type="button" className={SECONDARY} onClick={begin}>{READY.tryAgain}</button>
        ) : mine ? (
          <button type="button" className={SECONDARY} disabled={run.closing === 'going'} onClick={stop}>{busy ? READY.stop : READY.close}</button>
        ) : press !== null && !connecting && !elsewhere && (may || step.state === 'later') ? (
          <button type="button" data-ready-next={next && step.state === 'do' ? '' : undefined} className={SECONDARY} disabled={step.state === 'later' || busy} onClick={begin}>{press.label}</button>
        ) : null}
      </div>
      {mine && <div className="pl-5"><SetupTerminal machine={machine} name={name} /></div>}
      {!may && step.state === 'do' && press !== null && !connecting && <div className="pl-5"><Line words={READY.byHand(name)} line={press.line} /></div>}
    </li>
  );
}

/** The marks of the sheet before it: a ring waiting, the spinner running, a check done. */
function StepMark({ state }: { state: 'waiting' | 'running' | 'done' }) {
  if (state === 'running') return <span aria-hidden className={SPINNER} />;
  if (state === 'waiting') return <span aria-hidden className="inline-block size-3 shrink-0 rounded-full border border-border-strong" />;
  return <span aria-hidden className="inline-flex size-3 shrink-0 items-center justify-center text-ui-sm leading-none text-success">✓</span>;
}

/** The sheet as a machine's page opens it, for one step or for whatever is left to do. */
export function SetUpMachine({ machine, press }: { machine: MachineRef; press?: Press }) {
  const name = useMachines((s) => s.machines.get(machine)?.name ?? '');
  return <ReadySheet machine={machine} name={name} added={false} chat={null} press={press} />;
}
