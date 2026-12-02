// UX wave U3b, landing 2 (M8; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decision 27 as
// corrected on 2026-12-02, Interfaces §J): a call's line is one computation, `cellLineWords(cell, peers, drawn)`, which
// the line draws and find searches. Its words are what the line drew before this milestone: the walk below holds every
// call of the committed row snapshots against the label as `CellLabel` and the failed call's reason drew it then (that
// drawing kept here as it stood, its shared inputs `shellLabel` and `baseName` read live).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { useContext } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { baseName, waitingLabel } from '../../model/copy';
import type { Cell, CellId, Row } from '../../model/rows';
import { cellLineWords, FilePathsContext, shellLabel, shortestFileSuffix } from './CellLine';

const at = '2026-12-02T10:00:00.000Z';
function cell(over: Partial<Cell>): Cell {
  return {
    id: 'cell:t1' as CellId, toolUseId: null, toolName: 'Bash', category: 'commands', status: 'done', label: 'Ran `pnpm test`', paths: [],
    startedAt: at, endedAt: at, expanded: false, agent: null, background: false,
    classification: { groupable: true, category: 'commands', denial: null, subagentLifecycle: null, startsGroup: false, safeguard: 'not_evaluated', humanDecision: false },
    detail: { kind: 'shell', command: 'pnpm test --filter web', description: null, cwd: null, stdout: '', stderr: '', exitCode: 0, interrupted: false, backgroundTaskId: null, truncated: null, spill: null },
    ...over,
  };
}
const read = (path: string, over: Partial<Cell> = {}) =>
  cell({ toolName: 'Read', category: 'files', label: `Read ${baseName(path)}`, paths: [path], detail: { kind: 'read', files: [{ path, range: null }], preview: null, truncated: null }, ...over });
const words = (target: Cell, peers: readonly string[] = [], drawn: { waiting: boolean; label?: string } = { waiting: false }) => cellLineWords(target, peers, drawn);

