// One side thread in its parent's Side pane (E3 execution document, Design §6): a header naming what the thread is
// about (a file or PR line opens its file at the line in the parent's context; a page URL is text until E4's browser
// exists) with Open as tab, then the thread itself as `SessionPane` draws any session: its transcript, docked request,
// holder notice, setup state and composer, no second implementation of any. One `SessionPane` per session: while a tab
// of the space shown is the thread's (Open as tab), in either place, the pane draws Go to tab instead, the place its tooltip, and closing that tab brings
// it back.
// While the pane draws the thread on screen it is published as shown, so the thread's unread mark clears as a main
// tab's would. A thread continued from side questions has no anchor to name: its header shows the opening question,
// read from the thread's own first prompt (the promotion message, whose tag parses to the `none` anchor `btw`). A `/btw`
// typed in the thread's composer answers under the thread, in this pane (the architect's ruling): the thread's own
// question view (`BtwView`, keyed by the thread) opens beneath it, and the header's toggle hides and shows it while the
// thread has side questions.
//
// P2-E1 (M3, D7): a thread a comment on an artifact element opened has "Show in artifact" (E2's "Show in deliverable")
// beside Open as tab: the parent's Artifacts tool opens on the artifact at its latest version (the thread may have
// written versions since the comment, and a viewer on the latest follows its next ones), and a card on this thread opens
// for that panel's viewer to claim and pin at the element, found again by its selector. P3-L M6b: an anchor stored
// before the cutover names its page on E2's scheme; its record id is the artifact's, so it re-docks the same way. Opening the tool takes the panel from this pane, so the
// pane stops drawing the thread and the card's host may claim it (CardHost.tsx). Hidden while a main tab shows the
// thread, where the card's own close rule would shut it at once.
//
// P2-F L146: a thread a comment on a page element opened has "Show in browser" while a pane of this window holds a tab
// on its page (the browser's dock, `comment/dock.ts`): a card on the thread opens for that pane's strip to claim by the
// page's URL (the host's `accepts`), with no caret (no pick position is stored). The Side pane cannot hand its panel to
// that pane as the artifact's re-dock does (the page shows in the main area), so while a browser card draws the
// thread the pane says so with Show here, which closes the card and draws the thread here again, as Go to tab does for a
// main tab.
//
// P2-F (the owner's ruling at P2-F's sitting, A5b.2): when Browser is a tool of this panel and the Side pane took its
// place, no pane holds the page, so "Show in browser" is not offered; while the page is still a tab of the thread's
// browser, "Reopen in browser" makes Browser the panel's tool again on that tab and opens the thread's card for the
// panel's pane to claim, as "Show in artifact" does for its viewer.
import { useEffect } from 'react';
import type { Anchor } from '@shared/anchor/anchor';
import type { AppSessionId } from '@shared/graph/ids';
import { tabId } from '@shared/ipc/schema/layout';
import { SessionPane } from '../session/SessionPane';
import { QUIET, SECONDARY } from '../sessions/ui';
import { Tip } from '../ui/tip';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { placeOfTab, shownKey } from '../stores/spaces';
import { useTranscriptStore } from '../transcript';
import type { Row } from '../transcript/model/rows';
import { BtwView } from './BtwView';
import { SIDE_COPY } from './copy';
import { hideSideChild, setInlineQuestions, showSideChild, sidePaneOf, useSidePane } from './store';
// E4d start
import { openBrowserUrl } from '../tools/browser/comment/actions';
import { COMMENT_COPY } from '../tools/browser/comment/copy';
// E4d end
// P2-E1 start (2026-10-09)
import { openArtifactInPanel } from '../tools/artifacts/ArtifactsTool'; // P3-L (M5b)
import { closeCard, openCard, targetOf, useCommentCard } from './card/store';
// P2-E1 end
import { usePageDock } from '../tools/browser/comment/dock'; // P2-F L146
// P2-F start: Reopen in browser
import { panelHost } from '../panel/host';
import { openFile } from '../tools/code/open-file'; // UX wave U6b-1: beside the chat, as every open
import { browserTool, type BrowserParams } from '../tools/browser/BrowserTool';
import { browserSessionOf } from '../tools/browser/comment/actions';
import { useBrowser } from '../tools/browser/store';
// P2-F end

const COPY = SIDE_COPY.pane;

