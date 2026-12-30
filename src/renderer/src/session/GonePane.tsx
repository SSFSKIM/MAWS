// RW4: a session's pane once access to it was taken away: why, and nothing of it. RW11 H3: where its machine is none of the
// person's any more, with what they wrote here and never sent, to read and to copy; nothing sends it.
import { useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import { useMachineLeft } from '../lane-b/access';
import { useWordsLeftHere } from '../lane-b/left-words';
import { LinkMiddleWords } from '../lane-b/link-status';
import { SECONDARY } from '../sessions/ui';

export function GonePane({ appSessionId, words, see = null }: { appSessionId: AppSessionId; words: string; see?: MachineRef | null }) {
  const left = useMachineLeft(appSessionId);
  const wrote = useWordsLeftHere(left ? appSessionId : null);
  if (wrote.length === 0) return <LinkMiddleWords phase="removed" words={words} see={see} />;
  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      <div className="min-h-24 flex-1">
        <LinkMiddleWords phase="removed" words={words} see={see} />
      </div>
      {wrote.map(({ said, text }, i) => (
        <Left key={`${i}:${text}`} said={said} text={text} />
      ))}
    </div>
  );
}

function Left({ said, text }: { said: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    void navigator.clipboard.writeText(text).then(
      () => setCopied(true),
      (error: unknown) => console.error('[session] the unsent words were not copied', error),
    );
  return (
    <section aria-label={said} className="thread-column flex flex-col gap-1 p-6 text-ui">
      <div className="flex items-center justify-between gap-3">
        <p className="m-0 text-ui-sm text-fg-muted">{said}</p>
        <button type="button" className={SECONDARY} onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <p data-left-words="" className="m-0 [overflow-wrap:anywhere] whitespace-pre-wrap text-fg select-text">{text}</p>
    </section>
  );
}
