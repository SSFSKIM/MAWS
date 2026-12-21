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

export * from '../ui/icons';
