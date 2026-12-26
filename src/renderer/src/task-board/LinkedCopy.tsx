// One linked copy opened from a card (the Task Board's B9, docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md
// §52, N19, N22, N23, "The look" K60 to K66): the link's own press where the surface cannot open the file itself (`as:
// 'link'`, its title saying when the copy was made), or a small control beside a link that opens the file (`as:
// 'control'`, the app's K61). What it opens as is its bytes', never its record's (N19):
// - A copy whose record is a picture's or a video's is read through the files' road first (N18: every layer of it judges
//   the kind from the bytes), in the scope's one read a file, and shown at full size, its dialog's head saying when the
//   copy was made (K64). Where that road holds no such bytes of that kind, the copy is read whole, as any other is.
// - Any other is read through the surface's `linked` at the press, once, and judged from its bytes (`linkedKindOf`): a
//   picture or a video at full size, drawn from an object URL of this opening's, let go when it closes; text of at most
//   COPY_SHOWN_MAX in the reader (K62), a Markdown file (its link's path ending `.md` or `.markdown`) drawn through the
//   transcript's Markdown with its default parser, so a tag in it is its text and nothing in it makes a frame, every
//   fence its code (a `mermaid` one never a diagram, whose markup would hold links and images of its own), its links
//   drawn by `CopyLink` and its images by `CopyImage` (K66, N23); text past that, the reader's sentence above Download;
//   any other kind saved through the surface's `save`, with no dialog where the record already says so, and where the
//   surface cannot save, the reader's sentence (K63). A copy that is not held says so (K65); one that could not be read
//   now says that.
//   The bytes are held by the open dialog alone and let go when it closes; a read still out is ended.
import { createContext, useContext, useEffect, useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import type { ExtraProps } from 'streamdown';
import { formatDayTime } from '@shared/app/date-format';
import type { AttachedFileHost, LinkedCopyHost } from '@shared/attached-files/host';
import type { AttachedFile as AttachedFileRecord, AttachedKind } from '@shared/attached-files/kinds';
import { isAttachedKind, linkedKindOf } from '@shared/attached-files/linked';
import { nameFor } from '@shared/attached-files/names';
import { linkHost } from '@shared/task-board/link';
import type { BoardLink } from '@shared/task-board/model';
import { CopyReader, FullSizeDialog, FullSizeHeld, useFileLoad, useFileLoads, type CopyReaderState, type CopyReaderWords, type FullSizeHolds } from '../attached-files';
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

const READER_WORDS: CopyReaderWords = W.copies;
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
 * beside it as a body's link is, by every press that opens a link (a click, Enter, a middle click) and by nothing else:
 * it holds no destination, so a menu, a drag or the browser itself has nowhere to go; a web link the parser refuses is
 * its text; an image's chip is its alternative text; every other link is its text, refused, its title saying links
 * inside a copy don't open here.
 */
export function CopyLink({ href, children }: ComponentProps<'a'> & ExtraProps): ReactNode {
  const open = useContext(CopyOpenContext);
  if (href?.startsWith('maws-image:')) return <span data-copy-image="">{children}</span>;
  const action = href !== undefined && !href.startsWith('maws-') ? sheetLinkAction(href, []) : null;
  const shown = action?.kind === 'open' ? linkHost(action.url) : null;
  if (action?.kind === 'open' && shown !== null) {
    const follow = () => open?.(action.url);
    return (
      <>
        <a
          role="link"
          tabIndex={0}
          data-copy-web-link=""
          className={LINK}
          onClick={(event) => {
            event.preventDefault();
            follow();
          }}
          onAuxClick={(event) => {
            if (event.button !== 1) return;
            event.preventDefault();
            follow();
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            follow();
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

/**
 * A file's text as the reader draws it (K62, K66): a Markdown file's through the transcript's Markdown, nothing in it run
 * or fetched, any other as it stands, at `line` where one is named (a message's link, `#L42`).
 */
export function CopyText({ path, text, line, openLink }: { path: string; text: string; line?: number; openLink(url: string): void }) {
  const named = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    named.current?.scrollIntoView({ block: 'center' }); // its answer is a promise in newer engines, which is no effect's end
  }, []);
  if (MARKDOWN.test(path))
    return (
      <div data-copy-markdown="" className="min-w-0 px-4 py-3">
        <CopyOpenContext.Provider value={openLink}>
          <OwnTranscriptActionsProvider>
            <Markdown markdown={text} live={false} link={CopyLink} image={CopyImage} fences="code" />
          </OwnTranscriptActionsProvider>
        </CopyOpenContext.Provider>
      </div>
    );
  const lines = line === undefined ? [] : text.split('\n');
  const at = line === undefined || line < 1 || line > lines.length ? null : line - 1;
  return (
    <pre data-copy-text="" className="m-0 px-3 py-2 font-mono text-[length:var(--text-code)] whitespace-pre-wrap [overflow-wrap:anywhere]">
      {at === null ? (
        text
      ) : (
        <>
          {lines.slice(0, at).map((each) => `${each}\n`).join('')}
          <span ref={named} data-copy-line={line} className="bg-accent-soft">
            {lines[at]}
          </span>
          {lines.slice(at + 1).map((each) => `\n${each}`).join('')}
        </>
      )}
    </pre>
  );
}

export interface LinkedCopyProps {
  link: BoardLink;
  copyHost: LinkedCopyHost | null; // null: the surface reads no linked copy whole (K63)
  fileHost: AttachedFileHost | null; // a picture's and a video's copy are read through the files' road first (N18)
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
  return <CopyOpening key={`${link.id}/${link.path}`} link={link} made={made} copyHost={copyHost} fileHost={fileHost} openLink={openLink} trigger={trigger} />;
}

// What an opening shows: the files' road's read of a picture's or a video's copy, as the scope holds it; a picture or a
// video read whole, from an object URL of the opening's; or the reader's state, with the text where it has one
type Shown =
  | { as: 'files' }
  | { as: 'media'; kind: AttachedKind; url: string; bytes: number }
  | { as: 'reader'; state: CopyReaderState; bytes: number; text?: string; data?: Uint8Array };

function CopyOpening({ link, made, copyHost, fileHost, openLink, trigger }: { link: BoardLink; made: string; copyHost: LinkedCopyHost | null; fileHost: AttachedFileHost | null; openLink(url: string): void; trigger: ReactElement }) {
  const loading: Shown = { as: 'reader', state: 'loading', bytes: link.bytes };
  const record = copyAsFile(link);
  const loads = useFileLoads();
  const fileLoad = useFileLoad(loads, record);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<Shown>(loading);
  // the dialog the opening stands in: a picture's or a video's full size (the file its head names), or the reader (null);
  // set at a press by the record, moved only by what the bytes turn out to be
  const [look, setLook] = useState<AttachedFileRecord | null>(record);
  const out = useRef<AbortController | null>(null);
  const watching = useRef<(() => void) | null>(null);
  const own = useRef<string | null>(null); // the object URL of a picture or a video read whole
  const name = nameOfCopy(link);
  const save = copyHost?.save;

  const letGo = () => {
    out.current?.abort();
    out.current = null;
    watching.current?.();
    watching.current = null;
    if (own.current !== null) URL.revokeObjectURL(own.current);
    own.current = null;
  };
  useEffect(
    () => () => {
      out.current?.abort();
      watching.current?.();
      if (own.current !== null) URL.revokeObjectURL(own.current);
    },
    [],
  );

  // One read of the copy whole; a read already out is ended. `quiet`: no dialog is open yet (the record says another kind
  // and the surface saves), and one opens only where the bytes are to be shown
  const read = (quiet: boolean) => {
    out.current?.abort();
    const controller = new AbortController();
    out.current = controller;
    const settle = (next: Shown) => {
      if (controller.signal.aborted) return;
      out.current = null;
      setShown(next);
      if (next.as === 'media') setLook({ id: link.id, name, kind: next.kind, bytes: next.bytes });
      else if (next.as === 'reader' && (next.state === 'text' || next.state === 'too-long')) setLook(null);
      if (quiet) setOpen(true);
    };
    if (copyHost === null) return settle({ as: 'reader', state: record === null ? 'unshown' : 'gone', bytes: link.bytes });
    copyHost.linked(link.id, controller.signal).then(
      (load) => {
        if (controller.signal.aborted) return;
        if (!load.ok) return settle({ as: 'reader', state: load.why === 'gone' ? 'gone' : 'failed', bytes: link.bytes });
        const kind = linkedKindOf(load.bytes);
        if (isAttachedKind(kind)) {
          const url = URL.createObjectURL(new Blob([load.bytes as Uint8Array<ArrayBuffer>], { type: kind }));
          own.current = url;
          return settle({ as: 'media', kind, url, bytes: load.bytes.length });
        }
        if (kind !== 'text/plain') {
          if (save === undefined) return settle({ as: 'reader', state: 'unshown', bytes: load.bytes.length });
          out.current = null;
          save(name, load.bytes);
          if (!quiet) setOpen(false);
          return;
        }
        if (load.bytes.length > COPY_SHOWN_MAX) return settle({ as: 'reader', state: 'too-long', bytes: load.bytes.length, data: load.bytes });
        settle({ as: 'reader', state: 'text', bytes: load.bytes.length, text: new TextDecoder().decode(load.bytes), data: load.bytes });
      },
      () => settle({ as: 'reader', state: 'failed', bytes: link.bytes }),
    );
  };

  // A picture's or a video's copy through the files' road, in the scope's one read; where the road holds no such bytes of
  // that kind, the copy is read whole and shown as its bytes are
  const throughFiles = (file: AttachedFileRecord, host: AttachedFileHost) => {
    setShown({ as: 'files' });
    loads.press(host, file);
    const check = () => {
      const now = loads.loadOf(file);
      if (now.state !== 'failed' && now.state !== 'ready') return;
      watching.current?.();
      watching.current = null;
      if (now.state === 'failed' && now.why === 'gone') {
        setShown(loading);
        read(false);
      }
    };
    watching.current = loads.subscribe(check);
    check();
  };

  const onOpenChange = (next: boolean) => {
    letGo();
    if (!next) {
      // the bytes let go; the dialog it stood in stays until the next press, so the trigger that dialog closed into is the
      // one the keyboard returns to (a dialog moved by the bytes closes into its own trigger)
      setOpen(false);
      setShown(loading);
      return;
    }
    setLook(record);
    if (record !== null && fileHost !== null) {
      setOpen(true);
      return throughFiles(record, fileHost);
    }
    const quiet = record === null && link.kind === 'application/octet-stream' && save !== undefined && copyHost !== null;
    setShown(loading);
    if (!quiet) setOpen(true);
    read(quiet);
  };

  if (look !== null) {
    const file = look;
    const holds: FullSizeHolds =
      shown.as === 'media'
        ? { state: 'ready', url: shown.url }
        : shown.as === 'files'
          ? fileLoad.state === 'ready'
            ? { state: 'ready', url: fileLoad.url }
            : fileLoad.state === 'failed' && fileLoad.why === 'failed'
              ? { state: 'sentence', sentence: W.files.cannotShow }
              : { state: 'loading' }
          : shown.state === 'gone'
            ? { state: 'sentence', sentence: W.copies.gone }
            : shown.state === 'unshown'
              ? { state: 'sentence', sentence: W.copies.unshown }
              : shown.state === 'failed'
                ? { state: 'sentence', sentence: W.files.cannotShow }
                : { state: 'loading' };
    return (
      <FullSizeDialog file={file} words={W.files} caption={W.copies.copied(made)} trigger={trigger} open={open} onOpenChange={onOpenChange}>
        <FullSizeHeld key={holds.state === 'ready' ? holds.url : holds.state} file={file} holds={holds} words={W.files} onBroken={() => record !== null && loads.broke(record)} />
      </FullSizeDialog>
    );
  }

  const reading = shown.as === 'reader' ? shown : { state: 'loading' as const, bytes: link.bytes, text: undefined, data: undefined };
  const data = reading.data;
  return (
    <CopyReader
      name={name}
      about={`${W.files.size(reading.bytes)} · ${W.copies.copied(made)}`}
      state={reading.state}
      words={READER_WORDS}
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      onSave={save === undefined || data === undefined ? undefined : () => save(name, data)}
    >
      <CopyText path={link.path} text={reading.text ?? ''} openLink={openLink} />
    </CopyReader>
  );
}
