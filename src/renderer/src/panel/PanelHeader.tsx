// The pane header (the P3-G execution document §D2.2, after Claude Desktop's frame-artifact header): one 40 px row with
// what the open tab is on the left (its icon, an editor's breadcrumb and title, its saved state and open-comment count)
// and what can be done with it on the right (an editor's actions, three then "More actions", and its Export menu; in a
// header narrower than the side column's at its default width, all of them in "More actions", so the title keeps the
// room), then the region's own controls.
// An editor-owned toolbar can host the saved state, grouped actions and region controls instead of this metadata row.
// `EditorHeader` is the row; a main tab whose body registers draws it with no region controls (`main/Pane.tsx`). UX wave
// U8b (M2, decision 4): in the side column the strip names the tab, so the panel draws the row (`PanelHeader`) under a
// group's strip only for a tab whose body registers (X32); the region's controls (`RegionControls`: Float, Maximize or
// Restore, Hide) sit at the right end of the column's first strip, after the Mark up of a tab that registers nothing
// (`StripControls`).
import { preserveSubmenuPointer } from '@artifacts/ui/menu-pointer';
import { DropdownMenu } from 'radix-ui';
import { createPortal } from 'react-dom';
import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactNode, type RefObject } from 'react';
import type { PanelTabRef } from '@shared/ipc/schema/layout';
import { FloatIcon, Icon, IconButton, MaximizeIcon, PanelIcon, PenIcon, RestoreIcon } from '../app/IconButton';
import { NARROW_AUTOMATIC_WIDTH } from '../app/shell-geometry';
import { runAction } from '../keymap/actions-runtime';
import { useLayout } from '../stores/layout';
import { cardHost, cardSession, chatFor, FLOAT_COPY, useFloatingCard } from '../shell/floating'; // P3-F L129; FLOAT_COPY: wave S (F6); cardHost: P4-B3
import { ShowChat } from '../shell/ShowChat'; // UX wave U10b (O-43): Show chat, before the float control
import { MARKUP_COPY, startMarkup, useMarkup } from '../markup/session'; // P3-G
import { useMarkupSurface } from '../markup/surface'; // P3-G
import { GLYPH_BUTTON, NamedGlyph } from '../ui/glyph'; // the word cut (M5's G558): an icon action's word, tipped on focus
import { RefusedMenuItem } from '../ui/refused-menu-item';
import { Tip, UNAVAILABLE_LOOK, UnavailableButton } from '../ui/tip';
import { shownKey } from '../stores/spaces';
import { useEditorHeaderFocus, useEditorHostRegistration, type EditorHostAction, type EditorHostExport, type EditorHostRegistration, type EditorHostScope } from './editor-host';
import { COPY } from './copy';
import { SavedStatus } from './SavedStatus';
import { shownSession, useToolTitle } from './host';

export const HEADER_COPY = {
  comments: (n: number) => `${n} open comment${n === 1 ? '' : 's'}`,
  more: 'More actions',
  export: 'Export',
};

// Claude's narrow-layout rule, applied at every width: past three, an editor's actions go into "More actions".
const SHOWN_ACTIONS = 3;
// UX wave U8b (the branch review's fix wave): what the side column draws around a group's header, so a header in a
// column at its automatic width is that width less this: the region's padding (`pl-1 pr-1.5`, `PanelRegion`) and a
// group's border (`border`, one pixel each side, `PanelHost`). Change it with those classes.
export const COLUMN_CHROME_PX = 4 + 6 + 2;
// Under this header width every action and export folds into "More actions" (the controller's ruling on M3: at a 280 px
// panel three actions and Export had left the title no room at all). UX wave U8b: "narrow" is narrower than the header
// of a column at its default width, so at that width and wider the actions draw in the row.
export const NARROW_HEADER_PX = NARROW_AUTOMATIC_WIDTH - COLUMN_CHROME_PX;
const COMMENTS_ACTION = 'comments';

export interface EditorHeaderProps {
  icon?: ComponentType<{ className?: string }>;
  title: string; // the plain title, shown when nothing is registered
  suffix?: string | null; // a tool's setTitle suffix, with the plain title
  registration: EditorHostRegistration | null;
  controls?: ReactNode; // the region's own controls, which never collapse
  markup?: ReactNode; // P3-G (§D2.2, §D4.4): Mark up, after the actions and before Export, when the tab has a surface
  scope?: EditorHostScope | null; // P3-L (M6b fix wave 1): the tab it is over, for `focusEditorHostAction`
}

