// The line at a terminal's foot while its machine takes no keys, or after a whole write was refused for size.
//
// It lies over the surface's foot and the surface keeps its size, or the program there would be told another one for a
// moment's cut. Where the screen is written down to its foot, the surface is moved up by the line's height (`lift`), so
// the prompt stays in view; where there is room below, nothing moves. A size refusal can come while output is flowing.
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

/** `see`: with the way to the machine's page, where the terminal isn't in a sheet over it. */
export function KeysAway({ info, name, lift, see = true }: { info: TerminalInfo; name: string; lift(by: number): void; see?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const words = useLinkWords(info.machine, name) ?? silentWords(name);
  const resumed = info.keysAway === 'resumed';
  const refusal = info.inputRefusal === 'too-large' ? TERMINAL.pasteTooLarge : info.inputRefusal === 'full' ? TERMINAL.inputFull(name) : '';
  const text = resumed ? [refusal, TERMINAL.keysLost].filter(Boolean).join(' ')
    : info.keysAway !== null ? TERMINAL.keysAway(words, info.keysAway === 'let-go') : refusal;
  useLayoutEffect(() => {
    const line = ref.current!;
    const renderer = terminals.get(info.id)?.renderer;
    const measure = () => {
      const probe = renderer?.probe();
      const height = line.offsetHeight;
      lift(probe !== undefined && reachesFoot(probe, height, line.parentElement!.clientHeight) ? height : 0);
    };
    measure();
    const stop = renderer?.onWriteParsed(measure);
    const observer = new ResizeObserver(measure);
    observer.observe(line);
    observer.observe(line.parentElement!);
    return () => {
      stop?.();
      observer.disconnect();
      lift(0);
    };
  }, [info.id, lift, text]);
  return (
    <div ref={ref} role="status" aria-label={TERMINAL.keysAwayLabel} data-keys-away="" className="absolute inset-x-0 bottom-0 border-t border-border bg-bg-raised px-2 py-1 text-ui-sm text-fg-muted">
      {text}{see && !resumed && <SeeAway machine={info.machine} />}
    </div>
  );
}
