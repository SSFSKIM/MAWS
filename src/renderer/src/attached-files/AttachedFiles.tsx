// A row of attached files (the Task Board's B7, §35, K32, K33): each a tile, wrapping where the row is narrow, under a
// word where the surface gives one ("Attached", after a body) and with none under a comment's or a closing's text.
import type { AttachedFileHost } from '@shared/attached-files/host';
import type { AttachedFile as AttachedFileRecord } from '@shared/attached-files/kinds';
import { AttachedFile } from './AttachedFile';
import type { AttachedFileWords } from './words';

export interface AttachedFilesProps {
  files: readonly AttachedFileRecord[];
  host: AttachedFileHost | null;
  label?: string; // the row's word, where it has one
  words: AttachedFileWords;
}

export function AttachedFiles({ files, host, label, words }: AttachedFilesProps) {
  if (files.length === 0) return null;
  return (
    <div data-attached-files="" className="flex min-w-0 flex-col gap-1.5" role={label === undefined ? undefined : 'group'} aria-label={label}>
      {label !== undefined && (
        <span aria-hidden="true" className="text-ui-sm font-medium text-fg-muted">
          {label}
        </span>
      )}
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        {files.map((file) => (
          <AttachedFile key={`${file.id}/${file.name}`} file={file} host={host} as="tile" words={words} />
        ))}
      </div>
    </div>
  );
}