export function EditorHeader({ icon: TabIcon, title, suffix = null, registration, controls, markup, scope = null }: EditorHeaderProps) {
  const row = useRef<HTMLDivElement>(null);
  const narrow = useNarrow(row);
  const unresolved = registration?.unresolved ?? 0;
  const actions = registration?.actions ?? [];
  // While the count shows, it is the comments action's button, so the action is not drawn twice.
  const comments = unresolved > 0 ? actions.find((a) => a.id === COMMENTS_ACTION) : undefined;
  const listed = comments ? actions.filter((a) => a !== comments) : actions;
  const exports = registration?.exports ?? [];
  const breadcrumb = registration?.breadcrumb ?? [];
  const counted = listed.filter((a) => !a.pinned); // P4-B5: a pinned action is drawn beside the three, never folded but narrow
  const toolbarHost = registration?.toolbarHost;
  const shown = toolbarHost ? listed.slice(0, 1) : narrow ? [] : [...counted.slice(0, SHOWN_ACTIONS), ...listed.filter((a) => a.pinned)];
  const overflow = toolbarHost ? listed.slice(1) : narrow ? listed : counted.slice(SHOWN_ACTIONS);
  const folded = toolbarHost || narrow ? exports : [];
  const plain = suffix ? `${title} · ${suffix}` : title;
  const hasEditorControls = listed.length > 0 || exports.length > 0 || Boolean(markup);
  // P3-L (M6b fix wave 1): focus back to an action's control, "More actions" when it is folded there
  useEditorHeaderFocus(scope, (actionId) => {
    const root = row.current;
    if (!root) return false;
    const control = shown.some((a) => a.id === actionId)
      ? [...root.querySelectorAll<HTMLElement>('[data-editor-action]')].find((button) => button.getAttribute('data-editor-action') === actionId)
      : overflow.some((a) => a.id === actionId)
        ? root.querySelector<HTMLElement>('[data-editor-more]')
        : null;
    if (!(control instanceof HTMLButtonElement) || control.disabled) return false;
    control.focus({ preventScroll: true });
    return true;
  });

  if (toolbarHost) return createPortal(
    <div ref={row} data-editor-toolbar className="flex max-w-full min-w-0 flex-wrap items-center gap-1">
      {scope?.surface === 'panel' && registration && <span data-header-title title={registration.title} className="max-w-full min-w-0 truncate text-ui text-fg">{registration.title}</span>}
      {registration?.saved && <SavedStatus state={registration.saved} className="px-1" />}
      {shown.map((action) => <ActionButton key={action.id} action={action} text />)}
      {(overflow.length > 0 || folded.length > 0) && <MoreMenu actions={overflow} exports={folded} label={toolbarHost.menuLabel} text />}
      {unresolved > 0 && <CommentCount count={unresolved} action={comments} />}
      {markup}{controls}
    </div>, toolbarHost.element,
  );

  return (
    <div ref={row} data-editor-header className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-2">
      {/* Narrowing gives up the breadcrumb first (as one run, so its separators go with it), then the saved state, then
          the title: the breadcrumb and the saved state grow from nothing into the room the title leaves (the saved state
          first), up to their own width, so the title truncates only once both are gone. The count stays whole; what
          still does not fit is clipped here rather than drawn under the actions. Full height, so a focus ring shows. */}
      <div className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch overflow-hidden">
        {TabIcon && <TabIcon className="size-3.5 shrink-0 text-fg-muted" />}
        {breadcrumb.length > 0 && (
          <span data-header-breadcrumb title={breadcrumb.join(' / ')} className="max-w-max min-w-0 flex-[1_1_0px] truncate text-ui text-fg-muted">
            {breadcrumb.map((segment, i) => (
              <Fragment key={i}>
                {segment}
                <span aria-hidden className={i < breadcrumb.length - 1 ? 'px-1' : 'pl-1'}>
                  /
                </span>
              </Fragment>
            ))}
          </span>
        )}
        <span data-header-title title={registration ? registration.title : plain} className="min-w-0 truncate text-ui text-fg">
          {registration ? registration.title : title}
          {!registration && suffix && <span className="text-fg-faint"> · {suffix}</span>}
        </span>
        {registration?.saved && <SavedStatus state={registration.saved} className="max-w-max min-w-0 flex-[1000_1_0px]" />}
        {unresolved > 0 && <CommentCount count={unresolved} action={comments} />}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {shown.map((action) => (
          <ActionButton key={action.id} action={action} />
        ))}
        {(overflow.length > 0 || folded.length > 0) && <MoreMenu actions={overflow} exports={folded} />}
        {markup}
        {!narrow && exports.length > 0 && <ExportMenu exports={exports} />}
        {hasEditorControls && controls && <span aria-hidden className="mx-1 h-4 w-px bg-border" />}
        {controls}
      </div>
    </div>
  );
}

