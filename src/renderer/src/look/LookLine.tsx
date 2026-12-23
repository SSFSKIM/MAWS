// "Look by <mod> · Undo" (mod client repair, U6): under the message box of the session whose look the window wears, in
// MAWS's own colours whatever the look. Undo turns the mod's look off for every session, for good; Settings › Appearance
// turns it on again. A look nobody could read is not drawn, and the line says so and why. Where the session in front has
// no line on screen (the side column covers it), `LookHost` draws it at the window's foot.
import { useLayoutEffect } from 'react';
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { useShown } from '../app/shown';
import { toast } from '../stores/notices';
import { useSettings } from '../stores/settings';
import { SpeakerIcon, SpeakerOffIcon } from '../ui/icons';
import { OwnPart } from '../ui/own-look';
import { Tip } from '../ui/tip';
import { useLookChoices } from './choices';
import { LOOK } from './copy';
import { useScene } from './scene';
import { useWorn, type Worn } from './worn';

export function turnLookOff(mod: string): void {
  const { setOff } = useLookChoices.getState();
  setOff(mod, true);
  toast({ id: `look-off:${mod}`, level: 'info', text: LOOK.isOff(mod), actions: [{ label: LOOK.turnOn, run: () => setOff(mod, false) }], dismissible: true, durationMs: 8_000 });
}

const ACT = 'rounded-sm px-1 text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2';

export function LookPill({ worn }: { worn: Worn }) {
  const { look, refused } = worn;
  return (
    <OwnPart as="p" role="status" data-look-line={refused ? 'refused' : 'drawn'} className="pointer-events-auto m-0 flex h-6 max-w-full min-w-0 items-center gap-1 rounded-full pr-1.5 pl-3 text-ui-sm shadow-strip">
      <span className="min-w-0 truncate text-fg-muted">{refused ? `${LOOK.refused(look.mod)}: ${LOOK.why(refused)}` : LOOK.by(look.mod)}</span>
      {!refused && <LeftOut worn={worn} />}
      {!refused && look.sound !== undefined && <SoundSwitch />}
      <span aria-hidden className="text-fg-faint">·</span>
      <Tip content={LOOK.undoHint}>
        <button type="button" onClick={() => turnLookOff(look.mod)} className={ACT}>
          {refused ? LOOK.turnOff : LOOK.undo}
        </button>
      </Tip>
    </OwnPart>
  );
}

// A drawing that runs code of its own is not drawn (`scene.ts`)
function LeftOut({ worn }: { worn: Worn }) {
  if (!useScene(worn)?.leftOut) return null;
  return (
    <Tip content={LOOK.leftOut} description={LOOK.leftOut}>
      <span tabIndex={0} className="shrink-0 rounded-sm text-fg-muted underline decoration-dotted underline-offset-2 outline-accent focus-visible:outline-2">
        {LOOK.inPart}
      </span>
    </Tip>
  );
}

function SoundSwitch() {
  const on = useLookChoices((s) => s.sound.on);
  const muted = useSettings((s) => s.state?.settings.notifications.sound === false); // every sound of MAWS's is off
  if (muted) return null;
  return (
    <Tip content={on ? LOOK.heard : LOOK.silent}>
      <button type="button" aria-pressed={on} aria-label={on ? LOOK.heard : LOOK.silent} onClick={() => useLookChoices.getState().setSound({ on: !on })} className={`flex shrink-0 items-center ${ACT}`}>
        {on ? <SpeakerIcon /> : <SpeakerOffIcon />}
      </button>
    </Tip>
  );
}

/** How many lines are on screen, for `LookHost`'s own. */
export const useLookLines = create<{ shown: number }>()(() => ({ shown: 0 }));

export function LookLine({ appSessionId }: { appSessionId: AppSessionId }) {
  const worn = useWorn();
  const shown = useShown();
  const here = worn?.session === appSessionId;
  const counts = here && shown;
  useLayoutEffect(() => {
    if (!counts) return;
    useLookLines.setState((s) => ({ shown: s.shown + 1 }));
    return () => useLookLines.setState((s) => ({ shown: s.shown - 1 }));
  }, [counts]);
  if (!here) return null;
  return (
    <div className="flex shrink-0 justify-center px-4 pb-2">
      <LookPill worn={worn} />
    </div>
  );
}
