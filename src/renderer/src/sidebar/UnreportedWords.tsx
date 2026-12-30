import { useNow } from '../app/use-now';
import { SeeMachine } from '../machine/See';
import { Tip } from '../ui/tip';
import { SIDEBAR } from './copy';
import { sinceOf, unreportedWords, type Unreported } from './unreported';

/** The machines nothing can be said for, in a line; one's name leads to its page, which says why. Said, never why: one that is off, asleep or out of reach is silent alike. */
export function UnreportedWords({ silent }: { silent: readonly Unreported[] }) {
  useNow(); // "since 11:40 PM" is "since yesterday" after midnight
  if (silent[0]?.older === true) return <>{unreportedWords(silent)}</>;
  if (silent.length === 1) {
    const [machine] = silent as [Unreported];
    // a long name gives way, never what is said of it; since when goes under it where there is no room beside it
    return (
      <>
        <span className="inline-flex max-w-full align-bottom">
          <SeeMachine machine={machine.ref} className="min-w-0 truncate">{machine.name}</SeeMachine>
          <span className="shrink-0 whitespace-pre"> {SIDEBAR.hasNotReported}</span>
        </span>
        {SIDEBAR.since(sinceOf(machine))}
      </>
    );
  }
  const all = silent.map((machine) => (machine.since === null ? machine.name : `${machine.name} (${SIDEBAR.since(sinceOf(machine)).trim()})`)).join(', ');
  return (
    <Tip side="bottom" content={all} description={all}>
      <span tabIndex={0}>{unreportedWords(silent)}</span>
    </Tip>
  );
}
