// A file a message links, opened where the message is read (docs/doperpowers/specs/2026-12-25-page-files-design.md): a
// picture or a video at full size, text of at most COPY_SHOWN_MAX in the reader a linked copy on the Task Board has (a
// Markdown file drawn, any other at the line the link names), and for any other kind the same reader's Download. Nothing is
// asked for before the press, and each press asks anew. The surface says how a file is had (`MessageFiles`); where it says
// nothing, the message draws the link as its plain name.
import { createContext, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { formatDayTime } from '@shared/app/date-format';
import { isAttachedKind } from '@shared/attached-files/linked';
import type { MessageFile } from '@shared/messages/model';
import { CopyReader, FullSizeDialog, FullSizeHeld, type CopyReaderState } from '../attached-files';
import { COPY_SHOWN_MAX, CopyText } from '../task-board/LinkedCopy';
import { MESSAGE_FILE as W } from './copy';

/** Asks the surface for the file at `path`, which the message standing here links. */
export const MessageFiles = createContext<((path: string) => Promise<MessageFile>) | null>(null);

export interface MessageFileLinkProps {
  path: string; // as a press on the link reads it: decoded, its line taken off
  line?: number;
  children?: ReactNode;
}

type Shown = { state: CopyReaderState; why?: 'gone' | 'folder'; file: Extract<MessageFile, { ok: true }> | null; text: string };

/** How a link to a file reads in a message, wherever a press opens it. */
export const FILE_LINK = 'cursor-pointer rounded-sm text-accent underline underline-offset-2 outline-accent focus-visible:outline-2 aria-busy:cursor-progress';

async function had(answer: MessageFile): Promise<Shown> {
  if (!answer.ok) return { state: answer.why === 'failed' ? 'failed' : 'gone', ...(answer.why !== 'failed' && { why: answer.why }), file: null, text: '' };
  if (answer.kind !== 'text/plain') return { state: 'unshown', file: answer, text: '' };
  if (answer.bytes > COPY_SHOWN_MAX) return { state: 'too-long', file: answer, text: '' };
  const response = await fetch(answer.url, { credentials: 'omit', cache: 'no-store' });
  return response.ok ? { state: 'text', file: answer, text: await response.text() } : { state: 'failed', file: null, text: '' };
}

function save({ url, name }: { url: string; name: string }): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
}

/** A path within the session's own folder says no place to a surface that holds no session: it stays a plain name. */
export const MessageFileLink = (props: MessageFileLinkProps) => (/^~?\//.test(props.path) ? <OpenedFile {...props} /> : <span data-message-file-link="">{props.children}</span>);

function OpenedFile({ path, line, children }: MessageFileLinkProps) {
  const open = useContext(MessageFiles);
  const [shown, setShown] = useState<Shown | null>(null); // kept once closed, so the dialog closes into the link it opened from
  const [standing, setStanding] = useState(false);
  const [asking, setAsking] = useState(false);
  const latest = useRef(0);
  useEffect(() => () => void (latest.current += 1), []);

  const press = () => {
    if (open === null) return;
    const asked = (latest.current += 1);
    setAsking(true);
    open(path)
      .then(had)
      .catch((): Shown => ({ state: 'failed', file: null, text: '' }))
      .then((next) => {
        if (asked !== latest.current) return;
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
    if (!next) setStanding(false);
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
      words={shown.why === 'folder' ? { ...W, gone: W.folder } : W}
      onSave={file === null ? undefined : () => save(file)}
      trigger={trigger}
      open={standing}
      onOpenChange={onOpenChange}
    >
      <CopyText path={path} text={text} line={line} openLink={(url) => void window.open(url, '_blank', 'noopener,noreferrer')} />
    </CopyReader>
  );
}
