// P7. The selector is the window's. For scopes the window reads from the DOM we use
// Markdown text nodes; a hit is a candidate, confirmed by the drawing on arrival.
import { fromMarkdown } from 'mdast-util-from-markdown';
import { carriedOf, commandOf, pluginPromptOf } from '@shared/engine/arrival-schema';
import type { SessionEvent } from '@shared/graph/events';
import { pieceText } from '@shared/graph/history-place';
import { isMessageTool, messageCallText } from '@shared/owner/message-call';
import { BREAK, partsOf, type FindRow } from '@shared/transcript/find';
import { past } from '@shared/transcript/inflect';
import { bubbleSegmentsOf, localCommandOutput, userTextOf } from '@shared/transcript/user-text';

type Node = ReturnType<typeof fromMarkdown> | ReturnType<typeof fromMarkdown>['children'][number];
type Cell = { id: string; paths: string[]; detail: { kind: string } };
type Row = FindRow<string, Cell>;
const firstLine = (text: string) => text.slice(0, 2048).trim().split(/\r?\n/, 1)[0]!.replace(/(?<!\.)\.$/, '');
const basename = (path: string) => path.split('/').at(-1) ?? '';

// No HTML or layout. Links contribute their label alone; fenced code, like inline code,
// stays literal. The window may additionally hide formulas, diagrams or presentation
// marks. Formatting spanning two long-text slices may be read as literal punctuation.
function markdown(source: string): string {
  if (!/[\n\\*_~<>\x60[&#]/.test(source)) return source;
  const draw = (node: Node): string => {
    if (node.type === 'break' || node.type === 'thematicBreak') return BREAK;
    if (node.type === 'html') return '';
    if ('value' in node) return node.value;
    if (!('children' in node)) return '';
    return node.children.map(draw).join(['root', 'blockquote', 'list', 'listItem'].includes(node.type) ? BREAK : '');
  };
  return draw(fromMarkdown(source)).replace(/\uffff+/g, BREAK);
}

// A historical, standalone call. Peer path suffixes, the renderer's shortened shell
// spelling, result-derived labels/reasons and live approval, held or blocked words
// cannot be recovered from the use alone. Never search tool output or arbitrary JSON.
function callLine(name: string, input: unknown): string {
  const fields = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const str = (key: string) => typeof fields[key] === 'string' ? firstLine(fields[key]) : '';
  const file = basename(str('file_path') || str('notebook_path') || str('path'));
  switch (name) {
    case 'Read': case 'NotebookRead': return 'Read ' + file;
    case 'Edit': case 'MultiEdit': case 'NotebookEdit': return 'Edited ' + file;
    case 'Write': return 'Created ' + file;
    case 'Grep': case 'Glob': return (name === 'Glob' ? 'Looked for files named ' : 'Looked for ') + str('pattern') + (file ? ' in ' + file : '');
    case 'WebSearch': return 'Searched the web for “' + str('query') + '”';
    case 'Bash': case 'PowerShell': case 'Monitor': return str('description') ? past(str('description')).replaceAll('`', '') : 'Ran ' + str('command');
    default: {
      const given = str('description') || str('title') || str('summary');
      return (given ? past(given) + ' ' : 'Used ') + name.replace(/^mcp__/, '').replaceAll('__', ' · ');
    }
  }
}

export const SLICE = 16 * 1024;
export interface SearchText { text: string; markdown: boolean; block?: number }

// Keep a long part unprojected: search projects only the slice it is working on.
export function findWords(event: SessionEvent, sent: boolean): SearchText | null {
  const id = event.id;
  const select = (row: Row, text: string, block?: number, scopes?: Map<string, string>): SearchText | null => {
    const parts = partsOf<string, Cell>(row, () => text);
    if (!parts.length) return null;
    if (parts.length === 1) {
      const part = parts[0]!;
      return { text: part.words ?? scopes?.get(part.scope) ?? text, markdown: part.words === null, block };
    }
    return { text: parts.map(part => part.words ?? scopes?.get(part.scope) ?? '').join(BREAK), markdown: true, block };
  };
  if (event.kind === 'assistant.block.complete') {
    const { block, blockIndex } = event;
    if (block.type === 'text' && typeof block.text === 'string') return select({ kind: 'assistant_text', id, live: false }, block.text, blockIndex);
    if (block.type !== 'tool_use' || typeof block.name !== 'string') return null;
    if (isMessageTool(block.name)) return select({ kind: 'to_human', id, pending: !sent }, messageCallText(block.input) ?? '', blockIndex);
    if (['AskUserQuestion', 'ExitPlanMode'].includes(block.name)) return null;
    return select({ kind: 'cell', id, paths: [], detail: { kind: 'call' } }, callLine(block.name, block.input), blockIndex);
  }
  if (event.kind === 'peer.message') return select({ kind: 'agent_message', id, whole: event.text }, '');
  if (event.kind !== 'user.message' || event.bash || event.origin === 'peer') return null;
  const arrivals = carriedOf(event.arrival);
  if (arrivals.some(a => a.class === 'consent')) return null;
  const notice = arrivals.flatMap(a => a.class === 'task' || a.class === 'answer' ? [a.summary] : a.class === 'schedule' && a.prompt ? [a.prompt] : []);
  if (notice.length) return select({ kind: 'notice', id, sentence: notice.join(BREAK), detail: null }, '');
  const raw = pieceText(event) ?? '';
  if (raw.length > SLICE) return select({ kind: 'user', id, text: raw, attachments: [], placeholders: [] }, raw);
  const local = localCommandOutput(event.content);
  if (local !== null) return select({ kind: 'local_command', id, text: local, plain: commandOf(event.arrival).plain }, local);
  const user = userTextOf(pluginPromptOf(event.arrival)?.text ?? event.content);
  const scopes = new Map<string, string>();
  user.comments?.forEach((comment, i) => scopes.set('comment:' + i, comment.text));
  let i = 0;
  for (const part of bubbleSegmentsOf(user)) if (part.kind === 'text') scopes.set('text:' + i++, part.text);
  return select({ kind: 'user', id, ...user, comments: user.comments ?? undefined }, user.text, undefined, scopes);
}

export function projection(part: SearchText, start: number, end: number): string {
  const text = part.text.slice(start, end);
  return part.markdown ? markdown(text) : text;
}
