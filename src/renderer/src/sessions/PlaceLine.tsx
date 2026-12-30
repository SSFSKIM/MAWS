// Under the heading of a chat set to another machine (RW9 F2): where it works there, and in that line's place what keeps
// it from working, with the one press that helps (./folder-words.ts's `placeWords`). It is there for as long as the chat
// is set to a machine, so no state of the place moves the box the person types in.
import type { AppSessionId } from '@shared/graph/ids';
import { SeeAway } from '../machine/See';
import { discardChat } from '../keymap/actions-runtime';
import { openChosenFolder } from './chosen-folder';
import { placeWords } from './folder-words';
import { chooseAnother } from './open-folder';
import { useOfferedBeside } from './offered-beside';
import { usePlaceState } from './place-state';

const PRESS = 'shrink-0 rounded-sm text-fg underline decoration-border-strong underline-offset-3 outline-accent hover:decoration-fg focus-visible:outline-2';

export function PlaceLine({ appSessionId }: { appSessionId: AppSessionId }) {
  const state = usePlaceState(appSessionId);
  const beside = useOfferedBeside(appSessionId);
  if (state === null) return null;
  const { words, on, act } = placeWords(state);
  const quiet = state.is === 'here' || state.is === 'waiting';
  const run = () => {
    if (act?.does === 'again') void openChosenFolder(appSessionId, act.open === true ? { open: true } : {});
    else if (act?.does === 'choose') void chooseAnother(appSessionId);
    else if (act?.does === 'discard') void discardChat(appSessionId);
  };
  return (
    <p role="status" data-place-line={state.is === 'no' ? state.what : state.is} className="m-0 flex min-h-5 min-w-0 items-baseline gap-2 px-1 pb-3 text-ui text-fg-muted">
      <span title={quiet ? (state.path ?? undefined) : undefined} className={quiet ? 'flex min-w-0' : 'min-w-0 wrap-anywhere'}>
        {quiet ? <span className="truncate">{words}</span> : words}
        {on !== undefined && <span className="max-w-3/5 shrink-0 truncate whitespace-pre">{on}</span>}
      </span>
      {act !== null && (act.does === 'discard' || !beside) && (
        <button type="button" onClick={run} className={PRESS}>
          {act.label}
        </button>
      )}
      {(state.is === 'away' || state.is === 'left') && <SeeAway machine={state.machine} className="shrink-0" />}
    </p>
  );
}
