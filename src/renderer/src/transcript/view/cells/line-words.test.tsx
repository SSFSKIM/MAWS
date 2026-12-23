// UX wave U3b, landing 2 (M8; decision 27 as corrected on 2026-12-02, Interfaces §J) and Tool rows (spec 2026-12-23,
// binding 9): a call's line is one computation, `cellLineWords(cell, peers, drawn)`, which the line draws and find
// searches. The walk below holds it over every call of the committed row snapshots: what the line draws is those words.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { baseName, waitingLabel } from '../../model/copy';
import type { Cell, CellId, Row } from '../../model/rows';
import { shortestFileSuffix } from '../../model/told';
import { CellLine, cellLineWords, FilePathsContext } from './CellLine';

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
const words = (target: Cell, peers: readonly string[] = [], drawn: { waiting: boolean; held?: boolean } = { waiting: false }) => cellLineWords(target, peers, drawn);

describe('a call’s line, worded once (decision 27)', () => {
  const shell = cell({}).detail as Extract<Cell['detail'], { kind: 'shell' }>;

  it('a shell call with a description reads the description, in the form its state asks for, and none of its command', () => {
    const detail = { ...shell, description: 'Run the web tests' };
    expect(words(cell({ detail })).text).toBe('Ran the web tests');
    expect(words(cell({ detail, status: 'running' })).text).toBe('Running the web tests');
    expect(words(cell({ detail, status: 'running' }), [], { waiting: false, held: true }).text).toBe('Run the web tests'); // held: neither running nor done
    expect(words(cell({ detail, status: 'error', error: 'timed out' })).text).toBe('Run the web tests timed out');
  });

  it('a call’s code marks are pieces in the code font and no character of the words', () => {
    const line = words(cell({ detail: { ...shell, description: 'Search `needle` in src' } }));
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
    const line = words(cell({ status: 'error', error: 'no such project' }));
    expect(line.text).toBe('Run pnpm test… no such project');
    expect(line.pieces.slice(-2)).toEqual([{ text: ' ', as: 'plain' }, { text: 'no such project', as: 'reason' }]);
  });

  it('a call that waits for approval reads the waiting words, with no reason after them', () => {
    const target = cell({ status: 'running' });
    expect(words(target, [], { waiting: true }).text).toBe(waitingLabel(target).replaceAll('`', ''));
  });
});

// The label as the line draws it: the production `CellLine`, mounted
const host = document.createElement('div');
const root = createRoot(host);
const drawnBy = (target: Cell, peers: readonly string[]) => {
  act(() => root.render(
    <FilePathsContext value={peers}>
      <CellLine cell={target} turnId={null} />
    </FilePathsContext>,
  ));
  return host.querySelector('.transcript-cell-label')!.textContent;
};

const SNAPSHOTS = join(__dirname, '../../../../../../test/snapshots/transcript');
function snapshotFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? snapshotFiles(path) : name.endsWith('.rows.json') ? [path] : [];
  });
}

describe('every call of the row snapshots', () => {
  it('draws the words find has, in one line of plain words, alone and in its run', () => {
    const seen = new Set<string>();
    let calls = 0;
    const wrong: string[] = [];
    for (const file of snapshotFiles(SNAPSHOTS)) {
      for (const row of JSON.parse(readFileSync(file, 'utf8')) as Row[]) {
        const placed: [Cell, readonly string[]][] = row.kind === 'cell' ? [[row, []]] : row.kind === 'group' ? row.cells.map((member) => [member, row.cells.flatMap((c) => c.paths)]) : [];
        for (const [target, peers] of placed) {
          const key = JSON.stringify([target.label, target.status, target.error, target.classification.denial, target.moved, target.toolName, target.detail.kind === 'shell' ? [target.detail.command, target.detail.description] : target.detail.kind === 'edit' ? target.detail.filePath : target.detail.kind === 'read' ? target.detail.files : null, peers]);
          if (seen.has(key)) continue;
          seen.add(key);
          calls += 1;
          const { text } = words(target, peers);
          // no empty line, no second line, no JSON and no wrapping tag
          if (drawnBy(target, peers) !== text || text.trim() === '' || /[\r\n]|^\s*[{[]"?|<\/?[a-z]+(?:-[a-z]+)+/.test(text)) wrong.push(`${file.slice(SNAPSHOTS.length)} ${target.id}: ${text}`);
        }
      }
    }
    expect(calls).toBeGreaterThan(500);
    expect(wrong.slice(0, 5)).toEqual([]);
  }, 60_000);
});
