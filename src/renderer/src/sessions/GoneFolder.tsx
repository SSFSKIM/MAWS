// How a checkout that is gone is said (2026-12-23; the facts and the words are `gone-folder.ts`'s): in the place of a
// tool's body, over a tool that shows the offered checkout instead, and the session's pull requests, which outlive it.
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AppSessionId } from '@shared/graph/ids';
import { pullKey, pullUrl } from '@shared/graph/pull-request';
import type { SessionRecord } from '@shared/graph/session';
import type { ScmPrState } from '@shared/ipc/schema/scm';
import { useShown } from '../app/shown';
import { ipc } from '../ipc/client';
import { IpcCommandError, useCommand } from '../ipc/query';
import { SUMMARY_COPY } from '../panel/copy';
import { INLINE_LINK, prDetails } from '../panel/summary/pr-line';
import { openPullUrl } from '../pulls/open';
import { prStateKey } from '../tools/scm/queries';
import { STANDING_BUTTON } from '../ui/standing';
import { GONE, useGoneFolders, type Gone, type Offer } from './gone-folder';

const BACK = 'h-[26px] shrink-0 rounded-md border border-border-strong bg-bg px-2.5 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2';

// The module is loaded at the press: a tool's view that imported it would join the shell's cycle.
const newChatIn = (offer: Offer) => void import('../keymap/actions-runtime').then(({ newChat }) => newChat({ row: offer.projectId }));

/** The offer's button: the session's tools show that checkout, or a new chat starts there; with none, a line that says so. */
export function OfferButton({ appSessionId, gone, onTake }: { appSessionId: AppSessionId; gone: Gone; onTake?(): void }) {
  const { offer } = gone;
  if (offer === null) return <p className="m-0 text-ui-sm text-fg-muted">{GONE.noOffer}</p>;
  if (!offer.here) return <button type="button" className={STANDING_BUTTON} onClick={() => newChatIn(offer)}>{GONE.newChat}</button>;
  return <button type="button" className={STANDING_BUTTON} onClick={onTake ?? (() => useGoneFolders.getState().take(appSessionId, true))}>{GONE.show(offer)}</button>;
}

/** In the place of a tool's body, drawn as the five states are (../ui/standing.tsx): what is gone, its branch, and what may be shown instead. */
export function GoneNotice({ appSessionId, gone, children, button }: { appSessionId: AppSessionId; gone: Gone; children?: ReactNode; button?: ReactNode }) {
  return (
    <div role="status" data-gone-folder={gone.path} data-standing="nothing" className="flex h-full min-h-0 flex-col items-center justify-center gap-1 overflow-y-auto p-6 text-center text-ui">
      <p className="m-0 max-w-80 font-medium text-fg">{GONE.title(gone)}</p>
      <p className="m-0 font-mono text-ui-sm break-all text-fg-muted">{gone.path}</p>
      {gone.branch !== null && <p className="m-0 text-ui-sm break-all text-fg-muted">{SUMMARY_COPY.branch(gone.branch)}</p>}
      {children}
      {button ?? <OfferButton appSessionId={appSessionId} gone={gone} />}
    </div>
  );
}

/** Over a tool that shows the offered checkout: whose it is not, and the way back. */
export function OfferedFolder({ appSessionId, offered, children }: { appSessionId: AppSessionId; offered: Offer | null; children: ReactNode }) {
  if (offered === null) return <>{children}</>;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div role="status" data-offered-folder={offered.path} className="flex shrink-0 items-center gap-2 border-b border-border bg-bg-raised px-3 py-1.5 text-ui-sm text-fg">
        <span className="min-w-0 flex-1 wrap-anywhere">{GONE.showing(offered)}</span>
        <button type="button" className={BACK} onClick={() => useGoneFolders.getState().take(appSessionId, false)}>{GONE.back}</button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}

/**
 * The pull requests of a session whose checkout is gone: those its engine reported creating; with none, the one of the
 * branch recorded for the checkout, asked where the session ran. `sayNone`: say that the branch has none, too.
 */
export function GonePulls({ appSessionId, record, gone, sayNone = false }: { appSessionId: AppSessionId; record: SessionRecord; gone: Gone; sayNone?: boolean }) {
  const shown = useShown();
  const made = record.pullRequests ?? [];
  const states = useCommand('pulls.states', { pulls: made.map(({ repository, number }) => ({ repository, number })) }, { enabled: shown && made.length > 0, staleTime: 60_000 });
  const byBranch = useQuery<ScmPrState, IpcCommandError>({
    queryKey: prStateKey(appSessionId, gone.path),
    queryFn: async () => {
      const result = await ipc.invoke('scm.pr.state', { appSessionId, refresh: false });
      if (!result.ok) throw new IpcCommandError(result.error);
      return result.value;
    },
    enabled: shown && made.length === 0 && gone.branch !== null,
    staleTime: 60_000,
  });
  const link = (number: number, url: string, words: string) => (
    <>
      <button type="button" className={INLINE_LINK} onClick={(event) => (!event.metaKey && openPullUrl(appSessionId, url)) || void ipc.invoke('layout.openExternal', { url })}>
        {SUMMARY_COPY.prNumber(number)}
      </button>
      {words !== '' && ` · ${words}`}
    </>
  );
  if (made.length > 0) {
    const stands = new Map((states.data?.value ?? []).map((stand) => [pullKey(stand), stand.state]));
    return (
      <ul aria-label="Pull requests" className="m-0 flex list-none flex-col gap-0.5 p-0 text-ui-sm text-fg-muted">
        {made.map((pull) => {
          const state = stands.get(pullKey(pull));
          return <li key={pullKey(pull)} data-testid="gone-pull">{link(pull.number, pullUrl(pull), state === undefined ? '' : SUMMARY_COPY.prState[state])}</li>;
        })}
      </ul>
    );
  }
  // an older build there, or a checkout that moved on, answers for another branch: that is no answer about this one
  const answer = byBranch.data !== undefined && byBranch.data.branch === gone.branch ? byBranch.data : undefined;
  if (gone.branch === null || answer === undefined) return null;
  if (answer.pr !== null) return <p data-testid="gone-pull" className="m-0 text-ui-sm text-fg-muted">{link(answer.pr.number, answer.pr.url, prDetails(answer.pr))}</p>;
  if (!sayNone || (answer.error !== null && answer.error !== 'gh_missing' && answer.error !== 'gh_unauthenticated')) return null;
  if (answer.gh.state === 'missing' && answer.gh.unsure !== undefined) return null;
  const words = answer.error === null ? SUMMARY_COPY.noPr(gone.branch) : answer.error === 'gh_missing' ? SUMMARY_COPY.ghMissing : SUMMARY_COPY.ghSignedOut;
  return <p className="m-0 text-ui-sm text-fg-muted">{words}</p>;
}
