// An instruction as it is on the other machine and here, for the person who is about to have one take the place of the other
// (RW10 G11, P4; "See both" of drawing 04). It is read as it is asked for, by main (src/main/machines/setups.ts).
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import type { BothAnswer } from '@shared/customized/list-files';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../../ipc/client';
import { lineDiff } from '../../request-card/preview/line-diff';
import { SPINNER } from '../../ui/spinner';
import { BOTH, bothWhy, wasSeen } from './file-words';

const EditDiff = lazy(() => import('../../transcript/view/cells/EditDetail').then((module) => ({ default: module.EditDiff }))); // the transcript's own lines, loaded with it

/** `seen`: both were shown, or it was said why one isn't. */
export function Both({ machine, name, question, at, of, seen }: { machine: MachineRef; name: string; question: string; at: number; of: string; seen(): void }) {
  const [answer, setAnswer] = useState<BothAnswer | null>(null);
  useEffect(() => {
    let on = true;
    void ipc.invoke('customization.both', { machine, question, at }).then((said) => {
      if (!on) return;
      const now: BothAnswer = said.ok ? said.value : { is: 'none', why: 'offline' };
      setAnswer(now);
      if (wasSeen(now)) seen();
    });
    return () => void (on = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once for each line that is opened
  }, [machine, question, at]);
  const hunks = useMemo(() => (answer?.is === 'both' ? lineDiff(answer.there, answer.here) : null), [answer]);
  if (answer === null) return <p role="status" className="m-0 flex items-center gap-2 py-1.5 text-ui-sm text-fg-muted"><span aria-hidden className={SPINNER} />{BOTH.reading}</p>;
  if (answer.is === 'none') return <p role="status" className="m-0 py-1.5 text-ui-sm text-fg">{bothWhy(answer.why, name)}</p>;
  if (hunks!.length === 0) return <p role="status" className="m-0 py-1.5 text-ui-sm text-fg-muted">{BOTH.same}</p>;
  const legend = BOTH.legend(name);
  return (
    <section aria-label={BOTH.title(of)} className="py-1.5" data-setup-both="">
      <p className="m-0 mb-1.5 flex gap-4 text-ui-sm text-fg-muted">
        <span><span aria-hidden className="font-mono text-danger">−</span> {legend.there}</span>
        <span><span aria-hidden className="font-mono text-success">+</span> {legend.here}</span>
      </p>
      <div tabIndex={0} aria-label={BOTH.title(of)} role="region" className="max-h-[34vh] overflow-auto rounded-sm outline-focus focus-visible:outline-2 [&_.transcript-diff]:max-h-none! [&_.transcript-diff]:overflow-visible!">
        <Suspense fallback={null}><EditDiff hunks={hunks!} cell={null} whole /></Suspense>
      </div>
    </section>
  );
}
