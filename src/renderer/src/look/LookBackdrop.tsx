// The scene a look puts behind the conversation (mod client repair, U6), under the session pane's own content and nowhere
// else. It is a picture: it takes no pointer, no keys and no name. The words' column stands on a frosted panel of the
// page's colour (`veil.ts`), and the scene is clear on either side of it. It is held still for a person who asked for less
// motion and when the window cannot keep up with it, and it is not there at all while nobody sees the pane.
import { useEffect, useMemo, useState } from 'react';
import type { AppSessionId } from '@shared/graph/ids';
import { useShown } from '../app/shown';
import { SurfaceTree } from '../engine-surface/SurfaceTree';
import { ipc } from '../ipc/client';
import { useReducedMotion } from '../ui/disclosure';
import { written } from './ink';
import { still, stillTree, svgUrl, useScene, type Scene } from './scene';
import { useVeil } from './veil';
import { useWorn, type Worn } from './worn';

export function LookBackdrop({ appSessionId }: { appSessionId: AppSessionId }) {
  const worn = useWorn();
  return worn?.session === appSessionId && !worn.refused ? <Backdrop worn={worn} /> : null;
}

function Backdrop({ worn }: { worn: Worn }) {
  const scene = useScene(worn);
  const shown = useShown();
  if (scene === null || !shown || (!scene.background && scene.svg === undefined && !scene.tree)) return null;
  return <Painted worn={worn} scene={scene} />;
}

function Painted({ worn, scene }: { worn: Worn; scene: Scene }) {
  const reduced = useReducedMotion();
  const heavy = useTooHeavy(scene.svg);
  const held = reduced || heavy;
  const picture = useMemo(() => (scene.svg === undefined ? null : svgUrl(held ? still(scene.svg) : scene.svg)), [scene.svg, held]);
  const tree = useMemo(() => (scene.tree === undefined ? null : stillTree(scene.tree, held)), [scene.tree, held]);
  const veil = useVeil(worn.all, worn.look.scene?.glass, scene.colours, scene.svg);
  const colour = written({ ...veil.colour, alpha: veil.opacity });
  return (
    <div aria-hidden inert data-look-backdrop={held ? 'still' : ''} className="pointer-events-none absolute inset-0 -z-10 overflow-hidden" style={scene.background}>
      {picture !== null && <img src={picture} alt="" className="absolute inset-0 size-full object-fill" />}
      {tree !== null && (
        <div className="absolute inset-0 flex">
          <SurfaceTree tree={tree} site={{ appSessionId: worn.session, component: 'Theme', instanceId: 'backdrop', client: ipc }} />
        </div>
      )}
      {(veil.opacity > 0 || veil.blur > 0) && (
        <div data-over={scene.background ? 'ground' : 'scene'} className="look-veil" style={{ backgroundColor: colour, ...(veil.blur > 0 && { backdropFilter: `blur(${veil.blur}px)` }) }} />
      )}
    </div>
  );
}

const WATCH_MS = 4_000;
const SLOW_MS = 50; // a frame this long, on average, is one the person sees

/** Whether playing the drawing slowed the window down: told from the frames of its first seconds. */
function useTooHeavy(svg: string | undefined): boolean {
  const [heavy, setHeavy] = useState<string | null>(null);
  useEffect(() => {
    if (svg === undefined || !/<animate|<set\b|animation|@keyframes/i.test(svg)) return;
    const start = performance.now();
    let frames = 0;
    let handle = 0;
    const count = (now: number) => {
      frames += 1;
      if (now - start < WATCH_MS) handle = requestAnimationFrame(count);
      else if (!document.hidden && (now - start) / frames > SLOW_MS) setHeavy(svg);
    };
    handle = requestAnimationFrame(count);
    return () => cancelAnimationFrame(handle);
  }, [svg]);
  return svg !== undefined && heavy === svg;
}
