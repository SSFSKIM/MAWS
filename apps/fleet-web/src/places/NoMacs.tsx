// What a place shows while no Mac serves the store to the owner: the shell's own line, since there is no part for the
// components to draw.
import { SHELL } from '../shell/copy';

export function NoMacs() {
  return (
    <div data-testid="no-macs" className="flex flex-col items-start gap-2 px-4 py-6 text-fg-muted">
      <p className="m-0">{SHELL.none}</p>
    </div>
  );
}
