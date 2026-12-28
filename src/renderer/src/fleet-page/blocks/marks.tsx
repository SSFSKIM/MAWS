// The numbers of a row: the questions a session has waiting, its unread messages with those of its team, and its
// subagents that run. Each is told in the surface's own words, so its mark is drawn alone.
import type { ReactNode } from 'react';
import { AgentsIcon } from '../../projects/icons';
import { QuestionMark } from '../../sheet/icons';
import { Mark } from '../../ui/Mark';
import { BLOCKS } from './copy';

export const MessageIcon = ({ className }: { className?: string }) => (
  <Mark className={className}>
    <path d="M4 5h12v8.5H9L5.5 16v-2.5H4z" />
  </Mark>
);

function Pill({ title, tone, children }: { title: string; tone: string; children: ReactNode }) {
  return <span title={title} className={`inline-flex shrink-0 items-center gap-[3px] text-ui-sm tabular-nums ${tone}`}>{children}</span>;
}

export function RowNumbers({ questions, unread, team, agents }: { questions: number; unread: number; team: number; agents: number }) {
  return (
    <>
      {questions > 0 && (
        <Pill title={BLOCKS.questions(questions)} tone="font-medium text-warning"><QuestionMark className="size-3.5" />{questions}</Pill>
      )}
      {unread + team > 0 && (
        <Pill title={BLOCKS.unread(unread, team)} tone={unread > 0 ? 'font-medium text-info' : 'text-fg-faint'}>
          <MessageIcon className="size-3.5" />
          {unread > 0 && unread}
          {team > 0 && <span className="font-normal text-fg-faint">+{team}</span>}
        </Pill>
      )}
      {agents > 0 && <Pill title={BLOCKS.agents(agents)} tone="text-fg-faint"><AgentsIcon className="size-3.5" />{agents}</Pill>}
    </>
  );
}
