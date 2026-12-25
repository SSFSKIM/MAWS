// One open question (the composite's §8, "The card"; the C3 plan's §G and "The look", M3; frames 1, 2 and 5). The card
// states which of frame 2's states it is in from its inputs alone: `question.queued` reads the queued answer back with
// Take back and Edit (Edit opens a draft that replaces it); `mark` draws "Updated", and a card refused as stale says why
// as well; a draft typed against an earlier revision is drawn as carried (its text in the field, its picks marked and not
// picked) and counts for nothing in Send until the person keeps it or edits the card, which confirms it. A draft whose
// card now shows another answer than the one it was written against (another surface queued one, or the queued answer it
// edits is gone) is drawn as a conflict, and one whose text passes the inbox line's bound is marked; both stay editable
// and out of Send until the person resolves them. A pasted image is handed, once saved, to the `onAttach` the card had
// when it was pasted, which carries the session and question it was pasted on. Its own state is what rightly dies with it: which option has the pointer or the focus, which reference
// is open, a compact card's fold. Its root carries `data-sheet-question`, by which C4's page finds a card to scroll to,
// and is the preview's size container, with no padding or border of its own, so its breakpoint is the card's width.
// The question sheet's C6.1 (N16, Y2): a question a remote view sent as too large to show is its header and the sentence
// that says so, with no option, text field, attachment, Dismiss or queued state; its draft, if any, is the memory's.
// The hosted store's H7 (docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "The look", KS6, KS11 and
// S14): on a store's host the sheet hands a card what it draws of a press (`press`): over its answer, its draft kept
// and not drawn, or, for a press the copy shows queued too, as that queued answer in the receipt's words; and whether
// the part takes a press at all (`takes`): where it takes none, the card offers no Dismiss, Take back or paste. The card
// reads only what both hosts give, so a store's host is handed to it as it is.
// The question sheet's C9 (its MAWS plan's E2, E9 to E11): an option whose preview is marked HTML has it run in B7's
// sealed frame part, handed whole, in the surface's colors, through the host's `frame`; with none, or a frame that never
// reports, it is "Not run here." over its text. Every other place an agent's text stands draws a tag as its text. In a
// question that has an HTML preview the previews stand under the options at every width, pointing shows none, and the
// option whose preview holds the focus stays the one shown.
// Track V (E7, E8, E12): the card is one scope of files, a question's id and revision its grant, so the places that draw
// one file share its read and a card left or revised lets every read go. A Markdown image in the context or a Markdown
// preview places one of the question's files there; the list beneath the context is every file (`filesOf`) the context
// did not place, drawn once the context's own drawing has said what it placed, so a file stands in one place and never
// none; a link to a file the context placed brings the drawn file into view instead of a row. A file placed only in a
// preview keeps its row, a preview being shown one at a time.
//
// What another card draws too (the head, the context and the files, an option's words, the previews, an answer read back)
// is ./card-parts.tsx's, which a previous question's card is made of as well (C11).
import { Checkbox, RadioGroup } from 'radix-ui';
import { useRef, useState, type ClipboardEvent, type FocusEvent, type ReactNode } from 'react';
import type { SheetImageType, SheetQuestion } from '@shared/sheet/model';
import { confirmDraft, draftConflict, isConfirmed, isTooLong, questionSentence, type QuestionDraft } from '@shared/sheet/words';
import { CardButton } from '../request-card/controls';
import { CARD, CardHead, CardTitle, fromOf, OptionPreviews, OptionText, QueuedAnswer, ROW, ROW_PRESS, Upload, useCardSource, type OptionHover } from './card-parts';
import { SHEET_WORDS } from './copy';
import type { SheetHost } from './host';
import { Chevron, QuestionMark } from './icons';
import { standsOver, type CardPress } from './press-words';

