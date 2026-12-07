// A link that names an attached file (the Task Board's B7c, MAWS issue 1055): its words, pressed, open the file as its tile
// does, in the full size's dialog (./FullSize.tsx): a picture at its own size up to the window's, a video playing with
// the engine's own controls. Its bytes are asked of the surface's host at the press and not before, within the scope it
// stands in (./scope.tsx), so a link and the file's tile or placed picture share one read. A file whose bytes cannot be
// had, a picture the engine cannot decode or a video it cannot play, and a surface with no host, say so in the dialog.
// A button with a link's look: it goes nowhere a middle click, a menu or a drag could follow.
//
// The Task Board's B9 (§52, K61, K64): a caller may hand a `caption`, drawn in the dialog's head after the size, and a
// `trigger` of its own in the link's place (a small control beside a link that opens something else); one that hands
// neither draws what it drew.
import { useState, type ReactElement, type ReactNode } from 'react';
import type { AttachedFileHost } from '@shared/attached-files/host';
import { isVideo, type AttachedFile as AttachedFileRecord } from '@shared/attached-files/kinds';
import { FullSizeDialog } from './FullSize';
import { useFileLoad, useFileLoads } from './scope';
import type { AttachedFileWords } from './words';

export interface AttachedFileLinkProps {
  file: AttachedFileRecord;
  host: AttachedFileHost | null; // null: the surface has no way to read a file (K34)
  words: AttachedFileWords;
  caption?: string; // drawn in the dialog's head after the size (B9's K64)
  trigger?: ReactElement; // the press that opens it, in the link's place (B9's K61); the link's words otherwise
  children?: ReactNode; // the link's words
}

const LINK = 'cursor-pointer rounded-sm text-accent underline underline-offset-2 outline-accent focus-visible:outline-2';
const SENTENCE = 'm-0 px-3 py-6 text-center text-ui-sm text-fg-muted';

/** A link's words that open the file they name, its state that file's, by its id and its name (as AttachedFile's). */
export function AttachedFileLink(props: AttachedFileLinkProps) {
  return <OneLink key={`${props.file.id}/${props.file.name}`} {...props} />;
}

function OneLink({ file, host, words, caption, trigger, children }: AttachedFileLinkProps) {
  const loads = useFileLoads();
  const load = useFileLoad(loads, file.id);
  const [broken, setBroken] = useState(false); // a picture the engine could not decode, or a video it could not play
  const video = isVideo(file.kind);
  const held =
    host === null || load.state === 'failed' || (broken && !video) ? (
      <p className={SENTENCE}>{words.cannotShow}</p>
    ) : broken ? (
      <p className={SENTENCE}>{words.cannotPlay}</p>
    ) : load.state !== 'ready' ? (
      <p className={SENTENCE} aria-busy="true">
        {words.loading}
      </p>
    ) : video ? (
      <video src={load.url} controls autoPlay playsInline aria-label={file.name} onError={() => setBroken(true)} className="block max-h-[calc(100vh-80px)] w-[min(960px,calc(100vw-34px))] bg-bg" />
    ) : (
      <img src={load.url} alt={file.name} onError={() => setBroken(true)} className="block max-h-[calc(100vh-80px)] max-w-[calc(100vw-34px)] object-contain" />
    );
  return (
    <FullSizeDialog
      file={file}
      words={words}
      caption={caption}
      onOpenChange={(open) => {
        if (open && host !== null) loads.load(host, file);
      }}
      trigger={
        trigger ?? (
          <button type="button" data-attached-link={file.id} className={LINK}>
            {children}
          </button>
        )
      }
    >
      {held}
    </FullSizeDialog>
  );
}
