// One task's card (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md, "The look", K7 to K14, K16; P12,
// P21). From its top: the id, the class (a blocking one in the warning tone), the due date, "Updated"; the title; who
// asked, the subagent, the project and the tags as chips; when the task was created and last changed, in full (the Task
// Board's B6, K23), or when it was created alone where the read it is drawn from does not say (W18); a stale refusal's
// note (K12); the body as Markdown with each
// web link's host beside it; the history, each of the person's acts with one faint line on what was sent (K13); then,
// on an open task, the one field, what the card says of the asker with the wake's box where there is a choice, and the
// three acts. A closed task's card: what became of it, by whom and when, and how long it is kept (K14), and an act of
// the person's that was not sent, which may be the act that closed it or a Reopen, offered again under its key, alone;
// and once no act waits, where the surface's host says the door takes a reopen (`canReopen`; B6's K26, W19), the
// one-line field for a reason and Reopen. A closed card's Reopen is not held to P21: it shows no choice the asker's state could move, and the
// door's revision check is its guard.
//
// The card draws what the door answered and never a verdict of its own. Its three acts cannot be pressed while the
// task is not current (P21: not yet read on the connection a line would go out on) or while a line is out; a line that
// was not sent is offered again as it was (P11). Where no act can be sent the reason stands in the buttons' place (K16).
// Its state is the surface's (the memory, and what the door last said of an act), so a remount forgets nothing.
//
// The Task Board's B7 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §35, K29 to K34; Y8, Y10, Y23, Y31):
// where the read the card is drawn from allows files (`files`), the body draws each file it places in its place and a
// row of the others after it under "Attached", drawn from the body's one reading (TaskMarkdown's `onRead`) and from no
// second look at the body, and nothing until that reading has come; a comment's files, and a done's or a decline's, are
// a row under its text, a comment the store marks wordless its row alone. Every file the card drew is read through the
// host within one scope, keyed by the task, so a card left for another releases what it read, and ended when the read
// the card is drawn from no longer allows files (a connection gone, B7's Y23), so no read of a file outlives its grant.
//
// B7c (MAWS issue 1055, its ruler's ruling B): an agent's words, a comment's and a withdrawal's note, are drawn as Markdown with
// the body's links and the entry's own files (TaskMarkdown's `TaskWords`), its row of files as before; the person's own
// words, typed in the card's plain field, stay plain text (B7's Y10). A path link opens for the session that wrote it:
// the body's and a withdrawal's, the asker; a comment's, its author.
//
// The person's attaching (B7's §37, K38 to K41; Y23, Y32, Y35): around an open card's note field, where the surface stages
// files and its connection takes them (`canAttach`), Attach and a paste into the field choose files, each a tile of the
// draft with what became of its staging and a Remove; with a file chosen, Comment can be pressed with no words. The
// door's `file-missing` is said on the card (K39). A line with files held for a connection that takes them says it
// waits, in Send again's place, with no button (K41).
//
// The Task Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md §42, K44 to K50; L19, L20, L23): where
// the host says the connection takes a deferral (`canDefer`), an open card's row of acts reads Decline, Defer, Comment,
// Done, and Defer opens a menu of Tomorrow, Next week, Pick a date… and No date, its days read from the surface's clock
// when it opens. A deferral takes the field's note and no file, so while a file is attached the menu says those stay.
// Where the card draws its wake box the menu draws a box of its own, clear at each opening, which is what the deferral
// carries; the card's box is neither read nor moved by it. A deferred task's card says so under who asked, with its note,
// and offers Move to Open. Both are held to a current card and to no line pending, as the three acts are (P21); while a
// line is not sent, its Send again is the card's only action.
//
// The Task Board's B8, M6 (§47, K53 to K59; L38, L39): where the host says the connection takes a dismissal
// (`canDismiss`), an open card's row of acts gains Dismiss directly before Done, drawn as Decline is: its line carries the
// note and nothing else, so while a file is attached it cannot be pressed and says why. A done card's closing says who
// closed it (`closerOf`): a session's note is drawn as an agent's words are, for that session, with what was sent where
// another session's done was told, and a dismissal's note is the person's, with "Nobody was told." under it. The history
// keeps a closing a reopen undid, and under the comment of another session's reopen what was sent of it.
//
// The Task Board's B9 (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §52, N17, N24): where the read the
// card is drawn from allows linked copies (`links`), the body is handed the task's and an agent's comment its own, and
// their links and placed pictures open them; elsewhere none, and every link is drawn as before B9. The scope of the
// card's reads is keyed by both grants, so a read of a copy's picture ends when the read no longer allows copies.
//
// The hosted store's H7 (docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "The look", KS3, KS5 to KS8,
// KS10; S4, S7): a card of a machine's part drawn from a store's copy draws its task's presses from the part, whoever made
// them (./press-words.ts). Under its head, the part's line where its copy is behind. A done, a decline or a dismissal that
// waits at the hub is a line above the acts with what was sent, a Take back while it waits and none once handed, and
// holds Done, Decline, Defer and Dismiss off the card; the field (a comment's) and Comment stay. A comment, a deferral, a
// Move to Open or a reopen that waits is a line of the history in the same words, and so is each press its Mac applied
// while the copy does not show it yet, in the door's word (H7's M3); of them a deferral and a Move to Open hold Defer and
// Move to Open off the card meanwhile (H8's T7). A press whose arrival is not known says
// so with Send again, in the acts' place, and no other act or field is offered until it is known; nor is a field where
// the part takes no act. A press not applied, once its answer was folded, is a note above the task as it now reads, with
// the reason and what was sent where no field holds it already, until the person closes it; where the field holds other
// words, Use this note puts the sent note in their place. A record too large to send is a card of
// its own (`StubCard`). The card draws from either host, a door's or a store's, and sends nothing itself.
import { Checkbox, DropdownMenu } from 'radix-ui';
import { useState } from 'react';
import type { Root } from 'mdast';
import { readBody, type BodyReading } from '@shared/task-board/body';
import type { StorePress } from '@shared/store-host/host';
import { isCalendarDay, isDeferred, setTakesDismiss, setTakesReopen, type BoardActLine, type BoardFile, type BoardLink, type BoardTask } from '@shared/task-board/model';
import { Attaching, AttachedFiles, AttachedFileScope, type AttachingFile } from '../attached-files';
import { CopyAge } from '../sheet';
import { NamedGlyph } from '../ui/glyph';
import { BOARD_WORDS as W } from './copy';
import type { TaskBoardHost } from './host';
import { DRAFT_FILES_MAX, type DraftFile, type PressKept, type TaskMemory, wakeChoice } from './memory';
import type { BoardStub } from './parts';
import { actWord, closesTask, drawnPress, holdsDeferral, sentFiles, sentText, standingWords, type DrawnPress } from './press-words';
import { TaskMarkdown, TaskWords, useFileHost } from './TaskMarkdown';
import { CloseIcon } from './TaskList';
import { askerName, askerSentence, closedHowOf, closingOf, deferDays, dueOf, fullOf, historyOf, laterDay, projectOf, sentLine, shortDayOf, subagentOf, weekdayOf, whenOf, type HistoryEntry } from './words';

