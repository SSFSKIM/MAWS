// A subagent's message to the person, and the person's reply to one (the to-human plugin's `to-human.relayed` and
// `to-human.reply`, message.tsx). In a terminal session the plugin keeps each in the main transcript as a row no model
// reads: a `system` row, `subtype: "informational"`, `pluginRow` `{ plugin, name, data }`, its `content` a header line, a
// blank line and the words. No such row reaches the stream-json wire (spikes/protocol-probe/findings-tohuman-relayed-row.txt), so in a
// session MAWS runs the live normaliser reads the subagent's own accepted call instead. Both become one event, a
// `subagent.message` that names its `task`; without a task it is what it was, words between agents.
import type { SessionEvent } from '../graph/events';
import type { AgentId } from '../graph/ids';
import { PLUGIN_MESSAGE_TOOL } from './message-call';

export interface Relayed {
  direction: 'from_child' | 'to_child'; // the subagent's words to the person, or the person's to it
  agentId: string | null; // the subagent
  task: string; // what its Agent call described it as
  text: string;
}

/**
 * The relayed message or reply a transcript row keeps, or null for any other row. Self-contained: the search text's
 * worker runs its source.
 */
export function relayedOfRow(row: unknown): Relayed | null {
  const { type, subtype, content, pluginRow } = (row ?? {}) as { type?: unknown; subtype?: unknown; content?: unknown; pluginRow?: { plugin?: unknown; name?: unknown; data?: unknown } | null };
  if (type !== 'system' || subtype !== 'informational' || typeof content !== 'string' || pluginRow?.plugin !== 'to-human') return null;
  const isReply = pluginRow.name === 'to-human.reply';
  if (!isReply && pluginRow.name !== 'to-human.relayed') return null;
  const data = (pluginRow.data ?? {}) as { from?: unknown; to?: unknown; agentId?: unknown };
  const task = isReply ? data.to : data.from;
  if (typeof task !== 'string') return null;
  const header = (isReply ? 'You replied to subagent "' : 'From subagent "') + task + '":\n\n';
  const text = (content.startsWith(header) ? content.slice(header.length) : content).trim();
  if (text === '') return null;
  return { direction: isReply ? 'to_child' : 'from_child', agentId: typeof data.agentId === 'string' && data.agentId !== '' ? data.agentId : null, task, text };
}

/**
 * The event both routes make of one. `toolName`, on a message alone, is the tool it was sent with: the transcript index
 * keeps that field beside the kind, so it knows a message to the person without reading the event.
 */
export const relayedEvent = ({ direction, agentId, task, text }: Relayed) => ({
  kind: 'subagent.message' as const, direction, text, task,
  fromAgentId: direction === 'from_child' ? (agentId as AgentId | null) : null, toAgentId: direction === 'to_child' ? (agentId as AgentId | null) : null,
  ...(direction === 'from_child' && { toolName: PLUGIN_MESSAGE_TOOL }),
});

/** The relayed message or reply an event is, or null. */
export function relayedOf(event: SessionEvent): Relayed | null {
  if (event.kind !== 'subagent.message' || event.task === undefined || event.direction === 'between') return null;
  const agentId = event.direction === 'from_child' ? event.fromAgentId : event.toAgentId;
  return { direction: event.direction, agentId, task: event.task, text: event.text };
}

/** A subagent's message to the person: one of the session's messages to them, for every reader that counts those. */
export function relayedMessageOf(event: SessionEvent): Relayed | null {
  const relayed = relayedOf(event);
  return relayed?.direction === 'from_child' ? relayed : null;
}

/** The message or reply where a surface shows text alone, its first line saying whose it is, as the plugin's row does. */
export const relayedWords = ({ direction, task, text }: Pick<Relayed, 'direction' | 'task' | 'text'>): string =>
  `${direction === 'from_child' ? 'From' : 'You replied to'} subagent "${task}":\n\n${text}`;

/** A subagent's message shown so, its first line apart from its words; no line for any other text. */
export function relayedParts(shown: string): { from: string; text: string } {
  const [, from = '', text = shown] = /^(From subagent "[^\n]*":)\n\n([^]+)$/.exec(shown) ?? [];
  return { from, text };
}
