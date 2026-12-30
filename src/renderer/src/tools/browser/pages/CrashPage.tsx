// E4a: a page whose renderer process went away (Design §15: `crashed`, with Reload, which loads the tab's URL into a
// fresh renderer) and a tab whose view could not be created (`failed`, with Retry: `reload` again, since with no view
// main loads the tab's URL and creating the view clears the failure; Decision Log 44 (c)). Both in the error page's frame.
// A tab whose page is on another machine and could not be brought here (P5 O7 M3; RW9 F5: any load of it) fails the same
// way: its heading names the port and machine, why is under it, and Try again asks for the port again.
import type { BrowserTab } from '@shared/browser/tab';
import { ipc } from '../../../ipc/client';
import { useLinkWords } from '../../../app/machine-mark';
import { closeTab, navigate } from '../actions';
import { BROWSER_COPY } from '../copy';
import { refusalWords, useNamed } from '../forward';
import { PAGE_BUTTON, PageFrame } from './PageFrame';

export function CrashPage({ tabId, reason }: { tabId: string; reason: string }) {
  return (
    <PageFrame page="crashed" heading={BROWSER_COPY.crashedHeading} summary={BROWSER_COPY.crashed(reason)}>
      <div className="mt-3">
        <button type="button" className={PAGE_BUTTON} onClick={() => navigate(tabId, 'reload')}>
          {BROWSER_COPY.reload}
        </button>
      </div>
    </PageFrame>
  );
}

export function ViewFailedPage({ tab: { tabId, canGoBack }, failed }: { tab: Pick<BrowserTab, 'tabId' | 'canGoBack'>; failed: NonNullable<BrowserTab['failed']> }) {
  const { message, forward } = failed;
  const machine = useNamed(forward?.machine ?? ipc.localMachine);
  const away = useLinkWords(forward?.machine ?? ipc.localMachine, machine);
  const retry = (label: string) => (
    <div className="mt-3">
      <button type="button" className={PAGE_BUTTON} onClick={() => navigate(tabId, 'reload')}>
        {label}
      </button>
    </div>
  );
  if (failed.unsent) {
    return (
      <PageFrame page="failed" heading={BROWSER_COPY.unsentHeading} summary={BROWSER_COPY.unsent[failed.unsent]}>
        <div className="mt-3">
          <button type="button" className={PAGE_BUTTON} onClick={() => (canGoBack ? navigate(tabId, 'back') : closeTab(tabId))}>
            {canGoBack ? BROWSER_COPY.unsentBack : BROWSER_COPY.unsentClose}
          </button>
        </div>
      </PageFrame>
    );
  }
  if (forward === undefined) {
    return (
      <PageFrame page="failed" heading={BROWSER_COPY.viewFailedHeading} summary={BROWSER_COPY.viewFailed(message)}>
        {retry(BROWSER_COPY.retry)}
      </PageFrame>
    );
  }
  const copy = BROWSER_COPY.forwarded;
  const { port, why } = forward;
  return (
    <PageFrame page="forward-failed" heading={port === null ? copy.refused(machine) : copy.failedHeading(port, machine)} summary={refusalWords(why, machine, away) ?? message}>
      {why !== 'unnamed' && retry(why === 'unasked' ? copy.open : copy.tryAgain)}
    </PageFrame>
  );
}
