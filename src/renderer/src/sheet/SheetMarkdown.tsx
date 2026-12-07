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
// The question sheet's C9, Track V (its MAWS plan's E7, E8, §I5): a Markdown image (a `maws-image:` link) whose source
// `placedOf` names among the question's files is that file, drawn where it stands by B7's file part through the
// surface's file host: a picture in the text, a video as a tile that is read and plays at its press. Where the surface
// reads no file, a picture is the chip it was, which opens its reference's row, and a video its name and the sentence.
// An image inside a link's text is drawn just after the link, its alternative text (or its name) the link's words, so a
// press on it follows nothing. What a pass placed is reported (`onPlaced`) as the drawn files mount and unmount, so the
// card's list of references is drawn from what the context placed and not from a second reading of its text.
import { createContext, useContext, useLayoutEffect, useMemo, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react';
import type { Element as HastElement, ElementContent } from 'hast';
import type { ExtraProps } from 'streamdown';
import type { AttachedFileHost } from '@shared/attached-files/host';
import type { SheetFile, SheetReference } from '@shared/sheet/model';
import { nameOf, placedKindOf, placedOf } from '@shared/sheet/placed';
import { AttachedFile } from '../attached-files';
import { Markdown } from '../transcript/view/markdown/Markdown';
import { pathOf as transcriptPathOf, TranscriptLink } from '../transcript/view/markdown/Link';
import { OwnTranscriptActionsProvider, type TranscriptActions } from '../transcript/view/context';
import { SHEET_WORDS as W } from './copy';
import { attachedOf } from './files';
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

// The files a pass has drawn where they stand, each counted by the places that draw it; told to the one listening as they
// change, and whole when it starts to listen (after the pass's first drawing, whose places mount first)
class PlacedFiles {
  private readonly counts = new Map<SheetFile, number>();
  private listener: ((placed: ReadonlySet<SheetFile>) => void) | null = null;

  add(file: SheetFile): void {
    this.counts.set(file, (this.counts.get(file) ?? 0) + 1);
    this.tell();
  }

  remove(file: SheetFile): void {
    const left = (this.counts.get(file) ?? 1) - 1;
    if (left > 0) this.counts.set(file, left);
    else this.counts.delete(file);
    this.tell();
  }

  listen(listener: (placed: ReadonlySet<SheetFile>) => void): () => void {
    this.listener = listener;
    this.tell();
    return () => {
      if (this.listener === listener) this.listener = null;
    };
  }

  private tell(): void {
    this.listener?.(new Set(this.counts.keys()));
  }
}

interface LinkScope {
  references: readonly SheetReference[];
  files: readonly SheetFile[];
  fileHost: AttachedFileHost | null;
  placed: PlacedFiles;
  host: SheetHost;
  onReference(reference: SheetReference): void;
}
const LinkScopeContext = createContext<LinkScope | null>(null);
// Inside a link's text: a file placed there stands after the link, and here is its words alone
const InLinkContext = createContext(false);

// The file a Markdown image's source places, as this surface draws it: a picture where it reads files, a video always (E8)
function placedBy(href: string | undefined, scope: LinkScope | null): SheetFile | null {
  if (scope === null || href === undefined || !href.startsWith(IMAGE)) return null;
  const file = placedOf(href.slice(IMAGE.length), scope.files);
  return file !== null && (scope.fileHost !== null || file.kind === 'video') ? file : null;
}

const textOf = (node: ReactNode): string => (typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(textOf).join('') : '');
const hastTextOf = (node: ElementContent): string => (node.type === 'text' ? node.value : node.type === 'element' ? node.children.map(hastTextOf).join('') : '');

// The files placed by the images inside a link's text, in order, each with its alternative text
function placedInside(node: HastElement | undefined, scope: LinkScope | null): { file: SheetFile; alt: string }[] {
  if (node === undefined || scope === null) return [];
  const found: { file: SheetFile; alt: string }[] = [];
  const visit = (child: ElementContent) => {
    if (child.type !== 'element') return;
    const href = child.properties.href;
    const file = child.tagName === 'a' && typeof href === 'string' ? placedBy(href, scope) : null;
    if (file !== null) found.push({ file, alt: hastTextOf(child) });
    else child.children.forEach(visit);
  };
  node.children.forEach(visit);
  return found;
}

// A file drawn where the Markdown placed it, through B7's file part, and counted as placed while it stands
function Placed({ file, alt }: { file: SheetFile; alt: string }) {
  const scope = useContext(LinkScopeContext)!;
  const { placed } = scope;
  useLayoutEffect(() => {
    placed.add(file);
    return () => placed.remove(file);
  }, [placed, file]);
  const kind = placedKindOf(file)!;
  const record = useMemo(() => attachedOf(file, kind), [file, kind]);
  return <AttachedFile file={record} host={scope.fileHost} as="placed" alt={alt} words={W.files} />;
}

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

// The sheet's one link: a Markdown image that places a file is that file (C9); any other link is drawn by `LinkOf`, and
// the files placed inside its text stand just after it
function SheetLink({ href, children, node }: ComponentProps<'a'> & ExtraProps): ReactNode {
  const scope = useContext(LinkScopeContext);
  const inLink = useContext(InLinkContext);
  const file = placedBy(href, scope);
  if (file !== null) return inLink ? <>{textOf(children) || nameOf(file)}</> : <Placed file={file} alt={textOf(children)} />;
  const after = href?.startsWith(IMAGE) === true ? [] : placedInside(node, scope);
  const link = <LinkOf href={href}>{children}</LinkOf>;
  if (after.length === 0) return link;
  return (
    <>
      <InLinkContext.Provider value={true}>{link}</InLinkContext.Provider>
      {after.map(({ file: inside, alt }, i) => (
        <Placed key={`${i}:${inside.sha256}`} file={inside} alt={alt} />
      ))}
    </>
  );
}

// A link: drawn as the transcript draws a link (transcript.css), with a destination only where the policy allows one to
// be followed. A link's address and a reference's path are its tip, which the keyboard reaches (board ticket 815), as the
// transcript's links have theirs.
function LinkOf({ href, children }: { href: string | undefined; children?: ReactNode }): ReactNode {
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
  host: SheetHost;
  onReference(reference: SheetReference): void;
  agent?: string; // MAWS issue 1073: the subagent that asked the question, whose text a path link stands in; absent: the session
  conversation?: string; // with `agent`: the engine session it asked in (the sheet's own), whose subagent's transcript names the link
  // C9, Track V: the question's files (`filesOf`), which a Markdown image places; absent: none, and nothing is placed
  files?: readonly SheetFile[];
  fileHost?: AttachedFileHost | null; // the file part's host for the question's session (`useSheetFileHost`); absent or null: the surface reads no file (E8)
  onPlaced?(placed: ReadonlySet<SheetFile>): void; // the files drawn where they stand: whole once the text is drawn, and again as it changes
}

const NO_FILES: readonly SheetFile[] = [];

export function SheetMarkdown({ markdown, references, host, onReference, agent, conversation, files = NO_FILES, fileHost = null, onPlaced }: SheetMarkdownProps) {
  const [placed] = useState(() => new PlacedFiles());
  // the places mount before this, so the first word heard is the pass's whole reading
  useLayoutEffect(() => (onPlaced === undefined ? undefined : placed.listen(onPlaced)), [placed, onPlaced]);
  const scope = useMemo((): LinkScope => ({ references, files, fileHost, placed, host, onReference }), [references, files, fileHost, placed, host, onReference]);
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
          <Markdown markdown={markdown} live={false} link={SheetLink} />
        </OwnTranscriptActionsProvider>
      </LinkScopeContext.Provider>
    </div>
  );
}
