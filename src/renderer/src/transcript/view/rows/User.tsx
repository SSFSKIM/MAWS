// The user's message: a bubble with the text through the shared markdown pipeline, its attachments (images inline from
// their data URLs, files as chips, pasted blocks as chips that expand to their text), a collapse past 19 rendered
// lines, and copy and edit affordances (residues *Images and attachments*, *Bounded surfaces and truncation*, *Copy and
// export*; *Pasted content* under Derivation). A dropped prompt carries a quiet `Not sent`, or why it never ran when its
// mount knows (`droppedRowMark`). W1: a message waiting for the engine (a `next` steer, or one held in MAWS's queue) is
// dimmed with what it waits for; a steer the engine took sits in the turn with no caption (the word cut, T42). W2 (B2,
// Codex's bubble): the collapse follows the rendered height (a long paragraph folds as a long list does), measured
// while folded and again whenever the content's size changes. UX wave U3b (O-02, amending W2's B2): the time, Copy and
// Edit sit on one line under the bubble, in the 16 px the message already has there, with the caption last. W3 (B6):
// Edit edits the bubble in place: C7's registered editor stands in the bubble's place while its session edits it.
// E3: an anchored comment opens with a chip naming what it is about (its kind's glyph and label; a chip with a path
// opens the file at the line), above the comment, its screenshot drawn as the image attachment it is.
// Board 525: a prompt someone else wrote (the context's `promptAuthor`: a session another member owns) is named by its
// author, as a line above the bubble and in the region's name; the reader's own reads "Your message". UX wave U3: MAWS's
// "Approve and retry" prompt (`consent`) is the person's act, drawn as one line and never as a bubble. UX wave U5a (M5;
// decision 13): a message of several comments draws each comment's chip over its own text and its own screenshot, in the
// order made, and after them the attachments no comment claimed. Ticket 815: a file chip's media type, Edit's sentence and
// an anchor chip's locator are tips the keyboard reaches (a chip that is no button takes the keyboard for its fact).
import { ResultButton } from '../../far/ResultButton';
import { useLayoutEffect, useState } from 'react';
import { CLOSE_MOTION, useDisclosureMotion } from '../../../ui/disclosure';
import type { Anchor } from '@shared/anchor/anchor'; // E3
import { CONSENT, NOT_SENT, PENDING_CAPTION } from '../../model/copy';
import type { Attachment, Row, UserComment } from '../../model/rows';
import { bubbleSegmentsOf, copiedUserText, type BubbleSegment } from '../../model/user-text';
import { useActions, useDisclosure, useEditAbove, useTranscriptContext, useGiven } from '../context';
// E4d start
import { useRowSession } from '../context';
// E4d end
import { useRegisteredBubbleEditor } from '../registry';
import { Markdown } from '../markdown/Markdown';
import { useSearched } from '../searched'; // UX wave U3b, landing 2 (decision 27)
import { formatClock } from '@shared/app/date-format';
import { Chevron, copyText } from './parts';
import { Tip } from '../../../ui/tip';
import { AnchorIcon } from './icons'; // E3

type UserRowData = Extract<Row, { kind: 'user' }>;

const EDIT_TIP = 'Edit here · Send rewinds this session to this message';
// a chip that is no button, taking the keyboard for its tip (ticket 815)
const LABEL_CHIP = 'transcript-chip rounded-sm outline-accent focus-visible:outline-2';

// UX wave U3b, landing 2 (decision 27, Interfaces §J): each searched part of a bubble has its scope, `text:<n>` for the n-th
// text segment and `comment:<n>` for the n-th comment (a block of its own around the markdown, whose root takes no
// attribute), `pasted:<n>` for an opened pasted block; the line under the bubble, Show more and a pasted block's chip are
// chrome. The parts are find's `findPartsOf`, read from the same segments.
function segmentScopes(row: UserRowData): { segment: BubbleSegment; scope: string }[] {
  let texts = 0;
  return bubbleSegmentsOf(row).map((segment) => {
    if (segment.kind === 'pasted') return { segment, scope: `pasted:${segment.n}` };
    const scope = `text:${texts}`;
    texts += 1;
    return { segment, scope };
  });
}

export function UserRow({ row }: { row: UserRowData }) {
  return row.consent ? <ConsentLine row={row} consent={row.consent} /> : <UserBubble row={row} />;
}

