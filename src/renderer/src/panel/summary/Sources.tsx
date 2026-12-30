// Sources (C8 spec *The summary*; C8a M2): the files, web pages and MCP tools the session used, newest first, ten at
// most, over C6's disclosure-independent turn activity for the session's transcript entry. The card never attaches a
// source of its own (a second hydration for ten rows); a session whose transcript this page never mounted says so. A
// file row opens the file (K4; beside the chat since UX wave U6b-1, through `openFile`), a web row its URL in the browser, an MCP row nothing, and says so.
import { useMemo } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { Icon } from '../../app/IconButton';
import { EarlierNote, useHeldInPart } from '../../lane-b/EarlierNote'; // RW10 G13
import { useTranscriptStore } from '../../stores/transcript';
import type { TurnActivity } from '../../transcript';
import { SUMMARY_COPY } from '../copy';
import { absolutePath, displayPath, pathParts, SOURCE_ROWS, sourcesOf, type Source } from './derive';
import { openExternal } from './PushState';
import { Section } from './Section';
import { Tip } from '../../ui/tip';
import { openFile } from '../../tools/code/open-file'; // UX wave U6b-1: beside the chat, as every open

// The session's activity as C6 derives it whatever the reader disclosed; null while this page holds no entry for it.
// Stable while no turn changed, so a disclosure change re-renders nothing that reads it.
export function useSessionActivity(appSessionId: AppSessionId): TurnActivity[] | null {
  return useTranscriptStore((s) => (s.entries[appSessionId] ? s.activity(appSessionId) : null));
}

// What the part lists, or the note it says in its place: one rule, which `useHasSources` reads too.
function useSourceList(appSessionId: AppSessionId): { sources: Source[] | null; note: string | null } {
  const inPart = useHeldInPart(appSessionId);
  const phase = useTranscriptStore((s) => s.entries[appSessionId]?.phase);
  const activity = useSessionActivity(appSessionId);
  const sources = useMemo(() => (activity ? sourcesOf(activity) : null), [activity]);
  const note =
    phase === undefined
      ? SUMMARY_COPY.openSession
      : phase === 'hydrating'
        ? SUMMARY_COPY.loading
        : phase === 'failed'
          ? SUMMARY_COPY.sourcesUnavailable // never inferred as "no sources"
          : sources?.length || inPart // RW10 G13: none in what is loaded is not none
            ? null
            : SUMMARY_COPY.noSources;
  return { sources, note };
}

// UX wave U8b (O-10): whether there is a source to list, so the Context card draws the part only then, and none of its notes.
export const useHasSources = (appSessionId: AppSessionId): boolean => useSourceList(appSessionId).note === null;

export function Sources({ appSessionId, directory, embedded = false }: { appSessionId: AppSessionId; directory: string; embedded?: boolean }) {
  const { sources, note } = useSourceList(appSessionId);
  const body = (
    <>
      {note ? (
        <p className="text-ui-sm text-fg-muted">{note}</p>
      ) : (
        <ul className="flex flex-col">
          {sources!.map((source) => (
            <li key={keyOf(source)} className="flex min-w-0">
              <SourceRow source={source} appSessionId={appSessionId} directory={directory} />
            </li>
          ))}
        </ul>
      )}
      {!note && sources!.length < SOURCE_ROWS && <EarlierNote appSessionId={appSessionId} count={sources!.length} />}
    </>
  );
  return embedded ? <div aria-label="Sources" className="flex flex-col gap-1 border-t border-border pt-2"><h4 className="text-ui-sm font-medium text-fg-muted">Latest sources</h4>{body}</div> : <Section id="sources">{body}</Section>;
}

const keyOf = (source: Source) => (source.kind === 'file' ? `file:${source.path}` : source.kind === 'web' ? `web:${source.url}` : `mcp:${source.server}/${source.tool}`);
const rowClass = 'flex h-7 min-w-0 flex-1 items-center gap-2 rounded-sm px-1 -mx-1 text-left text-ui text-fg';
const buttonClass = `${rowClass} outline-accent hover:bg-bg-hover focus-visible:outline-2`;

function SourceRow({ source, appSessionId, directory }: { source: Source; appSessionId: AppSessionId; directory: string }) {
  // a file's row is its name, then as much of its folder's end as there is room for; its path as the session read it is its
  // tooltip, a Tip the keyboard reaches (ticket 815), and its description where the row's name says less of it
  if (source.kind === 'file') {
    const shown = displayPath(source.path, directory);
    const { name, folder } = pathParts(source.path, directory);
    return (
      <Tip content={source.path} description={shown === source.path ? null : source.path}>
        <button type="button" aria-label={shown} className={buttonClass} onClick={() => void openFile(appSessionId, absolutePath(source.path, directory), null)}>
          <FileIcon />
          <span className="max-w-full min-w-0 shrink-0 truncate">{name}</span>{' '}
          {folder !== null && (
            <span dir="rtl" className="min-w-0 flex-1 truncate text-left text-ui-sm text-fg-muted">
              <bdi dir="ltr">{folder}</bdi>
            </span>
          )}
        </button>
      </Tip>
    );
  }
  if (source.kind === 'web') {
    return (
      <button type="button" title={source.url} className={buttonClass} onClick={() => openExternal(source.url)}>
        <GlobeIcon />
        <span className="min-w-0 flex-1 truncate">{source.url.replace(/^https?:\/\//, '')}</span>
      </button>
    );
  }
  // the word cut (P58): that a connector's tool opens nothing is the row's tooltip, the row taking the keyboard for it
  return (
    <Tip content={SUMMARY_COPY.sourceOnly} description={SUMMARY_COPY.sourceOnly}>
      <div tabIndex={0} className={`${rowClass} outline-accent focus-visible:outline-2`}>
        <PlugIcon />
        <span className="min-w-0 flex-1 truncate text-fg-muted">{`${source.server} · ${source.tool}`}</span>
      </div>
    </Tip>
  );
}

const FileIcon = () => (
  <Icon className="size-3.5 text-fg-muted">
    <path d="M4 2h5l3 3v9H4zM9 2v3h3" />
  </Icon>
);
const GlobeIcon = () => (
  <Icon className="size-3.5 text-fg-muted">
    <circle cx="8" cy="8" r="5.5" />
    <path d="M2.5 8h11M8 2.5c1.6 1.6 2.3 3.4 2.3 5.5S9.6 11.9 8 13.5M8 2.5C6.4 4.1 5.7 5.9 5.7 8s.7 3.9 2.3 5.5" />
  </Icon>
);
const PlugIcon = () => (
  <Icon className="size-3.5 text-fg-faint">
    <path d="M6 2v3M10 2v3M4.5 5h7v3a3.5 3.5 0 0 1-7 0zM8 11.5V14" />
  </Icon>
);
