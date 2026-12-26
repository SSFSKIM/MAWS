// What a folded run's one line says, and what a turn's last line says came of it (spec 2026-12-23, bindings 2, 3 and
// 10). A run: up to two of its calls in their own words, those that changed something first, then checks, then the rest,
// then reading; a failure that stands takes the second place, in red with its reason; then the facts, the last test run's
// count and how many steps there were. The view draws the lines changed itself, in the diff's colours.
import { stoppedMember } from './classify';
import { doing } from './inflect';
import { livesOn } from './outcome';
import type { Cell, CellId, RowId, TurnOutcome } from './rows';
import { subjectsOf } from './shell';
import { factsOf, failedCall, LONG_LINE_MS, lowerFirst, rankOf, standingFailure, testsFact, textOf, withoutTool, wordsOfCall, type Fact, type LinePiece } from './told';

export interface RunWords { pieces: LinePiece[]; facts: Fact[]; failure?: CellId /* the call its red words are about */ }

const PLACES = 2;
const plain = (text: string): LinePiece => ({ text, as: 'plain' });
const standsAlone = (cell: Cell) => cell.classification.denial !== null && !stoppedMember(cell.classification.denial);

interface Unit { rank: number; pieces: LinePiece[]; calls: number }

// Calls that change or read files in one way are one part: "Edited parse-rows.ts and table.tsx", "Read 5 files"
function fileKey(cell: Cell): string | null {
  if (cell.detail.kind === 'edit') return cell.detail.change;
  return cell.detail.kind === 'read' && cell.toolName !== 'LS' ? 'read' : null;
}

function unitsOf(cells: readonly Cell[], peers: readonly string[], tried: boolean): Unit[] {
  const units: Unit[] = [];
  const files = new Map<string, { unit: Unit; paths: Set<string> }>();
  const said = new Map<string, Unit>();
  for (const cell of cells) {
    const rank = cell.status === 'stopped' ? 4 : rankOf(cell);
    const key = cell.status === 'stopped' ? null : fileKey(cell);
    const made = files.get('create');
    const kind = key === 'update' && made !== undefined && cell.paths.every((path) => made.paths.has(path)) ? 'create' : key; // a file made here and written on is made, once
    if (kind !== null) {
      const known = files.get(kind);
      if (known === undefined) {
        const unit: Unit = { rank, pieces: wordsOfCall(cell, peers, tried), calls: 1 };
        files.set(kind, { unit, paths: new Set(cell.paths) });
        units.push(unit);
        continue;
      }
      known.unit.calls += 1;
      const fresh = cell.paths.filter((path) => !known.paths.has(path));
      for (const path of fresh) known.paths.add(path);
      if (fresh.length === 0) continue;
      const verb = known.unit.pieces[0]!;
      known.unit.pieces = known.paths.size === 2 ? [...known.unit.pieces, plain(' and '), wordsOfCall(cell, peers, tried).at(-1)!] : [verb, plain(` ${known.paths.size} files`)];
      continue;
    }
    const pieces = wordsOfCall(cell, peers, tried);
    // said once, its repeats are left to the count of steps: "Ran a command · 8 steps"
    if (!said.has(textOf(pieces))) {
      const unit: Unit = { rank, pieces, calls: 1 };
      said.set(textOf(pieces), unit);
      units.push(unit);
    }
  }
  return units;
}

const lowered = (pieces: readonly LinePiece[]): LinePiece[] => pieces.map((piece, i) => (i === 0 && piece.as !== 'code' && piece.as !== 'name' ? { ...piece, text: lowerFirst(piece.text) } : piece));