// Whether the row is narrower than NARROW_HEADER_PX, followed through its resizes; a row not laid out (0 px) is not.
function useNarrow(ref: RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const width = element.offsetWidth;
      setNarrow(width > 0 && width < NARROW_HEADER_PX);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return narrow;
}

// The tool's own header row under a group's strip: drawn only while the tab in view has an X32 registration (a
// breadcrumb, a saved state, actions, exports; its Mark up with them); a tool that registers nothing has no row, its
// title being the tab's.
export function PanelHeader({ tab }: { tab: PanelTabRef }) {
  const { tool, title, suffix } = useToolTitle(tab);
  const scope = useMemo(() => ({ surface: 'panel', tabId: tab.id }) as const, [tab.id]);
  const registration = useEditorHostRegistration(scope);
  const surface = useMarkupSurface(scope);
  if (registration === null) return null;
  return <EditorHeader icon={tool?.icon} title={title} suffix={suffix} registration={registration} markup={surface && <MarkupButton scope={scope} />} scope={scope} />;
}

// What a group's strip ends with: Mark up over its tab in view when that tab registers nothing (a registered one has it
// in its header row), then, on the column's first strip, the region's controls.
export function StripControls({ tab, hide }: { tab: PanelTabRef; hide?: () => void }) {
  const space = useLayout((s) => shownKey(s));
  const own = tab.tab !== undefined; // a file, a page, a conversation: its scope is its space's
  const scope = useMemo((): EditorHostScope => (own ? { surface: 'main', space, tabId: tab.id } : { surface: 'panel', tabId: tab.id }), [own, space, tab.id]);
  const registration = useEditorHostRegistration(scope);
  const surface = useMarkupSurface(scope);
  return <>
    {registration === null && surface && <MarkupButton scope={scope} />}
    {hide && <RegionControls hide={hide} />}
  </>;
}

// P3-G (§D4.4): Mark up over the tab's surface, pressed while a session draws over it; greyed with no shown session
// (nothing to attach the picture to), its reason in its tooltip.
function MarkupButton({ scope }: { scope: EditorHostScope }) {
  const shown = useLayout((s) => shownSession(s));
  const active = useMarkup((s) => s.session?.scope.surface === scope.surface && s.session.scope.tabId === scope.tabId);
  return (
    <IconButton label={MARKUP_COPY.markUp} unavailable={shown === null ? MARKUP_COPY.noSession : null} action="markup.start" pressed={active} onClick={() => void startMarkup(scope)}>
      <PenIcon />
    </IconButton>
  );
}

// Float's label names what a click does (`togglePanelFloat`): floats a docked panel; over a floating one, brings a card
// closed to its pill back (P3-F L129), else docks. With no session in front there is nothing to float: greyed, the
// tooltip saying why (P3-F wave S, F6). P4-B3 (its Decision Log 8): with the main split's card up, a click docks that card.
// Hide (`hide`: the store's `hideSurfaces` for the scope) closes nothing: the cards show where the column was.
export function RegionControls({ hide }: { hide: () => void }) {
  const { maximized, floating } = useLayout((s) => s.regions.panel);
  const closed = useFloatingCard((s) => s.closed);
  const shown = useLayout(cardSession);
  const split = useLayout((s) => cardHost(s) === 'split');
  const pill = closed && shown !== null;
  const nothing = useLayout((s) => !s.regions.panel.floating && cardHost(s) === null && chatFor(s) === null);
  return (
    <>
      <ShowChat host="panel" />
      <IconButton
        label={split ? 'Dock session' : !floating ? 'Float conversation over surface' : pill ? 'Open session card' : 'Dock session'}
        unavailable={nothing ? FLOAT_COPY.noSession : null}
        action="panel.float"
        pressed={floating}
        onClick={() => runAction('panel.float')}
      >
        <FloatIcon />
      </IconButton>
      <IconButton label={maximized ? 'Restore surface' : 'Expand surface'} action="panel.maximize" pressed={maximized} onClick={() => runAction('panel.maximize')}>
        {maximized ? <RestoreIcon /> : <MaximizeIcon />}
      </IconButton>
      <IconButton label={COPY.hideColumn} onClick={hide}>
        <PanelIcon />
      </IconButton>
    </>
  );
}

