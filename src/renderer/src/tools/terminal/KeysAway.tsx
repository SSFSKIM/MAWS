// The one line at a terminal's foot while its machine takes no keys (RW9 F5, @shared/machine/keys-away.ts): the machine
// has been away for 5 s, or it refused some. It says what the chat's own line says of the machine, and what becomes of
// what is typed. A drop of less says nothing.
//
// It lies over the surface's foot and the surface keeps its size, or the program there would be told another one for a
// moment's cut. Where the screen is written down to its foot, the surface is moved up by the line's height (`lift`), so
// the prompt stays in view; where there is room below, nothing moves. Nothing is written to a terminal of a machine that
// is away, so what is measured as the line comes stands until it goes.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { KEYS_KEPT_MS } from '@shared/machine/keys-away';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../../ipc/client';
import { useLinkWords } from '../../app/machine-mark';
import { useMachines } from '../../stores/machines';
import { terminals, type TerminalInfo } from '../../terminal/registry';
import type { TerminalProbe } from '../../terminal/renderer';
import { TERMINAL } from './copy';

/** Whether the terminal's machine takes no keys now, as far as is known. */
export function useKeysAway(info: TerminalInfo | null): boolean {
  const machine = info?.machine ?? ipc.localMachine;
  const since = useMachines((s) => {
    const entry = machine === ipc.localMachine ? undefined : s.machines.get(machine);
    return entry === undefined || entry.state === 'up' ? null : entry.since;
  });
  const [past, setPast] = useState<string | null>(null); // the `since` that is long enough ago
  useEffect(() => {
    if (since === null) return;
    const timer = setTimeout(() => setPast(since), Math.max(0, Date.parse(since) + KEYS_KEPT_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [since]);
  return info?.status === 'running' && (info.keysRefused || (since !== null && past === since));
}

/** Whether the screen is written into its last `height` of `whole` pixels. */
export function reachesFoot(probe: TerminalProbe, height: number, whole: number): boolean {
  const count = probe.lineCount();
  if (count > probe.rows) return true; // there is more above: it is full
  let last = probe.cursorY;
  for (let row = count - 1; row > last; row--) if (probe.line(row).trim() !== '') last = row;
  return ((last + 1) * whole) / probe.rows > whole - height;
}

export function KeysAway({ info, name, lift }: { info: TerminalInfo; name: string; lift(by: number): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const words = useLinkWords(info.machine as MachineRef, name) ?? TERMINAL.silent(name);
  const [unanswered] = useState(() => terminals.unanswered(info.id));
  const text = TERMINAL.keysAway(words, unanswered);
  useLayoutEffect(() => {
    const line = ref.current!;
    const measure = () => {
      const probe = terminals.get(info.id)?.renderer?.probe();
      const height = line.offsetHeight;
      lift(probe !== undefined && reachesFoot(probe, height, line.parentElement!.clientHeight) ? height : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(line);
    observer.observe(line.parentElement!);
    return () => {
      observer.disconnect();
      lift(0);
    };
  }, [info.id, lift, text]);
  return (
    <div ref={ref} role="status" aria-label={TERMINAL.keysAwayLabel} data-keys-away="" className="absolute inset-x-0 bottom-0 border-t border-border bg-bg-raised px-2 py-1 text-ui-sm text-fg-muted">
      {text}
    </div>
  );
}
