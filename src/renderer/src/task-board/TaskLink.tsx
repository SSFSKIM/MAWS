// A link in a task's words, the body's and an agent's comment's alike (the Task Board's B2, docs/doperpowers/plans/
// 2026-11-28-task-board-b2-local-page.md P14, D8; B7c, MAWS issue 1055). The words are drawn inside `TaskLinks`, which names
// the surface's host and the files those words may name, and is the transcript's actions for everything inside it: none
// of the app's, but `openFile` where the host opens a path, so nothing else the transcript could reach leaks onto a card.
// - A path link (`maws-path:`, made of a scheme-less destination or, in the window, an inline `file:` link with an empty
//   host: the transcript's URL stage) whose path is the name of one of the files, whole and percent-decoded, or after
//   `./`, opens that file as its tile does, through the file host (../attached-files/AttachedFileLink.tsx).
// - Any other path link, where the host opens paths (`openPath`, the app), is the transcript's own path link, which reads
//   its line (`#L42`, `:42`) and opens it as a transcript's does, for the engine session that wrote the words
//   (`session`: the body's asker, a comment's author); elsewhere it is refused, its title saying it opens in the app.
// - An image the words do not place reaches here as the transcript's image chip (`maws-image:`, its source): one whose
//   source has no scheme is a path, which names one of the files, opens through `openPath`, or is refused, as a path
//   link is. The transcript's own chip opens nothing today, so the card draws this one itself, as little as it can, for
//   the shared chip to take its place once it opens a path. A source with a scheme stays refused.
// - Any other link is the question sheet's policy with no references (`sheetLinkAction(url, [])`): an `http` or `https`
//   link is an anchor followed through the host, with its host drawn beside it in plain sight, the parser's ASCII form
//   (`linkHost`: a look-alike name in its punycode, a `user@` prefix never taken for the host); a web link the parser
//   refuses is its text; every other link is `<a aria-disabled data-link-refused>` with no destination a middle click, a
//   menu or a drag could follow.
import { createContext, useContext, useMemo, type ComponentProps, type ReactNode } from 'react';
import type { ExtraProps } from 'streamdown';
import type { AttachedFileHost } from '@shared/attached-files/host';
import { linkHost } from '@shared/task-board/link';
import type { BoardFile } from '@shared/task-board/model';
import { AttachedFileLink } from '../attached-files';
import { sheetLinkAction } from '../sheet';
import { OwnTranscriptActionsProvider } from '../transcript/view/context';
import { TranscriptLink } from '../transcript/view/markdown/Link';
import { BOARD_WORDS as W } from './copy';
import type { TaskBoardHost } from './host';

interface LinkScope {
  host: Pick<TaskBoardHost, 'openLink' | 'openPath'>;
  session: string; // the engine session that wrote the words, as the task records it
  files: readonly BoardFile[];
  fileHost: AttachedFileHost | null;
}

const LinkContext = createContext<LinkScope | null>(null);
const NO_FILES: readonly BoardFile[] = [];
const PATH = 'maws-path:';
const IMAGE = 'maws-image:';
const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

export interface TaskLinksProps extends LinkScope {
  children: ReactNode;
}

/** The scope of a task's words' links: the surface's host, the session that wrote the words, and the files a link may name (the words' own). */
export function TaskLinks({ host, session, files, fileHost, children }: TaskLinksProps) {
  const { openLink, openPath } = host;
  const scope = useMemo(() => ({ host: { openLink, openPath }, session, files, fileHost }), [openLink, openPath, session, files, fileHost]);
  const actions = useMemo(() => (openPath === undefined ? undefined : { openFile: (path: string, line?: number) => openPath(path, line, session) }), [openPath, session]);
  return (
    <LinkContext.Provider value={scope}>
      <OwnTranscriptActionsProvider actions={actions}>{children}</OwnTranscriptActionsProvider>
    </LinkContext.Provider>
  );
}

/** The file a path link's path names: one of `files` whose name is the path, percent-decoded, whole or after `./`. */
export function fileOfLink(path: string, files: readonly BoardFile[]): BoardFile | null {
  if (files.length === 0) return null;
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // a malformed escape: the path as written
  }
  const name = decoded.startsWith('./') ? decoded.slice(2) : decoded;
  return files.find((file) => file.name === name) ?? null;
}

// A path refused where the surface opens none, its title saying where it opens
function OpensInApp({ children }: { children?: ReactNode }) {
  return (
    <a aria-disabled="true" data-link-refused="" title={W.opensInApp}>
      {children}
    </a>
  );
}

// An image's source as a path, percent-decoded as the transcript's chip reads its path
function pathOfSource(source: string): string {
  try {
    return decodeURI(source);
  } catch {
    return source; // an undecodable source is used as written
  }
}

/** Every link of a task's words, drawn inside `TaskLinks`. */
export function TaskLink({ href, children }: ComponentProps<'a'> & ExtraProps): ReactNode {
  const scope = useContext(LinkContext);
  const files = scope?.files ?? NO_FILES;
  const fileLink = (file: BoardFile) => (
    <AttachedFileLink file={file} host={scope?.fileHost ?? null} words={W.files}>
      {children}
    </AttachedFileLink>
  );
  if (href?.startsWith(PATH)) {
    const file = fileOfLink(href.slice(PATH.length), files);
    if (file !== null) return fileLink(file);
    if (scope?.host.openPath !== undefined) return <TranscriptLink href={href}>{children}</TranscriptLink>;
    return <OpensInApp>{children}</OpensInApp>;
  }
  if (href?.startsWith(IMAGE) && !SCHEME.test(href.slice(IMAGE.length))) {
    const source = href.slice(IMAGE.length);
    const file = fileOfLink(source, files);
    if (file !== null) return fileLink(file);
    const openPath = scope?.host.openPath;
    if (scope === null || openPath === undefined) return <OpensInApp>{children}</OpensInApp>;
    const path = pathOfSource(source);
    return (
      <button type="button" className="transcript-chip" data-chip="image" data-path={path} title={path} onClick={() => openPath(path, undefined, scope.session)}>
        {children}
        <span className="transcript-chip-detail"> · {path}</span>
      </button>
    );
  }
  const action = href ? sheetLinkAction(href, []) : null;
  const shown = action?.kind === 'open' ? linkHost(action.url) : null;
  if (action?.kind === 'open' && shown !== null) {
    return (
      <>
        <a
          href={action.url}
          onClick={(event) => {
            event.preventDefault();
            scope?.host.openLink(action.url);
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
  if (action?.kind === 'open') return <>{children}</>; // a web link the parser refuses: its text
  return (
    <a aria-disabled="true" data-link-refused="">
      {children}
    </a>
  );
}