// UX wave U3 (UC-2, class `consent`; the U3a document, decision 10): MAWS's "Approve and retry" for a call auto mode
// blocked is the person's act, not their prose: one line, "You approved `<subject>`", never a bubble, with no Copy and
// no Edit. The subject is cut at the column's edge; its tooltip holds it whole. UX wave U1c (M1's review): a grant the
// engine never ran carries the mark a dropped bubble carries, so the line never stands alone for it.
function ConsentLine({ row, consent }: { row: UserRowData; consent: NonNullable<UserRowData['consent']> }) {
  const actions = useActions();
  const notSent = row.dropped ? (actions.droppedRowMark?.(row) ?? NOT_SENT) : null;
  return (
    <div className="transcript-consent" data-consent={consent.kind} data-dropped={row.dropped ? '' : undefined}>
      <span className="transcript-line-text" title={consent.subject}>
        {CONSENT.approved} <code className="transcript-consent-subject">{consent.subject}</code>
      </span>
      {notSent !== null && <span className="transcript-not-sent">{notSent}</span>}
    </div>
  );
}

function UserBubble({ row }: { row: UserRowData }) {
  const actions = useActions();
  const { storeKey, variant, promptAuthor, acts } = useTranscriptContext(); // Peers M3: acts
  const author = promptAuthor?.(row) ?? null; // board 525
  const renderEditor = useRegisteredBubbleEditor();
  const [open, toggle] = useDisclosure(`bubble:${row.id}`);
  const searched = useSearched();
  const [overflows, setOverflows] = useState(false);
  // Board ticket 850: Show more and Show less move between the bound and the whole message through the shared disclosure
  // motion; the bound is the closed bubble's height as measured (unknown in a bubble mounted open, which then closes at once).
  const [bound, setBound] = useState<number | null>(null);
  const { ref: content } = useDisclosureMotion<HTMLDivElement>(open, { closedHeight: bound ?? Number.POSITIVE_INFINITY, still: bound === null });
  const claimed = new Set(row.comments?.flatMap((comment) => (comment.attachment === undefined ? [] : [comment.attachment]))); // UX wave U5a
  const files = row.attachments.filter((a, i) => a.kind !== 'text' && !claimed.has(i));
  // P2-F L121: the mount's own mark (the card's check) stands where no caption already says the row's state
  // the word cut (T42): a steer the engine took has no caption of its own, so the mount's mark may stand for it
  const mark = row.pending || row.dropped ? null : (actions.userRowMark?.(row) ?? null);
  const caption = row.pending ? PENDING_CAPTION[row.pending] : (mark?.name ?? null);
  const notSent = row.dropped ? (actions.droppedRowMark?.(row) ?? NOT_SENT) : null;
  // UX wave U3b, landing 2 (decision 35): above a compaction, Edit only where the mount says the running process made every
  // boundary its rewind crosses; no entry, below every compaction, keeps today's test
  const editAbove = useEditAbove(row.id);

  // Measured while folded only: an open bubble has no bound. Open stays in the transcript-wide disclosures while the
  // measurement is this mount's, so an open bubble always offers Show less (a virtualiser remount resets the
  // measurement), and folding measures again, once the fold's motion has run (while it runs the bubble is not at its bound).
  useLayoutEffect(() => {
    const element = content.current;
    if (!element || open) return;
    const measure = () => {
      if (element.style.height !== '') return;
      setOverflows(element.scrollHeight > element.clientHeight + 1);
      setBound(element.clientHeight);
    };
    measure();
    const rested = setTimeout(measure, CLOSE_MOTION.ms);
    if (typeof ResizeObserver === 'undefined' || !element.firstElementChild) return () => clearTimeout(rested);
    const observer = new ResizeObserver(measure);
    observer.observe(element.firstElementChild);
    return () => {
      clearTimeout(rested);
      observer.disconnect();
    };
  }, [open, row.text, row.attachments, content]);

  const body = (
    <div className="transcript-user-body">
      <div className="transcript-user-bubble" data-bubble="" data-open={open ? '' : undefined} data-collapsed={overflows && !open ? '' : undefined}>
        <div ref={content} className="transcript-user-content" data-user-content="" data-find-clip={`bubble:${row.id}`}>
          <div>
            {row.anchor && <AnchorChip anchor={row.anchor} /> /* E3 */}
            {row.comments?.map((comment, i) => <CommentParts key={`comment-${i}`} scope={`comment:${i}`} comment={comment} image={comment.attachment === undefined ? undefined : row.attachments[comment.attachment]} />) /* UX wave U5a */}
            {!row.comments && segmentScopes(row).map(({ segment, scope }, i) =>
              segment.kind === 'text' ? (
                <div key={i} data-find-part={searched ? scope : undefined}>
                  <Markdown markdown={segment.text} live={false} />
                </div>
              ) : (
                <PastedBlock key={i} rowId={row.id} n={segment.n} lines={segment.lines} attachment={segment.attachment} />
              ),
            )}
            {row.messageUuid && <ResultButton message={row.messageUuid} />}
            {files.length > 0 && (
              <div className="transcript-attachments">
                {files.map((file, i) =>
                  file.kind === 'image' && file.dataUrl ? (
                    <img key={i} className="transcript-attachment-image" src={file.dataUrl} alt={file.name} />
                  ) : (
                    <FileChip key={i} file={file} />
                  ),
                )}
              </div>
            )}
          </div>
        </div>
        {(open || overflows) && (
          <button type="button" className="transcript-quiet-button" aria-expanded={open} onClick={toggle} data-find-skip="">
            {open ? 'Show less' : 'Show more'}
          </button>
        )}
      </div>
    </div>
  );
  // UX wave U3b (decision 10; R12 to R14, R20): one line under the bubble, at its side: the time, Copy and Edit (shown on
  // hover or focus within, taking no width at rest yet in the tab order), then the caption last, flush with the
  // bubble's edge; in a pane too narrow for the line the caption is what shrinks, its sentence as its title. It goes
  // with the bubble: while the composer's editor stands in the bubble's place, the line is not drawn.
  const line = (
    <div className="transcript-user-line" data-find-skip="">
      <span className="transcript-user-line-actions">
        <span>{formatClock(Date.parse(row.at))}</span>
        <button type="button" onClick={() => copyText(copiedUserText(row))}>
          Copy
        </button>
        {row.editable && !row.pending && editAbove !== false && acts === undefined && (
          <Tip content={EDIT_TIP} description={EDIT_TIP}>
            <button type="button" onClick={() => actions.editAndResubmit(row)}>
              Edit
            </button>
          </Tip>
        )}
      </span>
      {notSent !== null && <span className="transcript-not-sent" title={notSent}>{notSent}</span>}
      {caption !== null &&
        (mark !== null && mark.shown !== mark.name ? (
          // the word cut (P443): a mark drawn as a glyph, its words its name and its tooltip, which the keyboard reaches
          <Tip content={mark.name}>
            <span className="transcript-user-caption" role="img" aria-label={mark.name} aria-describedby={undefined} tabIndex={0}>
              {mark.shown}
            </span>
          </Tip>
        ) : (
          <span className="transcript-user-caption" title={caption}>{caption}</span>
        ))}
    </div>
  );
  const bubble = (
    <>
      {body}
      {line}
    </>
  );
  return (
    <section className="transcript-user" aria-label={author === null ? 'Your message' : `${author}'s message`} data-author={author === null ? undefined : 'other'} data-pending={row.pending} data-steer={row.steer ? '' : undefined} data-dropped={row.dropped ? '' : undefined}>
      {author !== null && <div className="transcript-user-author">{author}</div>}
      {renderEditor && variant === 'session' && acts === undefined ? renderEditor({ storeKey, row, children: bubble }) : bubble /* Peers M3: an edit started in the tab never draws in a peer's mount */}
    </section>
  );
}

