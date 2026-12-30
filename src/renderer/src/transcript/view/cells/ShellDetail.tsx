// A shell call's detail, after mockup 02: the command, its cwd, the output bounded with a fade, and a footer with the
// exit status, plus Open full log (C8's) when the output was cut or spilled. A spilled result offers to load the whole
// output in place of the wire preview. The word cut (T18): the copy controls are glyphs named by their words: Copy all
// in the footer, and Copy command and Copy output beside what they copy, shown on pointing or with focus inside (T20: the
// session's own folder is not named; T22: a successful exit reads its time alone).
import { useLayoutEffect, useState, type ReactNode } from 'react';
import { sameFile } from '../../../tools/code/files/tree';
import { CLOSE_MOTION, useDisclosureMotion } from '../../../ui/disclosure';
import { truncationOf } from '../../model/cells';
import { DETAIL, shellFooter } from '../../model/copy';
import type { Cell, CellDetail } from '../../model/rows';
import { duration } from '../../model/time';
import { useRowSession, useGiven, useDisclosure, useTranscriptContext } from '../context';
import { CopyGlyph } from '../rows/parts';
import { isRead, spilledOr, SpillLoader } from './Spill';
import { Truncated } from './Truncated';

type Shell = Extract<CellDetail, { kind: 'shell' }>;

const durationOf = (cell: Cell) => (cell.endedAt === null ? 0 : Date.parse(cell.endedAt) - Date.parse(cell.startedAt));

// The call's folder: its input's when that names one (the engine's Bash input does not), else, UX wave U8c-2 (§K), the
// folder a call read from rows carries from its row; a live call with neither names none, never a folder its command
// may not have run in. The word cut (T20): the session's own folder is where a command runs by default, so it is not
// named: the folder the slot hands down (the launch folder, handed down only while the session is in it) or the agent's
// folder, compared as Files compares a listed root with a record's folder.
function folderLine(detail: Shell, directory: string | null, agentCwd: string | null): { label: string; path: string } | null {
  const folder = detail.cwd || detail.rowCwd;
  if (!folder) return null;
  const ranThere = directory !== null && (sameFile(folder, directory) || (agentCwd !== null && sameFile(folder, agentCwd)));
  return ranThere ? null : { label: DETAIL.cwd, path: folder };
}

const TAIL = 10;
function linesIn(text: string): number {
  let lines = text === '' ? 0 : 1;
  const end = text.endsWith('\n') ? text.length - 1 : text.length;
  for (let at = text.indexOf('\n'); at !== -1 && at < end; at = text.indexOf('\n', at + 1)) lines += 1;
  return lines;
}
const lastLines = (text: string, count: number): string => {
  const whole = text.endsWith('\n') ? text.slice(0, -1) : text;
  let at = whole.length;
  for (let i = 0; i < count && at !== -1; i += 1) at = at === 0 ? -1 : whole.lastIndexOf('\n', at - 1);
  return at === -1 ? whole : whole.slice(at + 1);
};
const firstLines = (text: string, count: number): string => {
  let at = -1;
  for (let i = 0; i < count; i += 1) if ((at = text.indexOf('\n', at + 1)) === -1) return text;
  return text.slice(0, at);
};
// The last lines of what was printed, the error stream's after the other's as they are drawn
function tailOf(stdout: string, stderr: string): { stdout: string; stderr: string } {
  const errors = Math.min(TAIL, linesIn(stderr));
  return { stdout: errors === TAIL || stdout === '' ? '' : lastLines(stdout, TAIL - errors), stderr: errors === 0 ? '' : lastLines(stderr, errors) };
}