export type TaskAct = 'done' | 'decline' | 'comment' | 'reopen' | 'defer' | 'undefer' | 'dismiss';

/** A Defer's choice (B8's K45, K46): the day it returns (null: no date), and the menu's own wake box as it was left. */
export interface Deferral {
  until: string | null;
  wake: boolean;
}
export const NOTE_MAX = 10_000; // the door's bound on a line's text, in code points

/** What a card reads of its surface's host: a door's or a store's (H7's S1); it sends nothing itself. */
export type CardHost = Omit<TaskBoardHost, 'act'>;

export interface TaskCardProps {
  task: BoardTask;
  memory: TaskMemory;
  host: CardHost;
  current: boolean; // P21: read on the connection a line would go out on
  set?: number; // the `set` of the read the task is drawn from, where its reader printed one (B6's W18)
  updated: boolean; // "Updated" stands on the card for this viewing (K11)
  since: number; // an agent's comment after this seq is new (K11)
  cannot: string | null; // why no act can be sent from here (K16), or null
  trouble: string | null; // why the last act was not sent, where it was not
  paused?: string | null; // H8: why nothing can be sent just now; the acts stay drawn, disabled, and the field open
  unanswered?: boolean; // no verdict came for the act not sent (its answer may be lost after the door applied it)
  canReopen?: boolean; // B6's W19: the host says the door takes a reopen (`takesReopen`); a closed card then offers one
  canAttach?: boolean; // B7's Y23: the host stages files and says its connection takes them (`takesFiles`); an open card then offers Attach
  files?: boolean; // B7's Y23: the read the task is drawn from allows its files (its `set` 7 or more and the service's `files`)
  links?: boolean; // B9's N17: the read the task is drawn from allows its linked copies (its `set` 11 or more and the service's `links`)
  canDefer?: boolean; // B8's L16: the host says the connection takes a deferral (`takesDefer`); an open card then offers Defer, a deferred one Move to Open
  canDismiss?: boolean; // B8's L36, L39: the host says the connection takes a dismissal (`takesDismiss`); an open card then offers Dismiss
  now: number;
  onNote(note: string): void;
  onWake(wake: boolean): void;
  onAct(act: TaskAct, deferral?: Deferral): void; // a Defer's choice carries its deferral
  onAgain(): void;
  onTag(tag: string): void;
  onAttach?(file: Blob, name: string | null): void; // B7: a file chosen for the next act, with its own name or none (a paste)
  onDetach?(ref: string): void; // B7: a file taken out of the draft
  popup?: boolean; // drawn in a dialog that is its frame (../fleet-page/tasks/TaskPopup.tsx): its head and its acts stay, what is between them scrolls
  // H7: a card of a machine's part. `mac`: its name, which the press's words say; none on a board of one
  mac?: string | null;
  behind?: { text: string; exact?: string } | null; // KS3: the part's line where its copy is behind
  label?: string | null; // the Mac named on the card's id line, where the board has more than one part (ux-wave)
  presses?: readonly StorePress<BoardActLine>[]; // the part's presses of this task (S4); none for a door's host
  markOf?(press: string): PressKept | undefined; // what the memory keeps of a press, by its key at the hub (S4)
  scope?: string; // the task's key (S3): what the card's reads of files are kept under; the task's id where none is given
  onCancelPress?(press: string): void; // KS5's Cancel
  onAgainPress?(press: string): void; // KS6's Send again
  onClosePress?(press: string): void; // KS7's Close
}

type OpenPress = Extract<DrawnPress, { is: 'open' }>;
type UnknownPress = Extract<DrawnPress, { is: 'unknown' }>;

const BUTTON = 'rounded-sm border px-2.5 py-1 whitespace-nowrap outline-accent focus-visible:outline-2';
const PRIMARY = `${BUTTON} border-fg bg-fg text-bg hover:bg-fg-muted disabled:border-fg-faint disabled:bg-fg-faint`;
const SECONDARY = `${BUTTON} border-border-strong text-fg hover:bg-bg-hover disabled:text-fg-faint disabled:hover:bg-transparent`;
const QUIET = 'rounded-sm text-ui-sm text-fg-muted outline-accent hover:text-fg focus-visible:outline-2 disabled:text-fg-faint disabled:hover:text-fg-faint data-[state=open]:text-fg';
const MENU = 'z-50 min-w-56 rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg shadow-float';
const ITEM = 'flex h-7 cursor-default items-center gap-3 rounded-sm px-2 outline-none select-none data-highlighted:bg-bg-hover';
const TAG = 'rounded-sm border border-border px-1.5 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2';

// The Mac a card belongs to, before its id, where the board has more than one part: "loft · t1" (ux-wave)
function CardMac({ label }: { label: string | null }) {
  if (label === null) return null;
  return (
    <>
      <span className="flex-none text-fg" data-task-card-mac="">
        {label}
      </span>
      <span aria-hidden="true" className="text-fg-faint">
        ·
      </span>
    </>
  );
}

function Head({ task, updated, now, label = null }: { task: BoardTask; updated: boolean; now: number; label?: string | null }) {
  const due = dueOf(task.due, now);
  return (
    <div className="flex min-h-5 min-w-0 items-baseline gap-1.5 text-ui-sm text-fg-muted">
      <CardMac label={label} />
      <span className="flex-none text-fg-faint tabular-nums">{task.id}</span>
      <span data-task-class={task.class} className={task.class === 'blocking' && task.state === 'open' ? 'font-medium text-warning' : ''}>
        {W.classes[task.class]}
      </span>
      {due !== null && (
        <>
          <span aria-hidden="true" className="text-fg-faint">
            ·
          </span>
          <span data-over={due.over ? '' : undefined} className={due.over ? 'text-warning' : ''}>
            {due.text}
          </span>
        </>
      )}
      {updated && <span className="transcript-badge ml-auto flex-none">{W.updated}</span>}
    </div>
  );
}

