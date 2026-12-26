// A task's body as Markdown (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P14; D8): the transcript's
// Markdown, static, which loads no remote image, its links drawn by ./TaskLink.tsx (a web link through the surface's
// host with its host beside it; a path link opened where the host opens paths, or naming one of the task's files; every
// other link refused). The actions provider there names every action the transcript's own parts could reach, so none
// falls through to the app's.
//
// An agent's words on the card, a comment or a withdrawal's note (B7c, MAWS issue 1055, its ruler's ruling B), are the same
// Markdown with the same links and the entry's own files (`TaskWords`), and nothing placed: no picture, no frame, no tag.
//
// The Task Board's B7 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §35, §36, Y8, Y28 to Y31): the body
// is parsed with CommonMark's HTML constructs on and read once by the board's own stage of the pass (./body-ink.ts). An
// image that names a file is drawn in its place through the surface's host (K29, K31, K34), and the reading is handed up
// (`onRead`, where the task has files) for the card's row of the files it does not place. A block that opens a frame is
// drawn there as a sealed frame of its own (R/sealed-frame/), in the board's colors (K35), at most FRAMES_MAX a body; a
// further block, and every block where the surface has no way to frame, is its source under "Not run here." (K37). A
// pair of the listed tags in a sentence is that element (K36). Every other image is drawn as the transcript draws it,
// and every other tag is its text.
//
// The Task Board's B9 (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §52, N17, N24, N25): a body and an
// agent's words are handed their linked copies where the card's read allows them (`links`), and the surface's way to
// read a copy (`linked`, `save`). Their links find a copy by its path (./TaskLink.tsx); an image of a body whose source
// has a picture's or a video's copy is drawn in its place from its record (`data-linked-place`), as a placed file is, its
// full size and a recording as it plays saying when the copy was made (K64), and one no longer held saying so (K65); and a `file:` link with a copy is given its path form first (N25), a
// comment's words by a pass of that stage alone.
//
// The hosted store's H7 (S19): both draw a closed `mermaid` fence as the host's `markdown` says, a diagram where it gives
// none; a sealed block is a frame's either way.
import { createContext, useContext, useLayoutEffect, useMemo, type ComponentProps } from 'react';
import type { ExtraProps } from 'streamdown';
import type { AttachedFileHost, LinkedCopyHost } from '@shared/attached-files/host';
import type { SealedFrameHost } from '@shared/sealed-frame/host';
import type { BodyReading, FrameMark } from '@shared/task-board/body';
import type { BoardFile, BoardLink } from '@shared/task-board/model';
import { AttachedFile } from '../attached-files';
import { SealedFrame, useFrameTheme } from '../sealed-frame';
import { TranscriptImage } from '../transcript/view/markdown/Image';
import { Markdown } from '../transcript/view/markdown/Markdown';
import { ATTACHED_NAME_PROP, bodyInkFor, FRAME_PLACE_PROP, LINKED_PLACE_PROP, wordsInkFor } from './body-ink';
import { BOARD_WORDS as W } from './copy';
import type { TaskBoardHost } from './host';
import { copyAsFile, madeOf } from './LinkedCopy';
import { TaskLink, TaskLinks } from './TaskLink';

const FilesContext = createContext<{ files: ReadonlyMap<string, BoardFile>; links: readonly BoardLink[]; host: AttachedFileHost | null } | null>(null);
const FramesContext = createContext<{ host: SealedFrameHost | null; frameOf(n: number): FrameMark | undefined } | null>(null);

/** The most frames a body draws; a further block is drawn as its source (Y31, K37). */
export const FRAMES_MAX = 12;

// K37: a block that is not run, its source as text under the sentence
function NotRun({ html }: { html: string }) {
  return (
    <div data-frame-not-run="" className="my-2">
      <p className="text-ui-sm text-fg-muted">{W.frames.notRun}</p>
      <pre className="overflow-x-auto rounded-sm border border-border bg-bg px-3 py-2 font-mono text-[length:var(--text-code)] whitespace-pre">
        <code>{html}</code>
      </pre>
    </div>
  );
}

