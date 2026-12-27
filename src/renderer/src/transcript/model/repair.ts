// A failure stands until a later call of the same turn, the same in kind and subject, does what the failed one tried
// (spec 2026-12-23, binding 3). Same: the same command, or steps that together cover each step that may have failed (a
// check covers the same check over less); the same words from the model where the commands say nothing; the same file
// changed or read; the same tool and title. A call the engine refused for its arguments is answered by the same tool's
// next call. A later call counts for what is known to have gone through in it. Anything looser is a guess, so the
// failure stands.
import type { Cell } from './rows';
import { covers, isPush, isTestRun, printsExit, provenSteps, subjectsOf, type Subject } from './shell';
import { failedCall } from './told';

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const text = (value: unknown) => (typeof value === 'string' && value.trim() !== '' ? value.trim().toLowerCase() : null);
const REFUSED_ARGUMENTS = /^(?:InputValidationError|The required parameter|An unexpected parameter|Invalid (?:tool )?(?:parameters|arguments|input))/;

function keysOf(cell: Cell): string[] {
  const { detail, toolName } = cell;
  const key = (sort: string, value: string | null) => (value === null || value === '' ? [] : [`${sort}\u0000${value}`]);
  switch (detail.kind) {
    case 'shell': return key('command', detail.command.trim().replace(/\s+/g, ' '));
    case 'edit': return key('edit', detail.filePath);
    case 'read': return detail.files.flatMap((file) => key('read', file.path));
    case 'search': return key(toolName, detail.query);
    case 'web': return key(toolName, detail.url ?? detail.query);
    case 'image': return [...key('read', detail.caption), ...key(toolName, text(detail.title))];
    case 'mcp': case 'generic': {
      const input = record(detail.input);
      const said = text(input.title) ?? text(input.description);
      return key(toolName, said ?? JSON.stringify(input));
    }
    default: return [];
  }
}

const commandOf = ({ detail }: Cell) => (detail.kind === 'shell' ? detail.command : '');
const saidOf = ({ detail }: Cell) => (detail.kind === 'shell' ? text(detail.description) : null);
// The steps of a failed command line that a later call has to do: those its output shows failing, else its checks and
// what came after them, else all of them
function toRepair(cell: Cell): readonly Subject[] {
  const all = subjectsOf(commandOf(cell));
  const shown = TESTS_FAILED.test(cell.error ?? '') ? all.filter(isTestRun) : /^Push rejected/.test(cell.error ?? '') ? all.filter(isPush) : [];
  return shown.length > 0 ? shown : all.slice(Math.max(0, all.findIndex((subject) => subject.kind === 'check')));
}
const TESTS_FAILED = /^\d+ (?:tests?|test files?) failed$|^\d+ errors? outside the tests$/;
// The steps of a finished command line that are known to have gone through, by its exit code or by its output
function throughOf(cell: Cell): readonly Subject[] {
  const { outcome } = cell;
  const all = subjectsOf(commandOf(cell));
  const proven = outcome?.fine === true ? new Set<number>() : provenSteps(commandOf(cell));
  const printed = printsExit(commandOf(cell)) && outcome?.hidden === undefined && outcome?.tests === undefined && outcome?.landed === undefined; // it printed 0
  return all.filter((subject) => proven.has(subject.at) || (outcome?.tests !== undefined && isTestRun(subject)) || (outcome?.landed?.kind === 'push' && isPush(subject)) || (printed && all.length === 1));
}

/** Marks each failed call of a turn that a later one repaired. `cells`: the turn's calls in order, made for this drawing. */
export function markRepaired(cells: readonly Cell[]): void {
  if (!cells.some(failedCall)) return;
  const done = new Set<string>();
  const tools = new Set<string>();
  const said = new Map<string, boolean>(); // the model's words, and whether a command under them says what it is about
  const through: Subject[] = [];
  for (const cell of cells.toReversed()) {
    if (cell.toolName === 'thinking' || cell.classification.denial !== null || cell.large !== undefined /* RW5: how it went is not known */) continue;
    const words = saidOf(cell);
    if (failedCall(cell)) {
      const wanted = toRepair(cell);
      const repaired = keysOf(cell).some((key) => done.has(key)) || (wanted.length > 0 && wanted.every((subject) => through.some((later) => covers(later, subject))))
        || (words !== null && said.has(words) && (wanted.length === 0 || said.get(words) === false)) || (REFUSED_ARGUMENTS.test(cell.error ?? '') && tools.has(cell.toolName));
      if (repaired) cell.repaired = true;
    } else if (cell.status === 'done' && cell.away !== true && cell.outcome?.none === undefined && cell.outcome?.ended === undefined) {
      const subjects = throughOf(cell);
      for (const subject of subjects) if (!through.some((known) => covers(known, subject) && covers(subject, known))) through.push(subject);
      tools.add(cell.toolName);
      if (cell.outcome?.hidden !== undefined) continue;
      for (const key of keysOf(cell)) done.add(key);
      if (words !== null) said.set(words, said.get(words) !== false && subjectsOf(commandOf(cell)).length > 0);
    }
  }
}
