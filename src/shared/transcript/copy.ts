// Wording used by the pure call model and the window's copy table.
import type { DenialKind } from '@shared/graph/enums';
import type { ToolCategory } from './rows';
import { doing, past } from './inflect';
import { isCuaJsTool, MCP_TOOL } from './classify';
import { isWebFetch } from '@shared/engine/web-fetch';

// `{t}` of the copy table: under a minute `45s`, under an hour `2m 14s`, else `1h 02m`.
export function duration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
  return `${Math.floor(seconds / 3600)}h ${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')}m`;
}

export const plural = (n: number, noun: string, nouns = `${noun}s`) => `${n} ${n === 1 ? noun : nouns}`;

export const baseName = (path: string) => path.split('/').filter((part) => part.length > 0).at(-1) ?? path;
export const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

export type CellLabelInput =
  | { kind: 'shell'; command: string; status: 'running' | 'done' | 'error' | 'stopped'; durationMs: number; background: boolean }
  | { kind: 'edit'; path: string; change: 'create' | 'update' | 'delete'; added: number; removed: number }
  | { kind: 'read'; paths: string[] }
  | { kind: 'denied'; subject: string; disposition: 'denied' | 'auto_denied' | 'stopped'; denialKind: DenialKind; reason: string | null; again?: boolean; approved?: boolean } // UX wave U1c: `again` and `approved` are read for `auto_denied` alone
  | { kind: 'generic'; toolName: string; category: ToolCategory; detail?: string | null; scope?: string | null }
  | { kind: 'moved'; name: string; durationMs: number }; // UX wave U4a (decision 33): a call the engine moved to the background so a message sent now could be read

