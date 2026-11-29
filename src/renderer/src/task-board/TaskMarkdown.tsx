// A task's body as Markdown (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P14; D8): the transcript's
// Markdown, static, which draws no raw HTML and no remote image, under the sheet's link policy with no references
// (`sheetLinkAction(url, [])`): an `http` or `https` link is an anchor followed through the surface's host, with its
// host drawn beside it in plain sight, the parser's ASCII form (`linkHost`: a look-alike name in its punycode, a
// `user@` prefix never taken for the host); a web link the parser refuses is its text; every other link is
// `<a aria-disabled data-link-refused>` with no destination a middle click, a menu or a drag could follow. The actions
// provider names every action the transcript's own parts could reach, so none falls through to the app's.
import { createContext, useContext, type ComponentProps, type ReactNode } from 'react';
import { linkHost } from '@shared/task-board/link';
import { sheetLinkAction } from '../sheet';
import { NO_ACTIONS, TranscriptActionsProvider, type TranscriptActions } from '../transcript/view/context';
import { Markdown } from '../transcript/view/markdown/Markdown';
import type { TaskBoardHost } from './host';

const HostContext = createContext<Pick<TaskBoardHost, 'openLink'> | null>(null);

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

// Every action a part of the transcript's Markdown could reach, none of the app's: links are the board's own above
const NO_APP_ACTIONS: TranscriptActions = {
  ...NO_ACTIONS,
  openArtifactTab: undefined,
  showOpenArtifactTab: undefined,
  openCommit: undefined,
  undeleteArtifact: undefined,
  userRowMark: undefined,
  droppedRowMark: undefined,
  outputAction: undefined,
  renderBlockedCall: undefined,
  forkFrom: undefined,
};

export interface TaskMarkdownProps {
  markdown: string;
  host: Pick<TaskBoardHost, 'openLink'>;
}

export function TaskMarkdown({ markdown, host }: TaskMarkdownProps) {
  return (
    <div className="min-w-0" data-task-markdown="">
      <HostContext.Provider value={host}>
        <TranscriptActionsProvider actions={NO_APP_ACTIONS}>
          <Markdown markdown={markdown} live={false} link={TaskLink} />
        </TranscriptActionsProvider>
      </HostContext.Provider>
    </div>
  );
}