// A frame's place, by its number among the body's blocks: the block the reading marked, as a sealed frame (K35), or as
// its source where it is past FRAMES_MAX or the surface has no way to frame (K37)
function TaskFrame({ n }: { n: number }) {
  const frames = useContext(FramesContext);
  const theme = useFrameTheme();
  const mark = frames?.frameOf(n);
  if (frames === null || mark === undefined) return null;
  const notRun = <NotRun html={mark.html} />;
  if (n > FRAMES_MAX || frames.host === null) return notRun;
  return <SealedFrame html={mark.html} n={n} host={frames.host} theme={theme} fallback={notRun} />;
}

// Every image of the body: a frame's place (its number in `data-task-frame`), drawn as the frame; a file the reading
// placed (its name, distinct among the task's files, in `data-attached-name`), drawn through the host; each set by
// ./body-ink.ts after the gates; any other as the transcript draws it
function TaskImage(props: ComponentProps<'img'> & ExtraProps & { [ATTACHED_NAME_PROP]?: unknown; [FRAME_PLACE_PROP]?: unknown; [LINKED_PLACE_PROP]?: unknown }) {
  const placed = useContext(FilesContext);
  const frame = props[FRAME_PLACE_PROP];
  if (typeof frame === 'string') return <TaskFrame n={Number(frame)} />;
  const linked = props[LINKED_PLACE_PROP];
  if (typeof linked === 'string') {
    // a linked copy the reading placed (B9's N24): its record by its place among the links the pass was made for
    const link = placed?.links[Number(linked)];
    const file = link === undefined ? null : copyAsFile(link);
    if (placed === null || link === undefined || file === null) return null;
    return <AttachedFile file={file} host={placed.host} as="placed" alt={props.alt} caption={W.copies.copied(madeOf(link))} gone={W.copies.gone} words={W.files} />;
  }
  const name = props[ATTACHED_NAME_PROP];
  if (typeof name !== 'string') return <TranscriptImage {...props} />;
  const file = placed?.files.get(name);
  if (placed === null || file === undefined) return null;
  return <AttachedFile file={file} host={placed.host} as="placed" alt={props.alt} words={W.files} />;
}

// A surface's board host is made again whenever what it reads moves (the app's page makes one for each read), while the
// capabilities it hands on stay the same functions: the file and frame components are handed hosts of those functions
// alone, the same object while they are the same, so a host made again reads no file again and mints no frame again.

/** The surface's host as the file component takes it, or null where it reads no file (K34). */
export function useFileHost(host: Partial<AttachedFileHost>): AttachedFileHost | null {
  const { file, stream } = host;
  return useMemo(() => (file === undefined ? null : { file, ...(stream !== undefined && { stream }) }), [file, stream]);
}

/** The surface's host as a linked copy's opening takes it, or null where it reads no linked copy (B9's K63). */
export function useCopyHost(host: Partial<LinkedCopyHost>): LinkedCopyHost | null {
  const { linked, save } = host;
  return useMemo(() => (linked === undefined ? null : { linked, ...(save !== undefined && { save }) }), [linked, save]);
}

/** The surface's host as the frame component takes it, or null where it serves no frame (K37). */
export function useFrameHost(host: Partial<SealedFrameHost>): SealedFrameHost | null {
  const { frame, open } = host;
  return useMemo(() => (frame === undefined || open === undefined ? null : { frame, open }), [frame, open]);
}

