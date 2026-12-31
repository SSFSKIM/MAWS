// The parts of a question's card that more than one card draws (the question sheet's §8, "The card"; its C11): the head,
// what was asked beside the question (its context, its files and the previews' Markdown), an option's words, the options
// with the one preview shown, an answer read back, and an answer's pictures. The open card (QuestionCard.tsx) and a
// previous question's (ClosedCard.tsx) are both made of these, so the two cannot drift; what each does with them, a
// radio group or rows that only show, is its own.
import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from 'react';
import type { SealedFrameHost } from '@shared/sealed-frame/host';
import { filesOf, isHtmlPreview, type SheetAsker, type SheetFile, type SheetOption, type SheetQuestion } from '@shared/sheet/model';
import type { RemoteSheetBody } from '@shared/sheet/view';
import { AttachedFileScope } from '../attached-files';
import { NamedGlyph } from '../ui/glyph';
import { SHEET_WORDS } from './copy';
import { SheetFilesProvider, useCardFiles, type StoreRecordings } from './files';
import type { SheetHost } from './host';
import { CloseIcon, QuestionMark } from './icons';
import { fileKeyOf, filesKeyOf } from './placed-ink';
import { ReferenceView } from './ReferenceView';
import { SealedFrame, useFrameTheme } from '../sealed-frame';
import { SheetMarkdown } from './SheetMarkdown';

/** An option's row, whichever element it is; what a press on it adds is `ROW_PRESS`. */
export const ROW = 'flex w-full items-start gap-2 rounded-sm border border-border px-2.5 py-1.5 text-left data-[state=checked]:border-border-strong data-[state=checked]:bg-bg-active data-[carried]:border-dashed data-[carried]:border-border-strong';
export const ROW_PRESS = 'outline-accent hover:bg-bg-hover focus-visible:outline-2 disabled:hover:bg-transparent';

/** The subagent that asked, by its name; null where the session did. */
export const fromOf = (asker: SheetAsker): string | null => (asker === 'main' ? null : asker.name);

/** The card itself, within the `@container` its breakpoint is read from. */
export const CARD = 'flex min-w-0 flex-col gap-3 rounded-md border border-border bg-bg-raised p-3 text-ui text-fg';

/** A small act beside a card's main one. */
export const QUIET = 'rounded-sm text-ui-sm text-fg-muted outline-accent hover:text-fg focus-visible:outline-2 disabled:text-fg-faint disabled:hover:text-fg-faint';

/** An inline card's head: the question first, with what the surface says of it at the end of its line, and what there is
 * to say of it under it. Its header is a short name for the question, which stands whole right here. */
export function InlineHead({ question, aside, under }: { question: string; aside?: ReactNode; under?: ReactNode }) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      <QuestionMark className="mt-0.5 size-4 flex-none text-warning" />
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
        <p className="m-0 max-w-full min-w-0 flex-[1_1_18rem] font-medium whitespace-pre-wrap [overflow-wrap:anywhere]">{question}</p>
        {aside}
        {under && <div className="flex basis-full flex-wrap items-center gap-x-1.5 gap-y-1 text-ui-sm text-fg-muted">{under}</div>}
      </div>
    </div>
  );
}

/** A card's head and its question. */
export function CardTitle({ head, question }: { head: ReactNode; question: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {head}
      <p className="m-0 font-medium whitespace-pre-wrap [overflow-wrap:anywhere]">{question}</p>
    </div>
  );
}

/** The line above a question: its id, its header, who asked, and whether it was rewritten since it was last seen. */
export function CardHead({ id, header, asker, updated = false }: { id: string; header: string | undefined; asker: SheetAsker; updated?: boolean }) {
  const from = fromOf(asker);
  return (
    <div className="flex min-h-5 min-w-0 items-center gap-1.5 text-ui-sm text-fg-muted">
      <span className="shrink-0 text-fg-faint tabular-nums">{id}</span>
      {header && <span className="min-w-0 truncate">{header}</span>}
      {from !== null && <span className="shrink-0">· {SHEET_WORDS.from(from)}</span>}
      {updated && <span className="transcript-badge ml-auto shrink-0">{SHEET_WORDS.updated}</span>}
    </div>
  );
}