// What the engine tells the model when the person says no is no reason of theirs; what they typed with it is
const DECLINED = /^The user doesn['’]t want to proceed with this tool use\b/;
function ownRefusal(reason: string | null): string | null {
  if (reason === null || !DECLINED.test(reason)) return reason;
  return /the user said:\s*([^\r\n]+)/.exec(reason)?.[1]?.trim() ?? null;
}

export function cellLabel(input: CellLabelInput): string {
  switch (input.kind) {
    case 'shell': {
      const t = duration(input.durationMs);
      if (input.background) return `Started \`${input.command}\` in the background`;
      switch (input.status) {
        case 'running': return `Running \`${input.command}\` for ${t}`;
        case 'done': return `Ran \`${input.command}\` in ${t}`;
        case 'error': return `Failed \`${input.command}\` in ${t}`;
        case 'stopped': return `Stopped \`${input.command}\` after ${t}`;
      }
      break;
    }
    case 'edit':
      if (input.change === 'create') return `Created ${input.path} +${input.added} −${input.removed}`;
      if (input.change === 'delete') return `Deleted ${input.path} +${input.added} −${input.removed}`;
      return `Edited ${input.path} +${input.added} −${input.removed}`;
    case 'read':
      return input.paths.length === 1 ? `Read ${baseName(input.paths[0])}` : `Read ${plural(input.paths.length, 'file')}`;
    case 'denied': {
      const said = ownRefusal(input.reason);
      const reason = said ? ` · ${said}` : '';
      switch (input.disposition) {
        case 'denied': return `Denied: \`${input.subject}\`${reason}`;
        case 'auto_denied': // UX wave U1c (Interfaces §A): blocked again, and approved, as the rule over the rows says (blocked.ts)
          return `Auto mode blocked${input.again ? ' again' : ''}: \`${input.subject}\`${input.denialKind === 'automode-parsing-error' ? ' · review unreadable' : reason}${input.approved ? ' · approved' : ''}`;
        case 'stopped': return `${stoppedLabel(input.subject, true)}${input.denialKind === 'automode-unavailable' ? ' · auto mode unavailable' : ''}`;
      }
      break;
    }
    case 'moved':
      return `Moved \`${input.name}\` to the background after ${duration(input.durationMs)}`;
    case 'generic': {
      if (isCuaJsTool(input.toolName)) return 'Used computer use'; // UX wave U12a: the computer-use plugin's call, under either name
      const detail = input.detail ?? null;
      if (isWebFetch(input.toolName)) return `Fetched ${detail ?? ''}`; // UX wave U3b (M5): the web plugin's fetch too, before the MCP form
      const mcp = MCP_TOOL.exec(input.toolName);
      if (mcp) return `Used ${mcp[1]} · ${mcp[2]}`;
      switch (input.toolName) {
        case 'Skill': return detail === null ? 'Ran a skill' : `Ran /${detail.replace(/^\//, '')}`; // UX wave U2 (decision 5): the row's words, once the view's
        case 'ToolSearch': return `Loaded ${plural(Number(detail ?? 0), 'tool')}`;
        case 'Grep': case 'Glob': return `Searched for \`${detail ?? ''}\`${input.scope ? ` in ${input.scope}` : ''}`;
        case 'WebSearch': return `Searched the web for ${detail ?? ''}`;
        case 'EnterPlanMode': return 'Entered plan mode';
        case 'EnterWorktree': return `Entered worktree ${detail ?? ''}`;
        case 'ExitWorktree': return 'Exited worktree';
        default: return `Used ${input.toolName}`;
      }
    }
  }
  return '';
}

// UX wave U2 (decision 23, R2): one form for every stopped call, a member of its run or a call with no result in a closed
// turn: `Stopped: ` and the call's subject, in code marks but for a shell call's description, with no duration.
export const stoppedLabel = (subject: string, code: boolean) => (code ? `Stopped: \`${subject}\`` : `Stopped: ${subject}`);

// A stopped shell call whose command no short form fits (the U2a document, Interfaces §D)
export const STOPPED_COMMAND = 'Stopped a command';

export const sizeCopy = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${Number((bytes / (1024 * 1024)).toFixed(1))} MB`);

/** Of a call that ran as the copy its row is drawn from was made. */
export const RAN_THEN = 'was running then';

// A `show_pane` cell's line: what opened (a panel tool's title, a file's name), or why nothing did.
export const PANE_CELL = {
  opening: (pane: string) => `Opening the ${pane} pane`,
  opened: (name: string) => `Opened ${name}`,
  failed: (error: string) => `Could not open pane: ${error}`,
} as const;

// UX wave U2 (l6-artifacts-12; the U2a document, Interfaces §D, Reported 4, 5 and 11): an artifact call names what it
// did to which artifact, the artifact by the title a result in the loaded transcript gave it, else by the id or handle
// the call gave, between these marks. A failed call reads `Could not …`; why it failed is the row's reason, after it.
export const ARTIFACT_TITLE = (title: string) => `‹${title}›`;

export interface ArtifactCallWords { done: (subject: string, input: Record<string, unknown>) => string; running: (subject: string) => string; failed: (subject: string) => string }
const artifactWords = (done: string, running: string, failed: string): ArtifactCallWords => ({
  done: (subject) => `${done} ${subject}`, running: (subject) => `${running} ${subject}`, failed: (subject) => `Could not ${failed} ${subject}`,
});

// The other plain calls, by tool; the subject is the artifact's title in its marks, the kind a description names, or
// none
const ARTIFACT_CALL_WORDS = {
  artifact_read: artifactWords('Read', 'Reading', 'read'),
  artifact_edit: artifactWords('Edited', 'Editing', 'edit'),
  artifact_comments: artifactWords('Listed comments on', 'Listing comments on', 'list comments on'),
  artifact_reply: artifactWords('Replied on', 'Replying on', 'reply on'),
  artifact_resolve: {
    done: (subject, input) => `${input.reopen === true ? 'Reopened' : 'Resolved'} a comment on ${subject}`,
    running: (subject) => `Resolving a comment on ${subject}`, failed: (subject) => `Could not resolve a comment on ${subject}`,
  },
  artifact_export: artifactWords('Exported', 'Exporting', 'export'),
  artifact_upload_asset: artifactWords('Uploaded an asset to', 'Uploading an asset to', 'upload an asset to'),
  artifact_list_assets: artifactWords('Listed assets of', 'Listing assets of', 'list assets of'),
  artifact_dataset: artifactWords('Bound a dataset to', 'Binding a dataset to', 'bind a dataset to'),
  artifact_describe_type: { done: (kind) => `Described the ${kind} kind`, running: (kind) => `Describing the ${kind} kind`, failed: (kind) => `Could not describe the ${kind} kind` },
  artifact_search: { done: () => 'Searched artifacts', running: () => 'Searching artifacts', failed: () => 'Could not search artifacts' },
} satisfies Record<string, ArtifactCallWords>;

export const ARTIFACT_CELL = {
  listing: 'Listing artifacts',
  listed: (n: number | null) => (n === null ? 'Listed artifacts' : n === 0 ? 'Listed no artifacts' : `Listed ${plural(n, 'artifact')}`),
  listFailed: 'Could not list artifacts', // UX wave U2: the reason is the row's
  screenshotting: (id: string) => `Taking a screenshot of ${id}`,
  screenshot: (shot: { title: string } | null, id: string) => `Screenshot of ${shot === null ? id : shot.title}`, // the word cut (T17): no version, no size
  screenshotFailed: (title: string) => `Could not screenshot ${title}`, // UX wave U2: the artifact's title in its marks; the reason is the row's
  calls: ARTIFACT_CALL_WORDS, // UX wave U2
} as const;

// The description of an agent's call, in the past once it is done (inflect.ts)
export function descriptionLabel(description: string, status: string): string {
  const text = description.trim().split(/\r?\n/, 1)[0]!;
  return status === 'running' ? doing(text) : status === 'done' ? past(text) : text;
}
