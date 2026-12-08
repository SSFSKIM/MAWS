// Agent-written Markdown on a card: a question's context and an option's preview (the C3 plan's §G, "Markdown"). It is
// the transcript's Markdown, static, which draws no raw HTML and no remote image, under a link policy narrower than the
// transcript's (the composite's §8.2, third rule): a web link goes to the host, a path link naming one of the question's
// own references opens that reference in the card, and every other link does nothing. The policy is `sheetLinkAction`,
// which C4's page may also read; the sheet draws its links itself through the Markdown's `link` seam, by that policy
// alone, so a refused link carries no destination that a middle click, a context menu or a drag could follow, and a path
// is decoded once, by the same code for the policy and for the drawn link. The actions provider names every action the
// transcript's own parts can reach, so none falls through to the app's.
//
// MAWS issue 1073 (as a task card's links since B7c, ../task-board/TaskLink.tsx): a path link naming no reference, and an image
// whose source is such a path, where the host opens paths (`openPath`, the app), is the transcript's own path link or
// image chip, which reads its line (`#L42`, `:42`) and opens the file as it is now through the actions provider's
// `openFile`, for the session the sheet is of and, for a subagent's question, naming the subagent (`agent`), so the open
// meets the same gates as that link in the transcript; elsewhere it is refused, its title saying it opens in the app. A
// relative path where the window does not hold that session (`sessionHeld`) is refused too, its title saying so: it
// resolves against that session's folder alone. A link naming a reference opens the captured copy in the card, as before.
//
// The hosted store's H7 (S19; docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md): whether a closed `mermaid`
// fence is drawn as a diagram is the host's (`markdown.diagrams`), handed to the Markdown; a host that says none draws
// one as before. The Markdown reads only what both a door's host and a store's host give.
import { createContext, useContext, useMemo, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react';
import type { SheetReference } from '@shared/sheet/model';
import { Markdown } from '../transcript/view/markdown/Markdown';
import { pathOf as transcriptPathOf, TranscriptLink } from '../transcript/view/markdown/Link';
import { OwnTranscriptActionsProvider, type TranscriptActions } from '../transcript/view/context';
import { SHEET_WORDS as W } from './copy';
import type { SheetHost } from './host';
import { Tip } from '../ui/tip';

export type SheetLinkAction = { kind: 'open'; url: string } | { kind: 'reference'; reference: SheetReference } | null;

const WEB = /^https?:/i;
const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const PATH = 'maws-path:';
const IMAGE = 'maws-image:';
// Whether a path stands alone, as B7c's task links read one: absolute, or the machine's home (`~`, `~/…`, which the open
// expands under it); a relative one resolves against the session's folder. Not @shared/files/named's own rule, which
// would load the daemon's reader into the page and desk-web.
const standsAlone = (path: string) => path.startsWith('/') || path === '~' || path.startsWith('~/');

// The path a link stands for, as written: a path link's (`maws-path:<path>`, or a destination with no scheme), or an image
// chip's source that has none (`maws-image:<source>`); null for any other link
function pathOf(url: string): string | null {
  if (url.startsWith(PATH)) return url.slice(PATH.length);
  if (url.startsWith(IMAGE)) return SCHEME.test(url.slice(IMAGE.length)) ? null : url.slice(IMAGE.length);
  return SCHEME.test(url) ? null : url;
}

/** The file a path link names: its path (`pathOf`) as the transcript's link reads it, decoded once, its line (a range, a column) aside. */
function linkedPath(url: string): string | null {
  const path = pathOf(url);
  return path === null || path === '' ? null : transcriptPathOf(path).path;
}

/**
 * What a link of a card's Markdown does: an `http` or `https` link opens through the host; a path (a path link's, or an
 * image's source) that is one of the question's references (its `path` or its `abs`) opens that reference; anything else
 * is refused (null), save the path the card's link opens where its host opens paths (MAWS issue 1073, `SheetLink`).
 */
export function sheetLinkAction(url: string, references: readonly SheetReference[]): SheetLinkAction {
  if (WEB.test(url)) return { kind: 'open', url };
  const file = linkedPath(url);
  const reference = file === null ? undefined : references.find((entry) => entry.path === file || entry.abs === file);
  return reference ? { kind: 'reference', reference } : null;
}

/** What the sheet's Markdown reads of a host, which a door's host and a store's host both give. */
type MarkdownHost = Pick<SheetHost, 'openLink' | 'openPath' | 'sessionHeld' | 'markdown'>;

interface LinkScope {
  references: readonly SheetReference[];
  host: MarkdownHost;
  onReference(reference: SheetReference): void;
}
const LinkScopeContext = createContext<LinkScope | null>(null);

// A link refused, with no destination; `title`, why, where a path link is refused (MAWS issue 1073)
function Refused({ title, children }: { title?: string; children?: ReactNode }) {
  return (
    <a aria-disabled="true" data-link-refused="" {...(title !== undefined && { title })}>
      {children}
    </a>
  );
}

function activateOnKey(event: KeyboardEvent<HTMLElement>, run: () => void): void {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  if (!event.repeat) run();
}

// The sheet's one link: drawn as the transcript draws a link (transcript.css), with a destination only where the policy
// allows one to be followed. A link's address and a reference's path are its tip, which the keyboard reaches (board ticket
// 815), as the transcript's links have theirs.
function SheetLink({ href, children }: ComponentProps<'a'>): ReactNode {
  const scope = useContext(LinkScopeContext);
  const action = href && scope ? sheetLinkAction(href, scope.references) : null;
  if (action?.kind === 'open') {
    return (
      <Tip content={action.url} description={action.url}>
        <a
          href={action.url}
          onClick={(event) => {
            event.preventDefault();
            scope?.host.openLink(action.url);
          }}
        >
          {children}
        </a>
      </Tip>
    );
  }
  if (action?.kind === 'reference') {
    const open = () => scope?.onReference(action.reference);
    // an image inside a link's text (`[![shot](ref.png)](b.md)`): its press is the image's alone, as the transcript's image chip's
    const own = href?.startsWith(IMAGE) === true;
    return (
      <Tip content={action.reference.path} description={action.reference.path}>
        <span
          role="button"
          tabIndex={0}
          className="transcript-inline-link"
          data-chip="path"
          onClick={(event) => {
            if (own) event.stopPropagation();
            open();
          }}
          onKeyDown={(event) => {
            if (own && (event.key === 'Enter' || event.key === ' ')) event.stopPropagation();
            activateOnKey(event, open);
          }}
        >
          {children}
        </span>
      </Tip>
    );
  }
  // MAWS issue 1073: a path naming no reference, a path link's or an image's, opened as the transcript's own where the host opens paths
  const path = href?.startsWith(PATH) || href?.startsWith(IMAGE) ? pathOf(href) : null;
  if (path !== null) {
    if (scope?.host.openPath === undefined) return <Refused title={W.opensInApp}>{children}</Refused>;
    if (scope.host.sessionHeld === false && !standsAlone(path)) return <Refused title={W.sessionNotHere}>{children}</Refused>;
    return <TranscriptLink href={href}>{children}</TranscriptLink>;
  }
  return <Refused>{children}</Refused>;
}

export interface SheetMarkdownProps {
  markdown: string;
  references: readonly SheetReference[];
  host: MarkdownHost;
  onReference(reference: SheetReference): void;
  agent?: string; // MAWS issue 1073: the subagent that asked the question, whose text a path link stands in; absent: the session
  conversation?: string; // with `agent`: the engine session it asked in (the sheet's own), whose subagent's transcript names the link
}

export function SheetMarkdown({ markdown, references, host, onReference, agent, conversation }: SheetMarkdownProps) {
  const scope = useMemo((): LinkScope => ({ references, host, onReference }), [references, host, onReference]);
  const { openPath } = host;
  const actions = useMemo(
    (): Partial<TranscriptActions> | undefined =>
      openPath === undefined
        ? undefined
        : { openFile: (path, line, _session, options) => openPath(path, line, { main: options?.main === true, ...(agent !== undefined && { agent, ...(conversation !== undefined && { conversation }) }) }) },
    [openPath, agent, conversation],
  );
  return (
    <div className="min-w-0" data-sheet-markdown="">
      <LinkScopeContext.Provider value={scope}>
        <OwnTranscriptActionsProvider actions={actions}>
          <Markdown markdown={markdown} live={false} link={SheetLink} diagrams={host.markdown?.diagrams ?? true} />
        </OwnTranscriptActionsProvider>
      </LinkScopeContext.Provider>
    </div>
  );
}
