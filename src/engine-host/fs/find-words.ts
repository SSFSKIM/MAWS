// P7. The selector is the window's. For scopes the window reads from the DOM we use
// Markdown text nodes; a hit is a candidate, confirmed by the drawing on arrival.
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { carriedOf, commandOf, pluginPromptOf } from '@shared/engine/arrival-schema';
import type { SessionEvent } from '@shared/graph/events';
import { pieceText } from '@shared/graph/history-place';
import { isMessageTool, messageCallText } from '@shared/owner/message-call';
import { BREAK, partsOf, type FindRow } from '@shared/transcript/find';
import type { ToolUseId } from '@shared/graph/ids';
import { cellOf, movedToBackground, type ToolRecord } from '@shared/transcript/cells';
import { presentationOf } from '@shared/transcript/classify';
import { textOf, wordsOfCall } from '@shared/transcript/told';
import { bubbleSegmentsOf, localCommandOutput, userTextOf } from '@shared/transcript/user-text';

// mdast's content map also holds renderer extensions with opaque children.
type Node = { type: string; value?: unknown; children?: unknown[]; position?: { start: { offset?: number } } };
type Cell = { id: string; paths: string[]; detail: { kind: string } };
type Row = FindRow<string, Cell>;

// The syntax the window's Markdown has (Streamdown's GFM, no HTML), less the linking of bare addresses: it changes no
// word, and the nodes it makes have no place in the source.
const SYNTAX = [gfm(), { disable: { null: ['htmlFlow', 'htmlText', 'wwwAutolink', 'protocolAutolink', 'emailAutolink'] } }];
const NODES = gfmFromMarkdown().filter((each) => !each.transforms);

// A folded match is in the projected words. Keep an offset back to the source
// for each unit so removing a target or emphasis cannot lose or repeat the next
// match. Tags are literal text, as with the window's remarkLiteralHtml.
function markdown(source: string) {
  const offsets: number[] = [];
  let words = '';
  const split = () => {
    if (words && !words.endsWith(BREAK)) {
      words += BREAK;
      offsets.push(offsets.at(-1)!);
    }
  };
  const draw = (node: Node) => {
    if (node.type === 'break' || node.type === 'thematicBreak') return split();
    if (typeof node.value === 'string') {
      const start = node.position?.start.offset ?? 0;
      // A code node's position includes its ticks.
      const found = node.type === 'text' ? start : source.indexOf(node.value, start);
      const at = found === -1 ? start : found;
      for (let i = 0; i < node.value.length; i++) offsets.push(at + i);
      words += node.value;
    } else {
      const block = ['root', 'blockquote', 'list', 'listItem', 'footnoteDefinition', 'table', 'tableRow'].includes(node.type);
      for (const child of node.children ?? []) {
        if (block) split();
        draw(child as Node);
      }
    }
  };
  draw(fromMarkdown(source, { extensions: SYNTAX, mdastExtensions: NODES }));
  return { words, sourceAt: (i: number) => offsets[i]! };
}

// Only the call and its own result are in hand. The drawing can also know
// peer paths, a later background completion and live approval/blocked state.
// As in the drawing, a result contributes only through the call's label.
function callLine(event: Extract<SessionEvent, { kind: 'assistant.block.complete' }>, result: ToolRecord['result']): string | null {
  const { name, input, id } = event.block;
  if (typeof name !== 'string' || typeof id !== 'string' || presentationOf(name) !== 'cell') return null;
  const record: ToolRecord = {
    use: { ...event, kind: 'tool.use', toolName: name, toolUseId: id as ToolUseId, input },
    result, safeguard: 'not_evaluated', elapsedSeconds: 0, humanDecision: false, backgroundTaskId: null, backgroundDone: false,
  };
  if (result) record.moved = movedToBackground(record, result);
  const cell = cellOf(record, { closed: true, stopped: false, continued: new Set(), lastAt: event.at }, false);
  return textOf(wordsOfCall(cell)) + (cell.error === undefined ? '' : ' ' + cell.error);
}

export const SLICE = 16 * 1024;
export interface SearchText { text: string; markdown: boolean; block?: number }