export interface QuestionCardProps {
  session: string;
  question: SheetQuestion;
  draft: QuestionDraft | undefined;
  mark: 'none' | 'updated' | 'stale';
  busy: boolean; // an act of this surface on this question is in flight
  host: Pick<SheetHost, 'body' | 'saveImage' | 'openFile' | 'openLink' | 'openPath' | 'sessionHeld' | 'markdown' | 'frame' | 'file'>; // what both a door's and a store's host give (a store's gives no `file`: E8)
  density?: 'full' | 'compact' | 'inline'; // compact: folded to its row line until chosen; inline: whole, under its question alone, in a box of the surface's own
  aside?: ReactNode; // inline: what the surface says of the card at its head's end
  foot?: ReactNode; // inline: the sheet's Send, on the line of this card's Dismiss
  queuedHere?: boolean; // the queued answer on the question is one this surface sent: a compact card mounted over it starts open
  live?: boolean | null; // whether a process holds the session (its summary's `live`); absent or null: not known. A queued answer reads stopped only when false
  tooLarge?: boolean; // a remote view's stub: its header and the sentence, nothing to act on
  press?: CardPress; // H7: what a store's press draws (KS6, KS11): over the answer, or as the copy's queued answer in its words; absent: none
  takes?: boolean; // H7 (S14): false where the part takes no press: no Dismiss, Take back or paste. Absent: takes
  // C9's E11: false while the surface stays mounted out of view (a page over the side column, the column collapsed); an
  // HTML preview's frame is then unmounted, its address released, and minted anew in view. The frame part measures
  // nearness inside the surface's scroller alone, so it cannot see this. Absent: in view
  inView?: boolean;
  // The person's act, as an update of the draft as it stands when applied (undefined: none; null: none after it): a
  // field's edit changes that field of it, so an image or another edit applied first stays.
  onDraft(update: (current: QuestionDraft | undefined) => QuestionDraft | null): void;
  onDismiss(): void;
  onRetract(key: string): void; // take back the queued answer that stands on the question, or on a store's host the press's line that does
  onAttach(path: string): void; // a pasted image, saved: the handler as it was at the paste is the one called, and joins the draft as it is when it lands, confirming nothing
  onAgain?(press: string): void; // H7 (KS6): the same press again, by its key
}

const IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] satisfies SheetImageType[];
const MAX_IMAGES = 8; // an inbox line's bound (the composite's §4.1)
const QUIET = 'rounded-sm text-ui-sm text-fg-muted outline-accent hover:text-fg focus-visible:outline-2 disabled:text-fg-faint disabled:hover:text-fg-faint';
const isEmpty = (draft: QuestionDraft): boolean => draft.picks.length === 0 && draft.text === '' && draft.images.length === 0 && draft.replaces === undefined;

// The question first, with what the surface says of it at the end of its line, and who asked under it. Its header is a
// short name for the question, which stands whole right here
function InlineHead({ question, from, updated, aside }: { question: SheetQuestion; from: string | null; updated: boolean; aside: ReactNode }) {
  const under = from === null ? null : SHEET_WORDS.from(from);
  return (
    <div className="flex min-w-0 items-start gap-2">
      <QuestionMark className="mt-0.5 size-4 flex-none text-warning" />
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
        <p className="m-0 max-w-full min-w-0 flex-[1_1_18rem] font-medium whitespace-pre-wrap [overflow-wrap:anywhere]">{question.question}</p>
        {aside}
        {(under !== null || updated) && (
          <p className="m-0 flex basis-full items-center gap-1.5 text-ui-sm text-fg-muted">
            {under}
            {updated && <span className="transcript-badge">{SHEET_WORDS.updated}</span>}
          </p>
        )}
      </div>
    </div>
  );
}

// A dismissal a press carries, read back as the hidden row reads one (H7, KS11).
function DismissedAnswer() {
  return (
    <div className="flex min-w-0 items-baseline gap-1.5 rounded-sm bg-bg px-2.5 py-2 text-fg-muted">
      <span aria-hidden="true" className="transcript-question-arrow shrink-0">
        →
      </span>
      <span>{SHEET_WORDS.dismissed}</span>
    </div>
  );
}

function Note({ tone, children }: { tone: 'warning' | 'neutral'; children: ReactNode }) {
  return (
    <div role="status" className={`flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-sm border px-2.5 py-1.5 text-fg ${tone === 'warning' ? 'border-warning' : 'border-border-strong'}`}>
      {children}
    </div>
  );
}