// `picked`: a previous question's option that was in its answer, said in words, since nothing of that card is a control
// whose state says it
export function OptionText({ n, option, carried = false, picked = false }: { n: number; option: SheetOption; carried?: boolean; picked?: boolean }) {
  return (
    <>
      <span aria-hidden="true" className="w-3 shrink-0 text-fg-muted tabular-nums">
        {n}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className={carried ? 'text-fg-muted' : 'text-fg'}>
          {option.label}
          {option.recommended === true && <span className="ml-1.5 text-ui-sm whitespace-nowrap text-fg-muted">{SHEET_WORDS.recommended}</span>}
          {picked && <span className="ml-1.5 text-ui-sm whitespace-nowrap text-fg-muted">{SHEET_WORDS.previous.picked}</span>}
        </span>
        {option.description && <span className="text-ui-sm text-fg-muted">{option.description}</span>}
      </span>
    </>
  );
}

// L3: the preview of the focused option, else the picked one's, else the recommended one's; the first of them that has
// one, so the card does not move when focus leaves the options. Single-select only (previews are, §1). In a question
// with an HTML preview (C9's E10) `pointed` is never the pointer's, only the option whose preview holds the focus or the
// focused one.
function previewOf(question: SheetQuestion, picks: readonly string[], pointed: string | null): SheetOption | null {
  const labelled = (label: string | null | undefined) => question.options.find((option) => option.label === label && option.preview !== undefined);
  return labelled(pointed) ?? labelled(picks[0]) ?? question.options.find((option) => option.recommended === true && option.preview !== undefined) ?? null;
}

// C9's E9: an HTML preview in B7's frame part, handed the preview as stored, numbered by its option's place, in the
// surface's colors; where the surface frames nothing, or the frame never reports, the sheet's own "Not run here." over
// the preview's text. Nothing reads, trims or checks the document: the part and the frame's policy are the seal.
function HtmlPreview({ html, n, host }: { html: string; n: number; host: SealedFrameHost | null }) {
  const theme = useFrameTheme();
  const notRun = (
    <div data-sheet-not-run="" className="flex min-w-0 flex-col gap-1">
      <p className="m-0 text-fg-muted">{SHEET_WORDS.notRun}</p>
      <pre className="m-0 max-h-80 overflow-auto rounded-sm border border-border bg-bg-raised px-2 py-1.5 font-mono text-[length:var(--text-code)] whitespace-pre-wrap [overflow-wrap:anywhere]">
        <code>{html}</code>
      </pre>
    </div>
  );
  return <SealedFrame html={html} n={n} host={host} theme={theme} fallback={notRun} />;
}

// A saved image of an answer, by its path in the record: null until it is read
export function useUpload(session: string, path: string, host: Pick<SheetHost, 'body'>): RemoteSheetBody | null {
  const [body, setBody] = useState<RemoteSheetBody | null>(null);
  useEffect(() => {
    let live = true;
    host.body(session, { upload: path }).then(
      (answer) => live && setBody(answer),
      () => live && setBody({ kind: 'gone' }),
    );
    return () => {
      live = false;
    };
  }, [host, session, path]);
  return body;
}

export function Upload({ session, path, n, host, onRemove, disabled }: { session: string; path: string; n: number; host: Pick<SheetHost, 'body'>; onRemove(): void; disabled: boolean }) {
  const body = useUpload(session, path, host);
  return (
    <span className="flex items-center gap-1 rounded-sm border border-border bg-bg py-0.5 pr-0.5 pl-1 text-ui-sm text-fg-muted" data-sheet-upload={path}>
      {body?.kind === 'image' ? <img alt="" src={`data:${body.mediaType};base64,${body.data}`} className="size-5 rounded-[2px] object-cover" /> : null}
      <span>{SHEET_WORDS.image(n)}</span>
      {!disabled && (
        <NamedGlyph label={SHEET_WORDS.removeImage(n)} onClick={onRemove} className="inline-flex size-4 items-center justify-center rounded-sm text-fg-muted outline-accent hover:text-fg focus-visible:outline-2">
          <CloseIcon />
        </NamedGlyph>
      )}
    </span>
  );
}

