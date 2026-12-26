// One thing that waits for the person, to be settled where it stands: a session's open questions with the sheet's own cards
// and Send (../sheet), so that a draft begun here is on the session's sheet and the other way round; a task with Open and
// Done; a session stopped at a request, which is settled in the session.
//
// A card does not shrink while it is in sight unless the person is at work in it: what was asked in it can be answered
// elsewhere, and what stands under it is being read.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import type { AppSessionId, AttentionId } from '@shared/graph/ids';
import { useShown } from '../app/shown';
import { useNow } from '../app/use-now';
import { openAtRequest } from '../attention/navigation';
import { usePagePlace } from '../pages/place';
import { openSessionTab } from '../projects/open';
import { CardButton, TONE_CLASS } from '../request-card/controls';
import { SessionSheet, type SheetMemory } from '../sheet';
import { QuestionMark } from '../sheet/icons';
import { selectSheetMemory, updateSheetMemory, useSheets, watchSheet } from '../stores/sheet';
import { TASKS } from '../task-board-app/copy';
import { useOtherMacs } from '../task-board-app/other-macs';
import { useTaskDone } from '../task-board-app/TaskActs';
import { ageOf } from '../task-board/words';
import { appSheetHost } from '../tools/sheet/host';
import { KeptSheet } from '../tools/sheet/KeptSheet';
import { useSessionSheet } from '../tools/sheet/use-session-sheet';
import { AttentionSymbol } from '../ui/AttentionSymbol';
import { ChecklistIcon } from '../ui/icons';
import { INBOX } from './copy';
import { AskWaiting } from './AskWaiting';
import type { AskItem, QuestionsItem, StoppedItem, TaskItem, WaitingItem } from './model';

interface CardProps<T extends WaitingItem = WaitingItem> {
  item: T;
  settled: boolean;
  project: string | null; // named where the list holds several
}

export function WaitingCard({ item, settled, project }: CardProps) {
  const card = useRef<HTMLLIElement>(null);
  useFloor(card);
  return (
    <li ref={card} data-inbox-item={item.id} data-inbox-kind={item.kind} data-inbox-session={item.kind === 'questions' || item.kind === 'ask' ? (item.session ?? undefined) : undefined} data-settled={settled ? '' : undefined} className="min-w-0 scroll-mt-3 rounded-lg border border-border bg-bg-raised px-3.5 py-2.5 data-settled:border-dashed data-settled:bg-transparent">
      {item.kind === 'questions' ? (
        item.session === null ? <LooseQuestions item={item} settled={settled} project={project} /> : <Questions item={item as QuestionsItem & { session: AppSessionId }} settled={settled} project={project} />
      ) : item.kind === 'task' ? (
        <Task item={item} settled={settled} project={project} />
      ) : item.kind === 'ask' ? (
        <Ask item={item} settled={settled} project={project} />
      ) : (
        <Stopped item={item} settled={settled} project={project} />
      )}
    </li>
  );
}

const AT_WORK_MS = 1_000;

/** Keeps the height the card had when it would grow smaller in sight, unless the person has just acted in it or types in it. */
function useFloor(card: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = card.current;
    if (element === null) return;
    let height = element.offsetHeight;
    let inSight = false;
    let pressed = Number.NEGATIVE_INFINITY;
    const press = () => void (pressed = performance.now());
    const free = () => {
      element.style.minHeight = '';
      height = element.offsetHeight;
    };
    const size = new ResizeObserver(() => {
      const now = element.offsetHeight;
      const atWork = performance.now() - pressed < AT_WORK_MS || element.contains(document.activeElement);
      if (now < height && inSight && !atWork) return void (element.style.minHeight = `${height}px`);
      height = now;
    });
    const sight = new IntersectionObserver(([entry]) => {
      inSight = entry?.isIntersecting === true;
      if (!inSight) free();
    });
    size.observe(element);
    sight.observe(element);
    element.addEventListener('pointerdown', press);
    return () => {
      size.disconnect();
      sight.disconnect();
      element.removeEventListener('pointerdown', press);
    };
  }, [card]);
}

