// What a tab is called and marked with, in either row of a session's space (session tabs, 2026-12-22): one label for every
// kind, so a tab reads the same wherever it stands.
import type { ComponentType, Ref } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { MainTabRef, PanelTabRef, TabRef } from '@shared/ipc/schema/layout';
import { toSide } from '@shared/layout/spaces';
import { FileIcon } from '../app/IconButton';
import { useShownOffline } from '../app/machine-mark'; // the UX wave, U9
import { readable, useWhileShown } from '../app/shown'; // perf-under-load M7
import { BRIDGED_LINE, calmWaiting, heldLine, isActionable, type WaitingTone } from '../attention/derive'; // P5 O9
import { glyphFor, listedGlyph, MESSAGE_BACK, outOfReach, withBack, type Glyph } from '../attention/glyph';
import { GlyphMark } from '../attention/GlyphMark';
import { useChannelTitle } from '../channel/title'; // P5 O8 M7a
import { ipc } from '../ipc/client';
import { useUnstartedTitle } from '../keymap/actions-runtime';
import { LIBRARY_COPY } from '../library/copy';
import { useArtifactTitle } from '../library/store';
import { instanceOf, usePanelHost } from '../panel/host';
import { useSessionControls } from '../session/controls/controls-for'; // P5 O9
import { listedStateOf, saysItWaits } from '../sessions/listed-state';
import { digestOf, toldOf } from '../sessions/told'; // RW10 G3
import { displayTitle } from '../sessions/title';
import { selectPendingOf, useAttention } from '../stores/attention';
import { useMessageBack } from '../stores/intents'; // RW6
import { useLayout } from '../stores/layout';
import { paramsHoldFile } from '../stores/layout-model';
import { useSessions } from '../stores/sessions';
import { shownKey, toolRefs } from '../stores/spaces';
import { BROWSER_COPY } from '../tools/browser/copy';
import { useBrowserTitle } from '../tools/browser/store';
import { EDITOR_COPY } from '../tools/code/copy';
import { fileKey, fileOfTab, FILES_TOOL_ID, machineOfHeld } from '../tools/code/files/tabs';
import { useDocument, useViewer } from '../tools/code/viewer/viewer-store';
import { ArtifactsIcon, BrowserIcon, CardsIcon, ProjectsIcon, ReviewIcon, TasksIcon } from '../ui/workspace-icons';

const attentionStore = readable(useAttention); // perf-under-load M7: the store as `useWhileShown` reads it
const sessionsStore = readable(useSessions); // perf-under-load M7: the store as `useWhileShown` reads it

export interface TabLabel {
  title: string;
  secondary: string | null;
  glyph: Glyph | null;
  waiting?: WaitingTone;
  file: boolean; // it shows a file, marked by the file glyph (the word cut, W13: its extension is in its name)
  path?: string; // that file's, its tab's tooltip
  icon?: ComponentType<{ className?: string }>; // a tool's
  by?: string; // who made what it shows (a mod's pane): in its tooltip and accessible name, never drawn
  short?: string; // drawn in the icon's stead where the icon would stand alone, being that of others too
  tool?: boolean; // drawn as its icon alone behind the front one while its row is tight
  preview?: boolean; // Files' preview tab, in italics
  dirty?: boolean; // a file with unsaved edits
}

const basename = (path: string) => path.split('/').filter(Boolean).at(-1) ?? path;

