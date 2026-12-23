// What a session card may put beside its own Allow: the whole of what a permission request asks, as text the card draws
// uncut (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md, "Answering from a card"). Null means the card shows
// "Review" alone and the person answers in the chat: a request of another kind, one the engine flags (default to no,
// its own consent surface), a file change, an MCP tool or an agent, a call with an argument the card does not say, more
// than WHOLE_LINES lines (a bridge cuts an input at 1,024 characters, far past them, so no cut one is ever shown), or a character that is not drawn as what it is. Pure.
import type { SessionEvent } from '@shared/graph/events';
import { isReadOnlyRequest } from '@shared/attention/read-only-tools';
import { formatElapsed } from '../tools/agents/model/elapsed';
import { askedLine, ownReason } from './tools';

export interface WholeRequest {
  ask: string; // "Run a command"
  text: string; // the command, the path, the address: every argument of the call
  why: string | null; // the call's own account of itself
}

export const WHOLE_LINES = 8;
const WHY_LENGTH = 240;
const COLUMNS = 36; // the characters of a line in the narrowest sidebar, so the count is never too low

// Characters that draw nothing, turn the text, break its line without saying so, or look like the space they are not; a
// tab and a line break are drawn
const UNSEEN = /(?![\t\n ])[\p{Cc}\p{Cf}\p{Cn}\p{Co}\p{Cs}\p{Zl}\p{Zp}\p{Zs}\p{Default_Ignorable_Code_Point}\u2800]/u;

const PRIMARY = ['command', 'file_path', 'notebook_path', 'pattern', 'url', 'query', 'uri', 'path'];
// what a command's call may carry that is said elsewhere: its own account under it, how long it may take beside `ask`
const OF_A_COMMAND = new Set(['description', 'timeout']);
const unsaid = (words: string | null) => words !== null && (UNSEEN.test(words) || words.length > WHY_LENGTH);

export function wholeRequest(request: SessionEvent | null): WholeRequest | null {
  if (request?.kind !== 'permission.requested') return null;
  if (request.defaultToNo === true || request.requiresUserInteraction === true) return null;
  const command = request.toolName === 'Bash';
  if (!command && !isReadOnlyRequest(request)) return null;
  if (request.input === null || typeof request.input !== 'object' || Array.isArray(request.input)) return null;
  const input = request.input as Record<string, unknown>;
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
  // a terminal's session gives its account with the call alone
  const why = ownReason(request) ?? (command && typeof input.description === 'string' && input.description !== '' ? input.description : null);
  const limit = command && input.timeout ? input.timeout : null;
  if (limit !== null && typeof limit !== 'number') return null;
  if (UNSEEN.test(text) || unsaid(why) || unsaid(request.decisionReason ?? null) || linesOf(text) > WHOLE_LINES) return null;
  const forAtMost = limit === null ? '' : ` for at most ${formatElapsed(limit).replace(/ 00[sm]$/, '')}`;
  const background = command && input.run_in_background === true;
  return { ask: `${askedLine(request)}${background ? ' in the background' : ''}${forAtMost}`, text, why };
}

// The lines the text takes at COLUMNS, a tab as eight and a wide character as two
function linesOf(text: string): number {
  return text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil([...line].reduce((width, char) => width + (char === '\t' ? 8 : char.codePointAt(0)! >= 0x1100 ? 2 : 1), 0) / COLUMNS)), 0);
}
