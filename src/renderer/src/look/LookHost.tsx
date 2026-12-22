// The window in the look of the session in front (mod client repair, U6): its colours over MAWS's tokens on the root,
// the mode it is made for, the window's own background, the drawing of the conversation's rows, and its sound. One
// component does all of it in the commit that changes the session, before anything is painted, so no frame shows one
// session in another's look. What follows `<html data-theme>` by watching it (the terminal, drawings in frames, Mermaid)
// is told by the attribute being set again whenever the colours change.
import { useEffect, useLayoutEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useLook as useSurfaceColours } from '../engine-surface/color';
import { ipc } from '../ipc/client';
import { useSettings } from '../stores/settings';
import { useLookChoices } from './choices';
import type { Mode, Tokens } from './colours';
import { connectLooks } from './looks';
import { LookPill, useLookLines } from './LookLine';
import { LookSound } from './LookSound';
import { styleSheetOf } from './style';
import { useWorn, type Worn } from './worn';
import './look.css';

const OPAQUE = /^#[0-9a-f]{6}$/i;

/** Puts the look, or MAWS's own colours, on the root; answers what it set, to be taken off by the next. */
export function dress(root: HTMLElement, worn: Worn | null, resolved: Mode, before: Tokens): Tokens {
  const tokens = worn?.tokens ?? {};
  const mode = worn?.mode ?? resolved;
  let changed = root.dataset.theme !== mode;
  for (const token of Object.keys(before))
    if (!(token in tokens)) {
      root.style.removeProperty(`--${token}`);
      changed = true;
    }
  for (const [token, value] of Object.entries(tokens))
    if (before[token] !== value) {
      root.style.setProperty(`--${token}`, value);
      changed = true;
    }
  const drawn = worn !== null && !worn.refused;
  root.toggleAttribute('data-look', drawn);
  if (changed) root.dataset.theme = mode;
  return tokens;
}

/** The page's own colour behind the page, for the native window: null where it is the theme's. */
export function groundOf(worn: Worn | null, resolved: Mode): string | null {
  if (worn === null || worn.refused) return null;
  const page = worn.all.bg;
  return page !== undefined && OPAQUE.test(page) && (worn.tokens.bg !== undefined || worn.mode !== resolved) ? page : null;
}

// What this page put on its root, across remounts of the host
let set: Tokens = {};
let told: string | null | undefined;

export function LookHost() {
  const resolved = useSettings((s) => s.state?.resolvedTheme);
  const worn = useWorn();
  const sheet = useMemo(() => (worn === null ? '' : styleSheetOf(worn)), [worn]);
  const lines = useLookLines((s) => s.shown);
  // Held for as long as the window is: a mod's drawing that mounts with a look judges its inks against that look's page,
  // since the change below is heard even where no drawing was there to hear it (engine-surface/color.ts)
  useSurfaceColours();
  useEffect(() => {
    useLookChoices.getState().load();
    return connectLooks(ipc);
  }, []);
  useLayoutEffect(() => {
    if (resolved === undefined) return; // index.html's own until main has answered
    set = dress(document.documentElement, worn, resolved, set);
    const ground = groundOf(worn, resolved);
    if (ground === told) return;
    told = ground;
    void ipc.invoke('layout.ground', { color: ground }).then((result) => {
      if (!result.ok) console.warn('[look] layout.ground failed', result.error);
    });
  }, [worn, resolved]);
  const unknown = worn?.unknown.join(', ') ?? '';
  const mod = worn?.look.mod;
  useEffect(() => {
    if (unknown !== '') console.warn(`[look] ${mod} names colours the design system does not have: ${unknown}`);
  }, [mod, unknown]);
  return (
    <>
      {sheet !== '' && <style data-look-style="">{sheet}</style>}
      <LookSound worn={worn} />
      {worn !== null && lines === 0 && createPortal(<div className="pointer-events-none fixed bottom-2 left-1/2 z-40 flex max-w-[60vw] -translate-x-1/2"><LookPill worn={worn} /></div>, document.body)}
    </>
  );
}
