// The one line at a terminal's foot while its machine takes no keys (RW9, @shared/machine/keys-away.ts; main says when,
// `TerminalInfo.keysAway`). It says what the chat's own line says of the machine, and what becomes of what is typed.
//
// It lies over the surface's foot and the surface keeps its size, or the program there would be told another one for a
// moment's cut. Where the screen is written down to its foot, the surface is moved up by the line's height (`lift`), so
// the prompt stays in view; where there is room below, nothing moves. Nothing is written to a terminal of a machine that
// is away, so what is measured as the line comes stands until it goes.
import { useLayoutEffect, useRef } from 'react';
import { silentWords } from '@shared/machine/condition';
import { useLinkWords } from '../../app/machine-mark';
import { SeeAway } from '../../machine/See';
import { terminals, type TerminalInfo } from '../../terminal/registry';
import type { TerminalProbe } from '../../terminal/renderer';
import { TERMINAL } from './copy';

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
  const words = useLinkWords(info.machine, name) ?? silentWords(name);
  const text = TERMINAL.keysAway(words, info.keysAway === 'let-go');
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
      {text}<SeeAway machine={info.machine} />
    </div>
  );
}
