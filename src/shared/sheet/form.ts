// Which tool answered a question call. `mcp__sminos__AskUserQuestion` has two forms, the sheet's (`ask`, `withdraw`) and
// today's (`questions`), and a resumed conversation may still be offered the one it had before, so each of the two tools
// also answers a call in the other's form. The stored call keeps the form the model used; its result says who answered:
// the sheet's opens with a line of its grammar (`parseSheetResult`), today's tool's to a call of the sheet's form with
// its own acceptance, or `Nothing asked.`, and then notes on what it left out. Pure.
import type { Question } from '../graph/events';
import { isSheetCall, parseSheetResult } from './call';
import { questionSentence } from './words';

/** The tool both forms are of. */
export const SHEET_TOOL = 'mcp__sminos__AskUserQuestion';

/** What today's tool returns at once for a question it does not wait on; to a call of the sheet's form, with notes on the lines after it. */
export const ASYNC_RESULT =
  'Your questions are waiting for the human; this call does not wait for them. Their answer will reach you in a later message that quotes each question. Go on with work that does not depend on it.';
const NOTHING_ASKED = 'Nothing asked.';

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const stringOr = <T>(value: unknown, otherwise: T): string | T => (typeof value === 'string' ? value : otherwise);
const firstLine = (text: string): string => text.split('\n', 1)[0];

/** A call of the tool in today's form alone. Whatever else holds `questions` (the engine's own question tool) is none. */
const isTodayCall = (toolName: string, input: unknown): boolean => toolName === SHEET_TOOL && isObject(input) && Array.isArray(input.questions) && !isSheetCall(input);

/** Whether the sheet may answer this call, so its result is to be read (`isSheetAnswered`). */
export const maySheetAnswer = (toolName: string, input: unknown): boolean => isSheetCall(input) || isTodayCall(toolName, input);

/**
 * Whether a question call is the sheet's: by its result where it has one, else by its input's form. A refused call (an
 * error) reached neither tool, and a result that is neither tool's says nothing: both keep the form's reading. So does
 * a call of the sheet's form today's tool asked nothing of (`nothingAsked`), whose entries only the sheet's row can say.
 */
export function isSheetAnswered(toolName: string, input: unknown, result: { text: string; isError: boolean } | null): boolean {
  if (isSheetCall(input)) return result === null || result.isError || firstLine(result.text) !== ASYNC_RESULT;
  return result !== null && !result.isError && isTodayCall(toolName, input) && parseSheetResult(result.text) !== null;
}

/** Why today's tool asked nothing of a call of the sheet's form, in its result's own lines; null for any other result. */
export function nothingAsked(text: string): string | null {
  if (firstLine(text) !== NOTHING_ASKED) return null;
  return text.split('\n').filter((line) => line.startsWith('Not asked: ') || line.startsWith('Not done: ')).join(' ');
}

/**
 * The questions today's tool asked of a call of the sheet's form it accepted, as sminos's `fromSheet` words them, which
 * the answer quotes: the context and the files stand above the question, and a recommended option says so. Its new
 * entries, less those its result names as not asked. An entry with no header is headed by the sentence that asks.
 */
export function askedOfSheetCall(input: unknown, resultText: string): Question[] {
  const left = resultText.split('\n').find((line) => line.startsWith('Not asked: ')) ?? '';
  const refused = new Set([...left.matchAll(/(?:^Not asked: |\. )entry ([0-9]+), /g)].map((m) => Number(m[1])));
  const ask = isObject(input) && Array.isArray(input.ask) ? input.ask : [];
  return ask.flatMap((entry, index): Question[] => {
    if (!isObject(entry) || entry.id !== undefined || refused.has(index + 1)) return [];
    const own = stringOr(entry.question, '');
    const context = stringOr(entry.context, '');
    const files = (Array.isArray(entry.references) ? entry.references : []).filter(isObject).map(({ path, lines }) => (Array.isArray(lines) ? `${String(path)} (lines ${String(lines[0])} to ${String(lines[1])})` : String(path)));
    return [
      {
        question: [...(context === '' ? [] : [context]), ...(files.length === 0 ? [] : [`Files: ${files.join(', ')}`]), own].join('\n\n'),
        header: stringOr(entry.header, '') || questionSentence(own),
        multiSelect: entry.multiSelect === true,
        options: (Array.isArray(entry.options) ? entry.options : []).filter(isObject).map((option) => ({
          label: `${stringOr(option.label, '')}${option.recommended === true ? ' (Recommended)' : ''}`,
          description: stringOr(option.description, null),
          preview: option.previewFormat === 'html' ? null : stringOr(option.preview, null),
        })),
      },
    ];
  });
}