// A session tab's label: the record's title and glyph; with no record, its listed row's title (P5 O9 M9: another
// machine's terminal session, which has its row alone) and glyph. Without either, the title the tab last knew (P5 O6 M2: a
// session of a machine not loaded in this run), else an unstarted session's, titled through `registerUnstartedTitle`,
// without a glyph.
// perf-under-load M7, review round 1 (board 951): the label holds still while the window is hidden, and reads once on return.
function useSessionLabel(appSessionId: AppSessionId, lastKnown?: string): TabLabel {
  const record = useWhileShown(sessionsStore, (s) => s.records.get(appSessionId));
  const digest = useWhileShown(sessionsStore, (s) => digestOf(s, appSessionId));
  const unread = useWhileShown(sessionsStore, (s) => toldOf(s, appSessionId)?.parts.reading?.unread === true);
  const listing = useWhileShown(sessionsStore, (s) => s.listed.get(appSessionId)); // P5 O7 M10: a remote lane B record's state (`listedStateOf`)
  const pending = useWhileShown(attentionStore, (s) => selectPendingOf(s, appSessionId));
  const greyed = useWhileShown(attentionStore, (s) => s.greyed.has(appSessionId));
  const answerable = useWhileShown(attentionStore, (s) => s.answerable); // H8: of a greyed session's items, those that are not
  const unstarted = useUnstartedTitle(appSessionId);
  const fallback = lastKnown ?? unstarted.title;
  const remote = record || (digest !== undefined && digest.phase !== 'foreign') ? (saysItWaits(digest, listing) ? 'waiting' : listedStateOf(digest, listing)) : listing?.state;
  const live = greyed ? pending.filter((item) => answerable.has(item.id)) : pending;
  const back = useMessageBack(appSessionId);
  const waiting = !record?.archived && (live.some(isActionable) || (!greyed && remote === 'waiting'));
  const glyph = record ? glyphFor(record, digest ?? null, pending, listing) : listing ? listedGlyph(listing, pending, digest, unread) : null;
  const away = useShownOffline(appSessionId === '' ? null : appSessionId);
  const shown = glyph === null ? null : withBack(away ? outOfReach(glyph) : glyph, back);
  return {
    title: record ? displayTitle(record) : listing?.title.trim() || fallback,
    secondary: null,
    glyph: shown,
    waiting: waiting ? (calmWaiting(live) ? 'calm' : 'warning') : shown === MESSAGE_BACK ? 'warning' : undefined,
    file: false,
  };
}

// A tool's name as a tab of the shown space (session tabs): its title, numbered while the space has another tab of it, and
// what it says of itself after it (`setTitle`); a tab of Files that holds a file is that file's.
function useToolLabel(tab: PanelTabRef | null): TabLabel {
  const tool = usePanelHost((s) => (tab === null ? undefined : (s.tools.get(tab.toolId) ?? (s.version >= 0 ? instanceOf(tab.id)?.tool : undefined))));
  const suffix = usePanelHost((s) => (tab === null ? null : (s.titles[tab.id] ?? null)));
  const number = usePanelHost((s) => (tab === null ? undefined : s.numbers[tab.id]));
  const several = useLayout((s) => tab !== null && toolRefs(s, shownKey(s)).filter((ref) => ref.toolId === tab.toolId && !paramsHoldFile(s.panelParams[ref.id])).length > 1);
  const params = useLayout((s) => (tab === null ? undefined : s.panelParams[tab.id]));
  const session = useLayout((s) => s.shown);
  const named = usePanelHost((s) => (tab === null ? undefined : s.names[tab.id]));
  const file = tab?.toolId === FILES_TOOL_ID ? fileOfTab(params) : null;
  const doc = useDocument(session, file === null ? null : fileKey(machineOfHeld(file, session), file.file));
  const dirty = useViewer((s) => doc !== null && (s.entries.get(doc)?.dirty ?? false));
  if (file !== null) return { title: basename(file.file), secondary: null, glyph: null, file: true, path: file.file, tool: true, preview: file.preview === true, dirty };
  if (named !== undefined) return { title: named.title, secondary: null, by: named.by, short: named.short, glyph: null, file: false, icon: named.icon ?? tool?.icon, tool: true };
  const title = tool?.title ?? tab?.toolId ?? '';
  return { title: several && number !== undefined && tool?.menu !== false ? `${title} ${number}` : title, secondary: suffix, glyph: null, file: false, icon: tool?.icon, tool: true };
}

const mainTab = (tab: TabRef): MainTabRef | null => (tab.kind === 'tool' ? null : tab);

