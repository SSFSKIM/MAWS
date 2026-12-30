// What a tab shows, wherever it stands (session tabs, 2026-12-22): a tool's own view, or a tab of the main area's kinds
// under its editor's header. Only `TabOutlet` draws it, so one tab has one body.
import { useMemo } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { TabSet, MainTabRef, TabRef } from '@shared/ipc/schema/layout';
import { sessionOfSpace, toSide, type SpaceKey } from '@shared/layout/spaces';
import { Diagnostics } from '../app/Diagnostics';
import { useSlot } from '../app/slots';
import { IconButton, MaximizeIcon, RestoreIcon } from '../app/IconButton';
import { ArtifactTab } from '../library/ArtifactTab'; // P3-L
import { ChannelView } from '../channel/ChannelView'; // P5 O8 M7a
import { useRemoteTranscriptHold } from '../lane-b/transcript-hold'; // P5 O15 M2b
import { useAccessGone } from '../lane-b/access'; // RW4
import { useRemoteView } from '../lane-b/remote-session'; // RW4
import { LinesAtFoot, LinesUnder } from '../intents/IntentLines'; // RW6
import { LinkMiddleWords, LinkStatusLine, SavedAgeSaid, usePaneToKeep, useTabLine } from '../lane-b/link-status'; // the UX wave, U9
import { EditorHostScopeContext, useEditorHostRegistration, type EditorHostScope } from '../panel/editor-host'; // P3-G
import { EditorHeader } from '../panel/PanelHeader'; // P3-G
import { ToolBody } from '../panel/ToolBody';
import { useWhatWaits } from '../session/offline/what-waits'; // the hosted store's H8
import { WhatWaitsHere } from '../session/offline/WhatWaitsHere'; // the hosted store's H8
import { GonePane } from '../session/GonePane';
import { SessionPane } from '../session/SessionPane';
import { cardSession, expandPane } from '../shell/floating'; // P3-G; P4-B3: expandPane
import { ShowChat } from '../shell/ShowChat'; // UX wave U10b (O-43): Show chat, before Restore split
import type { BodyPlace } from '../shell/tab-bodies';
import { useLayout } from '../stores/layout';
import { currentSet, floatingPane, paneShowsSession } from '../stores/layout-model';
import { GuestHeader } from './GuestHeader';

type PaneIndex = 0 | 1;
// A conversation in the right sidebar is laid out as one in a split's second pane.
const paneOf = (place: BodyPlace): PaneIndex => (place === 'side' ? 1 : place);

export function TabBody({ space, tab, place, shown }: { space: SpaceKey; tab: TabRef; place: BodyPlace; shown: boolean }) {
  const gone = useAccessGone(contentOf(space, tab));
  if (gone !== null) return <LinkMiddleWords phase="removed" words={gone} />;
  if (tab.kind === 'tool') return <ToolBody tab={toSide(tab)} appSessionId={sessionOfSpace(space)} visible={shown} />;
  return <MainTabBody space={space} tab={tab} place={place} />;
}

/** RW4: the session whose content a tab beside its chat shows, which goes with the access to it; null for a tab that shows none (the chat's own tab says so itself, under its header). */
function contentOf(space: SpaceKey, tab: TabRef): AppSessionId | null {
  switch (tab.kind) {
    case 'agent':
    case 'diff':
      return tab.appSessionId;
    case 'file':
      return tab.appSessionId ?? sessionOfSpace(space);
    case 'artifact':
    case 'tool':
      return sessionOfSpace(space);
    default:
      return null;
  }
}

// P3-G (§D2.4, X32): the tab's body renders in its tab's scope, and a body that registers there gets the pane
// header's row above it (no region controls). The wrapper is always drawn, so a registration arriving never remounts the
// body; with none, the row is absent and the content fills the panel as before.
function MainTabBody({ space, tab, place }: { space: SpaceKey; tab: MainTabRef; place: BodyPlace }) {
  const scope = useMemo<EditorHostScope>(() => ({ surface: 'main', space, tabId: tab.id }), [space, tab.id]);
  const guest = tab.kind === 'session' && tab.appSessionId !== space ? tab.appSessionId : null;
  return (
    <EditorHostScopeContext.Provider value={scope}>
      <div className="flex h-full min-h-0 flex-col">
        {guest !== null && <GuestHeader appSessionId={guest} />}
        <TabHeader scope={scope} place={place} />
        <div className="relative min-h-0 flex-1">
          <TabContent tab={tab} scope={scope} paneIndex={paneOf(place)} />
        </div>
      </div>
    </EditorHostScopeContext.Provider>
  );
}