function Who({ task, onTag }: { task: BoardTask; onTag(tag: string): void }) {
  const from = subagentOf(task);
  const project = projectOf(task);
  const dot = (
    <span aria-hidden="true" className="text-fg-faint">
      ·
    </span>
  );
  return (
    <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1 text-ui-sm text-fg-muted" data-task-asker="">
      <span>
        {W.askedBy} <span className="font-medium text-fg">{askerName(task)}</span>
      </span>
      {from !== null && (
        <>
          {dot}
          <span>{W.from(from)}</span>
        </>
      )}
      {project !== null && (
        <>
          {dot}
          <span>{project}</span>
        </>
      )}
      {task.tags.map((tag) => (
        <button key={tag} type="button" data-task-tag={tag} onClick={() => onTag(tag)} className={`${TAG} ml-0.5`}>
          {tag}
        </button>
      ))}
    </div>
  );
}

// When the task was created and when it last changed (K23), both in full and both drawn, equal or not; "Created" alone
// over a sminos older than the set's version 6, whose `updatedAt` is not kept current
function Times({ task, set }: { task: BoardTask; set: number | undefined }) {
  return (
    <p data-task-times="" className="m-0 text-ui-sm text-fg-muted tabular-nums">
      {setTakesReopen(set) ? `${W.createdAt(fullOf(task.createdAt))} · ${W.updatedAt(fullOf(task.updatedAt ?? task.createdAt))}` : W.createdAt(fullOf(task.createdAt))}
    </p>
  );
}

function History({ task, since, now, set, files, links, host, pressed = [], mac = '', paused = false, onCancelPress }: { task: BoardTask; since: number; now: number; set: number | undefined; files: boolean; links: boolean; host: CardHost; pressed?: readonly OpenPress[]; mac?: string; paused?: boolean; onCancelPress?(press: string): void }) {
  const fileHost = useFileHost(host);
  const entries = historyOf(task, since, set, files, links);
  if (entries.length === 0 && pressed.length === 0) return null;
  return (
    <ol className="m-0 flex list-none flex-col gap-3 border-t border-border p-0 pt-3" aria-label={W.history}>
      {entries.map((entry) => (
        <li key={`${entry.kind}-${entry.seq}`} data-task-event={entry.kind} data-task-closer={entry.kind === 'closed' ? entry.closer.who : undefined} className="flex min-w-0 flex-col gap-0.5">
          <div className="flex items-baseline gap-1.5 text-ui-sm text-fg-muted">
            {entry.kind === 'closed' ? (
              <ClosedBy entry={entry} />
            ) : entry.kind === 'agent' ? (
              <>
                <span className="font-medium text-fg">{entry.who}</span>
                {entry.isNew && <span data-task-new="" className="font-medium text-accent">{W.new}</span>}
              </>
            ) : entry.kind === 'withdrawn' ? (
              <span className="font-medium text-fg">{W.closedHow.withdrawn}</span>
            ) : entry.kind === 'deferred' ? (
              <>
                <span className="font-medium text-fg">{W.you}</span>
                <span>{W.deferredIt(entry.until === null ? null : shortDayOf(entry.until, now))}</span>
              </>
            ) : (
              <>
                <span className="font-medium text-fg">{W.you}</span>
                <span>{W.acted[entry.act]}</span>
              </>
            )}
            <span className="ml-auto tabular-nums">{whenOf(entry.at, now)}</span>
          </div>
          {entry.text !== '' &&
            (entry.kind === 'person' || entry.kind === 'deferred' || (entry.kind === 'closed' && entry.closer.who !== 'session') ? (
              <p className="m-0 whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">{entry.text}</p>
            ) : entry.kind === 'agent' ? (
              <TaskWords markdown={entry.text} host={host} session={entry.session} files={entry.files} links={entry.links} />
            ) : entry.kind === 'closed' && entry.closer.who === 'session' ? (
              <TaskWords markdown={entry.text} host={host} session={entry.closer.session} />
            ) : (
              <TaskWords markdown={entry.text} host={host} session={task.askers[0]!.session} />
            ))}
          {(entry.kind === 'agent' || entry.kind === 'person' || entry.kind === 'closed') && entry.files !== undefined && <AttachedFiles files={entry.files} host={fileHost} words={W.files} />}
          {entry.kind !== 'withdrawn' && entry.outcome !== null && (
            <p data-task-sent="" className="m-0 text-ui-sm text-fg-faint">
              {sentLine(task, entry.outcome, now)}
            </p>
          )}
        </li>
      ))}
      {pressed.map((press) => (
        <PressedEntry key={press.key} press={press} mac={mac} now={now} paused={paused} onCancel={onCancelPress} />
      ))}
    </ol>
  );
}

// H7's KS5: a comment, a deferral, a Move to Open or a reopen that waits at the hub, or that its Mac applied and the copy
// does not show yet (M3), a line of the history: what the person did, where it stands in its time's place with a Take
// back while it waits, and its note
function PressedEntry({ press, mac, now, paused, onCancel }: { press: OpenPress; mac: string; now: number; paused: boolean; onCancel?(press: string): void }) {
  const { line } = press;
  const what = line.act === 'defer' ? W.deferredIt(line.until === null ? null : shortDayOf(line.until, now)) : line.act === 'undefer' ? W.movedToOpen : line.act === 'reopen' ? W.acted.reopen : W.acted.comment;
  const text = sentText(line);
  return (
    <li data-task-event="pressed" data-task-press={press.key} className="flex min-w-0 flex-col gap-0.5">
      <div className="flex items-baseline gap-1.5 text-ui-sm text-fg-muted">
        <span className="font-medium text-fg">{W.you}</span>
        <span>{what}</span>
        <span className="ml-auto" data-task-press-standing="">
          {standingWords(press, mac)}
        </span>
        {press.standing === 'waiting' && (
          <button type="button" disabled={paused} onClick={() => onCancel?.(press.key)} className={QUIET}>
            {W.cancel}
          </button>
        )}
      </div>
      {text !== '' && <p className="m-0 whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">{text}</p>}
    </li>
  );
}

