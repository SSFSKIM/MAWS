// The files a pull request changes: a plain list with sizes, and one opened in place through Review's own file view when
// the person asks for it. Nothing opens a whole diff by itself.
import { lazy, Suspense, useMemo, useState } from 'react';
import { keepPreviousData } from '@tanstack/react-query';
import type { PullFile, PullView } from '@shared/ipc/schema/pulls';
import { useCommand } from '../ipc/query';
import { diffViewHunks, tooLarge } from '../tools/code/review/review-model';
import { ChevronDownIcon, FileIcon } from '../ui/icons';
import { QuietSpinner } from '../ui/spinner';
import { openPull } from './acts';
import { PULLS, troubleWords, VIEW } from './copy';
import { Added, LINK, NOTE, Removed, ROW, Unread } from './parts';

const FileBody = lazy(() => import('../tools/code/review/FileBody'));

export function Files({ view }: { view: PullView }) {
  const { repository, number, head, base, baseOid } = view;
  const { data, isPending, isFetching, error, refetch } = useCommand('pulls.files', { repository, number, head: head.oid, base, baseOid }, { staleTime: Infinity, gcTime: 5 * 60_000, placeholderData: keepPreviousData });
  const [open, setOpen] = useState<string | null>(null);
  if (isPending) return <QuietSpinner label={PULLS.reading} />;
  const read = data?.value ?? null;
  if (read === null) return <Unread words={data?.trouble != null ? troubleWords(data.trouble) : (error?.message ?? '')} busy={isFetching} again={() => void refetch()} className={NOTE} />;
  if (read.moved) return <p className={NOTE}>{VIEW.filesMoved}</p>;
  return (
    <>
      <p className={NOTE}>
        {VIEW.files(view.files)}, <Added count={view.additions} /> <Removed count={view.deletions} />. {VIEW.openOne}
      </p>
      <ul className="m-0 list-none p-0">
        {read.files.map((file) => (
          <li key={file.path}>
            <button type="button" aria-expanded={open === file.path} onClick={() => setOpen((was) => (was === file.path ? null : file.path))} className={`${ROW} w-full cursor-default text-left`}>
              <FileIcon className="size-4 text-fg-faint" />
              <span className="min-w-0 flex-1 truncate font-mono text-code" title={file.path}>{file.path}</span>
              <span className="shrink-0 text-ui-sm tabular-nums"><Added count={file.additions} /> <Removed count={file.deletions} /></span>
              <ChevronDownIcon className={`size-3.5 text-fg-faint ${open === file.path ? '' : '-rotate-90'}`} />
            </button>
            {open === file.path && <OneFile view={view} file={file} />}
          </li>
        ))}
      </ul>
      {read.more > 0 && (
        <p className={NOTE}>
          <button type="button" className={LINK} onClick={() => void openPull(view)}>{VIEW.moreFiles(read.more)}</button>
        </p>
      )}
    </>
  );
}

function OneFile({ view: { repository, number, head, base, baseOid }, file }: { view: PullView; file: PullFile }) {
  const { data, isPending, isFetching, error, refetch } = useCommand('pulls.patch', { repository, number, head: head.oid, base, baseOid, path: file.path }, { enabled: file.drawn, staleTime: Infinity, gcTime: 60_000, placeholderData: keepPreviousData });
  const patch = data?.patch ?? null;
  const drawn = useMemo(() => (patch === null ? null : { long: tooLarge({ hunks: [patch] }), data: [{ oldFile: { fileName: file.was ?? file.path }, newFile: { fileName: file.path }, hunks: diffViewHunks({ path: file.path, oldPath: file.was, hunks: [patch] }) }] }), [patch, file]);
  const note = !file.drawn ? VIEW.notDrawn : isPending || error !== null ? null : drawn === null ? VIEW.notDrawn : drawn.long ? VIEW.tooLong : null;
  return (
    <div data-pull-file={file.path} className="mt-0.5 mb-3 overflow-x-auto rounded-md border border-border">
      {file.was !== null && <p className="m-0 px-3 pt-2 text-ui-sm text-fg-muted">{VIEW.wasPath(file.was)}</p>}
      {error !== null ? (
        <Unread words={error.message} busy={isFetching} again={() => void refetch()} className="m-0 px-3 py-2 text-ui-sm text-fg-muted" />
      ) : note !== null ? (
        <p className="m-0 px-3 py-2 text-ui-sm text-fg-muted">{note}</p>
      ) : drawn === null ? (
        <p className="m-0 px-3 py-2"><QuietSpinner label={PULLS.reading} /></p>
      ) : (
        <Suspense fallback={<p className="m-0 px-3 py-2"><QuietSpinner label={PULLS.reading} /></p>}>
          <FileBody path={file.path} data={drawn.data} mode="unified" wrap />
        </Suspense>
      )}
    </div>
  );
}
