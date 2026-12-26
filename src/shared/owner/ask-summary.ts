// The person's answers as the engine tells them in the result of an ask: `"<question>"="<answer>"` per answered question,
// joined `, `, between an opening and a closing sentence. Read by the transcript's question row and the Messages page.

// The sentences that close the engine's summary, and how it writes a question answered with notes alone.
const SUMMARY_ENDS = ['. You can now continue with these answers in mind.', '. Read the answers carefully'];
const NO_OPTION = '(no option selected)';
const NOTES = ' notes: ';

// The summary is read by the call's own question texts, in order, so a quote or a `, ` inside an answer cannot end it:
// each answer runs from its question's key to the next found key, or to the summary's closing sentence.
export function summaryAnswers(questions: readonly { question: string }[], text: string): Record<string, string> {
  const ends = SUMMARY_ENDS.map((end) => text.lastIndexOf(end)).filter((at) => at >= 0);
  const end = ends.length > 0 ? Math.min(...ends) : text.length;
  const found: { question: string; at: number; from: number }[] = [];
  let cursor = 0;
  for (const { question } of questions) {
    const key = `"${question}"=`;
    const at = text.indexOf(key, cursor);
    if (at < 0 || at >= end) continue;
    found.push({ question, at, from: at + key.length });
    cursor = at + key.length;
  }
  const answers: Record<string, string> = Object.create(null);
  found.forEach(({ question, from }, i) => {
    const next = found[i + 1];
    const segment = text.slice(from, next === undefined ? end : next.at - ', '.length);
    if (segment.startsWith(NO_OPTION)) {
      const notes = segment.indexOf(NOTES);
      answers[question] = notes < 0 ? NO_OPTION : segment.slice(notes + NOTES.length);
      return;
    }
    // `"<answer>"`, then a selected preview or notes when the human gave them
    const close = [segment.indexOf('" selected preview:\n'), segment.indexOf(`"${NOTES}`)].find((at) => at > 0) ?? segment.lastIndexOf('"');
    answers[question] = segment.slice(1, close > 0 ? close : undefined);
  });
  return answers;
}