/** Whose it is and how long it has waited, at the end of a card's first line. */
function Whose({ item, name, onOpen, project }: { item: WaitingItem; name: string | null; onOpen?: () => void; project: string | null }) {
  const now = useNow();
  const parts: ReactNode[] = [
    name === null ? null : onOpen === undefined ? (
      <span key="name" className="min-w-0 truncate">{name}</span>
    ) : (
      <button key="name" type="button" title={INBOX.openSession(name)} onClick={onOpen} className="min-w-0 truncate rounded-sm outline-accent hover:text-fg hover:underline focus-visible:outline-2">{name}</button>
    ),
    project === null ? null : <span key="project" className="min-w-0 truncate">{project}</span>,
    item.mac === null ? null : <span key="mac" className="min-w-0 truncate">{item.mac.name}</span>,
    item.since <= 0 ? null : <span key="age" className="shrink-0 tabular-nums">{ageOf(new Date(item.since).toISOString(), now)}</span>,
  ].filter((part) => part !== null);
  return (
    <span data-inbox-whose="" className="flex max-w-full min-w-0 items-baseline gap-1 text-ui-sm text-fg-muted">
      {parts.flatMap((part, i) => (i === 0 ? [part] : [<span key={`·${i}`} aria-hidden className="shrink-0 text-fg-faint">·</span>, part]))}
    </span>
  );
}

/** A card's first line: its mark, its words, and at the end whose it is and what can be done. They wrap where they do not fit, and what can be done stays at the right edge (the title's share of the room left is all but whole on one line). */
function Head({ mark, title, settled, children }: { mark: ReactNode; title: ReactNode; settled: string | null; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      <span className="flex h-7 shrink-0 items-center">{mark}</span>
      <div className="flex min-h-7 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <div className={`flex min-w-0 flex-[999_1_16rem] items-center gap-2 ${settled !== null ? 'text-fg-muted' : ''}`}>{title}</div>
        <div className="flex max-w-full min-w-0 grow items-center gap-2 [&>:last-child:not(:first-child)]:ml-auto">
          {children}
          {settled !== null && <span className="shrink-0 text-ui-sm text-fg-muted">{settled}</span>}
        </div>
      </div>
    </div>
  );
}

// ---- a sheet's questions ------------------------------------------------------------------------------------------------

function Questions({ item, settled, project }: CardProps<QuestionsItem & { session: AppSessionId }>) {
  const inView = useShown();
  const sheet = useSessionSheet(item.session, inView, item.sheet, 'retire');
  const whose = <Whose item={item} name={item.title} onOpen={() => openSessionTab(item.session)} project={project} />;
  return (
    <KeptSheet sheet={sheet} keep={!settled} inView={inView}>
      {(drawn) => (drawn === null || (settled && drawn.mount.model.open.length === 0) ? <Asked item={item} settled={settled}>{whose}</Asked> : <SessionSheet {...drawn.mount} density="inline" aside={whose} inView={inView} />)}
    </KeptSheet>
  );
}

/** A question while its sheet is read, and once it was answered elsewhere: its words alone. */
function Asked({ item, settled, children }: { item: QuestionsItem; settled: boolean; children: ReactNode }) {
  return (
    <Head mark={<QuestionMark className={`size-4 ${settled ? 'text-fg-faint' : 'text-warning'}`} />} title={<span className="line-clamp-2 min-w-0 font-medium wrap-anywhere">{item.asks}</span>} settled={settled ? INBOX.settled.questions : null}>
      {children}
    </Head>
  );
}

/** The questions of a session the app has no record of, from the record its sheet is kept in. */
function LooseQuestions({ item, settled, project }: CardProps<QuestionsItem>) {
  const inView = useShown();
  useEffect(() => (inView ? watchSheet(item.sheet) : undefined), [inView, item.sheet]);
  const model = useSheets((s) => s.models.get(item.sheet) ?? null);
  const memory = useSheets((s) => selectSheetMemory(s, item.sheet));
  const live = useSheets((s) => s.summaries.get(item.sheet)?.live ?? null);
  const host = useMemo(() => appSheetHost(null), []);
  const onMemory = useCallback((update: (current: SheetMemory) => SheetMemory) => updateSheetMemory(item.sheet, update), [item.sheet]);
  const whose = <Whose item={item} name={item.title} project={project} />;
  return model === null || settled ? <Asked item={item} settled={settled}>{whose}</Asked> : <SessionSheet model={model} memory={memory} onMemory={onMemory} host={host} live={live} density="inline" aside={whose} inView={inView} />;
}

