// What a session made for the person (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, Binding 4), newest first and
// pure: its artifacts in the library; the files it handed over; and the documents and pictures it wrote. Source files are
// not results, and neither is a document that was there before: only one the session created is listed, and never one a
// project keeps for its own agents. It is no list of every changed file; Review is.
import type { ArtifactKind } from '@shared/artifacts/entity';
import type { LibraryRow } from '@shared/ipc/schema/library';
import type { TranscriptState } from '../../transcript/model/reduce';
import { turnRows } from '../../transcript/model/derive';
import { turnActivity, type TurnActivity } from '../../transcript/model/activity';
import { presentationOf } from '../../transcript/model/classify';
import type { TurnId } from '../../transcript/model/rows';

export type Made =
  | { kind: 'artifact'; id: string; title: string; at: number; artifactId: string; artifact: ArtifactKind }
  | { kind: 'document' | 'picture' | 'file'; id: string; title: string; at: number; path: string };

const PICTURE = /\.(png|jpe?g|gif|webp|avif|heic|svg|bmp|tiff?)$/i;
const DOCUMENT = /\.(md|markdown|txt|rtf|pdf|docx?|odt|pages|pptx?|key|xlsx?|numbers|csv|tsv|html?|epub)$/i;
const KEPT_FOR_AGENTS = /(^|\/)(\.claude|\.git|node_modules)\/|(^|\/)(claude|agents|memory|skill)\.md$|^(\/private)?\/(tmp|var\/folders)\//i;

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const kindOf = (path: string): 'document' | 'picture' | 'file' => (PICTURE.test(path) ? 'picture' : DOCUMENT.test(path) ? 'document' : 'file');

const NONE: readonly Made[] = [];
const memo = new WeakMap<TranscriptState['memo'], { turns: readonly TurnActivity[]; made: readonly Made[] }>();

/** The files its loaded turns handed over, and the documents and pictures they wrote, by path, the newest first: the same
 *  list while they are the same, whatever else the session did. */
export function filesMade(state: TranscriptState | undefined): readonly Made[] {
  if (state === undefined) return NONE;
  const turns = turnActivity(state);
  const kept = memo.get(state.memo);
  if (kept?.turns === turns) return kept.made;
  const next = filesOf(state, turns);
  const made = kept !== undefined && JSON.stringify(kept.made) === JSON.stringify(next) ? kept.made : next;
  memo.set(state.memo, { turns, made });
  return made;
}

function filesOf(state: TranscriptState, turns: readonly TurnActivity[]): readonly Made[] {
  const byPath = new Map<string, Made>();
  const put = (path: string, title: string, at: string) => {
    const made: Made = { kind: kindOf(path), id: `file:${path}`, title, at: Date.parse(at), path };
    if (!((byPath.get(path)?.at ?? 0) > made.at)) byPath.set(path, made);
  };
  for (const turn of turns) {
    for (const { path, use, at, edit } of turn.files) {
      if (use !== 'edited' || edit === null) continue;
      if (edit.change === 'delete') byPath.delete(path);
      else if (byPath.has(path) || (edit.change === 'create' && kindOf(path) !== 'file' && !KEPT_FOR_AGENTS.test(path))) put(path, nameOf(path), at);
    }
    for (const row of handed(state, turn.turnId)) put(row.path, row.name, row.at);
  }
  return byPath.size === 0 ? NONE : [...byPath.values()].sort((a, b) => b.at - a.at);
}

// Files handed over by a call of their own: the engine's `SendUserFile`, and MAWS's retired tool, whose rows name them.
// One the library recorded is among its rows.
function handed(state: TranscriptState, id: TurnId): { path: string; name: string; at: string }[] {
  const events = state.turns.get(id)?.events ?? [];
  const failed = new Set(events.flatMap((event) => (event.kind === 'tool.result' && event.isError ? [event.toolUseId] : [])));
  const out: { path: string; name: string; at: string }[] = [];
  let old = false;
  for (const event of events) {
    if (event.kind !== 'tool.use') continue;
    if (presentationOf(event.toolName) === 'delivery') old = true;
    if (event.toolName !== 'SendUserFile' || failed.has(event.toolUseId)) continue;
    const { files } = event.input as { files?: unknown };
    if (Array.isArray(files)) for (const path of files) if (typeof path === 'string' && path !== '') out.push({ path, name: nameOf(path), at: event.at });
  }
  if (old) for (const row of turnRows(state, id) ?? []) if (row.kind === 'delivery' && row.error === null && row.neverAnswered !== true) for (const file of row.files) if (file.id === null) out.push({ path: file.path, name: file.name, at: row.at });
  return out;
}

export function madeOf(rows: readonly LibraryRow[], files: readonly Made[]): Made[] {
  const artifacts = rows.filter((row) => row.builtIn !== true).map((row): Made => ({ kind: 'artifact', id: `artifact:${row.id}`, title: row.title, at: row.lastEditedAt, artifactId: row.id, artifact: row.kind }));
  const named = new Set(rows.filter((row) => row.kind === 'file').map((row) => row.title)); // a file the library keeps is there once
  return [...artifacts, ...files.filter((file) => !named.has(file.title))].sort((a, b) => b.at - a.at);
}