function TabHeader({ scope, place }: { scope: EditorHostScope; place: BodyPlace }) {
  const registration = useEditorHostRegistration(scope);
  return registration && <EditorHeader title={registration.title} registration={registration} scope={scope} controls={place !== 'side' && <PaneControls paneIndex={place} />} />;
}

/** The header row of a tool that registers one, while it stands in the main area (the sidebar's groups draw their own). */
export function ToolHeader({ tabId, paneIndex }: { tabId: string; paneIndex: PaneIndex }) {
  const scope: EditorHostScope = { surface: 'panel', tabId };
  const registration = useEditorHostRegistration(scope);
  return registration && <EditorHeader title={registration.title} registration={registration} scope={scope} controls={<PaneControls paneIndex={paneIndex} />} />;
}

function PaneControls({ paneIndex }: { paneIndex: PaneIndex }) {
  const expand = useLayout((s) => expandOf(currentSet(s.main), paneIndex));
  return expand && <><ShowChat host="split" /><ExpandButton expand={expand} paneIndex={paneIndex} /></>;
}

// P4-B3 (X32 amendment; its Decision Log 12): the pane header's Expand, drawn by the main surface for every editor that
// registers (no editor registers it). Shown while the other pane shows a session ("Expand pane": the session floats into
// the split's card and this pane takes the area), or pressed while the other pane floats ("Restore split"); else absent.
// P4-B3x: Expand also folds the right panel, and Restore split opens it again (`expandPane`).
type Expand = 'expand' | 'restore';
function expandOf(set: TabSet, pane: PaneIndex): Expand | null {
  if (set.panes.length !== 2) return null;
  const other: PaneIndex = pane === 0 ? 1 : 0;
  const floated = floatingPane(set);
  if (floated === other) return 'restore';
  return floated === null && paneShowsSession(set, other) ? 'expand' : null;
}

function ExpandButton({ expand, paneIndex }: { expand: Expand; paneIndex: PaneIndex }) {
  return (
    <IconButton label={expand === 'restore' ? 'Restore split' : 'Expand pane'} action="main.expandArtifactPane" pressed={expand === 'restore'} onClick={() => expandPane(paneIndex)}>
      {expand === 'restore' ? <RestoreIcon /> : <MaximizeIcon />}
    </IconButton>
  );
}

function TabContent({ tab, scope, paneIndex }: { tab: MainTabRef; scope: EditorHostScope; paneIndex: PaneIndex }) {
  switch (tab.kind) {
    case 'session':
      return <SessionTab tab={tab} paneIndex={paneIndex} />;
    case 'agent':
      return <AgentTab tab={tab} paneIndex={paneIndex} />;
    case 'file':
      return <FileTab tab={tab} />;
    case 'diff':
      return <DiffTab tab={tab} />;
    case 'diagnostics':
      return (
        <div className="h-full overflow-auto">
          <Diagnostics />
        </div>
      );
    case 'artifact': // P3-L: one artifact in its kind's editor
      return <ArtifactTab tab={tab} scope={scope} />;
    case 'browser': // E4a
      return <BrowserTab tab={tab} />;
    case 'channel': // P5 O8 M7a: the project's channel, held while the tab's content is mounted
      return <ChannelView project={tab.project} />;
  }
}

