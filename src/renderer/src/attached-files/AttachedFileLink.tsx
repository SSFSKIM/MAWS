// A link that names an attached file (the Task Board's B7c, MAWS issue 1055): its words, pressed, open the file as its tile
// does, in the full size's dialog (./FullSize.tsx): a picture at its own size up to the window's, a video playing with
// the engine's own controls. Its bytes are asked of the surface's host at the press and not before, within the scope it
// stands in (./scope.tsx), so a link and the file's tile or placed picture share one read. A file whose bytes cannot be
// had, a picture the engine cannot decode or a video it cannot play, and a surface with no host, say so in the dialog.
// A button with a link's look: it goes nowhere a middle click, a menu or a drag could follow.
import type { ReactNode } from 'react';
import type { AttachedFileHost } from '@shared/attached-files/host';
import type { AttachedFile as AttachedFileRecord } from '@shared/attached-files/kinds';
import { FullSizeDialog, FullSizeHeld, type FullSizeHolds } from './FullSize';
import { useFileLoad, useFileLoads } from './scope';
import type { AttachedFileWords } from './words';

export interface AttachedFileLinkProps {
  file: AttachedFileRecord;
  host: AttachedFileHost | null; // null: the surface has no way to read a file (K34)
  words: AttachedFileWords;
  children?: ReactNode; // the link's words
}

const LINK = 'cursor-pointer rounded-sm text-accent underline underline-offset-2 outline-accent focus-visible:outline-2';

/** A link's words that open the file they name, its state that file's, by its id and its name (as AttachedFile's). */
export function AttachedFileLink(props: AttachedFileLinkProps) {
  return <OneLink key={`${props.file.id}/${props.file.name}`} {...props} />;
}

function OneLink({ file, host, words, children }: AttachedFileLinkProps) {
  const loads = useFileLoads();
  const load = useFileLoad(loads, file);
  const holds: FullSizeHolds =
    host === null || load.state === 'failed' ? { state: 'sentence', sentence: words.cannotShow } : load.state === 'ready' ? { state: 'ready', url: load.url } : { state: 'loading' };
  return (
    <FullSizeDialog
      file={file}
      words={words}
      onOpenChange={(open) => {
        if (open && host !== null) loads.press(host, file);
      }}
      trigger={
        <button type="button" data-attached-link={file.id} className={LINK}>
          {children}
        </button>
      }
    >
      <FullSizeHeld key={holds.state === 'ready' ? holds.url : holds.state} file={file} holds={holds} words={words} onBroken={() => loads.broke(file)} />
    </FullSizeDialog>
  );
}
