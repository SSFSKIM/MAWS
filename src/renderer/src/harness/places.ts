// RW10: the far window's states on the harness page. The loaded fixture is a conversation kept whole by a stand-in host
// (`transcript/far/test-host.ts`), as `history.window` answers for it, while the page's own session shows its newest part
// (paged.ts) and hears what is written in it from then on. The way to a place, the window and the seam are the product's.
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import type { ApiMessageId, AppSessionId, EventId, MessageUuid, SessionId } from '@shared/graph/ids';
import { ipc } from '../ipc/client';
import { useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { setHistoryHost } from '../transcript/far/ask';
import { TestHost } from '../transcript/far/test-host';
import type { PlaceState } from './api';
import type { HarnessSession } from './player';

const CONVERSATION = 'synth-session' as SessionId; // the synthetic fixtures' own
const TURNS = 6; // an answer's

export class HarnessPlaces {
  private readonly host = new TestHost(TURNS);
  private readonly tab: AppSessionId;
  private turns = 0;
  written: MessageUuid | null = null; // the last answer written
  readonly dispose: () => void;

  constructor(private readonly session: HarnessSession) {
    this.tab = session.key as AppSessionId;
    const kept = this.host.keep(CONVERSATION, session.events.filter((event) => event.parentToolUseId === null), this.tab);
    for (const event of session.events) if (event.parentToolUseId !== null && event.agentId !== null) kept.agents.set(event.agentId, [...(kept.agents.get(event.agentId) ?? []), event]);
    this.dispose = setHistoryHost(this.host);
    // of a session, only what the way to a place reads
    useSessions.setState((state) => ({ records: new Map(state.records).set(this.tab, { appId: this.tab, engineSessionId: CONVERSATION, directory: '/work/synthetic', additionalDirectories: [], worktree: null, title: { text: 'Synthetic', source: 'user' } } as never) }));
    useLayout.getState().openSession(this.tab);
  }

  change({ answers = [], up, ended, wrote, waits, picture }: PlaceState): void {
    if (picture !== undefined) this.host.first.push(async () => {
      const { machine, ask } = this.host.asked.at(-1)!;
      const answer = await this.host.ask(machine, ask);
      if (answer.is !== 'window') return answer;
      const prompts = answer.events.filter(event => event.kind === 'user.message' && event.agentId === null);
      const prompt = prompts[Math.floor(prompts.length / 2)];
      return !prompt ? answer : { ...answer, omitted: [{ event: prompt.id, bytes: Math.ceil(picture * 4 / 3), picture }] };
    });
    const kept = this.host.conversations.get(CONVERSATION)!;
    for (const answer of answers) this.host.first.push(typeof answer === 'object' ? { is: 'reading', share: answer.reading } : answer === 'unavailable' ? { is: 'unavailable' } : { is: 'gone', why: answer });
    if (up === false) this.host.cut();
    if (up === true) this.host.mend();
    if (ended !== undefined) kept.ended = ended;
    if (wrote !== undefined) {
      const events = this.turn(wrote.words);
      this.host.append(CONVERSATION, events);
      if (wrote.heard) this.session.hearing.tell(events);
    }
    if (waits !== undefined) {
      const at = new Date().toISOString();
      const item = { id: 'harness-waits', appSessionId: this.tab, sessionId: CONVERSATION, kind: 'question', request: { requestId: 'harness-waits', toolUseId: null, taskId: null, agentId: null }, summary: 'Which way?', createdAt: at, state: 'pending', stateChangedAt: at, expiresAt: null } as never as AttentionItem;
      useAttention.getState().applyChanged({ appSessionId: this.tab, items: waits ? [item] : [] }, ipc.localMachine);
    }
  }

  private turn(words: string): SessionEvent[] {
    const n = (this.turns += 1);
    const user = `harness-u${n}` as MessageUuid;
    const api = `harness-m${n}` as ApiMessageId;
    this.written = `${api}-u0` as MessageUuid;
    const drafts = [
      { kind: 'turn.started', userMessageUuid: user, origin: 'human' },
      { kind: 'user.message', messageUuid: user, content: 'And now?', isReplay: false, isSynthetic: false, origin: 'human', bash: null },
      { kind: 'assistant.block.complete', messageUuid: this.written, apiMessageId: api, blockIndex: 0, model: 'claude-opus-5-5', supersedes: [], aborted: false, userMessageUuids: [], block: { type: 'text', text: words } },
      { kind: 'turn.ended', result: 'success', isError: false, terminalReason: 'completed', resultText: null, durationMs: 4000, numTurns: 1, costUsd: 0.02, usage: { inputTokens: 1, outputTokens: 1, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, thinkingTokens: null }, permissionDenials: [], errors: [], userMessageUuids: [user], origin: 'human', resultIndex: null, isEchoReceipt: false },
    ];
    const last = this.session.events.at(-1)!.at;
    return drafts.map((draft, i) => ({ sessionId: CONVERSATION, agentId: null, parentToolUseId: null, at: new Date(Date.parse(last) + n * 60_000 + i * 1000).toISOString(), ...draft, id: `harness-e${n}-${i}` as EventId, seq: n * 10 + i }) as unknown as SessionEvent);
  }
}

/** A machine that serves no places, as one with an older MAWS: the present is walked back (P9). */
export function olderPeer(): () => void {
  const host = new TestHost();
  host.served = false;
  return setHistoryHost(host);
}
