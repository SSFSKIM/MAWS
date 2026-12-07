// One linked copy opened from a card (the Task Board's B9, docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md
// §52, N22, N23, "The look" K60 to K66): the link's own press where the surface cannot open the file itself (`as:
// 'link'`, its title saying when the copy was made), or a small control beside a link that opens the file (`as:
// 'control'`, the app's K61).
// - A copy whose record is a picture's or a video's opens as an attached file's link does (AttachedFileLink), read
//   through the files' road (N18: every layer of it judges the kind from the bytes), its dialog's head saying when the
//   copy was made (K64).
// - Any other is read through the surface's `linked` at the press, once, and judged from its bytes (`linkedKindOf`), never
//   from its record: text of at most COPY_SHOWN_MAX in the reader (K62), a Markdown file (its link's path ending `.md` or
//   `.markdown`) drawn through the transcript's Markdown with its default parser, so a tag in it is its text and nothing
//   in it makes a frame, its links drawn by `CopyLink` and its images by `CopyImage` (K66, N23); text past that, the
//   reader's sentence above Download; any other kind saved through the surface's `save`, with no dialog where the record
//   already says so, and where the surface cannot save, the reader's sentence (K63). A copy that is not held says so (K65).
//   The bytes are held by the open reader alone and let go when it closes; a read still out is ended.
import { createContext, useContext, useEffect, useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import type { ExtraProps } from 'streamdown';
import { formatDayTime } from '@shared/app/date-format';
import type { AttachedFileHost, LinkedCopyHost } from '@shared/attached-files/host';
import type { AttachedFile as AttachedFileRecord } from '@shared/attached-files/kinds';
import { isAttachedKind, linkedKindOf } from '@shared/attached-files/linked';
import { nameFor } from '@shared/attached-files/names';
import { linkHost } from '@shared/task-board/link';
import type { BoardLink } from '@shared/task-board/model';
import { AttachedFileLink, CopyReader, type CopyReaderState, type CopyReaderWords } from '../attached-files';
import { sheetLinkAction } from '../sheet';
import { OwnTranscriptActionsProvider } from '../transcript/view/context';
import { Markdown } from '../transcript/view/markdown/Markdown';
import { BOARD_WORDS as W } from './copy';

/** The most bytes of text the reader draws (N23); past it the reader offers the download alone. */
export const COPY_SHOWN_MAX = 1024 * 1024;

/** When a copy was made, as the board writes a time with its day (K60 to K64). */
export const madeOf = (link: BoardLink): string => formatDayTime(Date.parse(link.at));

/** The name a copy is shown and saved under: the last part of its link's path, held to B7's Y5 (`nameFor`). */
export const nameOfCopy = (link: BoardLink): string => nameFor(link.path, isAttachedKind(link.kind) ? link.kind : null, []);

/** A picture's or a video's copy as the attached-file component takes a file (N22, N24). */
export function copyAsFile(link: BoardLink): AttachedFileRecord | null {
  return isAttachedKind(link.kind) ? { id: link.id, name: nameOfCopy(link), kind: link.kind, bytes: link.bytes } : null;
}

const READER_WORDS: CopyReaderWords = { ...W.copies, size: W.files.size };
const LINK = 'cursor-pointer rounded-sm text-accent underline underline-offset-2 outline-accent focus-visible:outline-2';
const CONTROL = 'ml-0.5 inline-flex size-[18px] cursor-pointer items-center justify-center rounded-sm align-[-3px] text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2';
const MARKDOWN = /\.(?:md|markdown)$/i;

// K61's glyph: a page with its copy behind it
function CopyGlyph() {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden="true">
      <path d="M5.5 2.5h6a1 1 0 0 1 1 1v7" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <rect x="3.5" y="4.5" width="7" height="9" rx="1" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

// The web links a copy's Markdown opens, through the surface's host (K66)
const CopyOpenContext = createContext<((url: string) => void) | null>(null);

/**
 * A link inside a copy's Markdown (K66): an `http` or `https` link opens through the surface's host, with its host drawn
 * beside it as a body's link is; a web link the parser refuses is its text; an image's chip is its alternative text; every
 * other link is its text, refused, its title saying links inside a copy don't open here.
 */
export function CopyLink({ href, children }: ComponentProps<'a'> & ExtraProps): ReactNode {
  const open = useContext(CopyOpenContext);
  if (href?.startsWith('maws-image:')) return <span data-copy-image="">{children}</span>;
  const action = href !== undefined && !href.startsWith('maws-') ? sheetLinkAction(href, []) : null;
  const shown = action?.kind === 'open' ? linkHost(action.url) : null;
  if (action?.kind === 'open' && shown !== null) {
    return (
      <>
        <a
          href={action.url}
          onClick={(event) => {
            event.preventDefault();
            open?.(action.url);
          }}
        >
          {children}
        </a>{' '}
        <span data-link-host="" className="text-ui-sm whitespace-nowrap text-fg-muted">
          ({shown})
        </span>
      </>
    );
  }
  if (action?.kind === 'open') return <>{children}</>;
  return (
    <a aria-disabled="true" data-link-refused="" title={W.copies.linkInside}>
      {children}
    </a>
  );
}

/** An image inside a copy's Markdown (K66): its alternative text, and nothing of it loaded, an inline `data:` one among them. */
export function CopyImage({ alt }: ComponentProps<'img'> & ExtraProps): ReactNode {
  return <span data-copy-image="">{alt}</span>;
}

export interface LinkedCopyProps {
  link: BoardLink;
  copyHost: LinkedCopyHost | null; // null: the surface reads no linked copy of text or of another kind (K63)
  fileHost: AttachedFileHost | null; // a picture's and a video's copy are read through the files' road (N18)
  openLink(url: string): void; // a web link inside a copy's Markdown (K66)
  as: 'link' | 'control';
  children?: ReactNode; // the link's words, for `as: 'link'`
}

/** One linked copy, opened by the link's press or by K61's control beside it. */
export function LinkedCopy({ link, copyHost, fileHost, openLink, as, children }: LinkedCopyProps) {
  const made = madeOf(link);
  const trigger =
    as === 'link' ? (
      <button type="button" data-linked-copy={link.id} title={W.copies.opensCopy(made)} className={LINK}>
        {children}
      </button>
    ) : (
      <button type="button" data-linked-copy={link.id} data-linked-copy-control="" aria-label={W.copies.openCopy(made)} title={W.copies.openCopy(made)} className={CONTROL}>
        <CopyGlyph />
      </button>
    );
  const file = copyAsFile(link);
  if (file !== null) return <AttachedFileLink file={file} host={fileHost} words={W.files} caption={W.copies.copied(made)} trigger={trigger} />;
  return <CopyOpening key={`${link.id}/${link.path}`} link={link} made={made} copyHost={copyHost} openLink={openLink} trigger={trigger} />;
}

type Reading = { state: CopyReaderState; bytes: number; text?: string; data?: Uint8Array };

function CopyOpening({ link, made, copyHost, openLink, trigger }: { link: BoardLink; made: string; copyHost: LinkedCopyHost | null; openLink(url: string): void; trigger: ReactElement }) {
  const [open, setOpen] = useState(false);
  const [reading, setReading] = useState<Reading>({ state: 'loading', bytes: link.bytes });
  const out = useRef<AbortController | null>(null);
  const name = nameOfCopy(link);
  const save = copyHost?.save;
  useEffect(() => () => out.current?.abort(), []);

  // One read of the copy at a press; a read already out is ended. `quiet`: the record says another kind and the surface
  // saves, so no reader opens unless the bytes turn out to be text
  const read = (quiet: boolean) => {
    out.current?.abort();
    const controller = new AbortController();
    out.current = controller;
    const settle = (next: Reading) => {
      if (controller.signal.aborted) return;
      out.current = null;
      setReading(next);
      if (quiet) setOpen(true);
    };
    if (copyHost === null) return settle({ state: 'unshown', bytes: link.bytes });
    copyHost.linked(link.id, controller.signal).then(
      (load) => {
        if (controller.signal.aborted) return;
        if (!load.ok) return settle({ state: load.why === 'gone' ? 'gone' : 'failed', bytes: link.bytes });
        if (linkedKindOf(load.bytes) !== 'text/plain') {
          if (save === undefined) return settle({ state: 'unshown', bytes: load.bytes.length });
          out.current = null;
          save(name, load.bytes);
          if (!quiet) setOpen(false);
          return;
        }
        if (load.bytes.length > COPY_SHOWN_MAX) return settle({ state: 'too-long', bytes: load.bytes.length, data: load.bytes });
        settle({ state: 'text', bytes: load.bytes.length, text: new TextDecoder().decode(load.bytes), data: load.bytes });
      },
      () => settle({ state: 'failed', bytes: link.bytes }),
    );
  };

  const onOpenChange = (next: boolean) => {
    if (!next) {
      out.current?.abort();
      out.current = null;
      setOpen(false);
      setReading({ state: 'loading', bytes: link.bytes }); // the bytes let go
      return;
    }
    const quiet = link.kind === 'application/octet-stream' && save !== undefined && copyHost !== null;
    setReading({ state: 'loading', bytes: link.bytes });
    if (!quiet) setOpen(true);
    read(quiet);
  };

  const data = reading.data;
  const text = reading.text ?? '';
  return (
    <CopyReader
      name={name}
      bytes={reading.bytes}
      made={made}
      state={reading.state}
      words={READER_WORDS}
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      onSave={save === undefined || data === undefined ? undefined : () => save(name, data)}
    >
      {MARKDOWN.test(link.path) ? (
        <div data-copy-markdown="" className="min-w-0 px-4 py-3">
          <CopyOpenContext.Provider value={openLink}>
            <OwnTranscriptActionsProvider>
              <Markdown markdown={text} live={false} link={CopyLink} image={CopyImage} />
            </OwnTranscriptActionsProvider>
          </CopyOpenContext.Provider>
        </div>
      ) : (
        <pre data-copy-text="" className="m-0 px-3 py-2 font-mono text-[length:var(--text-code)] whitespace-pre-wrap [overflow-wrap:anywhere]">
          {text}
        </pre>
      )}
    </CopyReader>
  );
}
