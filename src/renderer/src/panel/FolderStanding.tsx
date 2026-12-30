// Why the folder a chat is set to gives a tool nothing, in the place of its content (RW9 F1, F2, F4): with the press that
// helps, which the line under the chat's heading then leaves to it (../sessions/offered-beside.ts).
import type { AppSessionId } from '@shared/graph/ids';
import { useShown } from '../app/shown';
import { useOffersBeside } from '../sessions/offered-beside';
import { Standing, type StandingState } from '../ui/standing';

export function FolderStanding({ appSessionId, state }: { appSessionId: AppSessionId; state: StandingState }) {
  const shown = useShown();
  useOffersBeside(appSessionId, shown && 'act' in state && state.act !== undefined);
  return <Standing state={state} />;
}
