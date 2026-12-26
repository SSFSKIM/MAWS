// A message tool's body is a message in the transcript, never an MCP detail row or a MAWS report card: the same drawing
// as a `<message>` span (`owner/view/Message.tsx`).
import type { Row } from '../../transcript/model/rows';
import { RelayedView } from '../view/Message';
import { messagePresentation } from './Presenter';
import { useSearched } from '../../transcript/view/searched'; // UX wave U3b, landing 2 (decision 27)

export function ToHumanMessageRow({ row }: { row: Extract<Row, { kind: 'to_human' }> }) {
  const searched = useSearched();
  return <div data-to-human-call={row.toolUseId} data-find-part={searched ? 'text' : undefined}>{messagePresentation(row.text)}</div>; // UX wave U3b, landing 2: find's scope
}

/** A subagent's message to the person, or their reply to it, in the same family. */
export function RelayedMessageRow({ row }: { row: Extract<Row, { kind: 'relayed' }> }) {
  const searched = useSearched();
  return <div data-relayed-message={row.direction} data-find-part={searched ? 'text' : undefined}><RelayedView {...row} /></div>;
}
