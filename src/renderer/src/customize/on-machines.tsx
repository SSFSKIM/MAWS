// What of this Mac's Customize another of the person's machines can have too, for the part of a thing's page that says which
// of them do (RW10 G11, P6; ../machine/beside/OnMachines.tsx): what is there for all projects. A thing of one project goes
// with its folder, and a plugin's skill or connector with the plugin.
import type { ReactNode } from 'react';
import type { CatalogItem } from '@shared/ipc/schema/catalog';
import { OnMachines } from '../machine/beside/OnMachines';
import type { What } from '../machine/beside/on-words';
import { isPseudo, type PluginIdentity } from '../widgets/plugins/library';
import type { SkillRow } from '../widgets/skills/skills';
import { pluginIdOf } from './discover/add';

export const pluginOnMachines = ({ id, installations }: PluginIdentity): ReactNode => <OnMachines what={installations.some((each) => each.scope === 'user' && !isPseudo(each)) ? { kind: 'plugin', id } : null} />;
/** A skill is its folder. */
export const skillOnMachines = ({ source, path }: SkillRow): ReactNode => {
  const id = source === 'user' ? path?.split('/').at(-2) : undefined;
  return <OnMachines what={id === undefined ? null : { kind: 'skill', id }} />;
};
/** An item of Discover's as a machine would have it. */
export const whatOf = (item: CatalogItem): What | null => {
  const { install } = item;
  return install.kind === 'connector' ? { kind: 'connector', id: install.name } : install.kind === 'plugin' ? { kind: 'plugin', id: pluginIdOf(item)! } : null;
};
export const itemOnMachines = (item: CatalogItem): ReactNode => (item.scanBlocked === null ? <OnMachines what={whatOf(item)} catalog={item.id} /> : null);
