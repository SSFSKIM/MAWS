// The org state's warning in the sidebar's header (board ticket 1331): the weekly re-sign has stopped, and past the day
// named every Mac refuses remote requests. Main decides when it stands (main/org/weekly.ts); this says it, with the one
// press that helps: the sign-in itself where that is what ended, else the Org settings, which name the cause and hold a
// sign-in's Cancel while one runs.
import { headWarningText } from '@shared/org/head-warning';
import { useNow } from '../app/use-now';
import { ipc } from '../ipc/client';
import { useHubAccess } from '../stores/hub-access';
import { useLayout } from '../stores/layout';

const WORDS = { signIn: 'Sign in again', signingIn: 'Signing in…', settings: 'Open Org settings' };
const ACTION = '-ml-1 rounded-sm px-1 text-accent outline-accent hover:bg-bg-hover focus-visible:outline-2';

const openOrg = () => useLayout.getState().openSettings('org');

// A sign-in that didn't start (another attempt runs, the folder is refused) is told by the Org settings.
async function signIn(): Promise<void> {
  const result = await ipc.invoke('org.signIn', undefined);
  if (!result.ok || !result.value.ok) openOrg();
}

export function OrgWarning() {
  const warning = useHubAccess((s) => s.warning);
  const signingIn = useHubAccess((s) => s.access === 'signing-in');
  const now = useNow();
  if (warning === null) return null;
  const lapsed = warning.why === 'sign-in';
  return (
    <div data-testid="org-warning" className="flex flex-col items-start gap-0.5 px-[19px] pb-2 text-ui-sm">
      <p role="status" className="m-0 text-warning">
        {headWarningText(warning, now)}
      </p>
      <button type="button" className={ACTION} onClick={lapsed && !signingIn ? () => void signIn() : openOrg}>
        {!lapsed ? WORDS.settings : signingIn ? WORDS.signingIn : WORDS.signIn}
      </button>
    </div>
  );
}