const GHOST =
  'inline-flex h-7 shrink-0 items-center gap-1 rounded-sm px-1.5 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2 disabled:text-fg-faint disabled:hover:bg-transparent aria-pressed:bg-bg-active aria-pressed:text-fg';

// The open-comment count: the comments action's button when the editor registers one, else a label. Either way its
// meaning ("3 open comments") is its name and its tooltip, a Tip the keyboard reaches (ticket 815); the label takes Tab
// for it, as a bare count does (ui/count.tsx).
function CommentCount({ count, action }: { count: number; action: EditorHostAction | undefined }) {
  const label = HEADER_COPY.comments(count);
  const face = (
    <>
      <CommentIcon className="size-3.5" />
      {count}
    </>
  );
  if (!action) {
    return (
      <Tip content={label}>
        <span tabIndex={0} className="inline-flex h-7 shrink-0 items-center gap-1 rounded-sm px-1.5 text-ui-sm text-fg-muted outline-accent focus-visible:outline-2">
          <span className="sr-only">{label}</span>
          <span aria-hidden className="inline-flex items-center gap-1">
            {face}
          </span>
        </span>
      </Tip>
    );
  }
  return (
    <Tip content={label}>
      <button type="button" aria-label={label} aria-pressed={action.pressed} disabled={action.disabled} onClick={() => action.onSelect()} className={GHOST}>
        {face}
      </button>
    </Tip>
  );
}

// The word cut (M5's G558): an icon action is a named glyph, its word a tooltip the keyboard reaches; one `unavailable`
// stays focusable, greyed, its reason in the tooltip and the description, its press swallowed. A `disabled` one is an
// action with nothing to say while it waits (a document's suggestions switch before its row is read, ticket 815): out of
// the Tab order, named, and with no tooltip.
function ActionButton({ action, text = false }: { action: EditorHostAction; text?: boolean }) {
  const ActionIcon = text ? undefined : action.icon;
  if (ActionIcon && action.disabled) {
    return (
      <button type="button" aria-label={action.label} aria-pressed={action.pressed} disabled data-editor-action={action.id} className={GLYPH_BUTTON}>
        <ActionIcon className="size-4" />
      </button>
    );
  }
  if (ActionIcon) {
    return (
      <NamedGlyph label={action.label} unavailable={action.unavailable} pressed={action.pressed} side={action.tipSide} onClick={() => action.onSelect()} data-editor-action={action.id}>
        <ActionIcon className="size-4" />
      </NamedGlyph>
    );
  }
  // An action with no icon is drawn by its label; always under its owner's tip, so a reason that comes or goes keeps the
  // button (and its focus) where it is.
  return (
    <UnavailableButton reason={action.unavailable ?? null} side={action.tipSide}>
      <button type="button" aria-pressed={action.pressed} disabled={action.disabled} onClick={() => action.onSelect()} data-editor-action={action.id} className={`${GHOST} px-2 text-ui ${UNAVAILABLE_LOOK}`}>
        {action.label}
      </button>
    </UnavailableButton>
  );
}

const MENU = 'z-50 min-w-44 rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg';
const ITEM = 'flex min-h-7 cursor-default items-center gap-2 rounded-sm px-2 py-1 outline-none select-none data-disabled:text-fg-faint aria-disabled:text-fg-faint data-highlighted:bg-bg-hover';

// The overflow: the actions past the inline ones, and under a narrow header every action and the exports (under their
// own heading). A pressed action is a checkbox item with its check drawn; while any is, every item keeps the check's
// room so the labels align.
function MoreMenu({ actions, exports, label = HEADER_COPY.more, text = false }: { actions: readonly EditorHostAction[]; exports: readonly EditorHostExport[]; label?: string; text?: boolean }) {
  const checks = actions.some((action) => action.pressed !== undefined) || checkable(exports); // UX wave U10b: an export's check too
  return (
    <HeaderMenu label={label} icon={<MoreIcon />} more text={text}>
      {actions.map((action) =>
        action.unavailable ? (
          <RefusedMenuItem key={action.id} kit={DropdownMenu} label={action.label} reason={action.unavailable} lead={checks && <CheckRoom />} className={ITEM} />
        ) : action.pressed === undefined ? (
          <DropdownMenu.Item key={action.id} disabled={action.disabled} onSelect={() => action.onSelect()} className={ITEM}>
            {checks && <span aria-hidden className="size-3.5 shrink-0" />}
            {action.label}
          </DropdownMenu.Item>
        ) : (
          <DropdownMenu.CheckboxItem key={action.id} checked={action.pressed} disabled={action.disabled} onSelect={() => action.onSelect()} className={ITEM}>
            <span data-menu-check className="inline-flex size-3.5 shrink-0 items-center justify-center text-accent">
              <DropdownMenu.ItemIndicator>
                <CheckIcon />
              </DropdownMenu.ItemIndicator>
            </span>
            {action.label}
          </DropdownMenu.CheckboxItem>
        ),
      )}
      {exports.length > 0 && (
        <DropdownMenu.Group>
          {actions.length > 0 && <DropdownMenu.Separator className="my-1 h-px bg-border" />}
          <DropdownMenu.Label className="px-2 py-1 text-ui-sm text-fg-muted">{HEADER_COPY.export}</DropdownMenu.Label>
          <ExportEntries exports={exports} room={checks} />
        </DropdownMenu.Group>
      )}
    </HeaderMenu>
  );
}

