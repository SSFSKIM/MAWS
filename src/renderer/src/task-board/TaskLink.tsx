// A link in a task's words, the body's and an agent's comment's alike (the Task Board's B2, docs/doperpowers/plans/
// 2026-11-28-task-board-b2-local-page.md P14, D8; B7c, MAWS issue 1055). The words are drawn inside `TaskLinks`, which names
// the surface's host and the files those words may name, and is the transcript's actions for everything inside it: none
// of the app's, but `openFile` where the host opens a path, so nothing else the transcript could reach leaks onto a card.
// - A path link (`maws-path:`, made of a scheme-less destination or, in the window, an inline `file:` link with an empty
//   host: the transcript's URL stage) whose path is the name of one of the files, whole and percent-decoded, or after
//   `./`, opens that file as its tile does, through the file host (../attached-files/AttachedFileLink.tsx).
// - Any other path link, where the host opens paths (`openPath`, the app), is the transcript's own path link, which reads
//   its line (`#L42`, `:42`) and opens it as a transcript's does, a Command-click in the main area, for the engine session
//   that wrote the words (`session`: the body's asker, a comment's author); elsewhere it is refused, its title saying it
//   opens in the app. A relative path whose writer's session the host does not hold (`writerHere`) is refused too, its
//   title saying so: it resolves against that session's folder alone, never another's.
// - An image the words do not place reaches here as the transcript's image chip (`maws-image:`, its source): one whose
//   source has no scheme is a path, which names one of the files, is the transcript's own image chip (opening through
//   the same `openFile` as a path link), or is refused, as a path link is. A source with a scheme stays refused.
// - Any other link is the question sheet's policy with no references (`sheetLinkAction(url, [])`): an `http` or `https`
//   link is an anchor followed through the host, with its host drawn beside it in plain sight, the parser's ASCII form
//   (`linkHost`: a look-alike name in its punycode, a `user@` prefix never taken for the host); a web link the parser
//   refuses is its text; every other link is `<a aria-disabled data-link-refused>` with no destination a middle click, a
//   menu or a drag could follow.
// The Task Board's B9 (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §52, N21, N22, K60, K61, K67):
// the scope also names the words' linked copies, where the card's read allows them, and the surface's way to read one.
// A path link, or an image's chip, that names no attached file and whose path (as the click reads it: `linkedPath`) is a
// record's, exactly (`linkOf`), has a copy. Where the host opens the path (the app; a relative path only where its
// writer's session is here), the link is the transcript's own path link, opening the file itself as today, with K61's
// control directly after it, opening the copy (./LinkedCopy.tsx); anywhere else the link's own press opens the copy, its
// title saying when it was made (K60). A path link with no copy is as above (K67).
import { createContext, useContext, useMemo, type ComponentProps, type ReactNode } from 'react';
import type { ExtraProps } from 'streamdown';
import type { AttachedFileHost, LinkedCopyHost } from '@shared/attached-files/host';
import { linkedPath, linkHost, linkOf } from '@shared/task-board/link';
import type { BoardFile, BoardLink } from '@shared/task-board/model';
import { AttachedFileLink } from '../attached-files';
import { sheetLinkAction } from '../sheet';
import { OwnTranscriptActionsProvider } from '../transcript/view/context';
import { TranscriptLink } from '../transcript/view/markdown/Link';
import { BOARD_WORDS as W } from './copy';
import type { TaskBoardHost } from './host';
import { LinkedCopy } from './LinkedCopy';

interface LinkScope {
  host: Pick<TaskBoardHost, 'openLink' | 'openPath' | 'pathClosed' | 'writerHere'>;
  session: string; // the engine session that wrote the words, as the task records it
  files: readonly BoardFile[];
  fileHost: AttachedFileHost | null;
  links?: readonly BoardLink[]; // B9: the words' linked copies, where the card's read allows them (N17); none otherwise
  copyHost?: LinkedCopyHost | null; // B9: the surface's way to read a linked copy of text or another kind, or null
}

const LinkContext = createContext<(LinkScope & { here: boolean }) | null>(null);
const NO_FILES: readonly BoardFile[] = [];
const NO_LINKS: readonly BoardLink[] = [];
const PATH = 'maws-path:';
const IMAGE = 'maws-image:';
const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

export interface TaskLinksProps extends LinkScope {
  children: ReactNode;
}

/** The scope of a task's words' links: the surface's host, the session that wrote the words, and the files and linked copies a link may name (the words' own). */
export function TaskLinks({ host, session, files, fileHost, links = NO_LINKS, copyHost = null, children }: TaskLinksProps) {
  const { openLink, openPath, pathClosed, writerHere } = host;
  const here = writerHere?.(session) ?? true;
  const scope = useMemo(() => ({ host: { openLink, openPath, pathClosed }, session, files, fileHost, links, copyHost, here }), [openLink, openPath, pathClosed, session, files, fileHost, links, copyHost, here]);
  const actions = useMemo(
    () => (openPath === undefined ? undefined : { openFile: (path: string, line?: number, _session?: unknown, options?: { main?: boolean }) => openPath(path, line, session, options) }),
    [openPath, session],
  );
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

// A path refused, its title saying why: where the surface opens none, where it opens; where a relative path's session
// is not on this machine, that
function Refused({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <a aria-disabled="true" data-link-refused="" title={title}>
      {children}
    </a>
  );
}

// Whether a path stands alone: absolute, or the machine's home (`~`, `~/…`, which the open expands under it); a relative
// one resolves against its writer's session's folder
const absolute = (path: string) => path.startsWith('/') || path === '~' || path.startsWith('~/');

/** Every link of a task's words, drawn inside `TaskLinks`. */
export function TaskLink({ href, children }: ComponentProps<'a'> & ExtraProps): ReactNode {
  const scope = useContext(LinkContext);
  const files = scope?.files ?? NO_FILES;
  const fileLink = (file: BoardFile) => (
    <AttachedFileLink file={file} host={scope?.fileHost ?? null} words={W.files}>
      {children}
    </AttachedFileLink>
  );
  // a path link, or an image whose source is a path: the transcript's chip of either, as above
  const path = href?.startsWith(PATH) ? href.slice(PATH.length) : href?.startsWith(IMAGE) && !SCHEME.test(href.slice(IMAGE.length)) ? href.slice(IMAGE.length) : null;
  if (href !== undefined && path !== null) {
    const file = fileOfLink(path, files);
    if (file !== null) return fileLink(file);
    const opens = scope?.host.openPath !== undefined && (scope.here || absolute(path));
    const copy = scope === null ? null : linkOf(linkedPath(path), scope.links ?? NO_LINKS);
    if (scope !== null && copy !== null) {
      const linked = (as: 'link' | 'control') => (
        <LinkedCopy link={copy} copyHost={scope.copyHost ?? null} fileHost={scope.fileHost} openLink={scope.host.openLink} as={as}>
          {children}
        </LinkedCopy>
      );
      if (!opens) return linked('link');
      return (
        <>
          <TranscriptLink href={href}>{children}</TranscriptLink>
          {linked('control')}
        </>
      );
    }
    if (scope?.host.openPath === undefined) return <Refused title={scope?.host.pathClosed ?? W.opensInApp}>{children}</Refused>;
    if (!opens) return <Refused title={W.sessionNotHere}>{children}</Refused>;
    return <TranscriptLink href={href}>{children}</TranscriptLink>;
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