// An answer read back in the receipt's shape (frame 2): the one a queued line stands for, or a previous question's.
export function QueuedAnswer({ picks, text }: { picks: readonly string[]; text: string }) {
  const head = picks.length > 0 ? picks.join(', ') : text;
  return (
    <div className="flex flex-col gap-0.5 rounded-sm bg-bg px-2.5 py-2">
      <div className="flex min-w-0 items-baseline gap-1.5">
        <span aria-hidden="true" className="transcript-question-arrow shrink-0">
          →
        </span>
        <span className={`min-w-0 text-fg [overflow-wrap:anywhere] ${picks.length === 0 ? 'whitespace-pre-wrap' : ''}`}>{head}</span>
      </div>
      {picks.length > 0 && text.trim() !== '' && <p className="m-0 pl-[19px] text-fg-muted [overflow-wrap:anywhere] whitespace-pre-wrap">{text}</p>}
    </div>
  );
}

// C9's E7: a link to a file the context placed brings the drawn file into view and gives it the focus: its first control
// (a picture's press, a video's tile or player), or the drawn file itself where it has none (a picture still loading)
function showPlaced(box: HTMLElement | null, sha256: string): void {
  const drawn = box?.querySelector<HTMLElement>(`[data-attached-file^="${sha256}"][data-attached-as="placed"]`); // its hash, or a retry's id (`useCardFiles`)
  if (drawn === null || drawn === undefined) return;
  drawn.scrollIntoView({ block: 'nearest' });
  const control = drawn.querySelector<HTMLElement>('button, video, [tabindex]');
  if (control !== null) control.focus();
  else {
    drawn.tabIndex = -1;
    drawn.focus();
  }
}

// Each of the question's files' identity as a row: its kind, its paths and a text's range, and its turn among files named
// alike, so a row's state follows its file and not its place in the list. A rewrite that captured the same file again
// is the same row, its body the new capture's (ReferenceView keeps a body to its hash)
function rowIdsOf(files: readonly SheetFile[]): string[] {
  const seen = new Map<string, number>();
  return files.map((file) => {
    const captured = [file.kind, file.path, file.abs, file.kind === 'text' ? `${file.startLine}:${file.numLines}` : ''].join('\u0000');
    const n = seen.get(captured) ?? 0;
    seen.set(captured, n + 1);
    return `${captured}#${n}`;
  });
}

/** What a card shows of what was asked beside its question. */
export interface CardSource {
  source: ReactNode; // the context, then the files it did not place
  markdown(text: string): ReactNode; // a preview written as Markdown, its links and pictures the question's own
  scoped(card: ReactNode): ReactNode; // the card's one scope of files, which everything above is drawn within
}

/**
 * A question's context and its files, as every card draws them. `plays` false: the question's recordings are gone, their
 * bytes let go when it closed (§2.3), so each is its name and that sentence, and none is asked for. `model`: what is a new
 * object once the sheet is drawn afresh, when a file whose read failed is tried again (`useCardFiles`): the question
 * itself, unless it is read apart from the sheet's model.
 */
