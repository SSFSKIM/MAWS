// RW10: the far window's states on the harness page. The loaded fixture is a conversation kept whole by a stand-in host
// (`transcript/far/test-host.ts`), as `history.window` answers for it, while the page's own session shows its newest part
// (paged.ts) and hears what is written in it from then on. The way to a place, the window and the seam are the product's.
import type { AttentionItem } from '@shared/graph/attention';
import type { SessionEvent } from '@shared/graph/events';
import { pieceText, withPieceText, type Place } from '@shared/graph/history-place';
import type { ApiMessageId, AppSessionId, EventId, MessageUuid, SessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../ipc/client';
import { registerPanelTool } from '../panel/host';
import { useAttention } from '../stores/attention';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { setHistoryHost } from '../transcript/far/ask';
import { readTool } from '../transcript/far/ReadTool';
import { TestHost } from '../transcript/far/test-host';
import type { PlaceState } from './api';
import type { HarnessSession } from './player';

const CONVERSATION = 'synth-session' as SessionId; // the synthetic fixtures' own
const EARLIER = 'synth-earlier' as SessionId; // the one its session was in before
const THERE = addressOf('HarnessOtherMachine000' as MachineRef, 'synth-there' as AppSessionId); // where that is once it `moved`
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
    this.host.keep(EARLIER, [...kept.events]).ended = { at: '2026-12-03T14:20:00.000Z', title: 'Gauge readings moved to the new store' };
    this.dispose = setHistoryHost(this.host);
    registerPanelTool(readTool);
    // of a session, only what the way to a place reads
    useSessions.setState((state) => ({ records: new Map(state.records).set(this.tab, { appId: this.tab, engineSessionId: CONVERSATION, directory: '/work/synthetic', additionalDirectories: [], worktree: null, title: { text: 'Synthetic', source: 'user' } } as never) }));
    useLayout.getState().openSession(this.tab);
    useLayout.setState({ hydrated: true }); // a tool's tab waits for that
  }

  earlier(message: MessageUuid, block: number): Place {
    return { conversation: EARLIER, message, block };
  }
  nobodys(message: MessageUuid): Place {
    return { conversation: 'synth-nobody' as SessionId, message };
  }

  change({ answers = [], up, ended, wrote, waits, planted = [], finds, served, moved, picture }: PlaceState): void {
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
    if (served !== undefined) this.host.served = served;
    if (moved === true) this.host.first.push({ is: 'unavailable' });
    if (moved !== undefined) {
      useSessions.setState((state) => {
        const records = new Map(state.records);
        if (moved) records.set(THERE, { ...records.get(this.tab)!, appId: THERE, engineSessionId: EARLIER });
        else records.delete(THERE);
        return { records };
      });
    }
    if (finds?.step !== undefined) this.host.findStep = finds.step;
    if (finds?.delayMs !== undefined) this.host.findDelayMs = finds.delayMs;
    if (finds?.served !== undefined) this.host.found = finds.served;
    for (const plant of planted) for (const { events } of this.host.conversations.values()) this.plant(events, plant);
    if (waits !== undefined) {
      const at = new Date().toISOString();
      const item = { id: 'harness-waits', appSessionId: this.tab, sessionId: CONVERSATION, kind: 'question', request: { requestId: 'harness-waits', toolUseId: null, taskId: null, agentId: null }, summary: 'Which way?', createdAt: at, state: 'pending', stateChangedAt: at, expiresAt: null } as never as AttentionItem;
      useAttention.getState().applyChanged({ appSessionId: this.tab, items: waits ? [item] : [] }, ipc.localMachine);
    }
  }

  private plant(events: SessionEvent[], { turn, words, thought = false }: NonNullable<PlaceState['planted']>[number]): void {
    const starts = events.flatMap((event, i) => (event.kind === 'turn.started' ? [i] : []));
    const at = events.findIndex((event, i) => i > starts[turn - 1]! && event.kind === 'assistant.block.complete' && event.block.type === 'text');
    const said = events[at];
    if (said?.kind !== 'assistant.block.complete') throw new Error(`turn ${turn} has no text`);
    if (!thought) events[at] = withPieceText(said, `${pieceText(said)} ${words}`);
    else events.splice(at, 0, { ...said, id: `${said.id}-thought` as EventId, messageUuid: `${said.messageUuid}-thought` as MessageUuid, apiMessageId: `${said.apiMessageId}-thought` as ApiMessageId, block: { type: 'thinking', thinking: words } });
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