// UX wave U5a (decision 13): one comment of several, as the bubble's direct children so they keep its spacing: its chip,
// its text, and the screenshot paired with it (drawn as the attachments below draw an image).
function CommentParts({ comment, image, scope }: { comment: UserComment; image: Attachment | undefined; scope: string }) {
  const searched = useSearched();
  return (
    <>
      <AnchorChip anchor={comment.anchor} />
      {comment.text.trim().length > 0 && (
        <div data-find-part={searched ? scope : undefined}>
          <Markdown markdown={comment.text} live={false} />
        </div>
      )}
      {image && (
        <div className="transcript-attachments">
          {image.dataUrl ? (
            <img className="transcript-attachment-image" src={image.dataUrl} alt={image.name} />
          ) : (
            <FileChip file={image} />
          )}
        </div>
      )}
    </>
  );
}

// A file the message carried, as a chip: its media type (or how a linked artifact was sent) is its tip.
function FileChip({ file }: { file: Attachment }) {
  const fact = file.mediaType;
  return (
    <Tip content={fact} description={fact}>
      <span className="transcript-chip rounded-sm outline-accent focus-visible:outline-2" data-chip="file" tabIndex={fact ? 0 : undefined}>
        {file.name}
      </span>
    </Tip>
  );
}

// A pasted block: a chip in the bubble; open, its body as text in a <pre> (never markdown).
function PastedBlock({ rowId, n, lines, attachment }: { rowId: string; n: number; lines: number; attachment: Attachment }) {
  const [open, toggle] = useDisclosure(`pasted:${rowId}:${n}`);
  const searched = useSearched();
  return (
    <div className="transcript-pasted">
      <button type="button" className="transcript-chip transcript-disclosure" aria-expanded={open} onClick={toggle} data-find-skip="">
        <Chevron />
        {attachment.name} · {lines} lines
      </button>
      {open && <pre className="transcript-pasted-text" data-find-part={searched ? `pasted:${n}` : undefined}>{attachment.text}</pre>}
    </div>
  );
}