// P3-G (§D1.4): while the panel floats, the floating card is the only mount of the session it draws (one composer per
// session, one focus target); the main region is at 0 px and inert then, so nothing is lost on screen. Held through the
// pill too, so closing and reopening the card does not remount the pane behind it. (P4-B3: the split's card draws a
// pane's session the main area no longer renders, so this holds there with nothing to hide.)
// P5 O15 M2b: a remote lane B session's tab holds its transcript while it is mounted, so a pane that unmounts and mounts
// again rejoins it rather than reading the whole history again (lane-b/transcript-hold.ts).
// The UX wave, U9 (the ticket on a pane kept through a link's loss, O-39; amending P5 Decision Log 28's T5): a pane that has something to keep stays mounted whatever
// its machine's link does, one status line above it carrying the phase's words; only a tab that has never had such a pane
// in this run says them in its middle, until the link is up (lane-b/link-status.tsx). The pane sits in the same place of
// the tree whether or not the line shows, so the line coming and going never remounts it.
// The hosted store's H8 (session/offline): while its Mac is offline, what waits there is drawn under that line, over the
// chat this window has read, or as the whole of the tab where it has read none.
export function SessionTab({ tab, paneIndex }: { tab: Extract<MainTabRef, { kind: 'session' }>; paneIndex: PaneIndex }) {
  const inCard = useLayout((s) => cardSession(s) === tab.appSessionId);
  const line = useTabLine(tab.appSessionId);
  const view = useRemoteView(tab.appSessionId);
  useRemoteTranscriptHold(tab.appSessionId, line.gone === null);
  const keeps = usePaneToKeep(tab.appSessionId);
  const { waits, onAt } = useWhatWaits(tab.appSessionId, line.phase === 'offline'); // H8
  if (line.gone !== null) return inCard ? null : <GonePane appSessionId={tab.appSessionId} words={line.gone} see={line.see} />;
  if (line.phase !== 'up' && line.words !== null && !keeps && waits === null) {
    const middle = <LinkMiddleWords phase={line.phase} words={line.words} see={line.see} />;
    return inCard ? middle : <LinesUnder appSessionId={tab.appSessionId}>{middle}</LinesUnder>; // the card's pane draws them
  }
  const page = waits?.page === true;
  return (
    <div data-view={view?.state} data-pane-top className="flex h-full min-h-0 flex-col">
      {line.words !== null && !page && <LinkStatusLine phase={line.phase} words={line.words} see={line.see} />}
      {waits !== null && <WhatWaitsHere appSessionId={tab.appSessionId} waits={waits} onAt={onAt} />}
      {page && !inCard && <LinesAtFoot appSessionId={tab.appSessionId} />}
      {!page && <div className="min-h-0 flex-1">{inCard ? <div data-session-in-card className="h-full" /> : <SavedAgeSaid value><SessionPane appSessionId={tab.appSessionId} paneIndex={paneIndex} /></SavedAgeSaid>}</div>}
    </div>
  );
}

// A child agent's transcript in the main area (C6's child variant): the transcript slot alone, since nobody types to a
// child.
function AgentTab({ tab, paneIndex }: { tab: Extract<MainTabRef, { kind: 'agent' }>; paneIndex: PaneIndex }) {
  const Transcript = useSlot('transcript');
  // eslint-disable-next-line react-hooks/static-components -- registered once at composition, not created in render
  return <Transcript appSessionId={tab.appSessionId} agentId={tab.agentId} paneIndex={paneIndex} />;
}

function FileTab({ tab }: { tab: Extract<MainTabRef, { kind: 'file' }> }) {
  const Slot = useSlot('fileTab');
  // eslint-disable-next-line react-hooks/static-components -- registered once at composition, not created in render
  return <Slot tab={tab} />;
}

function DiffTab({ tab }: { tab: Extract<MainTabRef, { kind: 'diff' }> }) {
  const Slot = useSlot('diffTab');
  // eslint-disable-next-line react-hooks/static-components -- registered once at composition, not created in render
  return <Slot tab={tab} />;
}

// E4a start: one of a session's browser tabs (X14), the slot E4a registers.
function BrowserTab({ tab }: { tab: Extract<MainTabRef, { kind: 'browser' }> }) {
  const Slot = useSlot('browserTab');
  // eslint-disable-next-line react-hooks/static-components -- registered once at composition, not created in render
  return <Slot tab={tab} />;
}
// E4a end
