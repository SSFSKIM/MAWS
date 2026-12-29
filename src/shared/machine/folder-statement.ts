// A folder's binding written and read (RW9 F1; ./folder-binding.ts says what it holds). Node's alone: the machine's
// services make one and compare with it, and its endpoint reads whose it is and what its events are named by.
import { createHash } from 'node:crypto';
import { BINDING_MAX, BINDING_PREFIX, BindingSchema, type Binding } from './folder-binding';

export const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('base64url');

/** Null where the paths it would hold are too long to be sent. */
export function encodeBinding({ machine, enrollment, folder, mount, repository }: Binding): string | null {
  const text = BINDING_PREFIX + Buffer.from(JSON.stringify({ machine, enrollment, folder, mount, ...(repository && { repository }) })).toString('base64url');
  return text.length > BINDING_MAX ? null : text;
}

export function decodeBinding(text: string): Binding | null {
  if (!text.startsWith(BINDING_PREFIX) || text.length > BINDING_MAX) return null;
  try {
    return BindingSchema.safeParse(JSON.parse(Buffer.from(text.slice(BINDING_PREFIX.length), 'base64url').toString('utf8'))).data ?? null;
  } catch {
    return null;
  }
}

/** What an event names the folder by. Its checkout is no part of it: `git init` in a folder doesn't make it another. */
export const idOf = ({ machine, enrollment, folder, mount }: Binding): string => digest([machine, enrollment, folder.path, folder.anchor, mount]);
/** What an event names the checkout by that the folder was bound to (RW9 F4): the same folder with another repository in it is another. */
export const checkoutIdOf = (binding: Binding): string => digest([idOf(binding), binding.repository ?? null]);
