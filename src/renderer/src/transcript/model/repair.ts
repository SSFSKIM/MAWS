// A failure stands until a later call of the same turn, the same in kind and subject, does what the failed one tried
// (spec 2026-12-23, binding 3). Same: the same command, or a check that covers what the failed one checked (the whole
// suite after one file); the same words from the model; the same file changed or read; the same tool and title. A
// call the engine refused for its arguments is answered by the same tool's next call. Anything looser is a guess, so
// the failure stands.
import type { Cell } from './rows';
import { covers, subjectOf, type Subject } from './shell';
import { failedCall } from './told';

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const text = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value.trim().toLowerCase() : null);
const REFUSED_ARGUMENTS = /^(?:InputValidationError|The required parameter|An unexpected parameter|Invalid (?:tool )?(?:parameters|arguments|input))/;

interface Kind { keys: string[]; subject: Subject | null }
function kindOf(cell: Cell): Kind {
  const { detail, toolName } = cell;
  const key = (sort: string, value: string | null) => (value === null || value === '' ? [] : [`${sort}\u0000${value}`]);
  switch (detail.kind) {
    case 'shell': return { keys: [...key('says', text(detail.description)), ...key('command', detail.command.trim().replace(/\s+/g, ' '))], subject: subjectOf(detail.command) };
    case 'edit': return { keys: key('edit', detail.filePath), subject: null };
    case 'read': return { keys: detail.files.flatMap((file) => key('read', file.path)), subject: null };
    case 'search': return { keys: key(toolName, detail.query), subject: null };
    case 'web': return { keys: key(toolName, detail.url ?? detail.query), subject: null };
    case 'image': return { keys: [...key('read', detail.caption), ...key(toolName, text(detail.title))], subject: null };
    case 'mcp': case 'generic': {
      const input = record(detail.input);
      const said = text(input.title) ?? text(input.description);
      return { keys: key(toolName, said ?? JSON.stringify(input)), subject: null };
    }
    default: return { keys: [], subject: null };
  }
}

/** Marks each failed call of a turn that a later one repaired. `cells`: the turn's calls in order, made for this drawing. */
export function markRepaired(cells: readonly Cell[]): void {
  if (!cells.some(failedCall)) return;
  const done = new Set<string>();
  const tools = new Set<string>();
  const subjects: Subject[] = [];
  for (const cell of cells.toReversed()) {
    if (cell.toolName === 'thinking' || cell.classification.denial !== null) continue;
    if (failedCall(cell)) {
      const { keys, subject } = kindOf(cell);
      if (keys.some((key) => done.has(key)) || (subject !== null && subject.kind !== 'read' && subjects.some((later) => covers(later, subject))) || (REFUSED_ARGUMENTS.test(cell.error ?? '') && tools.has(cell.toolName))) cell.repaired = true;
    } else if (cell.status === 'done' && cell.away !== true && cell.outcome?.none === undefined && cell.outcome?.hidden === undefined) {
      const { keys, subject } = kindOf(cell);
      for (const key of keys) done.add(key);
      tools.add(cell.toolName);
      if (subject !== null && subject.kind !== 'read' && !subjects.some((known) => known.words.join(' ') === subject.words.join(' '))) subjects.push(subject);
    }
  }
}