// H7's KS5, KS6: a done, a decline or a dismissal that waits at the hub, or that its Mac applied and the copy does not
// show yet (M3), above the acts, with a Take back while it waits; and any press whose arrival is not known, in the acts'
// place, with Send again
function PressLine({ press, mac, paused = false, onCancel, onAgain }: { press: OpenPress | UnknownPress; mac: string; paused?: boolean; onCancel?(press: string): void; onAgain?(press: string): void }) {
  const text = sentText(press.line);
  return (
    <div data-task-press={press.key} data-task-press-is={press.is} className="flex flex-col gap-1 rounded-sm bg-bg px-2.5 py-2">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="font-medium">{actWord(press.line)}</span>
        {press.is === 'open' && (
          <span className="ml-auto text-ui-sm text-fg-muted" data-task-press-standing="">
            {standingWords(press, mac)}
          </span>
        )}
        {press.is === 'open' && press.standing === 'waiting' && (
          <button type="button" disabled={paused} onClick={() => onCancel?.(press.key)} className={`${SECONDARY} text-ui-sm`}>
            {W.cancel}
          </button>
        )}
      </div>
      {text !== '' && <p className="m-0 whitespace-pre-wrap text-fg-muted [overflow-wrap:anywhere]">{text}</p>}
      {press.is === 'unknown' && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <p className="m-0 mr-auto text-ui-sm text-fg-muted" data-task-press-standing="">
            {W.notKnown}
          </p>
          <button type="button" disabled={paused} onClick={() => onAgain?.(press.key)} className={PRIMARY}>
            {W.sendAgain}
          </button>
        </div>
      )}
    </div>
  );
}

// H7's KS7: a press not applied, above the task as it now reads: the reason, what was sent and its note, a line where it
// carried files, Use this note where the field holds other words (off while an act holds the field), and a Close
function PressNote({ press, memory, fielded, onNote, onClose }: { press: Extract<DrawnPress, { is: 'not-applied' }>; memory: TaskMemory; fielded: boolean; onNote(note: string): void; onClose?(press: string): void }) {
  const text = sentText(press.line);
  const held = memory.pending !== null || memory.queued !== null;
  // what was sent, where no field holds it already (ux-wave: the note is not drawn twice an inch apart), with its control
  // where the field holds other words
  const sentShown = press.line !== null && text !== '' && (!fielded || memory.note !== text);
  return (
    <div role="status" data-task-press-note={press.key} className="flex flex-col gap-1 rounded-sm border border-warning px-2.5 py-1.5 text-fg">
      <div className="flex items-start gap-2">
        <p className="m-0 min-w-0 flex-1">{press.reason}</p>
        <NamedGlyph label={W.closeNote} onClick={() => onClose?.(press.key)} className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2">
          <CloseIcon />
        </NamedGlyph>
      </div>
      {sentShown && (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <p className="m-0 min-w-0 flex-1 whitespace-pre-wrap text-fg-muted [overflow-wrap:anywhere]" data-task-press-sent="">
            <span className="font-medium text-fg">{actWord(press.line!)}</span> {text}
          </p>
          {fielded && memory.note !== '' && (
            <button type="button" disabled={held} onClick={() => onNote(text)} className={`${SECONDARY} ml-auto text-ui-sm`}>
              {W.putBack}
            </button>
          )}
        </div>
      )}
      {sentFiles(press.line) && <p className="m-0 text-ui-sm text-fg-muted">{W.filesNotKept}</p>}
    </div>
  );
}

/** H7's KS8: a record too large to send, a card of its title and one sentence, which offers no act. */
export function StubCard({ stub, mac, behind = null, label = null, popup = false }: { stub: BoardStub; mac: string | null; behind?: { text: string; exact?: string } | null; label?: string | null; popup?: boolean }) {
  return (
    <article data-task-card={stub.id} data-task-stub-card="" className={popup ? 'flex min-w-0 flex-col gap-3 px-6 pt-5 pb-6 text-ui text-fg' : 'flex min-w-0 flex-col gap-3 rounded-md border border-border bg-bg-raised p-3 text-ui text-fg'}>
      <div className={`flex min-w-0 flex-col gap-1 ${popup ? 'pr-8' : ''}`}>
        <div className="flex min-h-5 min-w-0 items-baseline gap-1.5 text-ui-sm text-fg-muted">
          <CardMac label={label} />
          <span className="flex-none text-fg-faint tabular-nums">{stub.id}</span>
          {stub.blocking && <span className="font-medium text-warning">{W.classes.blocking}</span>}
        </div>
        <h2 className="m-0 text-[15px] leading-[1.35] font-semibold [overflow-wrap:anywhere]">{stub.title}</h2>
        <Behind behind={behind} />
      </div>
      <p className="m-0 text-fg-muted">{mac === null ? W.stub('its Mac') : W.stub(mac)}</p>
    </article>
  );
}

// KS3: the part's line under a card's head, where its copy is behind; the exact time on a press
function Behind({ behind }: { behind: { text: string; exact?: string } | null }) {
  if (behind === null) return null;
  return <CopyAge text={behind.text} exact={behind.exact} mark="task-behind" />;
}

// A closing a reopen undid, in the history (B8's K56): "‹name› marked it done", or "You dismissed it"
function ClosedBy({ entry }: { entry: Extract<HistoryEntry, { kind: 'closed' }> }) {
  const { closer } = entry;
  return (
    <>
      <span className="font-medium text-fg">{closer.who === 'session' ? closer.name : W.you}</span>
      <span>{closer.who === 'dismissed' ? W.dismissedIt : W.acted.done}</span>
    </>
  );
}

