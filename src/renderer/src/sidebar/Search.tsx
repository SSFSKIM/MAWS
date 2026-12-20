// Instant local narrowing, with Enter/⌘K handoff to the full palette. Escape and the clear
// control return to browsing. The embedding list decides where ArrowDown lands.
import { useRef } from 'react';
import { Icon, SearchIcon } from '../app/IconButton';
import { HOVER_SCOPE, ON_HOVER } from '../ui/hover-scope';

export function Search({ value, label, onChange, onLeave, onSearch, chord }: { value: string; label: string; onChange(value: string): void; onLeave(): void; onSearch?(query: string): void; chord?: string | null }) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className="mb-2 flex h-(--row-h) items-center gap-1 rounded-sm border border-border bg-bg pl-2 pr-1 text-fg-muted focus-within:border-focus focus-within:ring-1 focus-within:ring-focus">
      <label {...HOVER_SCOPE} className="flex h-full min-w-0 flex-1 items-center gap-2">
        <SearchIcon className="size-4" />
        <input
          ref={field}
          type="search"
          aria-label={label}
          placeholder={onSearch ? 'Search' : label}
          data-palette-query={onSearch ? '' : undefined}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) {
              if (event.key === 'Escape') event.stopPropagation();
              return;
            }
            if (event.key === 'Enter' && onSearch) {
              event.preventDefault();
              onSearch(value);
            } else if (event.key === 'Escape' && value !== '') {
              event.preventDefault();
              event.stopPropagation();
              onChange('');
            } else if (event.key === 'ArrowDown') {
              event.preventDefault();
              onLeave();
            }
          }}
          className="w-full min-w-0 border-0 bg-transparent text-ui text-fg outline-none placeholder:text-fg-muted [&::-webkit-search-cancel-button]:hidden"
        />
        {chord && !value && <kbd {...ON_HOVER} className="shrink-0 pr-1 font-ui text-ui-sm text-fg-muted">{chord}</kbd>}
      </label>
      {value && (
        <button type="button" aria-label="Clear search" tabIndex={-1}
          onClick={() => { onChange(''); field.current?.focus(); }}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm hover:bg-bg-hover hover:text-fg">
          <Icon className="size-3.5"><path d="m4 4 8 8m0-8-8 8" /></Icon>
        </button>
      )}
    </div>
  );
}