function ExportMenu({ exports }: { exports: readonly EditorHostExport[] }) {
  return (
    <HeaderMenu label={HEADER_COPY.export} icon={<ExportIcon />}>
      <ExportEntries exports={exports} room={checkable(exports)} />
    </HeaderMenu>
  );
}

// UX wave U10b (§B.5 of docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md; L3): an entry with a checked state is
// a checkbox item, after a separator from the rows before it; in a menu where any row can be checked (`room`), every row
// keeps the check's room, so all labels start at one edge.
const checkable = (exports: readonly EditorHostExport[]): boolean => exports.some((entry) => entry.checked !== undefined);
const CheckRoom = () => <span aria-hidden data-menu-check className="size-3.5 shrink-0" />;

function ExportEntries({ exports, room = false }: { exports: readonly EditorHostExport[]; room?: boolean }) {
  return exports.map((entry, i) => entry.children ? (
    <DropdownMenu.Sub key={entry.id}>
      <DropdownMenu.SubTrigger onPointerLeave={preserveSubmenuPointer} disabled={entry.disabled} className={ITEM}>{room && <CheckRoom />}{entry.label}<span aria-hidden className="ml-auto">›</span></DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent sideOffset={4} className={MENU}><ExportEntries exports={entry.children} room={checkable(entry.children)} /></DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  ) : entry.checked !== undefined ? (
    <Fragment key={entry.id}>
      {i > 0 && exports[i - 1]!.checked === undefined && <DropdownMenu.Separator className="my-1 h-px bg-border" />}
      <DropdownMenu.CheckboxItem checked={entry.checked} disabled={entry.disabled} onSelect={() => entry.onSelect()} className={ITEM}>
        <span data-menu-check className="inline-flex size-3.5 shrink-0 items-center justify-center text-accent">
          <DropdownMenu.ItemIndicator>
            <CheckIcon />
          </DropdownMenu.ItemIndicator>
        </span>
        {entry.label}
      </DropdownMenu.CheckboxItem>
    </Fragment>
  ) : (
    <DropdownMenu.Item key={entry.id} disabled={entry.disabled} onSelect={() => entry.onSelect()} className={ITEM} aria-label={entry.label}>
      {room && <CheckRoom />}
      <span>{entry.label}{entry.description && <span className="block max-w-64 whitespace-normal text-ui-sm text-fg-muted">{entry.description}</span>}</span>
    </DropdownMenu.Item>
  ));
}

function HeaderMenu({ label, icon, children, more = false, text = false }: { label: string; icon: ReactNode; children: ReactNode; more?: boolean; text?: boolean }) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        {text ? <button type="button" aria-label={label} data-editor-more={more ? '' : undefined} className={GHOST}>{label} ▾</button> : <IconButton label={label} data-editor-more={more ? '' : undefined}>
          {icon}
        </IconButton>}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className={MENU}>
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

// The header's glyphs, drawn like the shell's 16 px stroke icons.
const CommentIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M2.5 3.5h11v7.5H8L5 13.5V11H2.5z" />
  </Icon>
);
const ExportIcon = () => (
  <Icon>
    <path d="M5.5 6.5h-2v7h9v-7h-2M8 10V2.5M5.5 5 8 2.5 10.5 5" />
  </Icon>
);
const CheckIcon = () => (
  <Icon className="size-3.5">
    <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
  </Icon>
);
const MoreIcon = () => (
  <Icon>
    <path d="M3.75 8h.01M8 8h.01M12.25 8h.01" className="[stroke-width:2.25]" />
  </Icon>
);
