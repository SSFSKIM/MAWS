// Subagents' relayed messages (`to-human.relayed`) and the owner's replies to them (`to-human.reply`, `maws-tell.reply`):
// kept in the main transcript as named informational `system` notices (`pluginRow: { plugin, name, data }`) so no main
// model reads them, while the transcript and project channel draw them as messages. Pure.
import type { AgentId } from '../graph/ids';

export const RELAYED_PLUGIN = 'to-human';
export const RELAYED_ROW = 'to-human.relayed';
export const REPLY_ROW = 'to-human.reply';
export const MAWS_REPLY_PLUGIN = 'maws-tell';
export const MAWS_REPLY_ROW = 'maws-tell.reply';

export interface ParsedRelayedMessage {
  from: string;
  agentId: AgentId | null;
  agentType: string | null;
  text: string;
}

export interface ParsedSubagentReply {
  id: string | null;
  to: string;
  agentId: AgentId | null;
  replyTo: string | null;
  text: string;
}

const RELAYED_HEADER_RE = /^From subagent "([^"]+)":\r?\n\r?\n([\s\S]*)$/;
const REPLY_HEADER_RE = /^You replied to subagent "([^"]+)":\r?\n\r?\n([\s\S]*)$/;

export const relayedHeaderText = (from: string, text: string): string => `From subagent "${from}":\n\n${text}`;
export const replyHeaderText = (to: string, text: string): string => `You replied to subagent "${to}":\n\n${text}`;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const nonEmpty = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

function stripPrefix(content: string, prefix: string, fallbackRe: RegExp): { label: string | null; body: string } {
  if (prefix !== '' && content.startsWith(prefix)) return { label: null, body: content.slice(prefix.length) };
  const match = fallbackRe.exec(content);
  if (match) return { label: match[1] ?? null, body: match[2] ?? '' };
  return { label: null, body: content };
}

/**
 * Parses a transcript `system`/`informational` record carrying `to-human.relayed`; null for any other record.
 */
export function parseRelayedRecord(record: Record<string, unknown>): ParsedRelayedMessage | null {
  if (record.type !== 'system' || record.subtype !== 'informational') return null;
  const pluginRow = record.pluginRow;
  if (!isRecord(pluginRow) || pluginRow.plugin !== RELAYED_PLUGIN || pluginRow.name !== RELAYED_ROW) return null;
  const content = typeof record.content === 'string' ? record.content : '';
  if (content.trim() === '') return null;
  const data = isRecord(pluginRow.data) ? pluginRow.data : {};
  const dataFrom = nonEmpty(data.from);
  const { label, body } = stripPrefix(content, dataFrom ? `From subagent "${dataFrom}":\n\n` : '', RELAYED_HEADER_RE);
  const text = body.trim() !== '' ? body : content;
  return {
    from: dataFrom ?? label ?? 'a subagent',
    agentId: (nonEmpty(data.agentId) as AgentId | null),
    agentType: nonEmpty(data.type),
    text,
  };
}

/**
 * Parses a transcript `system`/`informational` record carrying `to-human.reply` or `maws-tell.reply`; null otherwise.
 */
export function parseReplyRecord(record: Record<string, unknown>): ParsedSubagentReply | null {
  if (record.type !== 'system' || record.subtype !== 'informational') return null;
  const pluginRow = record.pluginRow;
  if (!isRecord(pluginRow)) return null;
  const isToHuman = pluginRow.plugin === RELAYED_PLUGIN && pluginRow.name === REPLY_ROW;
  const isMawsTell = pluginRow.plugin === MAWS_REPLY_PLUGIN && pluginRow.name === MAWS_REPLY_ROW;
  if (!isToHuman && !isMawsTell) return null;
  const content = typeof record.content === 'string' ? record.content : '';
  if (content.trim() === '') return null;
  const data = isRecord(pluginRow.data) ? pluginRow.data : {};
  const dataTo = nonEmpty(data.to);
  const { label, body } = stripPrefix(content, dataTo ? `You replied to subagent "${dataTo}":\n\n` : '', REPLY_HEADER_RE);
  const text = body.trim() !== '' ? body : content;
  return {
    id: nonEmpty(data.id),
    to: dataTo ?? label ?? 'a subagent',
    agentId: (nonEmpty(data.agentId) as AgentId | null),
    replyTo: nonEmpty(data.replyTo),
    text,
  };
}