// What became of a closed task, and how long it is kept: where the card offers Reopen, the same sentence for the three
// closings (B6's K26), the asker's own reopen of a done task being no longer the only way back. A done's head says who
// closed it (B8's K55): a session's note is its words, drawn for that session; a withdrawal's is its session's, the
// asker's; every other is the person's own, plain. Where no Reopen is offered, a done task reads that any session can
// reopen it over the set's version 9, whose door takes any session's reopen (K58), and that the asker can elsewhere
function Closing({ task, now, reopenable, files, set, host }: { task: BoardTask; now: number; reopenable: boolean; files: boolean; set: number | undefined; host: CardHost }) {
  const fileHost = useFileHost(host);
  const closing = closingOf(task, files);
  if (closing === null) return null;
  const closer = closing.closer;
  const wordsOf = closing.how === 'withdrawn' ? task.askers[0]!.session : closer?.who === 'session' ? closer.session : null;
  return (
    <>
      <div data-task-closing={closing.how} data-task-closer={closer?.who} className="flex flex-col gap-0.5 rounded-sm bg-bg px-2.5 py-2">
        <div className="flex items-baseline gap-1.5">
          <span className="font-medium">{closedHowOf(task.closed!)}</span>
          <span className="ml-auto text-ui-sm text-fg-muted tabular-nums">{whenOf(closing.at, now)}</span>
        </div>
        {closing.text !== '' && (wordsOf !== null ? <TaskWords markdown={closing.text} host={host} session={wordsOf} /> : <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{closing.text}</p>)}
        <AttachedFiles files={closing.files} host={fileHost} words={W.files} />
        {closing.outcome !== null && (
          <p data-task-sent="" className="m-0 text-ui-sm text-fg-faint">
            {sentLine(task, closing.outcome, now)}
          </p>
        )}
        {closer?.who === 'dismissed' && (
          <p data-task-nobody-told="" className="m-0 text-ui-sm text-fg-faint">
            {W.nobodyTold}
          </p>
        )}
      </div>
      <p className="m-0 text-ui-sm text-fg-muted">{closing.how === 'done' && !reopenable ? (setTakesDismiss(set) ? W.keptAnySession : W.keptDone) : W.kept}</p>
    </>
  );
}

// An act not sent, offered again as it was under its own key: on an open card in the acts' place, and on a card that
// reads closed, where the act may have been the one that closed it and its answer was lost, so it says so
function NotSent({ lead = W.notSent, why, onAgain }: { lead?: string; why: string | null; onAgain(): void }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2" data-task-not-sent="">
      <p className="m-0 mr-auto text-ui-sm text-fg-muted">
        {lead} {why ?? ''}
      </p>
      <button type="button" onClick={onAgain} className={PRIMARY}>
        {W.sendAgain}
      </button>
    </div>
  );
}

// What the door's last verdict on this card says, where it refused or found nothing to apply (K12; a Reopen's, K28)
function refusalOf(memory: TaskMemory): string | null {
  const verdict = memory.verdict;
  if (verdict === null) return null;
  if (verdict.verdict === 'stale') return W.stale[verdict.act];
  if (verdict.verdict === 'unknown') return W.unknownTask;
  if (verdict.verdict === 'refused') return verdict.reason === 'file-missing' ? W.fileMissing : verdict.reason === 'too-many-open' ? W.tooManyOpen : verdict.reason === 'until-past' ? W.untilPast : W.keyReused;
  return null;
}

// K41: a line with files held for a connection that takes them, in Send again's place, with no button
function Waiting() {
  return (
    <p data-task-waiting="" className="m-0 text-ui-sm text-fg-muted">
      {W.filesWait}
    </p>
  );
}

// A draft's file as its tile says it (K38): attaching; staged, with its size; refused, with why
function tileOf(file: DraftFile): AttachingFile {
  if (file.state === 'checking' || file.state === 'attaching') return { ref: file.ref, name: file.name, state: 'attaching' };
  if (file.state === 'staged') return { ref: file.ref, name: file.name, state: 'attached', note: W.files.size(file.file.bytes) };
  const words = W.attaching;
  const note = file.why === 'too-large' ? (file.kind?.startsWith('video/') ? words.videoTooLarge : words.imageTooLarge) : file.why === 'kind' ? words.kind : file.why === 'full' ? words.full : file.why === 'duplicate' ? 'Already attached.' : words.failed;
  return { ref: file.ref, name: file.name, state: 'refused', note };
}

// H8's section 5: why nothing can be sent just now, beside the acts it disables
function Paused({ why }: { why: string | null }) {
  if (why === null) return null;
  return (
    <p role="status" data-task-paused="" className="m-0 text-ui-sm text-fg-muted">
      {why}
    </p>
  );
}