// P2-E1 start (2026-10-09): the re-dock (D7)
function showInArtifact(parent: AppSessionId, child: AppSessionId, anchor: Anchor): void {
  const target = targetOf(anchor);
  if (target?.kind !== 'artifact-page') return;
  openArtifactInPanel(parent, target.artifactId); // P3-L: the panel's Artifacts tool, on the latest; activated, so this pane yields the panel
  openCard(anchor, { appSessionId: parent, phase: { kind: 'thread', child, echo: null }, claimMode: 'panel' });
}
// P2-E1 end

// P2-F L146: the card opens unclaimed, for the browser pane on its page to claim
const showInBrowser = (parent: AppSessionId, child: AppSessionId, anchor: Anchor): void =>
  openCard(anchor, { appSessionId: parent, phase: { kind: 'thread', child, echo: null } });

// P2-F: the thread's page as a tab of its browser's session, while this panel holds the Browser tool, else null
function usePanelPageTab(panel: AppSessionId, child: AppSessionId, pageUrl: string | null): { session: AppSessionId; tabId: string } | null {
  const session = browserSessionOf(child);
  const tabId = useBrowser((s) => (pageUrl === null ? null : (s.sessions.get(session)?.tabs.find((tab) => tab.url === pageUrl)?.tabId ?? null)));
  const holdsBrowser = useLayout((s) => s.effectivePanelTabs(panel).some((ref) => ref.toolId === browserTool.id));
  return tabId !== null && holdsBrowser ? { session, tabId } : null;
}

function reopenInBrowser(parent: AppSessionId, child: AppSessionId, anchor: Anchor, { session, tabId }: { session: AppSessionId; tabId: string }): void {
  panelHost.addTool<BrowserParams>(browserTool.id, { appSessionId: session, params: { tabId, appSessionId: session }, activate: true }); // this pane yields the panel
  openCard(anchor, { appSessionId: parent, phase: { kind: 'thread', child, echo: null }, claimMode: 'panel' });
}

// The first question of a promoted thread: the first `Q:` line of its promotion prompt (the user row whose anchor is
// the promotion's), wherever the prompt sits (a thread read from disk begins with the parent's copied history). The
// last such prompt is the thread's own: one promoted inside a promoted thread copies its parent's promotion first.
export function promotionQuestionOf(rows: readonly Row[]): string | null {
  const prompt = rows.findLast((row) => row.kind === 'user' && row.anchor?.kind === 'none' && row.anchor.locator === 'btw');
  if (prompt?.kind !== 'user') return null;
  const line = prompt.text.split('\n').find((l) => l.startsWith('Q: '));
  return line === undefined ? null : line.slice(3).trim() || null;
}

