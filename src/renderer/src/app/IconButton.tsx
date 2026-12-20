// A square icon button for the toolbar and region headers: the word cut's named glyph (ui/glyph.tsx), its word the
// accessible name and a tooltip keyboard focus shows (board ticket 815). When it mirrors an action of the table its
// tooltip carries the action's effective chord (overrides included), so the tooltip, the menu and the palette never
// disagree. A greyed one is `unavailable` with its reason, never `disabled`: it keeps Tab, says why and swallows its
// press (the cut: greyed controls keep Tab and say why).
import { forwardRef, type ReactNode } from 'react';
import { effectiveChord, type ActionId } from '@shared/keymap/actions';
import { formatChord } from '@shared/keymap/chord';
import { useSettings } from '../stores/settings';
import { GLYPH_BUTTON, NamedGlyph, type NamedGlyphProps } from '../ui/glyph';

export function useChordHint(action: ActionId | undefined): string | null {
  const overrides = useSettings((s) => s.state?.settings.keymap);
  if (!action) return null;
  const chord = effectiveChord(action, overrides ?? {});
  return chord ? formatChord(chord) : null;
}

interface IconButtonProps extends Omit<NamedGlyphProps, 'ref' | 'shortcut' | 'detail' | 'tip' | 'children'> {
  label: string;
  action?: ActionId; // adds the action's chord to the tooltip
  children: ReactNode;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({ action, className = '', ...glyph }, ref) {
  const chord = useChordHint(action);
  return <NamedGlyph ref={ref} shortcut={chord} className={`${GLYPH_BUTTON} ${className}`} {...glyph} />;
});

// A slightly larger optical size for standalone actions; inline callers set their own size.
export function Icon({ children, className = 'size-4.5' }: { children: ReactNode; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className={`${className} shrink-0 fill-none stroke-current [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:1.4]`}>
      {children}
    </svg>
  );
}

export const SidebarIcon = () => (
  <Icon>
    <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
    <path d="M6 3v10" />
  </Icon>
);
export const PanelIcon = () => (
  <Icon>
    <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
    <path d="M10 3v10" />
  </Icon>
);
export const MaximizeIcon = () => (
  <Icon>
    <path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9" />
  </Icon>
);
export const RestoreIcon = () => (
  <Icon>
    <path d="M13.5 6.5h-4v-4M2.5 9.5h4v4M9.5 6.5 14 2M6.5 9.5 2 14" />
  </Icon>
);
// P3-G: the floating session card, a card at the frame's bottom right (P4-B3: both cards sit there).
export const FloatIcon = () => (
  <Icon>
    <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
    <rect x="7" y="8" width="5" height="3.5" rx="0.75" />
  </Icon>
);
// P3-G: Mark-up's pen (the header's Mark up and the overlay's Pen tool).
export const PenIcon = () => (
  <Icon>
    <path d="M3 13l1-3.5L10.5 3l2.5 2.5L6.5 12zM9.5 4l2.5 2.5" />
  </Icon>
);
export const ChevronDownIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="m4 6 4 4 4-4" />
  </Icon>
);
export const ChevronLeftIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="m10 4-4 4 4 4" />
  </Icon>
);
export const FolderIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M1.5 5a1.5 1.5 0 0 1 1.5-1.5h3.6l1.7 2H13A1.5 1.5 0 0 1 14.5 7v4.5A1.5 1.5 0 0 1 13 13H3a1.5 1.5 0 0 1-1.5-1.5z" />
  </Icon>
);
export const FileIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M5 1.5h4l3.5 3.6V13A1.5 1.5 0 0 1 11 14.5H5A1.5 1.5 0 0 1 3.5 13V3A1.5 1.5 0 0 1 5 1.5ZM9 2v3.5h3" />
  </Icon>
);
export const SearchIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <circle cx="7" cy="7" r="4.5" />
    <path d="m10.5 10.5 3 3" />
  </Icon>
);
export const PinIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="m6 2 6 6-2 1-1 3-5-5 3-1zM6 10l-4 4" />
  </Icon>
);
export const ArchiveIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M3 6v7h10V6M2 3h12v3H2zM6 9h4" />
  </Icon>
);
export const PlusIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M8 3v10M3 8h10" />
  </Icon>
);
export const SortIcon = ({ className }: { className?: string }) => (
  <Icon className={className}>
    <path d="M3 4.5h10M4.5 8h7M6 11.5h4" />
  </Icon>
);
export const GearIcon = () => (
  <Icon>
    <circle cx="8" cy="8" r="2" />
    <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" />
  </Icon>
);
