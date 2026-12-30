import type { TaskId } from '../graph/ids';

export function textOf(content: string | { type: string; [key: string]: unknown }[]): string {
  if (typeof content === 'string') return content;
  return content.map((block) => (block.type === 'text' && typeof block.text === 'string' ? block.text : '')).join('');
}

// A background agent's report, as 2.1.283 delivers it to the parent (C8b live acceptance journal, seq 207: a peer user
// frame, `origin.kind: 'peer'`, `handback: true`): `Another Claude session sent a message:\n<agent-message
// from="<agent id>">\n[Subagent hand-back] … The report follows:\n` then the report with every line indented two
// spaces, then `\n</agent-message>` and the engine's trailer. The agent id is the task id (C1 Interfaces).
const AGENT_MESSAGE = /<agent-message from="([^"]+)">\n([\s\S]*?)\n<\/agent-message>/;
const HANDBACK_FRAME = /^\[Subagent hand-back\][^\n]*The report follows:\n/;

export function handbackOf(content: string | { type: string; [key: string]: unknown }[]): { taskId: TaskId; report: string } | null {
  const message = AGENT_MESSAGE.exec(textOf(content));
  const frame = message ? HANDBACK_FRAME.exec(message[2]) : null;
  if (!message || !frame) return null;
  const report = message[2].slice(frame[0].length).split('\n').map((line) => line.replace(/^ {2}/, '')).join('\n');
  return { taskId: message[1] as TaskId, report };
}
