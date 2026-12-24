// Queued prompts as the engine records them in a transcript (`queued_command` attachments: a message sent while a turn
// runs), shaped on recorded rows, every string of the recorded words replaced by invented ones and every mark kept.
import { loadTranscriptFixture } from './fixtures';

// Every string of `value` with each run of `words` replaced by `by`
function replaced(value: unknown, words: string, by: string): unknown {
  if (typeof value === 'string') return value.split(words).join(by);
  if (Array.isArray(value)) return value.map((item) => replaced(item, words, by));
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replaced(item, words, by)]));
  return value;
}
function recorded(row: unknown, words: string, by: string, where: string): object {
  if (!JSON.stringify(row).includes(JSON.stringify(words).slice(1, -1))) throw new Error(`${where} does not hold ${words}`);
  return replaced(row, words, by) as object;
}

/** The person's message queued in a running turn (origin `human`, mode `prompt`): test/fixtures/transcripts/w1-terminal-queued.jsonl. A MAWS answer or consent text is queued the same way. */
export function queuedPrompt(prompt: string): object {
  const row = loadTranscriptFixture('w1-terminal-queued').find((record) => (record as { uuid?: unknown }).uuid === '8c90e999-71e5-4ae8-9aa6-7599cd807bf0');
  return recorded(row, 'Reply TERMINAL_QUEUED', prompt, 'w1-terminal-queued');
}