/** What a tab of the shown space is called and marked with, whichever place its row is in. */
export function useTabLabel(ref: TabRef): TabLabel {
  const tool = useToolLabel(ref.kind === 'tool' ? toSide(ref) : null);
  const tab = mainTab(ref);
  const appSessionId = tab?.kind === 'session' || tab?.kind === 'agent' ? tab.appSessionId : ('' as AppSessionId);
  const session = useSessionLabel(appSessionId, tab?.kind === 'session' ? tab.title : undefined);
  const browserTitle = useBrowserTitle(tab?.kind === 'browser' ? tab.appSessionId : null, tab?.kind === 'browser' ? tab.browserTabId : null); // E4a
  const artifactTitle = useArtifactTitle(tab?.kind === 'artifact' ? tab.artifactId : null, tab?.kind === 'artifact' ? tab.machine : ipc.localMachine); // P3-L
  const channelTitle = useChannelTitle(tab?.kind === 'channel' ? tab.project : null); // P5 O8 M7a
  const doc = useDocument(useLayout((s) => s.shown), tab?.kind === 'file' ? tab.id : null);
  const dirty = useViewer((s) => doc !== null && (s.entries.get(doc)?.dirty ?? false)); // E5: its unsaved edits, from the viewer store, which is already in the main chunk
  const plain = (title: string, icon?: TabLabel['icon']): TabLabel => ({ title, secondary: null, glyph: null, file: false, icon, tool: true });
  if (tab === null) return tool;
  switch (tab.kind) {
    case 'session':
      return session;
    case 'agent':
      return { ...plain(session.title, TasksIcon), secondary: 'agent' };
    case 'file':
      return { title: basename(tab.path), secondary: null, glyph: null, file: true, path: tab.path, tool: true, dirty };
    case 'diff':
      return plain(`Diff · ${tab.ref}`, ReviewIcon);
    case 'diagnostics':
      return plain('Diagnostics', CardsIcon);
    case 'artifact': // P3-L
      return plain(artifactTitle ?? LIBRARY_COPY.fallbackTitle, ArtifactsIcon);
    case 'browser': // E4a
      return plain(browserTitle ?? BROWSER_COPY.title, BrowserIcon);
    case 'channel': // P5 O8 M7a: "<project> · channel"
      return plain(channelTitle, ProjectsIcon);
  }
}

/** The mark a tab's name follows: a session's status, a file's or a tool's icon. */
export function TabMark({ label, markRef, className = '' }: { label: TabLabel; markRef?: Ref<HTMLSpanElement>; className?: string }) {
  if (label.glyph) return <GlyphMark ref={markRef} glyph={label.glyph} className={`w-3.5 shrink-0 ${className}`} />;
  const Icon = label.file ? FileIcon : label.icon;
  return Icon ? <Icon className={`size-3.5 shrink-0 text-fg-muted ${className}`} /> : null;
}

export function DirtyMark({ className = '' }: { className?: string }) {
  return (
    <span role="img" aria-label={EDITOR_COPY.unsaved} className={`shrink-0 text-fg ${className}`}>
      •
    </span>
  );
}

// P5 O9 (the owner's Q1): a session a terminal or a `--bg` job holds reads like any MAWS session while MAWS drives it
// through its bridge (its controls port is lane A: `turn()` non-null), with a small mark of where it runs. The word cut
// (W10): the mark is the ⌁ the status glyph draws for a session live elsewhere, in its tone, the word ("Terminal",
// "Background job") its accessible name; the hover card's line (`title`) is the tab's tip and description. Null for every
// other tab.
export function useHolderMark(tab: TabRef): { text: string; title: string } | null {
  const appSessionId = tab.kind === 'session' ? tab.appSessionId : null;
  const record = useSessions((s) => (appSessionId === null ? null : (s.records.get(appSessionId) ?? null)));
  const controls = useSessionControls(appSessionId ?? ('' as AppSessionId));
  if (record === null || controls === null || controls.turn() === null) return null;
  const terminal = record.holder.kind === 'terminal';
  return { text: terminal ? 'Terminal' : 'Background job', title: BRIDGED_LINE(terminal ? null : heldLine(record)) };
}

export function useSessionOffline(tab: TabRef): boolean {
  const appSessionId = tab.kind === 'session' || tab.kind === 'agent' ? tab.appSessionId : null;
  return useShownOffline(appSessionId);
}

/** A tab's full name, its accessible name and tooltip: the title, then its secondary mark (an agent's, a tool's own word). */
export const tabName = (label: TabLabel): string => [label.title, label.secondary, label.by].filter(Boolean).join(' · ');

// A file's name split before its extension, which stays drawn when the name clips (the word cut's fix wave for M4: two
// long names that differ only in it stay told apart). A leading dot opens a name, not an extension; a "suffix" longer
// than an extension is part of the name.
export function fileNameParts(name: string): { stem: string; suffix: string } {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || name.length - dot > 12) return { stem: name, suffix: '' };
  return { stem: name.slice(0, dot), suffix: name.slice(dot) };
}

// The title of a file's tab: the stem clips first, down to two characters, so a compact tab still shows where its name
// starts; the extension clips only in a title too narrow for both.
export function FileTitle({ name, className }: { name: string; className: string }) {
  const { stem, suffix } = fileNameParts(name);
  return (
    <span className={`flex max-w-full min-w-0 shrink-0 truncate ${className}`}>
      <span className={`${suffix ? 'min-w-[2ch]' : 'min-w-0'} truncate`}>{stem}</span>
      {suffix && <span data-tab-suffix className="max-w-[calc(100%-2ch)] shrink-0 truncate">{suffix}</span>}
    </span>
  );
}