describe('a call’s line, worded once (decision 27)', () => {
  it('a shell call with a description reads the description, and none of its command', () => {
    const line = words(cell({ detail: { ...(cell({}).detail as Extract<Cell['detail'], { kind: 'shell' }>), description: 'Run the web tests' } }));
    expect(line.text).toBe(shellLabel(cell({ detail: { ...(cell({}).detail as Extract<Cell['detail'], { kind: 'shell' }>), description: 'Run the web tests' } })));
    expect(line.text).not.toContain('pnpm');
  });

  it('a call’s code marks are pieces in the code font and no character of the words', () => {
    const line = words(cell({ label: 'Searched `needle` in src' }), [], { waiting: false, label: 'Searched `needle` in src' });
    expect(line.text).toBe('Searched needle in src');
    expect(line.pieces).toEqual([{ text: 'Searched ', as: 'plain' }, { text: 'needle', as: 'code' }, { text: ' in src', as: 'plain' }]);
  });

  it('a file call reads its verb and the shortest suffix of its path that tells it from the run’s other paths', () => {
    const a = read('/repo/a/index.ts');
    expect(words(a).text).toBe('Read index.ts');
    expect(words(a, ['/repo/a/index.ts', '/repo/b/index.ts']).text).toBe('Read a/index.ts');
    expect(words(a, ['/repo/a/index.ts', '/repo/b/index.ts']).pieces).toEqual([{ text: 'Read', as: 'verb' }, { text: ' ', as: 'plain' }, { text: 'a/index.ts', as: 'target' }]);
    expect(shortestFileSuffix('/repo/a/index.ts', ['/repo/b/index.ts'])).toBe('a/index.ts');
  });

  it('a failed call’s reason follows its label, apart', () => {
    const line = words(cell({ status: 'error', error: 'exit code 1' }));
    expect(line.text).toBe(`${shellLabel(cell({ status: 'error' })).replaceAll('`', '')} exit code 1`);
    expect(line.pieces.slice(-2)).toEqual([{ text: ' ', as: 'plain' }, { text: 'exit code 1', as: 'reason' }]);
  });

  it('a call that waits for approval reads the waiting words, whatever label its caller passed', () => {
    const target = cell({ status: 'running' });
    expect(words(target, [], { waiting: true, label: 'Ran 1 command' }).text).toBe(waitingLabel(target).replaceAll('`', ''));
  });

  it('a label its caller passes (a run of one’s words) replaces the call’s own', () => {
    expect(words(read('/repo/a/index.ts'), [], { waiting: false, label: 'Read `1 file`' }).text).toBe('Read 1 file');
  });
});

// The drawing of a call's label and reason before this milestone, as it stood in CellLine.tsx and parts.tsx.
const EDIT_COUNTS = / \+(\d+) −(\d+)$/;
const asLabelled = (target: Cell) => target.classification.denial !== null || target.status === 'stopped';
function BeforeCodeText({ text }: { text: string }) {
  const parts = text.split('`');
  if (parts.length < 3) return <>{text}</>;
  return <>{parts.map((part, i) => (i % 2 === 0 ? part : i === parts.length - 1 ? `\`${part}` : <code key={i}>{part}</code>))}</>;
}
function BeforeFileLabel({ label, path, target }: { label: string; path: string; target: string }) {
  const peers = useContext(FilePathsContext);
  return <><span className="transcript-file-verb">{label.slice(0, label.length - target.length).trimEnd()}</span>{' '}<span className="transcript-file-target">{shortestFileSuffix(path, peers)}</span></>;
}
function BeforeCellLabel({ cell: target }: { cell: Cell }) {
  if (target.detail.kind === 'shell') return <BeforeCodeText text={shellLabel(target)} />;
  const counts = target.detail.kind === 'edit' && !asLabelled(target) ? EDIT_COUNTS.exec(target.label) : null;
  const label = counts ? target.label.slice(0, counts.index) : target.label;
  if (!asLabelled(target)) {
    if (target.detail.kind === 'edit') return <BeforeFileLabel label={label} path={target.detail.filePath} target={target.detail.filePath} />;
    if (target.detail.kind === 'read' && target.detail.files.length === 1) {
      const path = target.detail.files[0].path;
      return <BeforeFileLabel label={label} path={path} target={baseName(path)} />;
    }
  }
  return <BeforeCodeText text={label} />;
}
const before = (target: Cell, peers: readonly string[]) =>
  renderToStaticMarkup(
    <FilePathsContext value={peers}>
      <span className="transcript-cell-label">
        <BeforeCellLabel cell={target} />
        {target.error !== undefined && <>{' '}<span className="transcript-cell-reason">{target.error}</span></>}
      </span>
    </FilePathsContext>,
  );
// The label as this milestone draws it, from the pieces alone (the line's own drawing is the contract test's)
const PIECE_CLASS = { verb: 'transcript-file-verb', target: 'transcript-file-target', reason: 'transcript-cell-reason' } as const;
const after = (target: Cell, peers: readonly string[]) =>
  renderToStaticMarkup(
    <span className="transcript-cell-label">
      {words(target, peers).pieces.map((piece, i) => (piece.as === 'plain' ? piece.text : piece.as === 'code' ? <code key={i}>{piece.text}</code> : <span key={i} className={PIECE_CLASS[piece.as]}>{piece.text}</span>))}
    </span>,
  );
// React's static markup puts a comment between adjacent text nodes; a drawing's text nodes may split differently
const markup = (html: string) => html.replaceAll('<!-- -->', '');
const textOf = (html: string) => markup(html).replace(/<[^>]*>/g, '').replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#x27;', "'");

const SNAPSHOTS = join(__dirname, '../../../../../../test/snapshots/transcript');
function snapshotFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? snapshotFiles(path) : name.endsWith('.rows.json') ? [path] : [];
  });
}

describe('every call of the row snapshots', () => {
  it('reads and draws as its line drew before this milestone, alone and in its run', () => {
    const seen = new Set<string>();
    let calls = 0;
    const differ: string[] = [];
    for (const file of snapshotFiles(SNAPSHOTS)) {
      for (const row of JSON.parse(readFileSync(file, 'utf8')) as Row[]) {
        const placed: [Cell, readonly string[]][] = row.kind === 'cell' ? [[row, []]] : row.kind === 'group' ? row.cells.map((member) => [member, row.cells.flatMap((c) => c.paths)]) : [];
        for (const [target, peers] of placed) {
          const key = JSON.stringify([target.label, target.status, target.error, target.classification.denial, target.moved, target.toolName, target.detail.kind === 'shell' ? [target.detail.command, target.detail.description] : target.detail.kind === 'edit' ? target.detail.filePath : target.detail.kind === 'read' ? target.detail.files : null, peers]);
          if (seen.has(key)) continue;
          seen.add(key);
          calls += 1;
          const was = before(target, peers);
          const now = after(target, peers);
          if (markup(was) !== markup(now) || textOf(was) !== words(target, peers).text) differ.push(`${file.slice(SNAPSHOTS.length)} ${target.id}: ${markup(was)} ≠ ${markup(now)} (${words(target, peers).text})`);
        }
      }
    }
    expect(calls).toBeGreaterThan(500);
    expect(differ.slice(0, 5)).toEqual([]);
  }, 60_000);
});
