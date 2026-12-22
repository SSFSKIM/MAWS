// What the window wears now (mod client repair, U6): the look of the session in front, unless the person turned its mod's
// look off, a page covers the session, or nobody could read it. Every part of the look (the root's colours, the backdrop,
// the line that says whose it is, the sound) reads this one answer, so they change together in one commit.
import { useEffect } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import type { ResolvedTheme } from '@shared/ipc/schema';
import { pageOpen, useLayout } from '../stores/layout';
import { sessionsInView } from '../stores/layout-model';
import { useSettings } from '../stores/settings';
import { useLookChoices } from './choices';
import { askCodeTheme, codeThemeOf, useCodeThemes } from './code-theme';
import { coloursOf, modesOf, type MessageColours, type Mode, type Refusal, type Tokens } from './colours';
import { useLooks, type Look } from './looks';
import { ownTokens } from './own';

export interface Worn {
  session: AppSessionId;
  look: Look;
  mode: Mode; // what the window shows
  tokens: Tokens; // what the look sets over MAWS's
  all: Tokens; // every colour as it then is
  messages: MessageColours;
  refused: Refusal | null; // nobody could read it: none of it is drawn
  unknown: readonly string[];
}

export function wear(session: AppSessionId, look: Look, resolved: ResolvedTheme, code: (name: string) => Tokens | undefined): Worn {
  const modes = modesOf(look.colors);
  const mode = look.mode ?? (modes.length === 1 ? modes[0]! : resolved);
  const own = ownTokens(mode);
  const theme = codeThemeOf(look.colors, mode);
  const colours = coloursOf(look.colors, mode, own, theme === null ? {} : code(theme));
  if (colours?.refused) return { session, look, mode: resolved, tokens: {}, all: ownTokens(resolved), messages: {}, refused: colours.refused, unknown: colours.unknown };
  const tokens = colours?.tokens ?? {};
  return { session, look, mode, tokens, all: { ...own, ...tokens }, messages: colours?.messages ?? {}, refused: null, unknown: colours?.unknown ?? [] };
}

// The last answer, shared by everything that reads it
let last: { of: readonly unknown[]; worn: Worn } | null = null;
function wearOnce(session: AppSessionId, look: Look, resolved: ResolvedTheme, loaded: ReadonlyMap<string, Tokens>): Worn {
  const of = [session, look, resolved, loaded];
  if (last === null || last.of.some((part, index) => part !== of[index])) last = { of, worn: wear(session, look, resolved, (name) => loaded.get(name)) };
  return last.worn;
}

/** The session whose look the window may wear: the focused pane's, else the other's; none under a page or the Overview. */
export const useFrontSession = (): AppSessionId | null => useLayout((s) => (pageOpen(s) || s.overviewOpen ? null : (sessionsInView(s.main)[0] ?? null)));

/** The look the window wears, a refused one included; null for MAWS's own. */
export function useWorn(): Worn | null {
  const session = useFrontSession();
  const look = useLooks((s) => (session === null ? undefined : s.looks.get(session)));
  const drawn = useLookChoices((s) => look !== undefined && s.known && !s.off.has(look.mod));
  const resolved = useSettings((s) => s.state?.resolvedTheme);
  const loaded = useCodeThemes((s) => s.loaded);
  const worn = session !== null && look !== undefined && drawn && resolved !== undefined ? wearOnce(session, look, resolved, loaded) : null;
  const theme = worn === null ? null : codeThemeOf(worn.look.colors, worn.mode);
  useEffect(() => {
    if (theme !== null) askCodeTheme(theme);
  }, [theme]);
  return worn;
}
