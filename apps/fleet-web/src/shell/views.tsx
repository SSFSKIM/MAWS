// What Tasks and Questions show before M7 mounts the Task Board's and the sheet's own components (docs/doperpowers/
// plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5): what the index alone gives, each Mac that serves the store to the
// owner by its name and, for one asleep, the time of its copy (ux-wave's answer 5: muted, relative, exact on a press, no
// warning colour; an awake Mac shows no time). No count and no title: the drawing is the two units' (R14), and a number
// the shell made would be a second one.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { formatAgo, formatDateTime } from '@shared/app/date-format';
import type { Route } from '../addresses';
import type { MachineCopy } from '../store/copy';
import { useShell } from './context';
import { SHELL } from './copy';
import { PageLink } from './link';
import { ASLEEP_MS } from './places';

/** The time now, again each minute, so a relative time stays true. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** When the copy of `kind` was listed (the index's `listed`), else when the hub last heard the Mac; null for neither. */
function copyTime(machine: MachineCopy, kind: string): number | null {
  const listed = machine.kinds.find((k) => k.kind === kind)?.listed ?? machine.heard;
  return listed === null ? null : Date.parse(listed);
}

export function asleep(machine: MachineCopy, now: number): boolean {
  return machine.heard === null || now - Date.parse(machine.heard) > ASLEEP_MS;
}

const ROW = 'flex min-h-(--row-h) items-center justify-between gap-3 border-b border-border px-4 py-1 pointer-coarse:min-h-11';

function CopyTime({ at, now }: { at: number | null; now: number }) {
  const [exact, setExact] = useState(false);
  if (at === null) return <span className="flex-none text-ui-sm text-fg-muted">{SHELL.noCopy}</span>;
  return (
    <button
      type="button"
      data-copy-time=""
      onClick={() => setExact((shown) => !shown)}
      className="flex-none rounded-sm text-ui-sm text-fg-muted outline-accent pointer-coarse:min-h-11 focus-visible:outline-2"
    >
      <time dateTime={new Date(at).toISOString()}>{SHELL.copyFrom(exact ? formatDateTime(at) : formatAgo(Math.max(0, now - at), { narrow: true }))}</time>
    </button>
  );
}

function MachineRow({ machine, kind, now }: { machine: MachineCopy; kind: string; now: number }) {
  const sleeping = asleep(machine, now);
  return (
    <li data-machine={machine.ref} data-asleep={sleeping || undefined} className={ROW}>
      <span className="min-w-0 truncate text-fg">{machine.name}</span>
      {sleeping && <CopyTime at={copyTime(machine, kind)} now={now} />}
    </li>
  );
}

/** A place's list: every Mac serving the store to the owner, or the one `machine` names. */
function MachineList({ kind, machine, list }: { kind: string; machine: string | null; list: Route }) {
  const { copy } = useShell();
  const now = useNow();
  const machines = useSyncExternalStore(copy.subscribe, copy.machines);
  const serving = machines.filter((m) => m.store && (machine === null || m.ref === machine));
  if (serving.length === 0) {
    return (
      <div className="flex flex-col items-start gap-2 px-4 py-6 text-fg-muted">
        <p className="m-0">{machine === null ? SHELL.none : SHELL.noneNamed}</p>
        {machine !== null && (
          <PageLink to={list} className="rounded-sm text-accent underline underline-offset-2 outline-accent pointer-coarse:min-h-11 focus-visible:outline-2">
            {SHELL.allMacs}
          </PageLink>
        )}
      </div>
    );
  }
  return (
    <ul data-testid="machines" className="m-0 flex list-none flex-col p-0">
      {serving.map((m) => (
        <MachineRow key={m.ref} machine={m} kind={kind} now={now} />
      ))}
    </ul>
  );
}

/** A record's address before its place draws records: its Mac, and that the record opens here once it does. */
function RecordPending({ kind, machine, what }: { kind: string; machine: string; what: string }) {
  return (
    <div className="flex flex-col">
      <MachineList kind={kind} machine={machine} list={kind === 'task' ? { at: 'tasks', machine: null } : { at: 'questions', machine: null }} />
      <p data-testid="record-pending" className="m-0 px-4 py-4 text-fg-muted">
        {what}
      </p>
    </div>
  );
}

export function TasksView({ route }: { route: Route }) {
  if (route.at === 'task') return <RecordPending kind="task" machine={route.machine} what={SHELL.record.task} />;
  return <MachineList kind="task" machine={route.at === 'tasks' ? route.machine : null} list={{ at: 'tasks', machine: null }} />;
}

export function QuestionsView({ route }: { route: Route }) {
  if (route.at === 'sheet') return <RecordPending kind="question" machine={route.machine} what={SHELL.record.sheet} />;
  return <MachineList kind="question" machine={route.at === 'questions' ? route.machine : null} list={{ at: 'questions', machine: null }} />;
}
