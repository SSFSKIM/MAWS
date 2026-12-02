// An in-process stand-in for flock(1) (src/mawsd/file-lock.ts; board ticket 934,
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M1), where a test has no util-linux (a Mac) or wants to
// see the order of the takes: one holder at a time, the others queued in order, every take, wait and release recorded
// with its path.
// Charter: docs/charter.md, parent pin blob 254d00aa419ca4504aa17c4582d583837fca6990 at master 5fc131cb7.
import type { FileLock } from '../../src/mawsd/file-lock';

export class MemoryLock {
  readonly events: string[] = [];
  private held = false;
  private readonly queue: (() => void)[] = [];

  readonly lock: FileLock = (path, waiting) =>
    new Promise((resolve) => {
      const take = () => {
        this.held = true;
        this.events.push(`take ${path}`);
        resolve(() => {
          this.events.push(`release ${path}`);
          this.held = false;
          this.queue.shift()?.();
        });
      };
      if (!this.held) return take();
      this.events.push(`wait ${path}`);
      waiting();
      this.queue.push(take);
    });
}
