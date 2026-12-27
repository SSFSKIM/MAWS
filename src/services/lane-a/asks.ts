// The questions terminal sessions asked with the tool before the sheet, for the local page
// (docs/doperpowers/specs/2026-12-25-other-questions-design.md): lane A's own list of what each live bridge has raised,
// its questions alone, and an answer by lane A's own road, so the page tells them as the app's card does.
import type { RequestAnswer } from '@shared/engine/answers';
import type { AppSessionId } from '@shared/graph/ids';
import type { LaneAAnswerOutput } from '@shared/ipc/schema/lane-a';
import type { LaneAEntry } from '@shared/lane-a/attention-entry';
import type { AskAnswered, AskGiven, OpenAsk } from '@shared/sheet/asks';

export interface AsksService {
  list(): OpenAsk[] | null; // oldest first; a change of it is an `attention.changed`. null: not known yet (`ready`)
  readonly ready: Promise<void>; // each bridge found at the spine's load has said what it holds
  answer(given: AskGiven): Promise<AskAnswered>;
}

export interface Asks extends AsksService {
  set(appId: AppSessionId, entries: readonly LaneAEntry[]): void; // the session's whole list, on each change
}

export interface AsksDeps {
  ready: Promise<void>;
  title(appId: AppSessionId): string | null;
  answer(appId: AppSessionId, request: string, answer: RequestAnswer): Promise<LaneAAnswerOutput>;
}

export function createAsks({ ready, title, answer }: AsksDeps): Asks {
  let known = false;
  void ready.then(() => (known = true));
  const sessions = new Map<AppSessionId, readonly LaneAEntry[]>();
  const refused = (message: string): AskAnswered => ({ ok: false, why: 'refused', message });

  return {
    set(appId, entries) {
      if (entries.length === 0) sessions.delete(appId);
      else sessions.set(appId, entries);
    },

    ready,
    list: () =>
      !known ? null : [...sessions]
        .flatMap(([appId, entries]) =>
          entries.flatMap(({ item, request }) =>
            request.kind !== 'question.requested' || request.questions.length === 0
              ? []
              : [{ id: request.id /* RW6: which raise the page shows */, session: item.sessionId!, title: title(appId), subagent: item.request.agentId, askedAt: item.createdAt, waits: item.kind === 'question', questions: request.questions }],
          ),
        )
        .sort((a, b) => a.askedAt.localeCompare(b.askedAt)),

    async answer(given) {
      const entry = [...sessions.values()].flat().find(({ request }) => request.id === given.id); // one asked again under its id is another
      if (entry === undefined && !known) return refused('MAWS is still connecting to the session. Send it again in a moment.');
      if (entry === undefined || entry.request.kind !== 'question.requested') return { ok: false, why: 'gone' };
      const { item, request } = entry;
      let words: RequestAnswer;
      if ('dismiss' in given) {
        if (item.kind !== 'async_input') return refused('a question its session waits on is answered, not dismissed');
        words = { kind: 'permission', decision: 'deny' }; // the bridge's dismissal (@shared/lane-a/answers)
      } else {
        if (given.answers.length !== request.questions.length) return refused('the answer is not this question’s');
        const answers = Object.fromEntries(request.questions.flatMap(({ question }, i) => (given.answers[i] ? [[question, given.answers[i]]] : [])));
        if (Object.keys(answers).length === 0) return refused('no question was answered');
        words = { kind: 'question', answers };
      }
      const said = await answer(item.appSessionId, request.requestId, words);
      switch (said.outcome) {
        case 'delivered':
          return { ok: true };
        case 'not_pending':
          return said.terminalOnly === true ? refused(said.message) : { ok: false, why: 'gone' };
        case 'refused':
          return refused(said.message);
        case 'unknown':
          return { ok: false, why: 'unsure' };
      }
    },
  };
}
