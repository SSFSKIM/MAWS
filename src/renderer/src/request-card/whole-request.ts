// What a session card may put beside its own Allow: the whole of what a permission request asks, as text the card draws
// uncut (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, "Answering from a card"). Null means the card shows
// "Review" alone and the person answers in the chat: a request of another kind, one the engine flags (default to no,
// its own consent surface), a file change, an MCP tool or an agent, a call with an argument the card does not say, more
// than WHOLE_LINES lines, or a character that is not drawn as what it is. Pure.
import type { SessionEvent } from '@shared/graph/events';
import { isReadOnlyRequest } from '@shared/attention/read-only-tools';
import { askedLine, ownReason } from './tools';

export interface WholeRequest {
  ask: string; // "Run a command"
  text: string; // the command, the path, the address: every argument of the call
  why: string | null; // the call's own account of itself
}

export const WHOLE_LINES = 8;
const WHY_LENGTH = 240;
const COLUMNS = 36; // the characters of a line in the narrowest sidebar, so the count is never too low

// Characters that draw nothing, change the direction of the text or break its line without saying so
// eslint-disable-next-line no-control-regex -- the control characters are what it looks for
const UNSEEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\uffff\u{e0000}-\u{e0fff}]/u;

const PRIMARY = ['command', 'file_path', 'notebook_path', 'pattern', 'url', 'query', 'uri', 'path'];
// what a command's call may carry that changes nothing of what runs: its own account, and how long it may take
const OF_A_COMMAND = new Set(['description', 'timeout']);

export function wholeRequest(request: SessionEvent | null): WholeRequest | null {
  if (request?.kind !== 'permission.requested') return null;
  if (request.defaultToNo === true || request.requiresUserInteraction === true) return null;
  const command = request.toolName === 'Bash';
  if (!command && !isReadOnlyRequest(request)) return null;
  const { input } = request;
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return null;
  const given = Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== false && value !== '');
  const lead = PRIMARY.find((key) => given.some(([name]) => name === key));
  if (lead === undefined || (command && lead !== 'command')) return null;
  const lines: string[] = [];
  for (const [name, value] of given) {
    if (command && OF_A_COMMAND.has(name)) continue;
    if (command && name === 'run_in_background' && value === true) continue; // said beside `ask`
    if (name === lead) {
      if (typeof value !== 'string') return null;
      lines.unshift(value);
    } else if (command || (typeof value !== 'string' && typeof value !== 'number' && value !== true)) return null;
    else lines.push(`${name}: ${String(value)}`);
  }
  const text = lines.join('\n');
  const why = ownReason(request);
  if (UNSEEN.test(text) || (why !== null && (UNSEEN.test(why) || why.length > WHY_LENGTH)) || linesOf(text) > WHOLE_LINES) return null;
  const background = command && 'run_in_background' in input && input.run_in_background === true;
  return { ask: background ? `${askedLine(request)} in the background` : askedLine(request), text, why };
}

// The lines the text takes at COLUMNS, a tab as eight and a wide character as two
function linesOf(text: string): number {
  return text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil([...line].reduce((width, char) => width + (char === '\t' ? 8 : char.codePointAt(0)! >= 0x1100 ? 2 : 1), 0) / COLUMNS)), 0);
}
