// DC9 (the desk's session view, 2026-10-17; desk composite §9.1, §9.5): the ask mod's tool (doperpowers
// `hooks/mods/ask.tsx`, `sminos/hooks/mods/ask.tsx` once it moved to the sminos plugin), `mcp__sminos__AskUserQuestion`
// or, before the move, `mcp__doperpowers__AskUserQuestion`, is a question as the built-in AskUserQuestion is
// (`ASK_MOD_TOOLS`, classify.ts). Its input is the built-in's plus `async`, which the question row reads as it stands.
// Its result is not: a plugin tool stores no structured answers (its `toolUseResult` is its text), so the answers are
// read back from the text the call returned, which for a blocking ask is the engine's own AskUserQuestion summary
// (`"<question>"="<answer>"` per answered question, joined `, `; 2.1.300 `mapToolResultToToolResultBlockParam`).
import type { ContentBlock } from '@shared/graph/events';
import { summaryAnswers } from '@shared/owner/ask-summary';
import { ASYNC_RESULT } from '@shared/sheet/form';
import { engineRefusalOf, resultText } from './cells';

// The opening of the engine's refusal when the human declines the dialog, Esc and "Chat about this" alike; the ask mod
// returns it as its deny, which the engine stores inside `<tool_use_error>`.
const DECLINED = "The user doesn't want to proceed with this tool use.";
// The answers a call's result gives, keyed by question text: an empty map for an ask the human declined whole or left
// unanswered (the row reads it Skipped, as a declined built-in question); null while nothing is answered yet (an
// async ask's return) and for a refusal before the ask reached the human, which the row shows as its error instead.
export function askModAnswers(questions: readonly { question: string }[], result: { content: string | ContentBlock[]; isError: boolean }): Record<string, string> | null {
  const text = resultText(result.content);
  if (result.isError) return (engineRefusalOf(text) ?? text.trim()).startsWith(DECLINED) ? {} : null;
  if (text.trim().startsWith(ASYNC_RESULT)) return null; // notes follow it where the call was of the sheet's form (form.ts)
  return summaryAnswers(questions, text);
}