/** A run's line, from its calls. */
export function runWords(all: readonly Cell[]): RunWords {
  const cells = all.filter((cell) => cell.toolName !== 'thinking' && !standsAlone(cell));
  const peers = cells.flatMap((cell) => cell.paths);
  const standing = cells.filter(standingFailure);
  const failure = standing.at(-1);
  const good = cells.filter((cell) => !failedCall(cell) && (cell.status !== 'running' || cell.background));
  // with nothing done yet, or every call failed and repaired by a later run of the turn, the calls say what was tried
  const units = unitsOf(good.length > 0 ? good : cells.filter((cell) => cell !== failure && (standing.length === 0 || cell.status === 'running')), peers, good.length === 0);
  const named = units.map((unit, at) => ({ unit, at })).toSorted((a, b) => a.unit.rank - b.unit.rank || a.at - b.at).slice(0, failure === undefined ? PLACES : PLACES - 1).map(({ unit }) => unit);
  const wordsOf = (unit: Unit) => (cells.length === 1 ? unit.pieces : withoutTool(unit.pieces));
  const pieces = named.flatMap((unit, i) => (i === 0 ? wordsOf(unit) : [plain(', '), ...lowered(wordsOf(unit))]));
  let told = named.reduce((n, unit) => n + unit.calls, 0);
  const facts: Fact[] = [];
  if (failure !== undefined) {
    const words = wordsOfCall(failure, peers);
    pieces.push(...(pieces.length === 0 ? words : [plain(', '), ...lowered(words)]), ...(failure.error === undefined ? [] : [plain(' '), { text: failure.error, as: 'reason' as const }]));
    told += 1;
    if (standing.length > 1) facts.push({ text: `${standing.length} failed`, tone: 'bad' });
  } else if (good.length === 0 && cells.some((cell) => cell.repaired === true)) facts.push({ text: 'fixed later' });
  if (cells.length === 1) return { pieces, facts: [...facts, ...factsOf(cells[0]!, LONG_LINE_MS)], ...(failure !== undefined && { failure: failure.id }) };
  const tests = cells.findLast((cell) => cell.outcome?.tests !== undefined)?.outcome!.tests;
  if (tests !== undefined && tests.failed === 0) facts.push(testsFact(tests));
  const pictures = cells.every((cell) => cell.detail.kind === 'image') ? cells.reduce((n, cell) => n + (cell.detail.kind === 'image' ? cell.detail.images.length : 0), 0) : 0;
  if (pictures > 0) facts.push({ text: `${pictures} pictures` });
  else if (cells.length > told) facts.push({ text: `${cells.length} steps` });
  return { pieces, facts, ...(failure !== undefined && { failure: failure.id }) };
}

/** A run's line whole, as find and copy have it. */
export const runText = ({ pieces, facts }: RunWords): string => [textOf(pieces), ...facts.map((fact) => fact.text)].filter((part) => part !== '').join(' · ');

const SHORT = 48;
/** What a failed call is called in its turn's last line: "signing the release build failed", "2 tests failed". */
export function failureWords(cell: Cell): string {
  if ((cell.outcome?.tests?.failed ?? 0) > 0 && cell.error !== undefined) return cell.error;
  const words = lowerFirst(doing(textOf(wordsOfCall(cell, cell.paths.length > 0 ? cell.paths : []))));
  const cut = words.length > SHORT ? `${words.slice(0, SHORT - 1).trimEnd()}…` : words;
  return /^could not\b/.test(words) ? cut : `${cut} failed`; // an app's own row says already that it failed
}

export interface OtherFailure { cell: CellId | RowId; words: string; reason: string | null }
/** What came of a turn: its last test run, the pull requests it opened or merged, and what still fails, what changed
 *  something or checked it first. `others`: the messages that were not delivered and the agents that failed. */
export function turnOutcome(cells: readonly Cell[], others: readonly OtherFailure[]): TurnOutcome {
  const tests = cells.findLast((cell) => cell.outcome?.tests !== undefined)?.outcome!.tests;
  const pulls = new Map<string, { name: string; state: 'open' | 'merged'; url?: string }>();
  for (const { outcome } of cells) {
    const landed = outcome?.landed;
    if (landed === undefined || !livesOn(landed) || landed.kind === 'task') continue;
    const url = landed.url ?? pulls.get(landed.name)?.url;
    pulls.set(landed.name, { name: landed.name, state: landed.kind === 'merge' ? 'merged' : 'open', ...(url !== undefined && { url }) });
  }
  const aboutOf = ({ detail }: Cell) => (detail.kind === 'shell' ? subjectsOf(detail.command).map(({ where, what, over, narrowed }) => [where, what, ...over, ...narrowed].join(' ')).join('\n') || detail.command : '');
  const failed = new Map<string, OtherFailure>();
  const standing = cells.filter(standingFailure);
  for (const cell of [...standing.filter((one) => rankOf(one) < 2), ...standing.filter((one) => rankOf(one) >= 2)]) {
    const words = failureWords(cell);
    failed.set(`${words}\u0000${aboutOf(cell)}`, { cell: cell.id, words, reason: cell.error ?? null }); // the same call again: the latest
  }
  for (const one of others) failed.set(one.words, one);
  return { ...(tests !== undefined && tests.failed === 0 && { tests }), pulls: [...pulls.values()], failed: [...failed.values()] };
}