/** `named`: what its parent's conversation names it, until its record is here (RW10 G10: a thread on another machine). */
export function ThreadView({ parent, child, visible, named = null }: { parent: AppSessionId; child: AppSessionId; visible: boolean; named?: { label: string | null; openedBy: 'comment' | 'btw' | null } | null }) {
  const lineage = useSessions((s) => s.records.get(child)?.lineage ?? null);
  const promoted = lineage?.openedBy === 'btw';
  const question = useTranscriptStore((s) => (promoted ? promotionQuestionOf(s.entries[child]?.rows ?? []) : null));
  const childTab = tabId({ kind: 'session', appSessionId: child });
  const inTab = useLayout((s) => placeOfTab(s, shownKey(s), childTab) !== null);
  // P2-F L146: a browser card draws the thread (the re-dock's, or a pick's card left open)
  const inCard = useCommentCard((s) => s.open !== null && s.open.host === 'browser' && s.open.phase.kind === 'thread' && s.open.phase.child === child);
  const drawn = visible && !inTab && !inCard;
  const questionsOpen = useSidePane((s) => sidePaneOf(s, child).inlineQuestions);
  const asked = useSidePane((s) => (sidePaneOf(s, child).exchanges?.length ?? 0) > 0);

  useEffect(() => {
    if (!drawn) return;
    showSideChild(parent, child);
    return () => hideSideChild(parent, child);
  }, [drawn, parent, child]);

  const anchor = lineage?.anchor ?? null;
  const label = SIDE_COPY.label(anchor?.label ?? named?.label ?? null, lineage?.openedBy ?? named?.openedBy ?? null);
  const path = anchor?.path;
  // E4d start
  const pageUrl = anchor?.kind === 'browser-element' ? anchor.pageUrl : undefined;
  // E4d end
  const redockTarget = anchor === null ? undefined : targetOf(anchor)?.kind;
  const redocks = anchor !== null && redockTarget === 'artifact-page'; // P2-E1: an artifact element on an artifact's page (P3-L: E2's scheme's too)
  const pageDock = usePageDock(pageUrl ?? null); // P2-F L146: a pane of this window on the thread's page
  const panelPage = usePanelPageTab(parent, child, pageUrl ?? null); // P2-F: the page, a tab the panel's Browser holds

  return (
    <div data-side-thread-view={child} className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <div className="min-w-0 flex-1">
          {path !== undefined ? (
            // board ticket 815: where in the file, the button's tip and description
            <Tip content={anchor?.locator} description={anchor?.locator}>
              <button
                type="button"
                onClick={() => void openFile(parent, path, anchor?.line ?? null)}
                className="max-w-full truncate rounded-sm font-mono text-ui-sm text-fg outline-accent hover:underline focus-visible:outline-2"
                aria-label={COPY.openFile(label)}
              >
                {label}
              </button>
            </Tip>
          ) : (
            <p className="m-0 truncate font-mono text-ui-sm text-fg">{label}</p>
          )}
          {/* E4d start: a page element's URL is a button opening the page in the parent's browser, where the commented tab
              lives (E4d execution document, Design §10): `child` maps to its own parent there, as the chip in its transcript
              does, even when `parent` is itself a thread; E3's text line for any other anchor's URL, moved inside the block */}
          {pageUrl !== undefined ? (
            <Tip content={COMMENT_COPY.openInBrowser} description={COMMENT_COPY.openInBrowser}>
              <button
                type="button"
                onClick={() => openBrowserUrl(child, pageUrl)}
                className="block max-w-full truncate rounded-sm text-left text-ui-sm text-fg-muted outline-accent hover:text-fg hover:underline focus-visible:outline-2"
              >
                {pageUrl}
              </button>
            </Tip>
          ) : (
            anchor?.pageUrl !== undefined && <p className="m-0 truncate text-ui-sm text-fg-muted" title={anchor.pageUrl}>{anchor.pageUrl}</p>
          )}
          {/* E4d end */}
          {question !== null && (
            <p data-side-question="" className="m-0 truncate text-ui-sm text-fg-muted" title={question}>
              {question}
            </p>
          )}
        </div>
        {!inTab && !inCard && (questionsOpen || asked) && (
          // board ticket 815: its tip, which its name already says
          <Tip content={COPY.questionsTitle}>
            <button
              type="button"
              aria-pressed={questionsOpen}
              aria-label={COPY.questionsLabel}
              className={`${QUIET} text-ui-sm aria-pressed:bg-bg-active aria-pressed:text-fg`}
              onClick={() => setInlineQuestions(child, !questionsOpen)}
            >
              {COPY.questions}
            </button>
          </Tip>
        )}
        {/* P2-E1 start (2026-10-09) */}
        {!inTab && redocks && (
          <button type="button" className={`${QUIET} text-ui-sm`} onClick={() => showInArtifact(parent, child, anchor)}>
            {COPY.showInArtifact}
          </button>
        )}
        {/* P2-E1 end */}
        {!inTab && !inCard && pageDock !== null && anchor !== null && (
          <button type="button" className={`${QUIET} text-ui-sm`} onClick={() => showInBrowser(parent, child, anchor)}>
            {COPY.showInBrowser}
          </button>
        )}
        {!inTab && !inCard && pageDock === null && panelPage !== null && anchor !== null && (
          <button type="button" className={`${QUIET} text-ui-sm`} onClick={() => reopenInBrowser(parent, child, anchor, panelPage)}>
            {COPY.reopenInBrowser}
          </button>
        )}
        {!inTab && (
          <button type="button" className={`${QUIET} text-ui-sm`} onClick={() => useLayout.getState().openSession(child, { here: true })}>
            {COPY.openAsTab}
          </button>
        )}
      </header>
      {/* the word cut (P424): a thread drawn elsewhere draws its button alone, the sentence its tooltip and description */}
      {inTab ? (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <Tip content={COPY.shownInTab} description={COPY.shownInTab}>
            <button type="button" className={SECONDARY} onClick={() => useLayout.getState().activateTab(childTab)}>
              {COPY.goToTab}
            </button>
          </Tip>
        </div>
      ) : inCard ? (
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <Tip content={COPY.shownInCard} description={COPY.shownInCard}>
            <button type="button" className={SECONDARY} onClick={() => closeCard()}>
              {COPY.showHere}
            </button>
          </Tip>
        </div>
      ) : (
        <>
          <div className="min-h-0 flex-1">
            <SessionPane appSessionId={child} paneIndex={1} />
          </div>
          {questionsOpen && (
            <div className="flex h-[45%] min-h-[180px] shrink-0 flex-col border-t border-border">
              <BtwView parent={child} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
