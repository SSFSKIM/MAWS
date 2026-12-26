// One attached file (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §35, "The look"
// K29, K31, K32, K34), placed in a text or as a tile of a row. Its bytes come from the surface's host as an object URL
// (Y18), shared within the scope it stands in (./scope.tsx): a picture's are asked for as its place nears the view, a
// video's at its press (Y31), and nothing is asked before. Built of phrasing elements alone, since a placed file stands
// inside a paragraph.
// - A picture placed: at its own size, at most its box's width and 480 px tall, its alternative text its name; the
//   pointer over it says it opens; a press opens it at full size (K29, K30).
// - A video: a 16:9 tile with a play mark, its name and its size (in a row, a small one with its name beneath); pressed,
//   it is asked for ("Loading…" on it) and plays in its place with the engine's own controls, at a placed picture's width
//   (K31, K32). One the engine cannot play says so, and a press tries again.
// - A picture in a row: a thumbnail 96 px tall, its name beneath, cut in the middle where it is long (K32).
// - A file that cannot be shown (its bytes gone, of another kind, past its bound, a picture the engine cannot decode, or a
//   surface with no host): a tile with its name and the sentence (K34), or the caller's own where the surface holds no
//   such bytes (B9's K65, a linked copy no longer held). Where it could not be had just now, a press tries again.
// - B9's K64: a caller's caption is drawn in a picture's full size's head, and under a placed video as it plays.
import { useEffect, useRef, useState } from 'react';
import type { AttachedFileHost } from '@shared/attached-files/host';
import { isVideo, type AttachedFile as AttachedFileRecord } from '@shared/attached-files/kinds';
import { FullSize } from './FullSize';
import { whenNear } from './near';
import { useFileLoad, useFileLoads } from './scope';
import { middleCut, type AttachedFileWords } from './words';

export interface AttachedFileProps {
  file: AttachedFileRecord;
  host: AttachedFileHost | null; // null: the surface has no way to read a file (K34)
  as: 'placed' | 'tile';
  alt?: string; // a placed picture's alternative text, its name where none is written
  caption?: string; // B9's K64: drawn in a picture's full size's head after its size, and under a placed video as it plays (a linked copy's "Copied ‹time›")
  gone?: string; // B9's K65: what the tile says where the surface holds no such bytes (`gone`); K34's sentence otherwise
  words: AttachedFileWords;
}

const PRESS = 'rounded-sm outline-accent focus-visible:outline-2';
const TILE = 'flex items-center justify-center rounded-sm border border-border bg-bg text-fg-muted';

function PlayMark({ size }: { size: 'large' | 'small' }) {
  return (
    <svg viewBox="0 0 16 16" className={size === 'large' ? 'size-8' : 'size-5'} aria-hidden="true">
      <circle cx="8" cy="8" r="7.25" fill="none" stroke="currentColor" strokeWidth="1" />
      <path d="M6.5 5.2v5.6L11 8z" fill="currentColor" />
    </svg>
  );
}

// A name under a row's tile, cut in the middle, whole in its title
function NameBeneath({ name }: { name: string }) {
  return (
    <span data-attached-name="" title={name} className="block max-w-[180px] truncate text-ui-sm text-fg-muted">
      {middleCut(name)}
    </span>
  );
}

// K34: the name, and that it cannot be shown
// (the sentence's default read in the body: the React Compiler compiles no parameter default that reads a member)
function CannotShow({ file, as, words, sentence, again }: Pick<AttachedFileProps, 'file' | 'as' | 'words'> & { sentence?: string; again?: () => void }) {
  return (
    <span data-attached-cannot="" className={`${TILE} ${as === 'placed' ? 'min-h-24 w-full max-w-[360px] py-4' : 'h-24 w-[171px]'} flex-col gap-1 px-3 text-center text-ui-sm`}>
      <span title={file.name} className="block max-w-full truncate font-medium text-fg">
        {middleCut(file.name)}
      </span>
      <span className="block">{sentence ?? words.cannotShow}</span>
      {again !== undefined && (
        <button type="button" onClick={again} className={`${PRESS} text-accent underline underline-offset-2`}>
          {words.again}
        </button>
      )}
    </span>
  );
}

/**
 * One file drawn: a placed one in the text or a row's tile. Its state (a press, a failure) belongs to the file it was
 * drawn for, by its id and its name, so a file replaced under the same name (Y9) starts afresh, wherever a surface draws it.
 */