export function useCardSource({ session, question, host, plays = true, model = question, recordings }: { session: string; question: SheetQuestion; model?: unknown; recordings?: StoreRecordings; host: Pick<SheetHost, 'body' | 'openFile' | 'openLink' | 'openPath' | 'sessionHeld' | 'markdown' | 'file' | 'elsewhereName'>; plays?: boolean }): CardSource {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set()); // files open, by the captured file's identity (`rowIdsOf`), so a revise that drops one opens no other
  // C9's E7: the files the context's drawing placed (by `fileKeyOf`), for what decided it: the context and its files
  const [placedIn, setPlacedIn] = useState<{ key: string; placed: ReadonlySet<string> } | null>(null);
  const contextBox = useRef<HTMLDivElement>(null);
  // MAWS issue 1073: a subagent's path links stand in its text, in the conversation the sheet is of
  const asker = question.asker === 'main' ? {} : { agent: question.asker.agentId, conversation: session };
  const files = useMemo(() => filesOf(question), [question]);
  const rowIds = useMemo(() => rowIdsOf(files), [files]);
  // E12: one scope of files a card, by the question's id and revision; its grant the generation the parts are keyed by
  const grant = `${session}/${question.id}@${question.revision}`;
  const { fileHost, files: cardFiles } = useCardFiles(host, session, grant, model, plays, recordings);
  const hasContext = question.context !== undefined && question.context !== '';
  // what decides the context's placement: a question refreshed with the same context and files keeps its report, and its rows
  const placement = hasContext ? `${question.context}\u0002${filesKeyOf(files)}` : null;
  const onPlaced = useCallback(
    (placed: ReadonlySet<string>) => setPlacedIn((was) => (was?.key === placement && was.placed.size === placed.size && [...placed].every((key) => was.placed.has(key)) ? was : { key: placement ?? '', placed })),
    [placement],
  );
  // the list: every file where there is no context; where there is, those its drawing did not place, once it has said
  const placedNow = placedIn !== null && placedIn.key === placement ? placedIn.placed : null;
  const listed = !hasContext ? files : placedNow !== null ? files.filter((file) => !placedNow.has(fileKeyOf(file))) : null;
  const openReference = (reference: SheetFile) => {
    // a file the context placed has no row: its link brings the drawn file into view and gives it the focus
    if (placedNow !== null && files.includes(reference) && placedNow.has(fileKeyOf(reference))) {
      showPlaced(contextBox.current, reference.sha256);
      return;
    }
    const at = files.indexOf(reference);
    if (at >= 0) setOpened((was) => new Set(was).add(rowIds[at]!));
  };
  const setReference = (row: string, open: boolean) =>
    setOpened((was) => {
      const next = new Set(was);
      if (open) next.add(row);
      else next.delete(row);
      return next;
    });

  const source = (
    <>
      {hasContext && (
        <div ref={contextBox} className="min-w-0">
          <SheetMarkdown markdown={question.context!} references={question.references} files={files} fileHost={fileHost} onPlaced={onPlaced} host={host} onReference={openReference} {...asker} />
        </div>
      )}
      {listed !== null && listed.length > 0 && (
        <div className="flex min-w-0 flex-col gap-0.5">
          {listed.map((file) => {
            const row = rowIds[files.indexOf(file)]!;
            return <ReferenceView key={row} session={session} reference={file} host={host} fileHost={fileHost} open={opened.has(row)} onOpenChange={(open) => setReference(row, open)} />;
          })}
        </div>
      )}
    </>
  );
  return {
    source,
    markdown: (text) => <SheetMarkdown markdown={text} references={question.references} files={files} fileHost={fileHost} host={host} onReference={openReference} {...asker} />,
    scoped: (card) => (
      <AttachedFileScope grant={grant}>
        <SheetFilesProvider value={cardFiles}>{card}</SheetFilesProvider>
      </AttachedFileScope>
    ),
  };
}

/** What an option's row hears, so the preview shown follows the pointer and the keyboard. */
export type OptionHover = (label: string) => {
  onPointerEnter: (() => void) | undefined;
  onPointerLeave: (() => void) | undefined;
  onFocus: () => void;
  onBlur: (event: FocusEvent<HTMLElement>) => void;
};

/**
 * The options, as `children` draws their rows (`shown`: the label whose preview is shown), with that one preview beside
 * or under them (L3; C9's E10): `picks` are the labels whose preview stands while nothing is pointed at or focused.
 */
