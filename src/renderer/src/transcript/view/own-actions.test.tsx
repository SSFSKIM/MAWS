// A standalone Markdown surface reaches none of the host's actions (docs/doperpowers/plans/2026-11-28-task-board-b2-
// local-page.md §15, H8): the question sheet's Markdown and the Task Board's are mounted under an ambient context whose
// every action, the optional ones included, is set, and the Markdown they draw reads none of them. The ambient object is
// built from TranscriptActions' own keys (`satisfies Record<keyof TranscriptActions, true>` fails to compile until a key
// added later is listed), so a new action is held off these surfaces by the type, not by a list someone must remember.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SheetMarkdown } from '../../sheet/SheetMarkdown';
import { fixtureHost } from '../../sheet/test-support/fixture-host';
import { TaskMarkdown } from '../../task-board/TaskMarkdown';
import { NO_ACTIONS, setHostActions, TranscriptActionsProvider, useTranscriptContext, type TranscriptActions } from './context';

const seen = vi.hoisted(() => ({ actions: [] as unknown[] }));
// The Markdown, as a probe of the actions its context gives it
vi.mock('./markdown/Markdown', () => ({
  Markdown: function Probe() {
    seen.actions.push(useTranscriptContext().actions);
    return null;
  },
}));

const EVERY_KEY = Object.keys({
  openSubagent: true, openFullLog: true, reviewChanges: true, openCommit: true, openFile: true, readPicture: true, openExternal: true, editAndResubmit: true, editPrompt: true,
  loadSpill: true, openAsk: true, openDelivered: true, revealDelivered: true, openSheet: true, openTaskBoard: true, openSideThread: true, replyToPeer: true, peerReplies: true,
  openArtifact: true, openArtifactTab: true, showOpenArtifactTab: true, undeleteArtifact: true, openBrowserUrl: true, openBrowserTab: true, userRowMark: true,
  droppedRowMark: true, outputAction: true, renderBlockedCall: true, forkFrom: true, useRunningLaunch: true, known: true,
} satisfies Record<keyof TranscriptActions, true>) as (keyof TranscriptActions)[];
// Every key set, each to a value of its own that nothing else holds
const AMBIENT = Object.fromEntries(EVERY_KEY.map((key) => [key, vi.fn()])) as unknown as Required<TranscriptActions>;

afterEach(() => {
  cleanup();
  setHostActions(NO_ACTIONS);
  seen.actions = [];
});

const surfaces = {
  SheetMarkdown: () => <SheetMarkdown markdown="text" references={[]} host={fixtureHost()} onReference={() => {}} />,
  TaskMarkdown: () => <TaskMarkdown markdown="text" host={{ openLink: () => {} }} />,
};

describe.each(Object.entries(surfaces))('%s', (_, Surface) => {
  it('reads none of the ambient actions: the host’s and a provider’s, every key of the type', () => {
    setHostActions(AMBIENT);
    render(
      <TranscriptActionsProvider actions={AMBIENT}>
        <Surface />
      </TranscriptActionsProvider>,
    );
    expect(seen.actions.length).toBeGreaterThan(0);
    for (const actions of seen.actions as Record<string, unknown>[]) {
      const reached = EVERY_KEY.filter((key) => actions[key] === AMBIENT[key]);
      expect(reached).toEqual([]);
      for (const key of EVERY_KEY) expect(actions[key]).toBe(NO_ACTIONS[key]);
    }
  });
});
