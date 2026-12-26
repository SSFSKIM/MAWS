// Push state (ruling 5): `N ahead of <upstream>`, `Up to date with <upstream>` or `Not pushed`, and "Open on GitHub"
// when the upstream's remote is GitHub's, on the upstream's branch (derive.ts `githubUrl`). Hidden with no status (Environment says why) and on a detached head, where
// ahead and upstream mean nothing.
//
// E6 (E6 execution document, Design §6): the push text opens the Source control tool, and a second row says the PR's
// state (pr-line.ts) from `scm.status` and `scm.pr.state`, the queries the tool's header shares by key. The PR state is
// polled every 2 minutes while the row is shown and there is something to ask (trusted, a remote), asked again when the
// repository's head or refs move or a session's setup records trust (the app-level listener, `connectPanelEvents`), and
// on demand by Refresh. The card hands this row its session and that session's checkout (E11 W-D).
//
// The word cut (P39, P43): commits ahead and behind are marks, "↑2 ↓1", the sentence with the remote's name their
// accessible name and tooltip (what the press does stays the description); "Not pushed" and "Up to date with
// <upstream>" keep their words. A branch with no PR draws no PR row (the queries keep polling, so one that appears
// shows).
import { useEffect, useState } from 'react';
import { formatClock } from '@shared/app/date-format';
import type { AppSessionId } from '@shared/graph/ids';
import { ipc } from '../../ipc/client';
import { queryClient } from '../../ipc/query';
import { machineFor } from '../../ipc/machine';
import { entryOf, useGit } from '../../stores/git';
import { prStateKey, refreshPrState, scmStatusKey, usePrState, useScmStatus } from '../../tools/scm/queries';
import { openPullUrl } from '../../pulls/open';
import { openTerminal } from '../../tools/terminal';
import { Tip } from '../../ui/tip';
import { SUMMARY_COPY } from '../copy';
import { panelHost, usePanelHost } from '../host';
import { githubUrl, pushState } from './derive';
import { GH_INSTALL_URL, GH_SIGN_IN, INLINE_LINK, prLine, prStateBehind } from './pr-line';
import { actionClass, Row, Section } from './Section';

const SCM_TOOL_ID = 'source-control'; // E6's tool id (the tool's module stays out of the summary's graph)

export function PushState({ directory, appSessionId, embedded = false }: { directory: string; appSessionId: AppSessionId; embedded?: boolean }) {
  const status = useGit((s) => entryOf(s, machineFor(appSessionId), directory)?.status ?? null);
  const toolRegistered = usePanelHost((s) => s.tools.has(SCM_TOOL_ID));
  if (!status || status.branch === null) return null;
  const push = pushState(status);
  const url = githubUrl(status.remoteUrl, status.upstream);
  const sentence =
    push.kind === 'not_pushed'
      ? SUMMARY_COPY.notPushed
      : push.ahead > 0
        ? `${SUMMARY_COPY.ahead(push.ahead, push.upstream)}${push.behind > 0 ? SUMMARY_COPY.behind(push.behind) : ''}`
        : push.behind > 0
          ? SUMMARY_COPY.behindOnly(push.behind, push.upstream) // "Up to date" is a level branch's alone
          : SUMMARY_COPY.upToDate(push.upstream);
  const marks = push.kind === 'ahead' && (push.ahead > 0 || push.behind > 0) ? [push.ahead > 0 && SUMMARY_COPY.aheadMark(push.ahead), push.behind > 0 && SUMMARY_COPY.behindMark(push.behind)].filter(Boolean).join(' ') : null;
  const tip = marks === null ? null : sentence; // the words stand at rest otherwise
  const body = (
    <>
      <Row
        action={
          url && (
            <button type="button" className={actionClass} onClick={() => openExternal(url)}>
              {SUMMARY_COPY.openOnGitHub}
            </button>
          )
        }
      >
        {toolRegistered ? (
          // A-28 (WCAG 2.5.3): named by the sentence it shows, or its marks stand for; what it does is the accessible description
          <Tip content={tip} description={SUMMARY_COPY.openSourceControl}>
            <button
              type="button"
              aria-label={tip ?? undefined}
              className="block w-full truncate rounded-sm text-left tabular-nums outline-accent hover:text-accent focus-visible:outline-2"
              onClick={() => panelHost.addTool(SCM_TOOL_ID, { appSessionId })}
            >
              {marks ?? sentence}
            </button>
          </Tip>
        ) : marks === null ? (
          <span className="block truncate">{sentence}</span>
        ) : (
          <Tip content={tip}>
            <span role="img" aria-label={sentence} tabIndex={0} className="block w-fit truncate rounded-sm tabular-nums outline-accent focus-visible:outline-2">
              {marks}
            </span>
          </Tip>
        )}
      </Row>
      <PrRow appSessionId={appSessionId} directory={directory} branch={status.branch} />
    </>
  );
  return embedded ? body : <Section id="push">{body}</Section>;
}

