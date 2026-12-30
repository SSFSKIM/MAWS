// The Artifacts tab's head (docs/doperpowers/plans/2026-10-12-p3-l-library.md, M4): the page's title and the view switch
// (All, Pinned, By Space) at the left, as the plugin library's title and switch sit; at the right the search ("Search
// artifacts": titles and text, main's index), the type filter (All types and the seven kinds, each with the count the
// view and search would give it) and New Space. P5 O7 M5a: beside the title, the machine whose library it lists
// (MachineMenu.tsx); New Space follows the chosen machine, and names it.
// The word cut: the title stays for assistive technology only, since the sidebar's row names the page (G283); the type
// filter is a funnel glyph named by its word, and a chosen kind stands beside the search as a chip that clears it (G287).
// New Space stays a worded button: the strip's More, the one menu that makes things here, is not drawn under Pinned,
// By Space or a search, where the button is (G289 not built; rule 3).
import { DropdownMenu, ToggleGroup } from 'radix-ui';
import { useRef, type RefObject } from 'react';
import { ARTIFACT_KINDS, type ArtifactKind } from '@shared/artifacts/entity';
import type { LibraryCounts } from '@shared/ipc/schema/library';
import { Icon, PlusIcon } from '../app/IconButton';
import { SECONDARY } from '../sessions/ui';
import { GLYPH_BUTTON, NamedGlyph } from '../ui/glyph';
import { HiddenHeading } from '../ui/hidden-heading';
import { Tip } from '../ui/tip';
import { FilterIcon } from '../widgets/plugins/icons';
import { SearchField } from '../widgets/plugins/LibraryHeader';
import { KIND_PLURAL_LABELS, LIBRARY_PAGE as P } from './copy';
import { openLibraryDialog } from './dialogs';
import { KindIcon } from './icons';
import { ipc } from '../ipc/client';
import { useSpacePlace, onMachine } from './space-place';
import { LibraryMachineMenu } from './MachineMenu';
import { useLibraryView, useSetLibraryView, type LibraryViewName } from './view';

const VIEWS: readonly LibraryViewName[] = ['all', 'general', 'pinned', 'bySpace'];
export const MENU = 'z-50 min-w-48 rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg shadow-float';
export const MENU_ITEM = 'flex h-7 cursor-default items-center gap-2 rounded-sm px-2 outline-none select-none data-disabled:text-fg-faint data-highlighted:bg-bg-hover';
const ALL = 'all'; // the radio value of All types (no kind is it)