// `rest` (RW5): only the beginning of it is here, drawn in the place its last lines take, over what becomes of the rest;
// nothing of it is copied, and the room the finished one's controls take is kept.
export function ShellDetail({ cell, detail, rest }: { cell: Cell; detail: Shell; rest?: ReactNode }) {
  const openFullLog = useGiven('openFullLog');
  const session = useRowSession();
  const [fullCommand, toggleCommand] = useDisclosure(`command:${cell.id}`);
  const longCommand = detail.command.split('\n').length > 8 || detail.command.length > 800;
  const bounded = longCommand && !fullCommand;
  // Board ticket 850: Show more and Show less move between the bound (measured while bounded and at rest) and the whole
  // command through the shared disclosure motion.
  const [bound, setBound] = useState<number | null>(null);
  const { ref: command } = useDisclosureMotion<HTMLElement>(!bounded, { closedHeight: bound ?? Number.POSITIVE_INFINITY, still: bound === null });
  useLayoutEffect(() => {
    const element = command.current;
    if (!element || !bounded) return;
    const measure = () => {
      if (element.style.height === '') setBound(element.clientHeight);
    };
    measure();
    const rested = setTimeout(measure, CLOSE_MOTION.ms);
    return () => clearTimeout(rested);
  }, [bounded, detail.command, command]);
  const { sessionDirectory, sessionCwd } = useTranscriptContext();
  const where = folderLine(detail, sessionDirectory ?? null, sessionCwd ?? null);
  const stdout = spilledOr(detail.spill, detail.stdout); // the whole result once the reader loaded the spill
  const output = [stdout, detail.stderr].filter((part) => part.length > 0).join('\n');
  // What a command printed last is what came of it: its last lines first, the whole one press further
  const [flipped, toggleLines] = useDisclosure(`lines:${cell.id}`);
  const allLines = isRead(detail.spill) !== flipped; // who loaded the whole result asked for all of it
  const lines = linesIn(output);
  const long = lines > TAIL + 2;
  const folded = rest === undefined && long && !allLines;
  const tail = folded ? tailOf(stdout, detail.stderr) : { stdout, stderr: detail.stderr };
  const footer = cell.status === 'done' || cell.status === 'error' || cell.status === 'stopped' ? shellFooter(cell.status, detail.exitCode, durationOf(cell)) : null;
  const foot = cell.status === 'error' && detail.exitCode !== null ? duration(durationOf(cell)) : footer; // the code is beside the command
  const all = [`$ ${detail.command}`, where ? `${where.label} ${where.path}` : null, output, footer].filter((part) => part !== null && part.length > 0).join('\n');
  return (
    <div className="transcript-shell">
      <div className="transcript-shell-heading">
        <code ref={command} className="transcript-shell-command" data-bounded={bounded ? '' : undefined}>$ {detail.command}</code>
        {(cell.status === 'error' || cell.status === 'done') && detail.exitCode !== null && detail.exitCode !== 0 && <span className="transcript-shell-exit">{DETAIL.exit(detail.exitCode)}</span>}
        {rest === undefined ? <CopyGlyph label={DETAIL.copyCommand} text={detail.command} onHover /> : <span className="transcript-shell-room" inert><CopyGlyph label={DETAIL.copyCommand} text="" /></span>}
      </div>
      {longCommand && <button type="button" aria-expanded={fullCommand} onClick={toggleCommand}>{fullCommand ? DETAIL.showLess : DETAIL.showMore}</button>}
      {where && (
        <div className="transcript-shell-meta">
          {where.label} <span className="transcript-mono">{where.path}</span>
        </div>
      )}
      {output.length > 0 && (
        <div className="transcript-shell-output">
          <pre className={`transcript-output${folded || rest !== undefined ? '' : ' transcript-output-faded'}`} data-tail={folded || rest !== undefined ? '' : undefined} data-beginning={rest === undefined ? undefined : ''}>
            {rest !== undefined ? firstLines(output, TAIL + 1) : folded ? (
              <>
                <span className="transcript-omitted">{DETAIL.linesAbove(lines - TAIL)}</span>
                {'\n'}
                <Truncated text={tail.stdout} />
                {tail.stderr !== '' && <span className="transcript-stderr">{tail.stdout === '' ? '' : '\n'}<Truncated text={tail.stderr} /></span>}
              </>
            ) : (
              <>
                <Truncated text={stdout} />
                {detail.stderr && (
                  <span className="transcript-stderr">
                    {stdout ? '\n' : ''}
                    <Truncated text={detail.stderr} />
                  </span>
                )}
              </>
            )}
          </pre>
          {rest === undefined && <CopyGlyph label={DETAIL.copyOutput} text={output} onHover />}
        </div>
      )}
      {rest}
      {rest === undefined && long && <button type="button" className="transcript-shell-lines" aria-expanded={allLines} onClick={toggleLines}>{allLines ? DETAIL.lastLines : DETAIL.allLines(lines)}</button>}
      {rest === undefined && detail.spill && <SpillLoader cell={cell} spill={detail.spill} />}
      <div className="transcript-shell-footer">
        <span>{foot}</span>
        <span className={rest === undefined ? undefined : 'transcript-shell-room'} inert={rest !== undefined}>
          {openFullLog !== null && (rest !== undefined || detail.truncated || truncationOf(detail.stderr) || detail.spill) && (
            <button type="button" onClick={() => detail.spill ? openFullLog(cell, session) : openFullLog(cell)}>
              {DETAIL.openFullLog}
            </button>
          )}
          <CopyGlyph label={DETAIL.copyAll} text={all} />
        </span>
      </div>
    </div>
  );
}
