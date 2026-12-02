// Add machine… over SSH as the window follows it (board ticket 934: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M6, Interfaces 6; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7): the
// one run main holds (`ssh.add.status`, followed by `ssh.add.changed`) and the links this Mac keeps, each with whether to
// offer Update mawsd (`ssh.links`, followed by `ssh.links.changed`). Main decides both; the window draws them and holds
// no rule of the run. Null while not read.
import { create } from 'zustand';
import type { MawsBridge } from '@shared/ipc/schema';
import type { SshAddStatus, SshLinks } from '@shared/ipc/schema/ssh';
import { ipc } from '../ipc/client';

export interface SshAddState {
  /** The run; undefined while not read, null when there is none. */
  status: SshAddStatus | undefined;
  links: SshLinks['links'] | null;
}

export const useSshAdd = create<SshAddState>()(() => ({ status: undefined, links: null }));

/** The link of machine `ref`, while this Mac keeps one the org still lists. */
export const linkOf = (state: SshAddState, ref: string) => state.links?.find((link) => link.ref === ref) ?? null;

export function connectSshAdd(client: MawsBridge = ipc): () => void {
  let live = true;
  let heardStatus = false; // an event heard before a read's answer is newer than it
  let heardLinks = false;
  const offs = [
    client.on('ssh.add.changed', (status) => {
      heardStatus = true;
      useSshAdd.setState({ status });
    }),
    client.on('ssh.links.changed', ({ links }) => {
      heardLinks = true;
      useSshAdd.setState({ links });
    }),
  ];
  void client.invoke('ssh.add.status', undefined).then((result) => {
    if (live && !heardStatus && result.ok) useSshAdd.setState({ status: result.value });
  });
  void client.invoke('ssh.links', undefined).then((result) => {
    if (!live || heardLinks) return;
    if (!result.ok) console.warn('[ssh-add] ssh.links unavailable; no Update mawsd is offered', result.error);
    else useSshAdd.setState({ links: result.value.links });
  });
  return () => {
    live = false;
    offs.forEach((off) => off());
  };
}

/** The links read again: a mark that went stale between its drawing and its press (an update's `no-link`). */
export async function refreshLinks(client: MawsBridge = ipc): Promise<void> {
  const result = await client.invoke('ssh.links', undefined);
  if (result.ok) useSshAdd.setState({ links: result.value.links });
  else console.warn('[ssh-add] ssh.links unavailable', result.error);
}
