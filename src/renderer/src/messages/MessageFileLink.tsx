// A file a message links, opened where the message is read (docs/doperpowers/specs/2026-12-25-page-files-design.md): a
// picture or a video at full size, text of at most COPY_SHOWN_MAX in the reader a linked copy on the Task Board has (a
// Markdown file drawn, any other at the line the link names), and for any other kind the same reader's Download. Nothing is
// asked for before the press, and each press asks anew. The surface says how a file is had (`MessageFiles`); where it says
// nothing, the message draws the link as its plain name.
//
// A surface that waits on another Mac for the file (the hosted page) gives `waiting`: the reader then stands from the
// press on, saying what is waited for, and closing it lets the asking go.
import { createContext, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { formatDayTime } from '@shared/app/date-format';
import { isAttachedKind } from '@shared/attached-files/linked';
import type { MessageFile } from '@shared/messages/model';
import { CopyReader, FullSizeDialog, FullSizeHeld, type CopyReaderState } from '../attached-files';
import { COPY_SHOWN_MAX, CopyText } from '../task-board/LinkedCopy';
import { MESSAGE_FILE as W } from './copy';

/** A file the surface had. `url`: a picture's or a video's bytes. `text` and `save`: a surface's own way to the rest, where its address is not to be fetched or opened. */
type HadFile = Omit<Extract<MessageFile, { ok: true }>, 'url'> & { url: string; text?(): Promise<string>; save?(): Promise<void> };
/** `said`: the surface's own words for why there is none. */
export type OpenedFile = HadFile | (Extract<MessageFile, { ok: false }> & { said?: string });
/** Asks the surface for the file at `path`, which the message standing here links; `signal` ends once nobody waits for it. */
export interface MessageFileOpener { open(path: string, signal: AbortSignal): Promise<OpenedFile>; waiting?: string }
export const MessageFiles = createContext<MessageFileOpener | null>(null);

export interface MessageFileLinkProps {
  path: string; // as a press on the link reads it: decoded, its line taken off
  line?: number;
  children?: ReactNode;
}

type Shown = { state: CopyReaderState; said?: string; file: HadFile | null; text: string };
const FAILED: Shown = { state: 'failed', file: null, text: '' };

/** How a link to a file reads in a message, wherever a press opens it. */
export const FILE_LINK = 'cursor-pointer rounded-sm text-accent underline underline-offset-2 outline-accent focus-visible:outline-2 aria-busy:cursor-progress';

async function had(answer: OpenedFile): Promise<Shown> {
  if (!answer.ok) return { state: answer.why === 'failed' ? 'failed' : 'gone', said: answer.said ?? (answer.why === 'folder' ? W.folder : undefined), file: null, text: '' };
  if (answer.kind !== 'text/plain') return { state: 'unshown', file: answer, text: '' };
  if (answer.bytes > COPY_SHOWN_MAX) return { state: 'too-long', file: answer, text: '' };
  if (answer.text !== undefined) return { state: 'text', file: answer, text: await answer.text() };
  const response = await fetch(answer.url, { credentials: 'omit', cache: 'no-store' });
  return response.ok ? { state: 'text', file: answer, text: await response.text() } : FAILED;
}

async function save({ url, name, save: own }: HadFile): Promise<void> {
  if (own !== undefined) return own();
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
}

/** A path within the session's own folder says no place to a surface that holds no session: it stays a plain name. */
export const MessageFileLink = (props: MessageFileLinkProps) => (/^~?\//.test(props.path) ? <FileOpening {...props} /> : <span data-message-file-link="">{props.children}</span>);

function FileOpening({ path, line, children }: MessageFileLinkProps) {
  const files = useContext(MessageFiles);
  const [shown, setShown] = useState<Shown | null>(null); // kept once closed, so the dialog closes into the link it opened from
  const [standing, setStanding] = useState(false);
  const [asking, setAsking] = useState(false);
  const out = useRef<AbortController | null>(null); // the asking still out
  useEffect(() => () => out.current?.abort(), []);

  const press = () => {
    if (files === null) return;
    out.current?.abort();
    const asked = (out.current = new AbortController());
    setAsking(true);
    if (files.waiting !== undefined) {
      setShown({ state: 'loading', file: null, text: '' });
      setStanding(true);
    }
    files
      .open(path, asked.signal)
      .then(had)
      .catch(() => FAILED)
      .then((next) => {
        if (asked.signal.aborted) return;
        out.current = null;
        setAsking(false);
        setShown(next);
        setStanding(true);
      });
  };
  // a picture may stand inside another link, which its own press must not follow; the dialog opens once the file is had
  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (!event.currentTarget.contains(event.target as Node)) return; // from the dialog of such a picture, whose events React hands on here
    event.preventDefault();
    event.stopPropagation();
    press();
  };
  const onOpenChange = (next: boolean) => {
    if (next) return;
    setStanding(false);
    out.current?.abort();
    out.current = null;
    setAsking(false);
  };
  const trigger = (
    <button type="button" data-message-file={path} title={W.open(path)} aria-busy={asking || undefined} onClick={onClick} className={FILE_LINK}>
      {children}
    </button>
  );
  if (shown === null) return trigger;

  const { file, text } = shown;
  const changed = file === null ? '' : W.changed(formatDayTime(Date.parse(file.changedAt)));
  if (file !== null && isAttachedKind(file.kind)) {
    const drawn = { id: path, name: file.name, kind: file.kind, bytes: file.bytes };
    return (
      <FullSizeDialog file={drawn} words={W} caption={changed} trigger={trigger} open={standing} onOpenChange={onOpenChange}>
        <FullSizeHeld key={file.url} file={drawn} holds={{ state: 'ready', url: file.url }} words={W} />
      </FullSizeDialog>
    );
  }
  return (
    <CopyReader
      name={file?.name ?? (path.split('/').at(-1) || path)}
      about={file === null ? path : `${W.size(file.bytes)} · ${changed}`}
      state={shown.state}
      words={{ ...W, loading: files?.waiting ?? W.loading, ...(shown.said !== undefined && { gone: shown.said, failed: shown.said }) }}
      onSave={file === null ? undefined : () => void save(file).catch(() => setShown(FAILED))}
      trigger={trigger}
      open={standing}
      onOpenChange={onOpenChange}
    >
      <CopyText path={path} text={text} line={line} openLink={(url) => void window.open(url, '_blank', 'noopener,noreferrer')} />
    </CopyReader>
  );
}
