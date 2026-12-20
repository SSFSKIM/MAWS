// The list owns inspection and session navigation. Answer shortcuts belong to a separate focus scope in SessionCard.
import type { KeyboardEvent } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { CardGroup as Group } from './derive';
import { SessionRow } from './SessionCard';

interface CardGroupProps {
  group: Group;
  stop: AppSessionId | null;
  selected: AppSessionId | null;
  onSelect(id: AppSessionId, split: boolean): void;
  onKeyDown(id: AppSessionId, event: KeyboardEvent<HTMLButtonElement>): void;
}

export function CardGroup({ group, stop, selected, onSelect, onKeyDown }: CardGroupProps) {
  const needs = group.id === 'needs-you';
  return (
    <section role="listitem" aria-label={group.title} className="mb-3 last:mb-0">
      <h2 className="m-0 truncate px-2.5 py-1.5 text-ui-sm font-medium text-fg-muted">
        {needs ? `${group.title} · ${group.sessions.length}` : group.title}
      </h2>
      {group.sessions.map((id) => (
        <SessionRow
          key={id}
          appSessionId={id}
          needs={needs}
          selected={id === selected}
          stop={id === stop}
          onSelect={(split) => onSelect(id, split)}
          onKeyDown={(event) => onKeyDown(id, event)}
        />
      ))}
    </section>
  );
}
