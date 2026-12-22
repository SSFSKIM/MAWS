// The checks that ran on the shown commit, the failed ones first, each with its log's end in place and a link.
import { useState } from 'react';
import type { PullCheck } from '@shared/ipc/schema/pulls';
import { useCommand } from '../ipc/query';
import { SECONDARY } from '../sessions/ui';
import { NamedGlyph } from '../ui/glyph';
import { QuietSpinner } from '../ui/spinner';
import { openOut } from './acts';
import { PULLS, troubleWords, VIEW } from './copy';
import { OutIcon } from './icons';
import { CheckMark, NOTE, ROW, Unread, usePullUi } from './parts';

const ORDER: Record<PullCheck['state'], number> = { failed: 0, running: 1, passed: 2, skipped: 3 };

export function Checks() {
  const { view, send } = usePullUi();
  const [log, setLog] = useState<number | null>(null);
  if (view.checks.length === 0) return <p className={NOTE}>{view.missing.includes('checks') ? VIEW.checks.unread : VIEW.noChecks}</p>;
  const checks = [...view.checks].sort((a, b) => ORDER[a.state] - ORDER[b.state] || Number(b.required) - Number(a.required));
  return (
    <ul className="m-0 list-none p-0">
      {checks.map((check) => (
        <li key={check.id}>
          <div className={`${ROW} flex-wrap py-1`}>
            <CheckMark state={check.state} />
            <span className="min-w-0 flex-1 basis-40">
              <span className="[overflow-wrap:anywhere]">{check.group === null ? check.name : `${check.group} / ${check.name}`}</span>
              <span className="sr-only">, {VIEW.checkState[check.state]}</span>
              {check.required && <span className="ml-2 text-ui-sm text-fg-faint">{VIEW.required}</span>}
              {check.state === 'failed' && check.summary !== null && <small className="block text-ui-sm text-fg-muted [overflow-wrap:anywhere]">{check.summary}</small>}
            </span>
            <span className="ml-auto flex items-center gap-2.5">
              {check.state === 'failed' && <button type="button" onClick={() => send({ about: 'check', name: check.name, summary: check.summary })} className={SECONDARY}>{VIEW.sendToSession}</button>}
              {check.job !== null && <button type="button" aria-expanded={log === check.job} aria-label={VIEW.logOf(check.name)} onClick={() => setLog(log === check.job ? null : check.job)} className={SECONDARY}>{log === check.job ? VIEW.hideLog : VIEW.log}</button>}
              {check.url !== null && <NamedGlyph label={`${VIEW.details}: ${check.name}`} tip={VIEW.details} onClick={() => void openOut(check.url!)}><OutIcon className="size-4" /></NamedGlyph>}
            </span>
          </div>
          {log !== null && log === check.job && <Log job={check.job} name={check.name} />}
        </li>
      ))}
    </ul>
  );
}

const toEnd = (element: HTMLElement | null): void => {
  if (element !== null) element.scrollTop = element.scrollHeight;
};

function Log({ job, name }: { job: number; name: string }) {
  const { view: { repository, number } } = usePullUi();
  const { data, isPending, isFetching, error, refetch } = useCommand('pulls.log', { repository, number, job }, { staleTime: Infinity, gcTime: 60_000 });
  const read = data?.value ?? null;
  return (
    <div className="mt-0.5 mb-3 rounded-md border border-border bg-bg-raised">
      {isPending ? (
        <p className="m-0 px-3 py-2"><QuietSpinner label={PULLS.reading} /></p>
      ) : read === null ? (
        <Unread words={data?.trouble != null ? troubleWords(data.trouble) : (error?.message ?? '')} busy={isFetching} again={() => void refetch()} className="m-0 px-3 py-2 text-ui-sm text-fg-muted" />
      ) : (
        <>
          {read.cut && <p className="m-0 border-b border-border px-3 py-1.5 text-ui-sm text-fg-muted">{VIEW.logCut}</p>}
          {/* its end is what is looked for: it opens scrolled there, and the keyboard can scroll it */}
          <pre ref={toEnd} tabIndex={0} aria-label={VIEW.logOf(name)} className="m-0 max-h-80 overflow-auto px-3 py-2 font-mono text-code whitespace-pre-wrap text-fg outline-focus [overflow-wrap:anywhere] focus-visible:outline-2">{read.text}</pre>
        </>
      )}
    </div>
  );
}