export interface TaskMarkdownProps {
  markdown: string;
  host: Pick<TaskBoardHost, 'openLink' | 'openPath' | 'file' | 'frame' | 'open' | 'linked' | 'save' | 'markdown'>;
  session?: string; // the engine session that asked the task, which a path link opens for (B7c); none: ''
  files?: readonly BoardFile[]; // the task's files, where the read it is drawn from allows them (Y23); none otherwise
  links?: readonly BoardLink[]; // B9: the task's linked copies, where the read it is drawn from allows them (N17); none otherwise
  onRead?(reading: BodyReading): void; // the reading of the body, once the pass has read it, where there are files
}

const NO_FILES: readonly BoardFile[] = [];
const NO_LINKS: readonly BoardLink[] = [];

export function TaskMarkdown({ markdown, host, session = '', files = NO_FILES, links = NO_LINKS, onRead }: TaskMarkdownProps) {
  const ink = useMemo(() => bodyInkFor(files, links), [files, links]);
  const fileHost = useFileHost(host);
  const frameHost = useFrameHost(host);
  const copyHost = useCopyHost(host);
  const placed = useMemo(() => ({ files: new Map(files.map((file) => [file.name, file])), links, host: fileHost }), [files, links, fileHost]);
  const frames = useMemo(
    () => ({ host: frameHost, frameOf: (n: number) => ink.readingOf(markdown)?.marks.find((mark): mark is FrameMark => mark.kind === 'frame' && mark.n === n) }),
    [frameHost, ink, markdown],
  );
  useLayoutEffect(() => {
    if (files.length === 0) return; // a body with no files has no row to draw
    const reading = ink.readingOf(markdown);
    if (reading !== undefined) onRead?.(reading);
  }, [files, ink, markdown, onRead]);
  return (
    <div className="min-w-0" data-task-markdown="">
      <TaskLinks host={host} session={session} files={files} fileHost={fileHost} links={links} copyHost={copyHost}>
        <FilesContext.Provider value={placed}>
          <FramesContext.Provider value={frames}>
            {/* not keyed: Markdown hands Streamdown a `plugins` of the pair's own, so a new list of files under the same
                body runs the pass again with nothing below it remounted (a placed video playing, a frame) */}
            <Markdown markdown={markdown} live={false} link={TaskLink} image={TaskImage} decorate={ink.decorate} html="constructs" diagrams={host.markdown?.diagrams ?? true} />
          </FramesContext.Provider>
        </FilesContext.Provider>
      </TaskLinks>
    </div>
  );
}

export interface TaskWordsProps {
  markdown: string;
  host: Pick<TaskBoardHost, 'openLink' | 'openPath' | 'file' | 'linked' | 'save' | 'markdown'>;
  session: string; // the engine session that wrote the words, which a path link opens for
  files?: readonly BoardFile[]; // the entry's own files, where the read it is drawn from allows them; none otherwise
  links?: readonly BoardLink[]; // B9: the entry's own linked copies, where the read it is drawn from allows them; none otherwise
}

/**
 * An agent's words on the card (a comment, a withdrawal's note: B7c's ruling B): the transcript's Markdown with the
 * body's links, opened for the session that wrote them, and the entry's own files for a link to name, and nothing placed:
 * an image is a chip, and HTML its text.
 */
export function TaskWords({ markdown, host, session, files = NO_FILES, links = NO_LINKS }: TaskWordsProps) {
  const fileHost = useFileHost(host);
  const copyHost = useCopyHost(host);
  // N25's stage where the words have linked copies; keyed by its pair, since Streamdown's memo does not see a new pair
  // under the same text where the words keep the transcript's parser
  const ink = useMemo(() => (links.length === 0 ? null : wordsInkFor(links)), [links]);
  return (
    <div className="min-w-0" data-task-words="">
      <TaskLinks host={host} session={session} files={files} fileHost={fileHost} links={links} copyHost={copyHost}>
        <Markdown key={ink?.name} markdown={markdown} live={false} link={TaskLink} decorate={ink?.decorate} diagrams={host.markdown?.diagrams ?? true} />
      </TaskLinks>
    </div>
  );
}
