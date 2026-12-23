// A place's one line where its components have nothing to draw (no such Mac, no sheet at an address, a record this
// build cannot read), with the way back to the place's list.
import type { Route } from '../addresses';
import { PageLink } from '../shell/link';

const QUIET_LINK = 'rounded-sm text-accent underline underline-offset-2 outline-accent pointer-coarse:min-h-11 focus-visible:outline-2';

export function Note({ text, testId, back, backText }: { text: string; testId: string; back: Route; backText: string }) {
  return (
    <div data-testid={testId} className="flex flex-col items-start gap-2 px-4 py-6 text-fg-muted">
      <p className="m-0">{text}</p>
      <PageLink to={back} className={QUIET_LINK}>
        {backText}
      </PageLink>
    </div>
  );
}