// The card the side sheet opens at shows where the keyboard is (L5): the app's focus outline on the root whenever the
// root itself holds focus. Only the open-at request and the keyboard's own moves put focus there unasked; a pointer
// pressed inside the card draws none (its click focuses the root when it lands on no control of its own), and the
// browser's :focus-visible cannot tell the two apart for a root that is focused by script.
const RING = 'outline-accent data-[focus-ring]:outline-2';
function useRootRing(onRootFocus?: () => void) {
  const [ring, setRing] = useState(false);
  const pointer = useRef(false);
  return {
    'data-focus-ring': ring ? '' : undefined,
    // Pressed inside the card, the pointer is held until it is released anywhere: a drag out of the card releases it
    // outside, where the card would see no pointerup of its own.
    onPointerDown: () => {
      setRing(false);
      if (pointer.current) return;
      pointer.current = true;
      const release = () => {
        pointer.current = false;
        document.removeEventListener('pointerup', release, true);
        document.removeEventListener('pointercancel', release, true);
      };
      document.addEventListener('pointerup', release, true);
      document.addEventListener('pointercancel', release, true);
    },
    onFocus: (event: FocusEvent) => {
      const root = event.target === event.currentTarget;
      setRing(root && !pointer.current);
      if (root) onRootFocus?.();
    },
    onBlur: (event: FocusEvent) => event.target === event.currentTarget && setRing(false),
  };
}