// Keep a long part unprojected: search projects only the slice it is working on.
export function findWords(event: SessionEvent, result: ToolRecord['result']): SearchText | null {
  const id = event.id;
  const select = (row: Row, text: string, block?: number, scopes?: Map<string, string>): SearchText | null => {
    const parts = partsOf<string, Cell>(row, () => text);
    if (!parts.length) return null;
    if (parts.length === 1) {
      const part = parts[0]!;
      return { text: part.words ?? scopes?.get(part.scope) ?? text, markdown: part.words === null, block };
    }
    return { text: parts.map(part => part.words ?? scopes?.get(part.scope) ?? '').join(BREAK), markdown: parts.some(part => part.words === null), block };
  };
  if (event.kind === 'assistant.block.complete') {
    const { block, blockIndex } = event;
    if (block.type === 'text' && typeof block.text === 'string') return select({ kind: 'assistant_text', id, live: false }, block.text, blockIndex);
    if (block.type !== 'tool_use' || typeof block.name !== 'string') return null;
    if (isMessageTool(block.name)) return select({ kind: 'to_human', id, pending: !result || result.isError }, messageCallText(block.input) ?? '', blockIndex);
    if (['SendMessage', 'MessageAgent', 'SpawnThread', 'SubagentHandback'].includes(block.name)) {
      const fields = block.input && typeof block.input === 'object' ? block.input as Record<string, unknown> : {};
      const body = block.name === 'SpawnThread' ? fields.prompt : fields.message ?? fields.content;
      if (typeof body === 'string') return select({ kind: 'agent_message', id, whole: body }, '', blockIndex);
    }
    const line = callLine(event, result);
    return line === null ? null : select({ kind: 'cell', id, paths: [], detail: { kind: 'call' } }, line, blockIndex);
  }
  if (event.kind === 'subagent.message' && event.task) return select({ kind: 'relayed', id }, event.text);
  if (event.kind === 'peer.message' || event.kind === 'subagent.message') return select({ kind: 'agent_message', id, whole: event.text }, '');
  if (event.kind !== 'user.message' || event.bash || event.origin === 'peer') return null;
  const arrivals = carriedOf(event.arrival);
  if (arrivals.some(a => a.class === 'consent')) return null;
  const notices = arrivals.flatMap(a => {
    switch (a.class) {
      case 'task': return [a.summary, ...(a.detail === null ? [] : [a.detail])];
      case 'answer': return [a.summary];
      case 'schedule': return [a.prompt ?? 'Scheduled'];
      case 'wake': return ['Woken to read a message'];
      case 'consent': return [];
    }
  });
  if (notices.length) return select({ kind: 'notice', id, sentence: notices[0]!, detail: notices.length > 1 ? notices.slice(1).join(BREAK) : null }, '');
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

// Micromark can take seconds on deep nesting. Read exceptionally dense syntax
// literally instead; the client passes over a candidate not drawn. A table's
// bars don't count: a slice full of them takes some 30 ms. Across slice
// boundaries a link or fence may likewise be read as literal punctuation.
export function projection(part: SearchText, start: number, end: number) {
  const words = part.text.slice(start, end);
  if (part.markdown && /[\n\\*_~<>\x60[&#]/.test(words)) {
    const markers = words.match(/[\n\\*_~<>\x60[&#\]+-]/g);
    if (markers && markers.length <= 256) {
      // A final LF alone is not a reason to build a tree for every reply. A paragraph
      // starting with a letter or number, without an ordered-list marker, inline syntax,
      // trailing space or line break inside, projects to its own text at the same offsets.
      if (words.endsWith('\n') && /^[\p{L}\p{N}]/u.test(words) && !/^\d{1,9}[.)]\s/.test(words)) {
        const line = words.slice(0, -1);
        if (!/[\n\r\t\\*_~<>\x60[&#]| $/.test(line) && !line.includes('\0')) return { words: line, sourceAt: (i: number) => i };
      }
      return markdown(words);
    }
  }
  return { words, sourceAt: (i: number) => i };
}