// ---- a task -------------------------------------------------------------------------------------------------------------

function Task({ item, settled, project }: CardProps<TaskItem>) {
  const block = useRef<HTMLDivElement>(null);
  const place = usePagePlace();
  const { mac, task, stub, session: asker } = item;
  // Done goes to another Mac's copy while the hub takes it; without it, its card says why
  const reached = useOtherMacs((s) => {
    const copy = mac === null ? null : s.macs.find((one) => one.ref === mac.ref)?.copy;
    return mac === null || (copy !== undefined && copy !== null && copy.on && !copy.gone && !copy.readOnly && s.connection.state === 'up');
  });
  const { button, trouble, wakes } = useTaskDone(block, settled || !reached ? null : task, mac?.ref ?? null);
  const id = task?.id ?? stub!.id;
  const open = () => place.go({ kind: 'taskBoard', task: id, ...(mac !== null && { machine: mac.ref }) });
  return (
    <div ref={block} data-decision-buttons="" className="min-w-0">
      <Head
        mark={<ChecklistIcon className={`size-4 ${item.blocking && !settled ? 'text-warning' : 'text-fg-faint'}`} />}
        title={
          <>
            <span className="line-clamp-2 min-w-0 font-medium wrap-anywhere">{item.title}</span>
            {item.blocking && !settled && <span className="shrink-0 rounded-sm bg-bg-active px-1.5 text-ui-sm text-warning">{INBOX.blocking}</span>}
          </>
        }
        settled={settled ? INBOX.settled.task : null}
      >
        <Whose item={item} name={item.asker} onOpen={asker === null ? undefined : () => openSessionTab(asker)} project={project} />
        {!settled && (
          <span className="flex shrink-0 items-center gap-1.5">
            <CardButton className="text-ui-sm" aria-label={INBOX.openTask(item.title)} onClick={open}>{INBOX.open}</CardButton>
            {button}
          </span>
        )}
      </Head>
      {wakes && !settled && <p className="m-0 pl-6 text-ui-sm text-fg-muted">{TASKS.doneWakes}</p>}
      {trouble !== null && !settled && <p role="alert" className="m-0 pt-1 pl-6 text-ui-sm text-danger">{trouble}</p>}
    </div>
  );
}

// ---- a session that is stopped ------------------------------------------------------------------------------------------

/** A question that is not on the session's sheet: its card, or the line of a stopped session where this list cannot take its answer. */
function Ask({ item, settled, project }: CardProps<AskItem>) {
  const { asks } = item;
  const line = (said: string | null) => <Stopped item={item} settled={settled} said={said} project={project} />;
  if (asks === null) return line(null);
  return <AskWaiting item={{ ...item, asks }} settled={settled} aside={<Whose item={item} name={item.title} onOpen={() => openAtRequest(item.session, item.asked.id)} project={project} />} line={line} />;
}

/** `said`: how it was settled, where that is known. */
function Stopped({ item, settled, said = null, project }: CardProps<StoppedItem | AskItem> & { said?: string | null }) {
  const open = () => openAtRequest(item.session, item.request as AttentionId | null);
  return (
    <Head
      mark={<span className={settled ? 'text-fg-faint' : TONE_CLASS[item.tone]}><AttentionSymbol char={item.char} className="size-4" /></span>}
      title={
        <span className="line-clamp-2 min-w-0 wrap-anywhere">
          <span className="font-medium">{item.heading}</span> <span className="text-fg-muted">{item.says}{item.more > 0 && `, ${INBOX.more(item.more)}`}</span>
        </span>
      }
      settled={settled ? (said ?? INBOX.settled.stopped) : null}
    >
      <Whose item={item} name={item.title} onOpen={open} project={project} />
      {!settled && <CardButton className="text-ui-sm" aria-label={INBOX.openSession(item.title)} onClick={open}>{INBOX.open}</CardButton>}
    </Head>
  );
}
