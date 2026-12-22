// A row a mod placed in the conversation (`$.ui.place`; mod client repair, U4): the mod's drawing of its `Placed` site,
// asked under the engine's request id for the row with the two props the engine hands the hook, the row's own id and its
// plugin. A row no mod draws (none hooks the site, the hook passed, the drawing holds no ink) takes no height.
import { useState } from 'react';
import { ipc } from '../../ipc/client';
import { SurfaceBoundary } from '../../engine-surface/SurfaceBoundary';
import { Resting, drawnTree } from '../../engine-surface/SurfaceSite';
import { modEdges } from '../../engine-surface/edges';
import { SurfaceTree } from '../../engine-surface/SurfaceTree';
import { siteKey, useSurfaceAnswers, type SiteAnswer } from '../../engine-surface/registry';
import { useSurfaceSite } from '../../engine-surface/site';
import type { Row } from '../model/rows';
import { useOwnerChannelSurface } from './context';
import { drawsNothing } from './follow';

export function ModRow({ row }: { row: Extract<Row, { kind: 'mod_row' }> }) {
  const appSessionId = useOwnerChannelSurface();
  const answer = useSurfaceSite({ appSessionId, component: 'Placed', instanceId: row.requestId, props: { id: row.name, plugin: row.plugin } });
  const [failed, setFailed] = useState<SiteAnswer | null>(null);
  const drawn = answer === failed || drawsNothing(answer) ? null : drawnTree(answer);
  const resting = useSurfaceAnswers((s) => drawn !== null && appSessionId !== null && s.resting.get(siteKey({ appSessionId, component: 'Placed', instanceId: row.requestId })) === drawn);
  if (drawn === null || appSessionId === null) return null;
  const address = { appSessionId, component: 'Placed' as const, instanceId: row.requestId };
  return (
    <SurfaceBoundary answer={drawn} name={`Placed ${row.plugin} ${row.name}`} onError={setFailed}>
      <div {...modEdges(drawn.tree)} data-plugin-drawn="Placed" data-surface-row="Placed" data-request-id={row.requestId}>
        <SurfaceTree tree={drawn.tree!} site={{ ...address, client: ipc }} engine={null} />
        {resting && <Resting address={address} />}
      </div>
    </SurfaceBoundary>
  );
}