export function QuestionCard({ session, question, draft, mark, busy, host, density = 'full', aside, foot, queuedHere = false, live = null, tooLarge = false, inView = true, press, takes = true, onDraft, onDismiss, onRetract, onAttach, onAgain }: QuestionCardProps) {
  // compact only. A card mounted over an answer this surface queued starts open (C3 M4's review): the Overview's card
  // moves to another group once its last question no longer waits, and its sheet mounts again there with the person's
  // answer and Take back in view. Every other card is folded to its line until chosen.
  const [folded, setFolded] = useState(() => !queuedHere);
  const [pasteNote, setPasteNote] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null); // H7: the press key whose Take back takes back a whole Send, being confirmed
  const ring = useRootRing(density === 'compact' ? () => setFolded(false) : undefined);

  const queued = question.queued;
  const conflict = draft !== undefined && draftConflict(draft, question);
  const editing = queued !== undefined && draft?.replaces === queued.key;
  const pressed = standsOver(press) ? press : null; // H7: a press stands over the answer; one the copy shows queued is drawn as the copy's
  const tooLong = draft !== undefined && isTooLong(draft);
  const carried = draft !== undefined && !isConfirmed(draft, question);
  const picks = draft !== undefined && !carried ? draft.picks : [];
  const carriedPicks = carried ? draft.picks.filter((pick) => question.options.some((option) => option.label === pick)) : [];

  // Every act of this card hands back an update, which leaves untouched a draft newer than this card's question (a
  // sibling showing the rewrite wrote it): an act may confirm an older carried draft up to this revision, never move a
  // newer one back to it.
  const act = (update: (current: QuestionDraft | undefined) => QuestionDraft | null) =>
    onDraft((current) => (current !== undefined && current.revision > question.revision ? current : update(current)));
  // Every edit starts from the draft as the person sees it: none, the confirmed one, or the carried one confirmed (§G).
  const startOf = (from: QuestionDraft | undefined): QuestionDraft => (from === undefined ? { revision: question.revision, picks: [], text: '', images: [] } : isConfirmed(from, question) ? from : confirmDraft(from, question));
  const edit = (change: (from: QuestionDraft) => QuestionDraft) => {
    if (busy) return;
    act((current) => {
      const next = change(startOf(current));
      return isEmpty(next) ? null : next;
    });
  };
  const pick = (label: string) => edit((from) => ({ ...from, picks: [label] }));
  const toggle = (label: string, on: boolean) => edit((from) => ({ ...from, picks: on ? [...from.picks.filter((p) => p !== label), label] : from.picks.filter((p) => p !== label) }));
  const type = (text: string) => edit((from) => ({ ...from, text }));
  const keep = () => !busy && draft !== undefined && act((current) => (current === undefined ? null : confirmDraft(current, question)));
  const removeImage = (path: string) => edit((from) => ({ ...from, images: from.images.filter((image) => image !== path) }));
  // A conflict's two ways out: keep the draft against the answer the card shows now (an edit of the queued answer that
  // stands, or a new answer where none stands), or drop it.
  const keepMine = () => {
    if (busy || draft === undefined) return;
    act((current) => {
      if (current === undefined) return null;
      const mine: QuestionDraft = { revision: current.revision, picks: current.picks, text: current.text, images: current.images };
      return queued === undefined ? mine : { ...mine, replaces: queued.key };
    });
  };
  const discardMine = () => !busy && act(() => null);
  // Edit of the queued answer: a draft that replaces it
  const editQueued = () => queued !== undefined && act(() => ({ revision: queued.revision, picks: [...queued.picks], text: queued.text, images: [...queued.images], replaces: queued.key }));

  const paste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...(event.clipboardData?.files ?? [])].filter((file) => IMAGE_TYPES.includes(file.type));
    if (files.length === 0 || !host.saveImage || !takes) return;
    event.preventDefault();
    const room = MAX_IMAGES - (draft?.images.length ?? 0);
    setPasteNote(files.length > room ? SHEET_WORDS.imagesFull : null);
    const save = host.saveImage;
    const land = onAttach; // the session and question pasted on, whatever this card shows when the image is saved
    // One at a time, in the order pasted; each joins the draft as it is when it is saved.
    void (async () => {
      for (const file of files.slice(0, Math.max(room, 0))) {
        const saved = await file
          .arrayBuffer()
          .then((bytes) => save(session, { mediaType: file.type as SheetImageType, bytes: new Uint8Array(bytes) }))
          .catch(() => ({ ok: false as const, why: SHEET_WORDS.pasteFailed }));
        if (saved.ok) land(saved.path);
        else setPasteNote(saved.why);
      }
    })();
  };

  const { source, markdown, scoped } = useCardSource({ session, question, host });

  const from = fromOf(question.asker);
  const head = <CardHead id={question.id} header={question.header} asker={question.asker} updated={mark !== 'none'} />;

  const carriedOf = (label: string) => (carriedPicks.includes(label) ? { 'data-carried': '' } : {});

  const rows = (hover: OptionHover) =>
    question.options.length === 0 ? null : question.multiSelect ? (
      <div role="group" aria-label={question.question} className="flex min-w-0 flex-col gap-1">
        {question.options.map((option, i) => (
          <Checkbox.Root key={option.label} aria-label={option.label} checked={picks.includes(option.label)} disabled={busy} onCheckedChange={(checked) => toggle(option.label, checked === true)} className={`${ROW} ${ROW_PRESS}`} {...carriedOf(option.label)} {...hover(option.label)}>
            <OptionText n={i + 1} option={option} carried={carriedPicks.includes(option.label)} />
          </Checkbox.Root>
        ))}
      </div>
    ) : (
      <RadioGroup.Root aria-label={question.question} value={picks[0] ?? ''} disabled={busy} onValueChange={pick} className="flex min-w-0 flex-col gap-1">
        {question.options.map((option, i) => (
          <RadioGroup.Item key={option.label} value={option.label} aria-label={option.label} className={`${ROW} ${ROW_PRESS}`} {...carriedOf(option.label)} {...hover(option.label)}>
            <OptionText n={i + 1} option={option} carried={carriedPicks.includes(option.label)} />
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>
    );

  const body = (
    <>
      {source}
      {pressed !== null ? (
        <>
          {pressed.answer === 'dismiss' ? <DismissedAnswer /> : pressed.answer !== null && <QueuedAnswer picks={pressed.answer.picks} text={pressed.answer.text} />}
          <div className="flex flex-wrap items-center justify-end gap-2" data-sheet-press="">
            <p className="m-0 basis-full text-ui-sm text-fg-muted">{pressed.words}</p>
            {pressed.again !== null && takes && (
              <CardButton tone="primary" disabled={busy} onClick={() => pressed.again !== null && onAgain?.(pressed.again)}>
                {SHEET_WORDS.sendAgain}
              </CardButton>
            )}
            {pressed.takeBack && takes && pressed.takeBackAll !== undefined && confirming === pressed.key ? (
              <>
                <p className="m-0 basis-full text-ui-sm text-fg" data-sheet-take-back-all="">
                  {SHEET_WORDS.store.takeBackAll(pressed.takeBackAll)}
                </p>
                <CardButton disabled={busy} onClick={() => setConfirming(null)}>
                  {SHEET_WORDS.store.keepSent}
                </CardButton>
                <CardButton tone="primary" disabled={busy} onClick={() => onRetract(pressed.key)}>
                  {SHEET_WORDS.store.takeBackAllConfirm}
                </CardButton>
              </>
            ) : (
              pressed.takeBack &&
              takes && (
                <CardButton disabled={busy} onClick={() => (pressed.takeBackAll === undefined ? onRetract(pressed.key) : setConfirming(pressed.key))}>
                  {SHEET_WORDS.takeBack}
                </CardButton>
              )
            )}
          </div>
        </>
      ) : queued !== undefined && !editing && !conflict ? (
        <>
          <QueuedAnswer picks={queued.picks} text={queued.text} />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <p className="m-0 basis-full text-ui-sm text-fg-muted">{press?.edit ? press.words : live === false ? SHEET_WORDS.queuedStopped : SHEET_WORDS.queued}</p>
            {takes && (
              <CardButton disabled={busy} onClick={() => onRetract(queued.key)}>
                {SHEET_WORDS.takeBack}
              </CardButton>
            )}
            <CardButton disabled={busy} onClick={editQueued}>
              {SHEET_WORDS.edit}
            </CardButton>
          </div>
        </>
      ) : (
        <>
          {conflict && (
            <>
              {queued !== undefined && <QueuedAnswer picks={queued.picks} text={queued.text} />}
              <Note tone="warning">
                <span className="min-w-0 flex-1">{queued !== undefined ? SHEET_WORDS.conflictQueued : SHEET_WORDS.conflictGone}</span>
                <CardButton disabled={busy} onClick={keepMine}>
                  {SHEET_WORDS.keepMine}
                </CardButton>
                <CardButton disabled={busy} onClick={discardMine}>
                  {SHEET_WORDS.discardMine}
                </CardButton>
              </Note>
            </>
          )}
          {mark === 'stale' ? (
            <Note tone="warning">
              <span className="min-w-0 flex-1">{SHEET_WORDS.stale}</span>
              {carried && (
                <CardButton disabled={busy} onClick={keep}>
                  {SHEET_WORDS.keep}
                </CardButton>
              )}
            </Note>
          ) : (
            carried && (
              <Note tone="neutral">
                <span className="min-w-0 flex-1">{SHEET_WORDS.carried}</span>
                <CardButton disabled={busy} onClick={keep}>
                  {SHEET_WORDS.keep}
                </CardButton>
              </Note>
            )
          )}
          <OptionPreviews question={question} picks={picks} host={host} inView={inView} markdown={markdown}>
            {rows}
          </OptionPreviews>
          <textarea
            aria-label={SHEET_WORDS.answerName(question.id)}
            placeholder={SHEET_WORDS.placeholder}
            value={draft?.text ?? ''}
            rows={density === 'inline' ? 1 : 2}
            disabled={busy}
            aria-invalid={tooLong || undefined}
            onChange={(event) => type(event.target.value)}
            onPaste={paste}
            className="w-full resize-y rounded-sm border border-border-strong bg-bg px-2 py-1.5 text-fg outline-accent placeholder:text-fg-faint focus-visible:outline-2"
          />
          {(draft?.images.length ?? 0) > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {draft!.images.map((path, i) => (
                <Upload key={path} session={session} path={path} n={i + 1} host={host} disabled={busy} onRemove={() => removeImage(path)} />
              ))}
            </div>
          )}
          {tooLong && <p className="m-0 text-ui-sm text-warning">{SHEET_WORDS.tooLong}</p>}
          {pasteNote !== null && <p className="m-0 text-ui-sm text-fg-muted">{pasteNote}</p>}
          {(takes || foot !== undefined) && (
            <div className="flex min-w-0 items-center justify-between gap-3">
              {takes && (
                <button type="button" disabled={busy} onClick={onDismiss} className={`shrink-0 ${QUIET}`}>
                  {SHEET_WORDS.dismiss}
                </button>
              )}
              {foot !== undefined && <div className="flex min-w-0 flex-1 items-center justify-end gap-2">{foot}</div>}
            </div>
          )}
        </>
      )}
    </>
  );

  if (tooLarge) {
    if (density === 'compact') {
      return (
        <article data-sheet-question={question.id} data-sheet-too-large="" tabIndex={-1} {...ring} className={`@container flex min-w-0 flex-col rounded-sm ${RING} data-[focus-ring]:-outline-offset-2 [&+&]:border-t [&+&]:border-border`}>
          <div className="flex w-full min-w-0 items-baseline gap-1.5 py-1.5 pl-[18px] text-fg-muted">
            <span className="shrink-0 text-fg-faint tabular-nums">{question.id}</span>
            {question.header && <span className="max-w-[40%] shrink-0 truncate font-medium text-fg">{question.header}</span>}
            <span className="min-w-0 flex-1 truncate">{SHEET_WORDS.tooLarge}</span>
          </div>
        </article>
      );
    }
    return (
      <article data-sheet-question={question.id} data-sheet-too-large="" tabIndex={-1} {...ring} className={`@container min-w-0 rounded-md ${RING}`}>
        <div className="flex min-w-0 flex-col gap-1 rounded-md border border-border bg-bg-raised p-3 text-ui text-fg">
          {head}
          <p className="m-0 text-fg-muted">{SHEET_WORDS.tooLarge}</p>
        </div>
      </article>
    );
  }

  if (density === 'compact') {
    return scoped(
      <article data-sheet-question={question.id} tabIndex={-1} {...ring} className={`@container flex min-w-0 flex-col rounded-sm ${RING} data-[focus-ring]:-outline-offset-2 [&+&]:border-t [&+&]:border-border`}>
        <button type="button" aria-expanded={!folded} onClick={() => setFolded(!folded)} className="flex w-full min-w-0 items-baseline gap-1.5 rounded-sm py-1.5 text-left text-fg-muted outline-accent focus-visible:outline-2">
          <Chevron className="self-center" />
          <span className="shrink-0 text-fg-faint tabular-nums">{question.id}</span>
          {question.header && <span className="max-w-[40%] shrink-0 truncate font-medium text-fg">{question.header}</span>}
          {from !== null && <span className="shrink-0">· {SHEET_WORDS.from(from)}</span>}
          <span className="min-w-0 flex-1 truncate">{questionSentence(question.question)}</span>
          {mark !== 'none' && <span className="transcript-badge shrink-0">{SHEET_WORDS.updated}</span>}
        </button>
        {!folded && (
          <div className="flex min-w-0 flex-col gap-2 pt-0.5 pb-2.5 pl-[18px]">
            <p className="m-0 font-medium whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">{question.question}</p>
            {body}
          </div>
        )}
      </article>,
    );
  }
  if (density === 'inline') {
    return scoped(
      <article data-sheet-question={question.id} tabIndex={-1} {...ring} className={`@container min-w-0 rounded-md ${RING} [&+&]:rounded-t-none [&+&]:border-t [&+&]:border-border [&+&]:pt-3`}>
        <div className="flex min-w-0 flex-col gap-3">
          <InlineHead question={question} from={from} updated={mark !== 'none'} aside={aside} />
          {body}
        </div>
      </article>,
    );
  }
  return scoped(
    <article data-sheet-question={question.id} tabIndex={-1} {...ring} className={`@container min-w-0 rounded-md ${RING}`}>
      <div className={CARD}>
        <CardTitle head={head} question={question.question} />
        {body}
      </div>
    </article>,
  );
}