// E3: what an anchored comment is about. A file or PR line opens the file at its line (C5's file tab through the
// transcript's `openFile`); a page element opens its page in the browser (E4d's branch below); any other anchor, and
// a page element outside a session's transcript, is a label.
function AnchorChip({ anchor }: { anchor: Anchor }) {
  const actions = useActions();
  const openFile = useGiven('openFile');
  const content = (
    <>
      <AnchorIcon kind={anchor.kind} />
      {anchor.label}
    </>
  );
  const { path } = anchor;
  // E4d start: a page element's chip opens its page in the in-app browser (E4d execution document, Design §10): the
  // row's session's browser, or a side thread's parent's (`openBrowserUrl` decides); a label outside a session's transcript
  const session = useRowSession();
  const pageUrl = anchor.kind === 'browser-element' ? anchor.pageUrl : undefined;
  if (path === undefined && pageUrl !== undefined && session !== null) {
    return (
      <div className="transcript-user-anchor">
        <Tip content={anchor.locator} description={anchor.locator}>
          <button type="button" className="transcript-chip" data-chip="anchor" data-anchor-kind={anchor.kind} onClick={() => actions.openBrowserUrl(session, pageUrl)}>
            {content}
          </button>
        </Tip>
      </div>
    );
  }
  // E4d end
  // UX wave U5b-2 (R8, decision 28): a comment on a commit's diff opens Review on that commit at that file, never the path
  // as a file (it is the commit's, relative to the repository); a label where the mount has no `openCommit`
  const { commit } = anchor;
  if (commit !== undefined) {
    const openCommit = actions.openCommit;
    return (
      <div className="transcript-user-anchor">
        <Tip content={anchor.locator} description={anchor.locator}>
          {openCommit !== undefined && session !== null ? (
            <button type="button" className="transcript-chip" data-chip="anchor" data-anchor-kind={anchor.kind} onClick={() => openCommit(session, commit, path)}>
              {content}
            </button>
          ) : (
            <span className={LABEL_CHIP} data-chip="anchor" data-anchor-kind={anchor.kind} tabIndex={anchor.locator ? 0 : undefined}>
              {content}
            </span>
          )}
        </Tip>
      </div>
    );
  }
  return (
    <div className="transcript-user-anchor">
      <Tip content={anchor.locator} description={anchor.locator}>
        {path !== undefined && openFile !== null ? (
          <button type="button" className="transcript-chip" data-chip="anchor" data-anchor-kind={anchor.kind} onClick={() => openFile(path, anchor.line, session)}>
            {content}
          </button>
        ) : (
          <span className={LABEL_CHIP} data-chip="anchor" data-anchor-kind={anchor.kind} tabIndex={anchor.locator ? 0 : undefined}>
            {content}
          </span>
        )}
      </Tip>
    </div>
  );
}
