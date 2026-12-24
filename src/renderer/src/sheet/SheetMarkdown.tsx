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
// The question sheet's C9, Track V (its MAWS plan's E7, E8, §I5): a Markdown image whose destination, as written,
// `placedOf` names among the question's files is read by the sheet's own pass (./placed-ink.ts) and drawn where it stands
// by B7's file part through the surface's file host: a picture in the text, a video as a tile that is read and plays at
// its press. Where the surface reads no file, a picture is the chip it was, which opens its captured row, and a video its
// name and the sentence. An image inside a link's text is drawn just after the link. What a pass placed is reported
// (`onPlaced`) as the drawn files mount and unmount, by what decides placement and not by object, so the card's list of
// references is drawn from what the context placed and not from a second reading of its text.
//
// The hosted store's H7 (S19; docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md): whether a closed `mermaid`
// fence is drawn as a diagram is the host's (`markdown.diagrams`), handed to the Markdown; a host that says none draws
// one as before. The Markdown reads only what both a door's host and a store's host give.
import { createContext, useContext, useLayoutEffect, useMemo, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react';
import type { ExtraProps } from 'streamdown';
import type { AttachedFileHost } from '@shared/attached-files/host';
import type { SheetFile, SheetReference } from '@shared/sheet/model';
import { nameOf, placedKindOf } from '@shared/sheet/placed';
import { AttachedFile } from '../attached-files';
import { TranscriptImage } from '../transcript/view/markdown/Image';
import { Markdown } from '../transcript/view/markdown/Markdown';
import { pathOf as transcriptPathOf, TranscriptLink } from '../transcript/view/markdown/Link';
import { OwnTranscriptActionsProvider, type TranscriptActions } from '../transcript/view/context';
import { SHEET_WORDS as W } from './copy';
import { attachedOf, useFilePart, useSheetFiles } from './files';
import type { SheetHost } from './host';
import { fileKeyOf, filesKeyOf, placedInkFor, SHEET_FILE_PROP } from './placed-ink';
import { VideoFrame } from './VideoFrame';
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

/** The video among the question's files a path link names (its `path` or its `abs`), as `sheetLinkAction` finds a reference. */
function videoLinked(url: string, files: readonly SheetFile[]): SheetFile | null {
  const path = linkedPath(url);
  return path === null ? null : (files.find((file) => file.kind === 'video' && (file.path === path || file.abs === path)) ?? null);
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

// The files a pass has drawn where they stand, each counted by the places that draw it under what decides its placement
// (`fileKeyOf`); told to the one listening as they change, and whole when it starts to listen (after the pass's first
// drawing, whose places mount first)
class PlacedFiles {
  private readonly counts = new Map<string, number>();
  private listener: ((placed: ReadonlySet<string>) => void) | null = null;

  add(key: string): void {
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
    this.tell();
  }

  remove(key: string): void {
    const left = (this.counts.get(key) ?? 1) - 1;
    if (left > 0) this.counts.set(key, left);
    else this.counts.delete(key);
    this.tell();
  }

  listen(listener: (placed: ReadonlySet<string>) => void): () => void {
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
  host: MarkdownHost;
  onReference(file: SheetFile): void;
}
const LinkScopeContext = createContext<LinkScope | null>(null);

// A file drawn where the Markdown placed it, through B7's file part, and counted as placed while it stands. Keyed by the
// card's generation of files, so a revised question's file starts afresh with the scope's new reads (E12)
function Placed({ file, alt }: { file: SheetFile; alt: string }) {
  const scope = useContext(LinkScopeContext)!;
  const { generation, idOf } = useSheetFiles();
  const read = useFilePart(file, scope.fileHost);
  const { placed } = scope;
  const key = fileKeyOf(file);
  useLayoutEffect(() => {
    placed.add(key);
    return () => placed.remove(key);
  }, [placed, key]);
  const kind = placedKindOf(file)!;
  const id = idOf(file.sha256);
  const record = useMemo(() => attachedOf(file, kind, id), [file, kind, id]);
  const drawn = <AttachedFile key={generation} file={record} host={read.host} as="placed" alt={alt} words={read.words} />;
  // a recording the surface reads stands in a compact frame; one it reads none of is its name and the sentence, as it was (E8)
  return file.kind === 'video' && read.host !== null ? <VideoFrame>{drawn}</VideoFrame> : drawn;
}

// Every image of the Markdown: one the sheet's pass placed (its index among the files in `data-sheet-file`) is that file,
// drawn where the surface reads files and a video always (E8); a picture where it reads none is the chip that opens its
// captured row. Any other image is drawn as the transcript draws one.
function SheetImage(props: ComponentProps<'img'> & ExtraProps & { [SHEET_FILE_PROP]?: unknown }) {
  const scope = useContext(LinkScopeContext);
  const at = props[SHEET_FILE_PROP];
  if (typeof at !== 'string') return <TranscriptImage {...props} />;
  const file = scope?.files[Number(at)];
  if (scope === null || file === undefined) return null;
  const alt = typeof props.alt === 'string' ? props.alt : '';
  if (scope.fileHost !== null || file.kind === 'video') return <Placed file={file} alt={alt} />;
  return (
    <ReferenceChip reference={file} scope={scope} own>
      {alt || nameOf(file)}
    </ReferenceChip>
  );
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

// A link naming one of the question's files: a chip that opens it in the card (or, one the context placed, brings it into view). Its address is its tip. `own`: an
// image's chip, whose press inside a link's text (`[![shot](ref.png)](b.md)`) is the image's alone, as the transcript's
// image chip's
function ReferenceChip({ reference, scope, own, children }: { reference: SheetFile; scope: LinkScope; own: boolean; children?: ReactNode }) {
  const open = () => scope.onReference(reference);
  return (
    <Tip content={reference.path} description={reference.path}>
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

// The sheet's one link: drawn as the transcript draws a link (transcript.css), with a destination only where the policy
// allows one to be followed. A link's address and a reference's path are its tip, which the keyboard reaches (board ticket
// 815), as the transcript's links have theirs.
function SheetLink({ href, children }: ComponentProps<'a'> & ExtraProps): ReactNode {
  const scope = useContext(LinkScopeContext);
  const action = href && scope ? sheetLinkAction(href, scope.references) : null;
  if (action?.kind === 'open') {
    return (
      <Tip content={action.url} description={action.url}>
        <a
          href={action.url}
          onClick={(event) => {
            event.preventDefault();
            if (event.metaKey) scope?.host.openLink(action.url, { external: true });
            else scope?.host.openLink(action.url);
          }}
        >
          {children}
        </a>
      </Tip>
    );
  }
  if (action?.kind === 'reference' && scope !== null) {
    return (
      <ReferenceChip reference={action.reference} scope={scope} own={href?.startsWith(IMAGE) === true}>
        {children}
      </ReferenceChip>
    );
  }
  // C9: a path naming one of the question's videos is that video, as a reference's is that reference: the card brings it
  // into view where its context placed it, and opens its row where not; never the file as it is now
  const video = action === null && scope !== null && href !== undefined ? videoLinked(href, scope.files) : null;
  if (video !== null && scope !== null) {
    return (
      <ReferenceChip reference={video} scope={scope} own={href?.startsWith(IMAGE) === true}>
        {children}
      </ReferenceChip>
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
  onReference(file: SheetFile): void; // a reference, or (C9) a video, a link or a chip names
  agent?: string; // MAWS issue 1073: the subagent that asked the question, whose text a path link stands in; absent: the session
  conversation?: string; // with `agent`: the engine session it asked in (the sheet's own), whose subagent's transcript names the link
  // C9, Track V: the question's files (`filesOf`), which a Markdown image places; absent: none, and nothing is placed
  files?: readonly SheetFile[];
  fileHost?: AttachedFileHost | null; // the file part's host for the question's session (`useSheetFileHost`); absent or null: the surface reads no file (E8)
  onPlaced?(placed: ReadonlySet<string>): void; // the files drawn where they stand, by `fileKeyOf`: whole once the text is drawn, and again as it changes
}

const NO_FILES: readonly SheetFile[] = [];

export function SheetMarkdown({ markdown, references, host, onReference, agent, conversation, files = NO_FILES, fileHost = null, onPlaced }: SheetMarkdownProps) {
  const [placed] = useState(() => new PlacedFiles());
  // the places mount before this, so the first word heard is the pass's whole reading
  useLayoutEffect(() => (onPlaced === undefined ? undefined : placed.listen(onPlaced)), [placed, onPlaced]);
  const scope = useMemo((): LinkScope => ({ references, files, fileHost, placed, host, onReference }), [references, files, fileHost, placed, host, onReference]);
  // the sheet's pass where there are files to place: the pair for what decides placement, held while that is the same, so
  // a drawing keeps its pair (and its places, a playing video among them) whatever the shared pairs have let go meanwhile
  const filesKey = filesKeyOf(files);
  const [held, setHeld] = useState(() => ({ key: filesKey, ink: files.length === 0 ? null : placedInkFor(files) }));
  let ink = held.ink;
  if (held.key !== filesKey) {
    ink = files.length === 0 ? null : placedInkFor(files);
    setHeld({ key: filesKey, ink });
  }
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
          {ink === null ? (
            <Markdown markdown={markdown} live={false} link={SheetLink} diagrams={host.markdown?.diagrams ?? true} />
          ) : (
            // keyed by its pair: a pair made for other files is a pass of its own, which Streamdown would not run again under the same text
            <Markdown key={ink.name} markdown={markdown} live={false} link={SheetLink} image={SheetImage} decorate={ink.decorate} diagrams={host.markdown?.diagrams ?? true} />
          )}
        </OwnTranscriptActionsProvider>
      </LinkScopeContext.Provider>
    </div>
  );
}