export function OptionPreviews({ question, picks, host, inView, markdown, children }: {
  question: SheetQuestion;
  picks: readonly string[];
  host: Pick<SheetHost, 'frame' | 'openLink'>;
  inView: boolean;
  markdown: CardSource['markdown'];
  children(hover: OptionHover, shown: string | null): ReactNode;
}) {
  const [pointed, setPointed] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [held, setHeld] = useState<string | null>(null); // C9's E10: the option whose preview holds the focus
  const place = useRef<HTMLDivElement>(null); // the preview's box
  // C9's E10: in a question with an HTML preview, pointing shows none (with the previews under the options, it would
  // start a mockup at every row the pointer crosses on its way to one), and focus that moves from an option's row into
  // the preview shown for it keeps that preview shown while it stays there
  const framed = !question.multiSelect && question.options.some(isHtmlPreview);
  const preview = !question.multiSelect ? previewOf(question, picks, framed ? (held ?? focused) : (pointed ?? focused)) : null;
  const hasPreviews = !question.multiSelect && question.options.some((option) => option.preview !== undefined);
  const inPreview = (node: unknown): boolean => node instanceof Node && place.current !== null && place.current.contains(node);
  const shownLabel = preview?.label ?? null;
  // A row's focus left it: for the preview shown, where it went into that preview; and the row no longer focused, unless
  // it is where focus is. A blur that names no target (focus into a frame, in some engines) is judged a moment later,
  // by the document's active element, with nothing drawn anew meanwhile.
  const leave = (label: string, row: HTMLElement, to: EventTarget | null) => {
    const settle = (at: unknown) => {
      if (framed && inPreview(at)) setHeld(shownLabel);
      if (!(at instanceof Node && row.contains(at))) setFocused((was) => (was === label ? null : was));
    };
    if (framed && to === null) setTimeout(() => settle(document.activeElement), 0);
    else settle(to);
  };
  const hover: OptionHover = (label) => ({
    onPointerEnter: framed ? undefined : () => setPointed(label),
    onPointerLeave: framed ? undefined : () => setPointed((was) => (was === label ? null : was)),
    onFocus: () => setFocused(label),
    onBlur: (event: FocusEvent<HTMLElement>) => leave(label, event.currentTarget, event.relatedTarget),
  });
  // The hold ends once focus is not in the preview: focus seen anywhere outside it (a row focused, whose own focus then
  // decides; the text field; another card), focus leaving it for nothing, judged a moment later as a row's blur is, and
  // the focused element taken out of it (the frame part unmounts its frame away from the view, and focus falls to the
  // document's body with no event). Focus entering the frame stays in it: the frame's element is in the preview.
  const letGo = () => {
    if (!inPreview(document.activeElement)) setHeld(null);
  };
  const previewBlur = (event: FocusEvent<HTMLElement>) => {
    if (event.relatedTarget === null) setTimeout(letGo, 0);
    else if (!inPreview(event.relatedTarget)) setHeld(null);
  };
  useEffect(() => {
    if (held === null) return;
    const away = (event: globalThis.FocusEvent) => {
      if (!(event.target instanceof Node && place.current !== null && place.current.contains(event.target))) setHeld(null);
    };
    const removed = new MutationObserver(() => {
      if (!(place.current !== null && place.current.contains(document.activeElement))) setHeld(null);
    });
    if (place.current !== null) removed.observe(place.current, { childList: true, subtree: true });
    document.addEventListener('focusin', away);
    return () => {
      removed.disconnect();
      document.removeEventListener('focusin', away);
    };
  }, [held]);
  // The frame part's host, made of the host's own functions, the same object while they are the same, so a host made
  // again mints no frame again (the board's useFrameHost); a frame's pressed link opens as the host opens a link
  const { frame, openLink } = host;
  const frameHost = useMemo<SealedFrameHost | null>(() => (frame === undefined ? null : { frame, open: openLink }), [frame, openLink]);

  const options = children(hover, shownLabel);
  if (!hasPreviews) return options;
  return (
    <div className={framed ? 'grid min-w-0 gap-2' : 'grid min-w-0 gap-2 @min-[560px]:grid-cols-2 @min-[560px]:items-start'}>
      {options}
      {preview && (
        <div
          ref={place}
          data-sheet-preview={preview.label}
          className="flex min-w-0 flex-col gap-1.5 rounded-sm border border-border bg-bg px-2.5 py-2 text-ui-sm"
          onFocus={framed ? () => setHeld(preview.label) : undefined}
          onBlur={framed ? previewBlur : undefined}
        >
          <span className="text-fg-muted">{preview.label}</span>
          {isHtmlPreview(preview) ? (
            inView && <HtmlPreview key={preview.label} html={preview.preview ?? ''} n={question.options.indexOf(preview) + 1} host={frameHost} />
          ) : (
            markdown(preview.preview ?? '')
          )}
        </div>
      )}
    </div>
  );
}