// A closed card's Reopen (B6's K26): the one-line field for the reason, which is the memory's note, and Reopen drawn as
// Comment is. Drawn only for a new act: a Reopen pressed and not answered is offered again as it was by its own Send
// again, the reason kept in the memory (P11)
function Reopen({ task, memory, cannot, trouble, paused = null, onNote, onAct }: Pick<TaskCardProps, 'task' | 'memory' | 'cannot' | 'trouble' | 'paused' | 'onNote' | 'onAct'>) {
  return (
    <div className="flex flex-col gap-2.5 border-t border-border pt-3" data-task-reopen="">
      <input
        type="text"
        aria-label={W.reopenFieldName(task.id)}
        placeholder={W.reopenField}
        value={memory.note}
        onChange={(event) => onNote(event.target.value)}
        className="w-full rounded-sm border border-border-strong bg-bg px-2 py-1.5 text-fg outline-accent placeholder:text-fg-faint focus-visible:outline-2"
      />
      {cannot !== null ? (
        <p data-task-cannot="" className="m-0 text-ui-sm text-fg-muted">
          {cannot}
        </p>
      ) : (
        <>
          {trouble !== null && <p className="m-0 text-ui-sm text-fg-muted">{W.refused(trouble)}</p>}
          <Paused why={paused} />
          <div className="flex items-center justify-end gap-2">
            <button type="button" disabled={paused !== null} onClick={() => onAct('reopen')} className={SECONDARY}>
              {W.reopen}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

const CHECK = (
  <svg viewBox="0 0 12 12" className="size-2.5" aria-hidden="true">
    <path d="m2.5 6.2 2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

// Defer and its menu (B8's K44 to K46; L19, L23): drawn as Decline is, pressable with the field empty. Its days are read
// from the surface's clock when it opens and sent as dates; "Pick a date…" puts a date field and "Defer" in the menu's
// place, and sends nothing until that is pressed. A day typed before the field's earliest is the door's to refuse, not
// the menu's (K50). Where the card draws its wake box (`wakeBox`) the menu's last row is a box of its own, clear at each
// opening; the deferral carries it. The date field starts at `day`, a deferral's taken back (H8's T7). While a file is
// attached the menu's first line says it stays on the card.
function DeferMenu({ task, day, wakeBox, attached, disabled, onDefer }: { task: BoardTask; day: string; wakeBox: boolean; attached: boolean; disabled: boolean; onDefer(deferral: Deferral): void }) {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState<{ now: number; tomorrow: string; nextWeek: string } | null>(null);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState('');
  const [wake, setWake] = useState(false);
  const opened = (next: boolean) => {
    if (next) {
      const now = Date.now();
      setDays({ now, ...deferDays(now) });
      setPicking(false);
      setPicked(day);
      setWake(false);
    }
    setOpen(next);
  };
  const defer = (until: string | null) => {
    setOpen(false);
    onDefer({ until, wake });
  };
  // `now` handed in, not read from `days` here: the compiler reads a closure's dependencies where it is made
  const choice = (label: string, until: string, name: string, now: number) => (
    <DropdownMenu.Item data-task-defer={name} onSelect={() => defer(until)} className={ITEM}>
      <span className="flex-1">{label}</span>
      <span className="text-ui-sm text-fg-muted tabular-nums">{weekdayOf(until, now)}</span>
    </DropdownMenu.Item>
  );
  return (
    <DropdownMenu.Root modal={false} open={open} onOpenChange={opened}>
      <DropdownMenu.Trigger disabled={disabled} className={`${QUIET} mr-auto`}>
        {W.defer}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} aria-label={W.deferMenu(task.id)} data-task-defer-menu={task.id} className={MENU}>
          {attached && (
            <DropdownMenu.Label data-task-files-stay="" className="px-2 py-1 text-ui-sm text-fg-muted">
              {W.filesStay}
            </DropdownMenu.Label>
          )}
          {days !== null && !picking && (
            <>
              {choice(W.tomorrow, days.tomorrow, 'tomorrow', days.now)}
              {choice(W.nextWeek, days.nextWeek, 'next-week', days.now)}
              <DropdownMenu.Item
                data-task-defer="pick"
                onSelect={(event) => {
                  event.preventDefault(); // the menu stays, the date field in its choices' place
                  setPicking(true);
                }}
                className={ITEM}
              >
                {W.pickDate}
              </DropdownMenu.Item>
              <DropdownMenu.Item data-task-defer="no-date" onSelect={() => defer(null)} className={ITEM}>
                {W.noDate}
              </DropdownMenu.Item>
            </>
          )}
          {days !== null && picking && (
            // the menu's keys (its typeahead, its Tab held in place) are not the field's: Escape alone still closes it
            <div data-task-defer-pick="" className="flex items-center gap-2 px-2 py-1" onKeyDown={(event) => event.key !== 'Escape' && event.stopPropagation()}>
              <input
                type="date"
                aria-label={W.dayName}
                min={days.tomorrow}
                value={picked}
                autoFocus
                onChange={(event) => setPicked(event.target.value)}
                className="h-7 min-w-0 flex-1 rounded-sm border border-border-strong bg-bg px-1.5 text-ui-sm text-fg outline-accent focus-visible:outline-2"
              />
              <button type="button" disabled={!isCalendarDay(picked)} onClick={() => defer(picked)} className={SECONDARY}>
                {W.defer}
              </button>
            </div>
          )}
          {wakeBox && (
            <>
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              <DropdownMenu.CheckboxItem
                data-task-defer-wake=""
                checked={wake}
                onCheckedChange={(checked) => setWake(checked === true)}
                onSelect={(event) => event.preventDefault()} // the box is ticked in the menu, which stays
                className={ITEM}
              >
                <span className="inline-flex size-3.5 flex-none items-center justify-center rounded-[4px] border border-border-strong bg-bg text-bg data-[state=checked]:border-fg data-[state=checked]:bg-fg" data-state={wake ? 'checked' : 'unchecked'}>
                  <DropdownMenu.ItemIndicator>{CHECK}</DropdownMenu.ItemIndicator>
                </span>
                <span>{W.deferWake(askerName(task))}</span>
              </DropdownMenu.CheckboxItem>
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

// A deferred task (B8's K48), under who asked: until when, the note where one was written, and Move to Open where the
// connection takes it. It is held as the acts are: pressable on a current card with no line out, and not offered while a
// line not sent waits for its Send again
function Deferred({ task, memory, current, canDefer, now, onAct }: Pick<TaskCardProps, 'task' | 'memory' | 'current' | 'canDefer' | 'now' | 'onAct'>) {
  const day = laterDay(task, now);
  if (day === null) return null;
  const pending = memory.pending;
  const busy = pending !== null || memory.queued !== null || !current;
  return (
    <div data-task-deferred={task.deferred!.until ?? ''} className="flex flex-col gap-0.5 rounded-sm bg-bg px-2.5 py-2">
      <div className="flex items-baseline gap-2">
        <span className="font-medium">{day.card}</span>
        {canDefer === true && (pending === null || pending.state === 'sending') && (
          <button type="button" disabled={busy} onClick={() => onAct('undefer')} className={`${SECONDARY} ml-auto text-ui-sm`}>
            {W.moveToOpen}
          </button>
        )}
      </div>
      {task.deferred!.text !== '' && <p className="m-0 whitespace-pre-wrap text-fg-muted [overflow-wrap:anywhere]">{task.deferred!.text}</p>}
    </div>
  );
}

function Acts({ task, memory, host, current, cannot, trouble, paused = null, unanswered = true, canAttach = false, canDefer = false, canDismiss = false, onNote, onWake, onAct, onAgain, onAttach = () => {}, onDetach = () => {}, holding, unknown, mac, fielded, tells, onCancelPress, onAgainPress }: Omit<TaskCardProps, 'updated' | 'since' | 'now' | 'onTag' | 'set' | 'canReopen' | 'mac'> & { holding: readonly OpenPress[]; unknown: readonly UnknownPress[]; mac: string; fielded: boolean; tells: boolean }) {
  const choice = wakeChoice(task, memory, host.wakesMawsSessions);
  const pending = memory.pending;
  // an act out, or one pressed and waiting for its files: nothing is added to the draft or changed in it, but a file
  // may be taken out of a waiting one's draft, which lets that press go (§37)
  const locked = pending !== null || memory.queued !== null;
  const busy = locked || !current || paused !== null;
  const hasText = memory.note.length > 0; // whitespace is text, as the door reads it
  const chosen = memory.files.filter((file) => file.state !== 'refused').length;
  const sentence = askerSentence(task, choice.box, mac || null);
  return (
    <div className="flex flex-col gap-2.5 border-t border-border pt-3" data-task-acts="">
      {/* H8: what was sent stands above the field, which it does not part from its Comment button */}
      {holding.map((press) => (
        <PressLine key={press.key} press={press} mac={mac} paused={paused !== null} onCancel={onCancelPress} />
      ))}
      {fielded && (
        <>
          {mac && !canAttach && !cannot && <p className="m-0 text-ui-sm text-fg-muted">To attach a file, open the task on {mac} or update MAWS and sminos there.</p>}
          <Attaching files={memory.files.map(tileOf)} onAdd={onAttach} onRemove={onDetach} words={W.attaching} offer={canAttach && chosen < DRAFT_FILES_MAX} disabled={locked} removable={pending === null}>
            <textarea
              aria-label={W.fieldName(task.id)}
              placeholder={holding.length > 0 ? W.fieldComment : W.field}
              value={memory.note}
              rows={2}
              disabled={locked}
              onChange={(event) => onNote(event.target.value)}
              className="w-full resize-y rounded-sm border border-border-strong bg-bg px-2 py-1.5 text-fg outline-accent placeholder:text-fg-faint focus-visible:outline-2"
            />
          </Attaching>
          <div className="flex flex-col gap-0.5" data-task-tell="">
            {choice.box !== null ? (
              <>
                <label className="flex items-center gap-2">
                  <Checkbox.Root
                    aria-label={W.wake(askerName(task))}
                    checked={choice.box}
                    disabled={locked}
                    onCheckedChange={(checked) => onWake(checked === true)}
                    className="inline-flex size-3.5 flex-none items-center justify-center rounded-[4px] border border-border-strong bg-bg text-bg outline-accent focus-visible:outline-2 data-[state=checked]:border-fg data-[state=checked]:bg-fg"
                  >
                    <Checkbox.Indicator>
                      <svg viewBox="0 0 12 12" className="size-2.5" aria-hidden="true">
                        <path d="m2.5 6.2 2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </Checkbox.Indicator>
                  </Checkbox.Root>
                  <span aria-hidden="true">{W.wake(askerName(task))}</span>
                </label>
                {tells && (
                  <p data-task-sentence="" className="m-0 pl-[22px] text-ui-sm text-fg-muted">
                    {sentence}
                  </p>
                )}
              </>
            ) : (
              tells && (
                <p data-task-sentence="" className="m-0 text-ui-sm text-fg-muted">
                  {sentence}
                </p>
              )
            )}
          </div>
        </>
      )}
      {pending?.state === 'held' ? (
        <Waiting />
      ) : pending?.state === 'not-sent' ? (
        <NotSent lead={unanswered && cannot === null ? W.answerLost : W.notSent} why={cannot ?? trouble} onAgain={onAgain} />
      ) : unknown.length > 0 ? (
        <>
          {unknown.map((press) => (
            <PressLine key={press.key} press={press} mac={mac} paused={paused !== null} onAgain={onAgainPress} />
          ))}
          <Paused why={paused} />
        </>
      ) : cannot !== null ? (
        <p data-task-cannot="" className="m-0 text-ui-sm text-fg-muted">
          {cannot}
        </p>
      ) : (
        <>
          {trouble !== null && <p className="m-0 text-ui-sm text-fg-muted">{W.refused(trouble)}</p>}
          {!current && pending === null && (
            <p data-task-not-current="" className="m-0 text-ui-sm text-fg-muted">
              {W.notRead}
            </p>
          )}
          <Paused why={paused} />
          {/* KS5: while a done, a decline or a dismissal waits at the hub, Comment alone */}
          <div className={`flex flex-wrap items-center gap-2 ${holding.length > 0 ? 'justify-end' : ''}`}>
            {holding.length === 0 && (
              <button type="button" disabled={busy || !hasText} onClick={() => onAct('decline')} className={canDefer ? QUIET : `${QUIET} mr-auto`}>
                {W.decline}
              </button>
            )}
            {canDefer && holding.length === 0 && <DeferMenu task={task} day={memory.day ?? ''} wakeBox={choice.box !== null} attached={chosen > 0} disabled={busy} onDefer={(deferral) => onAct('defer', deferral)} />}
            <button type="button" disabled={busy || (!hasText && chosen === 0)} onClick={() => onAct('comment')} className={SECONDARY}>
              {W.comment}
            </button>
            {canDismiss && holding.length === 0 && (
              // B8's K53, L39: drawn as Decline is, pressable with the field empty; a dismissal carries no file, so not while one is attached
              <button type="button" data-task-dismiss="" disabled={busy || chosen > 0} title={chosen > 0 ? W.dismissFiles : W.dismissTitle} onClick={() => onAct('dismiss')} className={QUIET}>
                {W.dismiss}
              </button>
            )}
            {holding.length === 0 && (
              <button type="button" disabled={busy} onClick={() => onAct('done')} className={PRIMARY}>
                {W.done}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

const NO_FILES: readonly BoardFile[] = [];
const NO_LINKS: readonly BoardLink[] = [];
const NO_BODY: Root = { type: 'root', children: [] };

// A list of files as their records, each once, in no order
const recordsOf = (files: readonly BoardFile[]) => [...new Set(files.map((file) => `${file.id}:${file.name}`))].sort().join('/');

// The body, and the row of the files it does not place (K32). The row is drawn from the reading the body's own pass
// handed up, once it covers the task's files as they are now; an empty body places none, and its reading is of no body.
function Body({ task, host, files, links }: { task: BoardTask; host: CardHost; files: readonly BoardFile[]; links: readonly BoardLink[] }) {
  const fileHost = useFileHost(host);
  const [read, setRead] = useState<BodyReading | null>(null);
  const reading = files.length === 0 ? null : task.body === '' ? readBody(NO_BODY, files) : read;
  const covers = reading !== null && recordsOf([...reading.marks.flatMap((mark) => (mark.kind === 'file' ? [mark.file] : [])), ...reading.unplaced]) === recordsOf(files);
  return (
    <>
      {task.body !== '' && <TaskMarkdown markdown={task.body} host={host} session={task.askers[0]!.session} files={files} links={links} onRead={setRead} />}
      {covers && <AttachedFiles files={reading.unplaced} host={fileHost} label={W.attached} words={W.files} />}
    </>
  );
}

export function TaskCard(props: TaskCardProps) {
  return (
    <AttachedFileScope key={props.scope ?? props.task.id} grant={`${props.files === true}/${props.links === true}`}>
      <Card {...props} />
    </AttachedFileScope>
  );
}

function Card(props: TaskCardProps) {
  const { task, memory, host, updated, since, now, onTag, set, canReopen = false, files = false, links = false, mac = null, behind = null, label = null, presses = [], paused = null, popup = false, markOf, onCancelPress, onAgainPress, onClosePress } = props;
  // H7: the task's presses as the card draws them, on a machine's part
  const each = mac === null ? [] : presses.map((press) => ({ press, drawn: drawnPress(press, mac, markOf?.(press.key), task, now) }));
  const drawn = each.flatMap((entry) => entry.drawn ?? []);
  const opens = drawn.filter((press): press is OpenPress => press.is === 'open');
  const unknown = drawn.filter((press): press is UnknownPress => press.is === 'unknown');
  const notes = drawn.filter((press): press is Extract<DrawnPress, { is: 'not-applied' }> => press.is === 'not-applied');
  const holding = opens.filter((press) => closesTask(press.line));
  // What the presses leave the card to offer, read once by every part of it, the task open or closed: while an arrival
  // is not known no other act is offered (KS6); while a done, a decline or a dismissal waits, no act that closes or puts
  // off the task (KS5)
  const held = unknown.length > 0 || holding.length > 0;
  // H8 (T7): and while a deferral or a Move to Open is out, neither of the two: a waiting one's Take back changes it
  const canDefer = props.canDefer === true && !each.some((entry) => holdsDeferral(entry.press, entry.drawn));
  const refusal = refusalOf(memory);
  // a Reopen's refusal is said on the closed card it was pressed on, any other act's on an open one
  const refused = refusal !== null && (memory.verdict?.act === 'reopen') === (task.state !== 'open');
  // an unanswered act of the person's comes first (W19): while one waits, a Reopen's among them, its Send again stands
  // alone, whatever the door is known to take; the field and Reopen are a new act's, where the door takes one and no
  // press waits for its files (B7)
  const pending = memory.pending;
  const reopenable = pending === null && memory.queued === null && canReopen && opens.length === 0 && !held;
  // the same sentence for the three closings wherever the card offers a Reopen, or holds one pressed (K26)
  const reopens = reopenable || pending?.line.act === 'reopen';
  // a machine's part offers no field where nothing can be sent from it: its arrival not known, or the part taking no act;
  // and says what the asker hears at once only where that is so: its copy current and no press of the task out (ux-wave)
  const fielded = mac === null || (unknown.length === 0 && props.cannot === null);
  const tells = mac === null || (behind === null && opens.length === 0 && unknown.length === 0);
  return (
    <article data-task-card={task.id} className={popup ? '@container flex min-h-0 min-w-0 flex-1 flex-col text-ui text-fg' : '@container flex min-w-0 flex-col gap-3 rounded-md border border-border bg-bg-raised p-3 text-ui text-fg'}>
      <div className={`flex min-w-0 flex-col gap-1 ${popup ? 'flex-none pt-5 pr-14 pb-3 pl-6' : ''}`}>
        <Head task={task} updated={updated} now={now} label={label} />
        <h2 className={`m-0 leading-[1.35] font-semibold [overflow-wrap:anywhere] ${popup ? 'text-[17px]' : 'text-[15px]'}`}>{task.title}</h2>
        <Who task={task} onTag={onTag} />
        <Times task={task} set={set} />
        <Behind behind={behind} />
      </div>
      {/* out of a popup neither this box nor the acts' has one of its own: their parts stand in the card */}
      <div data-task-scroll="" className={popup ? 'flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-6 pb-4 outline-none *:shrink-0' : 'contents'} tabIndex={popup ? -1 : undefined}>
        {task.state === 'open' && isDeferred(task) && <Deferred task={task} memory={memory} current={props.current && paused === null} canDefer={canDefer && !held} now={now} onAct={props.onAct} />}
        {refused && (
          <p role="status" data-task-stale="" className="m-0 rounded-sm border border-warning px-2.5 py-1.5 text-fg">
            {refusal}
          </p>
        )}
        {notes.map((press) => (
          <PressNote key={press.key} press={press} memory={memory} fielded={fielded} onNote={props.onNote} onClose={onClosePress} />
        ))}
        <Body task={task} host={host} files={files ? (task.files ?? NO_FILES) : NO_FILES} links={links ? (task.links ?? NO_LINKS) : NO_LINKS} />
        <History task={task} since={since} now={now} set={set} files={files} links={links} host={host} pressed={opens.filter((press) => !closesTask(press.line))} mac={mac ?? ''} paused={paused !== null} onCancelPress={onCancelPress} />
        {task.state !== 'open' && (
          <>
            <Closing task={task} now={now} reopenable={reopens} files={files} set={set} host={host} />
            {/* a closing pressed here may reach the copy before its receipt does: it stands until the press is answered */}
            {holding.map((press) => (
              <PressLine key={press.key} press={press} mac={mac ?? ''} paused={paused !== null} onCancel={onCancelPress} />
            ))}
            {unknown.map((press) => (
              <PressLine key={press.key} press={press} mac={mac ?? ''} paused={paused !== null} onAgain={onAgainPress} />
            ))}
            {reopenable && <Reopen {...props} />}
            {/* KS10: a machine's part that takes no act says why on its closed cards as on its open ones */}
            {mac !== null && !reopenable && pending === null && props.cannot !== null && (
              <p data-task-cannot="" className="m-0 text-ui-sm text-fg-muted">
                {props.cannot}
              </p>
            )}
            {pending?.state === 'held' && <Waiting />}
            {pending?.state === 'not-sent' && (
              <NotSent
                // a Reopen's says whether the door answered at all, as an open card's act does; any other act on a card
                // that reads closed may be the act that closed it, its answer lost
                lead={pending.line.act !== 'reopen' || (props.unanswered !== false && props.cannot === null) ? W.answerLost : W.notSent}
                why={props.cannot ?? props.trouble}
                onAgain={props.onAgain}
              />
            )}
          </>
        )}
      </div>
      {task.state === 'open' && (
        <div className={popup ? 'max-h-[50vh] flex-none overflow-y-auto px-6 pb-4' : 'contents'}>
          <Acts {...props} canDefer={canDefer} holding={holding} unknown={unknown} mac={mac ?? ''} fielded={fielded} tells={tells} />
        </div>
      )}
    </article>
  );
}