function PrRow({ appSessionId, directory, branch }: { appSessionId: AppSessionId; directory: string; branch: string }) {
  // The queries the tool's header shares (tools/scm/queries.ts): the bounded poll and the rule for asking.
  const scm = useScmStatus(appSessionId);
  const pr = usePrState(appSessionId, { checkout: directory, branch, scm: scm.data });
  const [refreshing, setRefreshing] = useState(false);
  const behind = prStateBehind(scm.data, pr.data);
  useEffect(() => {
    if (behind) void queryClient.invalidateQueries({ queryKey: prStateKey(appSessionId, directory) });
  }, [behind, appSessionId, directory]);

  const line = prLine({ branch, scm: { data: scm.data, error: scm.error?.message }, pr: { data: pr.data, error: pr.error?.message } });
  if (line.kind === 'hidden' || line.kind === 'no_pr') return null; // the word cut (P43): no PR, no row

  // gh is asked again (the probe re-runs on `refresh: true`, keeping only a ready answer), and scm.status, whose gh and
  // trust the row reads, is re-read after it so it finds the new probe. Untrusted, there is nothing to ask gh: only
  // scm.status is re-read (an `untrusted` PR answer cached now would outlive the trust that follows).
  const refresh = async () => {
    setRefreshing(true);
    try {
      if (scm.data?.trusted) await refreshPrState(appSessionId, directory, ipc);
      await queryClient.invalidateQueries({ queryKey: scmStatusKey(appSessionId) });
    } finally {
      setRefreshing(false);
    }
  };
  const checkedAt = pr.data?.checkedAt ?? scm.data?.checkedAt;
  const checked = checkedAt ? SUMMARY_COPY.checkedAt(formatClock(Date.parse(checkedAt))) : null;
  const signedOut = line.kind === 'gh_unauthenticated' ? line.detail : null;

  return (
    <Row
      action={
        // the glyph's tooltip, a Tip the keyboard reaches (ticket 815): when it last asked, once it has (its description too),
        // else its name
        <Tip content={checked ?? SUMMARY_COPY.refreshPrState} description={checked}>
          <button
            type="button"
            aria-label={SUMMARY_COPY.refreshPrState}
            disabled={refreshing}
            onClick={() => void refresh()}
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 disabled:text-fg-faint disabled:hover:bg-transparent"
          >
            <RefreshIcon />
          </button>
        </Tip>
      }
    >
      {/* gh's own words on a signed-out CLI: the line's tooltip and description, the line taking the keyboard for them */}
      <Tip content={signedOut} description={signedOut}>
        <span data-testid="pr-line" tabIndex={signedOut ? 0 : undefined} className={`block truncate rounded-sm outline-accent focus-visible:outline-2 ${line.kind === 'pr' ? '' : 'text-fg-muted'}`}>
          {line.kind === 'untrusted' && SUMMARY_COPY.prUntrusted}
          {line.kind === 'gh_unsure' && SUMMARY_COPY.ghUnsure[line.why]}
          {line.kind === 'gh_missing' && (
            <>
              {`${SUMMARY_COPY.ghMissing} · `}
              <button type="button" className={INLINE_LINK} onClick={() => openExternal(GH_INSTALL_URL)}>
                {SUMMARY_COPY.install}
              </button>
            </>
          )}
          {line.kind === 'gh_unauthenticated' && (
            <>
              {`${SUMMARY_COPY.ghSignedOut} · `}
              <button type="button" className={INLINE_LINK} onClick={() => openTerminal({ appSessionId, cwd: directory, command: GH_SIGN_IN })}>
                {SUMMARY_COPY.signIn}
              </button>
            </>
          )}
          {line.kind === 'pr' && (
            <>
              <button type="button" className={INLINE_LINK} onClick={(event) => (!event.metaKey && openPullUrl(appSessionId, line.url)) || openExternal(line.url)}>
                {SUMMARY_COPY.prNumber(line.number)}
              </button>
              {line.details && ` · ${line.details}`}
            </>
          )}
          {line.kind === 'unavailable' && SUMMARY_COPY.prUnavailable(line.reason)}
        </span>
      </Tip>
    </Row>
  );
}

function RefreshIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round">
      <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v3h-3" />
    </svg>
  );
}

export function openExternal(url: string): void {
  void ipc.invoke('layout.openExternal', { url }).then((result) => {
    if (!result.ok) console.error('[panel] layout.openExternal failed', result.error);
  });
}
