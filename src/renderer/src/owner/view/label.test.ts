// The record line's words where MAWS draws the to-human view (UX wave U2b; the execution document, Interfaces §M, "The
// label's rule"; decision 27): a call's line by the mod's own table, tool by tool and cut for cut (`lineOf`, with
// `lineFor` and `oneLine`, folds.tsx 140 to 195 at the mod's e511aad9). Which run a line reads, and when its live call, is
// `label-cases.test.ts`'s. Every input is invented.
import { describe, expect, it } from 'vitest';
import type { Row } from '../../transcript/model/rows';
import { doneIn, lineOf } from './label';

describe('lineOf: a call as one line, the mod’s table', () => {
  it.each<[string, string, unknown, string]>([
    ['a command reads its description', 'Bash', { command: 'pnpm test', description: 'Run the unit suite' }, 'Run the unit suite'],
    ['a command with no description reads its first line, trimmed', 'Bash', { command: '  git status\ngit diff' }, 'git status'],
    ['a command with a blank description reads its command', 'Bash', { command: 'ls', description: '   ' }, 'ls'],
    ['an edit reads the file’s name', 'Edit', { file_path: 'C:\\repo\\parse.ts' }, 'Edit parse.ts'],
    ['MessageAgent through a log uuid', 'MessageAgent', { to: '@ebb30c31-6f6e-414d-9a40-c7be37616d06/master-landing-architect', message: 'hi' }, 'Message to master-landing-architect'],
    ['MessageAgent to several recipients', 'MessageAgent', { to: ['@ops/a', '@ops/b', 'parent'], message: 'hi' }, 'Message to a, b, parent'],
    ['MessageAgent to another session\'s subagent', 'MessageAgent', { to: '@doperpowers/224621e3-c23b-4219-b137-be4f443d9c73.a85f1c37a51205dcd', message: 'hi' }, 'Message to subagent a85f1c37a51205dcd'],
    ['MessageAgent broadcast to a channel', 'MessageAgent', { to: '@fleet/all', message: 'hi' }, 'Broadcast to fleet'],
    ['MessageAgent note in a channel log', 'MessageAgent', { to: '@fleet/log', message: 'hi' }, "Note in fleet's log"],
    ['a server’s tool reads as its row does', 'mcp__claude_ai_Linear__create_issue', { title: 'Broken link' }, 'Creating an issue in Linear'],
    ['a server’s tool that says what it does reads that', 'mcp__plugin_cua_cua_repl__js', { title: 'Read the page', code: 'x' }, 'Read the page'],
    ['computer use by its name', 'mcp__plugin_cua_cua_repl__js', { code: 'x' }, 'Computer use'],
    ['a tool whose input lacks what its line is made of reads its name', 'Read', { offset: 3 }, 'Read'],
    ['an input that is no object reads the name', 'Grep', 'TODO', 'Grep'],
  ])('%s', (_name, tool, input, line) => {
    expect(lineOf(tool, input)).toBe(line);
  });

  it('is one line: a newline and the spaces around it become one space', () => {
    expect(lineOf('Bash', { description: 'Build the site \n\n  then check its links' })).toBe('Build the site then check its links');
  });

  it('is cut past 120 characters with “…”, between code points', () => {
    const long = `${'a'.repeat(118)}😀😀😀`;
    const line = lineOf('Bash', { description: long });
    expect(Array.from(line)).toHaveLength(120);
    expect(line).toBe(`${'a'.repeat(118)}😀…`);
    expect(lineOf('Bash', { description: 'b'.repeat(120) })).toBe('b'.repeat(120));
  });
});

describe('doneIn: a stretch with no stored summary and no call', () => {
  const row = (fields: Record<string, unknown>) => ({ id: 'r', turnId: null, at: '2026-12-25T10:00:00.000Z', ...fields }) as unknown as Row;
  const thought = row({ kind: 'thinking', text: '', live: false, durationMs: 12_000 });
  const text = (markdown: string, live = false) => row({ kind: 'assistant_text', markdown, live });
  it('reads what it says last, never a streaming text’s first words, else that it thought', () => {
    expect(doneIn({ head: null, rows: [thought, text('First.'), text('\n**The links** are next.\nMore.'), text('Th', true)] })).toBe('The links are next.');
    expect(doneIn({ head: null, rows: [thought, text('Th', true)] })).toBe('Thought for 12s');
  });
  it('a mixed text alone reads its words outside its messages', () => {
    expect(doneIn({ head: text('<message>Done.</message>\n\nNext: the links.'), rows: [] })).toBe('Next: the links.');
  });
});