function ViewSwitch({ view, owns }: { view: LibraryViewName; owns: boolean }) {
  const setLibraryView = useSetLibraryView();
  const item = 'h-6 rounded-sm px-2.5 text-ui text-fg-muted outline-accent hover:text-fg focus-visible:outline-2 data-[state=on]:bg-bg data-[state=on]:text-fg data-[state=on]:ring-1 data-[state=on]:ring-border';
  return (
    <ToggleGroup.Root
      type="single"
      aria-label={P.viewLabel}
      value={view}
      // a click on the view shown emits '' (Radix's single group unpressing it): By Space returns to every Space
      onValueChange={(next) => setLibraryView({ view: next === '' ? view : (next as LibraryViewName), spaceId: null })}
      className="inline-flex shrink-0 items-center gap-0.5 rounded-md bg-bg-active p-0.5"
    >
      {VIEWS.filter(v => owns || v === 'all' || v === 'pinned').map((v) => (
        <ToggleGroup.Item key={v} value={v} className={item}>
          {P.views[v]}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}

const CheckIcon = () => (
  <Icon className="size-3.5">
    <path d="m3.5 8.5 3 3 6-7" />
  </Icon>
);

const XIcon = () => (
  <Icon className="size-3">
    <path d="m4.5 4.5 7 7m0-7-7 7" />
  </Icon>
);

// The chosen kind beside the search: its glyph and name, and a press clears it. The chip goes with the kind, so the
// press hands focus to the funnel, the control that chooses a kind.
function KindChip({ funnel }: { funnel: RefObject<HTMLButtonElement | null> }) {
  const kind = useLibraryView((s) => s.kind);
  const setLibraryView = useSetLibraryView();
  if (kind === null) return null;
  const name = KIND_PLURAL_LABELS[kind];
  return (
    <Tip content={P.clearKind(name)}>
      <button
        type="button"
        data-library-kind-chip={kind}
        aria-label={P.clearKind(name)}
        onClick={() => {
          funnel.current?.focus();
          setLibraryView({ kind: null });
        }}
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border-strong bg-bg-active px-2 text-ui text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2"
      >
        <KindIcon kind={kind} className="size-3.5" />
        {name}
        <span aria-hidden className="text-fg-muted">
          <XIcon />
        </span>
      </button>
    </Tip>
  );
}

function TypeFilter({ counts, funnel }: { counts: LibraryCounts | undefined; funnel: RefObject<HTMLButtonElement | null> }) {
  const kind = useLibraryView((s) => s.kind);
  const setLibraryView = useSetLibraryView();
  const total = counts ? ARTIFACT_KINDS.reduce((sum, k) => sum + counts[k], 0) : undefined;
  const choice = (value: string, text: string, count: number | undefined, icon?: ArtifactKind) => (
    <DropdownMenu.RadioItem key={value} value={value} className={MENU_ITEM}>
      <span aria-hidden className="flex w-3.5 shrink-0 text-accent">
        <DropdownMenu.ItemIndicator>
          <CheckIcon />
        </DropdownMenu.ItemIndicator>
      </span>
      {icon && <KindIcon kind={icon} className="size-3.5 text-fg-muted" />}
      <span className="flex-1">{text}</span>
      <span className={`pl-4 text-ui-sm tabular-nums ${count === 0 ? 'text-fg-faint' : 'text-fg-muted'}`}>{count ?? ''}</span>
    </DropdownMenu.RadioItem>
  );
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <NamedGlyph ref={funnel} label={P.typeFilter} pressed={kind !== null} data-library-type-filter="" className={`${GLYPH_BUTTON} data-[state=open]:bg-bg-active`}>
          <FilterIcon className="size-3.5" />
        </NamedGlyph>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className={MENU}>
          <DropdownMenu.RadioGroup value={kind ?? ALL} onValueChange={(next) => setLibraryView({ kind: next === ALL ? null : (next as ArtifactKind) })}>
            {choice(ALL, P.allTypes, total)}
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
            {ARTIFACT_KINDS.map((k) => choice(k, KIND_PLURAL_LABELS[k], counts?.[k], k))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function LibraryHeader({ counts, view, owns }: { counts: LibraryCounts | undefined; view: LibraryViewName; owns: boolean }) {
  const query = useLibraryView((s) => s.query);
  const setLibraryView = useSetLibraryView();
  const { place, why } = useSpacePlace(useLibraryView((s) => s.machine) ?? ipc.localMachine);
  const funnel = useRef<HTMLButtonElement>(null);
  return (
    <div data-library-header className="shrink-0 border-b border-border">
      <div className="mx-auto flex max-w-(--measure-wide) flex-wrap items-center gap-x-3 gap-y-2 px-6 py-3">
        <HiddenHeading level={1}>{P.title}</HiddenHeading>
        <LibraryMachineMenu />
        <ViewSwitch view={view} owns={owns} />
        <span className="ml-auto flex min-w-0 items-center gap-1.5">
          <KindChip funnel={funnel} />
          <SearchField label={P.search} value={query} onChange={(next) => setLibraryView({ query: next })} />
          <TypeFilter counts={counts} funnel={funnel} />
          {why && <span className="max-w-48 text-ui-sm text-fg-muted">{why}</span>}
          {place && (
            <button type="button" onClick={() => openLibraryDialog({ kind: 'newSpace', place })} className={`${SECONDARY} inline-flex h-7 items-center gap-1 text-ui`}>
              <PlusIcon className="size-3.5" />
              {onMachine(P.newSpace, place)}
            </button>
          )}
        </span>
      </div>
    </div>
  );
}
