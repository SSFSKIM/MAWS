// A task's body as Markdown (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P14; D8): the transcript's
// Markdown, static, which draws no raw HTML and no remote image, under the sheet's link policy with no references
// (`sheetLinkAction(url, [])`): an `http` or `https` link is an anchor followed through the surface's host, with its
// host drawn beside it in plain sight, the parser's ASCII form (`linkHost`: a look-alike name in its punycode, a
// `user@` prefix never taken for the host); a web link the parser refuses is its text; every other link is
// `<a aria-disabled data-link-refused>` with no destination a middle click, a menu or a drag could follow. The actions
// provider names every action the transcript's own parts could reach, so none falls through to the app's.
//
// The Task Board's B7 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §35, Y8, Y29): where the task has
// files, the body is read once by the board's own stage of the pass (./body-ink.ts), an image that names a file is drawn
// in its place through the surface's host (K29, K31, K34), and the reading is handed up (`onRead`) for the card's row of
// the files it does not place. Every other image is drawn as the transcript draws it. Where the task has none, the body is
// the transcript's Markdown as it was.
import { createContext, useContext, useLayoutEffect, useMemo, type ComponentProps, type ReactNode } from 'react';
import type { ExtraProps } from 'streamdown';
import type { AttachedFileHost } from '@shared/attached-files/host';
import type { BodyReading } from '@shared/task-board/body';
import { linkHost } from '@shared/task-board/link';
import type { BoardFile } from '@shared/task-board/model';
import { AttachedFile } from '../attached-files';
import { sheetLinkAction } from '../sheet';
import { OwnTranscriptActionsProvider } from '../transcript/view/context';
import { TranscriptImage } from '../transcript/view/markdown/Image';
import { Markdown } from '../transcript/view/markdown/Markdown';
import { ATTACHED_NAME_PROP, bodyInkFor } from './body-ink';
import { BOARD_WORDS as W } from './copy';
import type { TaskBoardHost } from './host';

const HostContext = createContext<Pick<TaskBoardHost, 'openLink'> | null>(null);
const FilesContext = createContext<{ files: ReadonlyMap<string, BoardFile>; host: AttachedFileHost | null } | null>(null);

// Every image of the body: a file the reading placed (its name, distinct among the task's files, in
// `data-attached-name`, set by ./body-ink.ts after the gates), drawn through the host; any other as the transcript draws it
function TaskImage(props: ComponentProps<'img'> & ExtraProps & { [ATTACHED_NAME_PROP]?: unknown }) {
  const placed = useContext(FilesContext);
  const name = props[ATTACHED_NAME_PROP];
  if (typeof name !== 'string') return <TranscriptImage {...props} />;
  const file = placed?.files.get(name);
  if (placed === null || file === undefined) return null;
  return <AttachedFile file={file} host={placed.host} as="placed" alt={props.alt} words={W.files} />;
}

/** The surface's host as the file component takes it, or null where it reads no file (K34). */
export const fileHostOf = (host: Partial<AttachedFileHost>): AttachedFileHost | null => (host.file === undefined ? null : (host as AttachedFileHost));

function TaskLink({ href, children }: ComponentProps<'a'>): ReactNode {
  const host = useContext(HostContext);
  const action = href ? sheetLinkAction(href, []) : null;
  const shown = action?.kind === 'open' ? linkHost(action.url) : null;
  if (action?.kind === 'open' && shown !== null) {
    return (
      <>
        <a
          href={action.url}
          onClick={(event) => {
            event.preventDefault();
            host?.openLink(action.url);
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

/** The most frames a body draws; a further block is drawn as its source (Y31, K37). */
export const FRAMES_MAX = 12;

export interface TaskMarkdownProps {
  markdown: string;
  host: Pick<TaskBoardHost, 'openLink' | 'file' | 'frame' | 'open'>;
  files?: readonly BoardFile[]; // the task's files, where the read it is drawn from allows them (Y23); none otherwise
  onRead?(reading: BodyReading): void; // the reading of the body, once the pass has read it, where there are files
}

const NO_FILES: readonly BoardFile[] = [];

export function TaskMarkdown({ markdown, host, files = NO_FILES, onRead }: TaskMarkdownProps) {
  const ink = useMemo(() => (files.length > 0 ? bodyInkFor(files) : null), [files]);
  const placed = useMemo(() => ({ files: new Map(files.map((file) => [file.name, file])), host: fileHostOf(host) }), [files, host]);
  useLayoutEffect(() => {
    const reading = ink?.readingOf(markdown);
    if (reading !== undefined) onRead?.(reading);
  }, [ink, markdown, onRead]);
  return (
    <div className="min-w-0" data-task-markdown="">
      <HostContext.Provider value={host}>
        <FilesContext.Provider value={placed}>
          <OwnTranscriptActionsProvider>
            {/* keyed by the pair: Streamdown's own memo compares the text and not the plugins, so a new list of files
                under the same body would otherwise keep the last pass and hand no reading up */}
            <Markdown key={ink?.name ?? ''} markdown={markdown} live={false} link={TaskLink} image={ink === null ? undefined : TaskImage} decorate={ink?.decorate} />
          </OwnTranscriptActionsProvider>
        </FilesContext.Provider>
      </HostContext.Provider>
    </div>
  );
}
