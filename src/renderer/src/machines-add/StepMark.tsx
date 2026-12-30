import { SPINNER } from '../ui/spinner';

/** A step's mark, by shape as well as tone: a ring waiting, the spinner running, a check done, a cross failed. */
export function StepMark({ state }: { state: 'waiting' | 'running' | 'done' | 'failed' }) {
  if (state === 'running') return <span aria-hidden className={SPINNER} />;
  if (state === 'waiting') return <span aria-hidden className="inline-block size-3 shrink-0 rounded-full border border-border-strong" />;
  return (
    <span aria-hidden className={`inline-flex size-3 shrink-0 items-center justify-center text-ui-sm leading-none ${state === 'done' ? 'text-success' : 'text-danger'}`}>
      {state === 'done' ? '✓' : '✕'}
    </span>
  );
}