export function AttachedFile(props: AttachedFileProps) {
  return <OneFile key={`${props.file.id}/${props.file.name}`} {...props} />;
}

function OneFile({ file, host, as, alt, caption, gone, words }: AttachedFileProps) {
  const loads = useFileLoads();
  const load = useFileLoad(loads, file);
  const video = isVideo(file.kind);
  const [playing, setPlaying] = useState(false); // a video pressed
  const [unplayable, setUnplayable] = useState(false); // a video the engine could not play
  const [undrawable, setUndrawable] = useState(false); // a picture the engine could not decode
  const place = useRef<HTMLSpanElement>(null);
  const name = alt || file.name;

  // A picture's bytes as its place nears the view; a video's wait for its press
  useEffect(() => {
    if (video || host === null || place.current === null) return;
    return whenNear(place.current, () => loads.load(host, file));
  }, [video, host, loads, file]);

  const cannotPlay = () => {
    loads.broke(file);
    setUnplayable(true);
  };
  const ask = () => {
    if (host === null) return;
    setPlaying(video);
    setUnplayable(false);
    loads.press(host, file);
  };

  const kept = { 'data-attached-file': file.id, 'data-attached-as': as, 'data-attached-kind': file.kind } as const;
  if (host === null || load.state === 'failed' || undrawable) {
    return (
      <span {...kept} ref={place} className={as === 'placed' ? 'my-1 block max-w-full' : 'inline-flex'}>
        <CannotShow file={file} as={as} words={words} sentence={load.state === 'failed' && load.why === 'gone' ? gone : undefined} again={load.state === 'failed' && load.why === 'failed' ? ask : undefined} />
      </span>
    );
  }

  if (video) {
    const playable = playing && load.state === 'ready' && !unplayable;
    return (
      <span {...kept} ref={place} data-attached-playing={playable ? '' : undefined} className={as === 'placed' || playing ? 'my-1 block w-full max-w-full basis-full' : 'inline-flex flex-col gap-1'}>
        {playable ? (
          <>
            <video src={load.url} controls autoPlay playsInline aria-label={name} onError={cannotPlay} className="block aspect-video w-full max-w-full rounded-sm bg-bg" />
            {caption !== undefined && as === 'placed' && (
              <span data-attached-caption="" className="mt-1 block text-ui-sm text-fg-muted tabular-nums">
                {caption}
              </span>
            )}
          </>
        ) : unplayable ? (
          <CannotShow file={file} as={as} words={words} sentence={words.cannotPlay} again={ask} />
        ) : (
          <button
            type="button"
            aria-label={words.play(name)}
            aria-busy={playing || undefined}
            onClick={ask}
            className={`${PRESS} ${TILE} ${as === 'placed' || playing ? 'aspect-video w-full max-w-full flex-col gap-1.5' : 'h-24 w-[171px]'} hover:text-fg`}
          >
            {playing ? (
              <span className="text-ui-sm">{words.loading}</span>
            ) : (
              <>
                <PlayMark size={as === 'placed' ? 'large' : 'small'} />
                {as === 'placed' && (
                  <span className="flex max-w-full flex-col items-center px-3 text-ui-sm">
                    <span title={file.name} className="block max-w-full truncate font-medium text-fg">
                      {middleCut(file.name)}
                    </span>
                    <span className="block tabular-nums">{words.size(file.bytes)}</span>
                  </span>
                )}
              </>
            )}
          </button>
        )}
        {as === 'tile' && !playing && <NameBeneath name={file.name} />}
      </span>
    );
  }

  const ready = load.state === 'ready';
  return (
    <span {...kept} ref={place} className={as === 'placed' ? 'my-1 inline-block max-w-full align-top' : 'inline-flex flex-col gap-1'}>
      {ready ? (
        <FullSize file={file} url={load.url} alt={name} words={words} caption={caption}>
          <button type="button" className={`${PRESS} block max-w-full cursor-zoom-in`}>
            <img src={load.url} alt={name} onError={() => setUndrawable(true)} className={as === 'placed' ? 'block max-h-[480px] max-w-full' : 'block h-24 w-auto max-w-[240px] rounded-sm object-contain'} />
          </button>
        </FullSize>
      ) : (
        <span role="img" aria-label={name} aria-busy="true" className={`block rounded-sm bg-bg-hover ${as === 'placed' ? 'h-24 w-40 max-w-full' : 'h-24 w-24'}`} />
      )}
      {as === 'tile' && <NameBeneath name={file.name} />}
    </span>
  );
}
