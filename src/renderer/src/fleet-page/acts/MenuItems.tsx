// What the context menu of a session adds for its team (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Acts"):
// another team or project to stand in, out of its team, the whole team completed, and the channels it is in. The same in
// the sidebar and on the page. A channel is changed for the session the menu was opened on, not one it went on in since.
import { ContextMenu } from 'radix-ui';
import { useState, type ReactNode } from 'react';
import { preserveSubmenuPointer } from '@artifacts/ui/menu-pointer';
import type { AppSessionId } from '@shared/graph/ids';
import { completeTeam } from '../../triage/acts';
import { titleOf } from '../../triage/copy';
import { canStandIn, CHATS, placesStore, type GroupKey } from '../../triage/places';
import { useFiling, useGroupNames, useListing } from '../../triage/use-places';
import { wouldCircle } from '../../triage/teams';
import { ChevronDownIcon } from '../../ui/icons';
import { RefusedMenuItem } from '../../ui/refused-menu-item';
import { isAtWork } from '../blocks/rows';
import { membersOf, rosterOf } from '../roster';
import { kinOf, useFleet } from '../store';
import { ACTS } from './copy';
import { channelRefusal, moveTo, setChannel, shownSession } from './move';

const ITEM = 'flex h-7 cursor-default items-center rounded-sm px-2 outline-none select-none data-disabled:text-fg-faint aria-disabled:text-fg-faint data-highlighted:bg-bg-hover data-[state=open]:bg-bg-hover';
const CONTENT = 'z-50 max-h-(--radix-context-menu-content-available-height) max-w-80 min-w-44 overflow-y-auto rounded-md border border-border-strong bg-bg-overlay p-1 text-ui text-fg';

function Sub({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ContextMenu.Sub>
      <ContextMenu.SubTrigger onPointerLeave={preserveSubmenuPointer} className={ITEM}>
        {label}
        <ChevronDownIcon className="ml-auto size-3.5 -rotate-90 text-fg-faint" />
      </ContextMenu.SubTrigger>
      <ContextMenu.Portal>
        <ContextMenu.SubContent className={CONTENT}>{children}</ContextMenu.SubContent>
      </ContextMenu.Portal>
    </ContextMenu.Sub>
  );
}

export function TeamMenuItems({ id }: { id: AppSessionId }) {
  const listing = useListing(id);
  const filing = useFiling();
  const nameOf = useGroupNames();
  const [session] = useState(() => shownSession(id));
  const [{ teams, leads, blocks }] = useState(() => { // as they were when the menu opened: nothing moves under the pointer
    const { of } = placesStore.getState();
    const kin = kinOf(useFleet.getState());
    const teams = [...rosterOf(of).keys()].flatMap((lead) => {
      const at = of.get(lead);
      return at === undefined || lead === id || lead === of.get(id)?.lead || wouldCircle(id, lead, kin) ? [] : [{ lead, title: titleOf(lead), block: at.group }];
    });
    // the blocks that stand on the page, and every project the person added; not each folder a session once ran in
    const blocks = [...new Set<GroupKey>([...[...of.values()].flatMap((row) => (row.inAttention && isAtWork(row) ? [row.group] : [])), ...filing.index.listed])].filter((key) => canStandIn(filing, key));
    return { teams: teams.sort((a, b) => a.title.localeCompare(b.title)), leads: membersOf(of, id).length > 0, blocks };
  });
  if (listing === undefined || !listing.mine) return null;
  const { lead, group } = listing;
  const named = blocks.filter((key) => key !== CHATS).map((key) => ({ key, name: nameOf(key) })).sort((a, b) => a.name.localeCompare(b.name));
  const projects = [...named, { key: CHATS as GroupKey, name: nameOf(CHATS) }].filter(({ key }) => key !== group);
  return (
    <>
      {leads && <ContextMenu.Item onSelect={() => void completeTeam(id)} className={ITEM}>{ACTS.completeTeam}</ContextMenu.Item>}
      {teams.length > 0 && (
        <Sub label={ACTS.toTeam}>
          {teams.map(({ lead, title, block }) => (
            <ContextMenu.Item key={lead} onSelect={() => void moveTo(id, { lead, block, name: nameOf(block) }, session)} className={`${ITEM} gap-3`}>
              <span className="min-w-0 truncate">{title}</span>
              <span className="ml-auto max-w-[45%] shrink-0 truncate text-ui-sm text-fg-faint">{nameOf(block)}</span>
            </ContextMenu.Item>
          ))}
        </Sub>
      )}
      <Sub label={ACTS.toProject}>
        {projects.map(({ key, name }) => <ContextMenu.Item key={key} onSelect={() => void moveTo(id, { lead: null, block: key, name }, session)} className={ITEM}><span className="min-w-0 truncate">{name}</span></ContextMenu.Item>)}
      </Sub>
      {lead !== null && <ContextMenu.Item onSelect={() => void moveTo(id, { lead: null, block: group, name: nameOf(group) }, session)} className={ITEM}>{ACTS.outOfTeam}</ContextMenu.Item>}
      <Channels id={id} session={session} />
    </>
  );
}

function Channels({ id, session }: { id: AppSessionId; session: string | null }) {
  const channels = useFleet((s) => s.channels);
  const joined = useFleet((s) => s.sessions.get(id)?.channels);
  const refusal = channelRefusal(id);
  if (channels.size === 0) return null; // sminos tells of none
  if (refusal !== null) return <RefusedMenuItem kit={ContextMenu} label={ACTS.channels} reason={refusal} className={ITEM} />;
  return (
    <Sub label={ACTS.channels}>
      {[...channels].sort(([, a], [, b]) => a.localeCompare(b)).map(([channel, name]) => {
        const isIn = joined?.includes(channel) === true;
        return (
          <ContextMenu.CheckboxItem key={channel} checked={isIn} onCheckedChange={() => void setChannel(id, channel, isIn ? 'leave' : 'join', session)} className={ITEM}>
            <span className="min-w-0 truncate"># {name}</span>
            <ContextMenu.ItemIndicator className="ml-auto pl-3 text-accent">✓</ContextMenu.ItemIndicator>
          </ContextMenu.CheckboxItem>
        );
      })}
    </Sub>
  );
}
