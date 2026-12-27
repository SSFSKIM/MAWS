// A part of the Fleet page that is a list and the one thing of it that is chosen: side by side, and where there is no room
// for both, the one in the other's place, with a way back from the chosen one (`BackTo`).
import type { ReactNode } from 'react';
import { ChevronLeftIcon } from '../ui/icons';

export const ROW = 'flex h-8 w-full min-w-0 cursor-default items-center gap-2 rounded-sm px-2 text-left text-ui outline-accent hover:bg-bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 aria-[current=true]:bg-bg-active aria-[current=true]:font-medium';

/** `listed`: the list is in the other's place. */
export function TwoPane({ name, list, listed, children }: { name: string; list: ReactNode; listed: boolean; children: ReactNode }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <nav aria-label={name} className={`min-h-0 flex-1 overflow-y-auto border-border p-2 @min-[720px]/fleet:block @min-[720px]/fleet:w-[250px] @min-[720px]/fleet:flex-none @min-[720px]/fleet:border-r ${listed ? '' : 'hidden'}`}>
        {list}
      </nav>
      <div className={`min-h-0 min-w-0 flex-1 flex-col ${listed ? 'hidden @min-[720px]/fleet:flex' : 'flex'}`}>{children}</div>
    </div>
  );
}

export const BackTo = ({ list, name, onClick }: { list: string; name?: string; onClick(): void }) => (
  <button type="button" aria-label={name} onClick={onClick} className="-ml-1 inline-flex h-7 min-w-8 shrink-0 max-w-1/2 cursor-default items-center gap-1 rounded-sm pr-2 pl-1 text-ui text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 @min-[720px]/fleet:hidden">
    <ChevronLeftIcon className="size-4 shrink-0" />
    <span className="min-w-0 truncate">{list}</span>
  </button>
);

export const Nothing = ({ children }: { children: ReactNode }) => <p className="m-0 px-6 py-10 text-center text-ui text-fg-muted">{children}</p>;
