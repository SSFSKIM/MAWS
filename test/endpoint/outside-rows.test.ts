// The four acts on a file outside a session's folders, as another machine's endpoint offers them (UX wave U6f,
// docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md, condition (a), decisions 1 and 2). Each of
// `files.readOutside`, `files.listOutside`, `files.chooseOutside` and `files.writeOutside` takes `pty.spawn`'s own row and
// grade: for every caller of the table (outside-world.ts), the decision on each of the four is the decision on `pty.spawn`
// from the same caller, word for word, across every refusal the function gives.
import { expect, it } from 'vitest';
import { OUTSIDE_ACTS, TERMINAL_ACT } from '@shared/files/outside';
import { outsideWorld } from './outside-world';

it('each of the four is decided as pty.spawn from the same caller, across every refusal the function gives', async () => {
  const world = await outsideWorld();
  const { owner, shell, shellSteppedUp, spawnOnly, viewOnly, webCards, removed } = world.callers;
  const words: Record<string, string> = {};
  for (const caller of [owner, shell, shellSteppedUp, spawnOnly, viewOnly, webCards, removed]) {
    const terminal = await world.decide(TERMINAL_ACT, caller);
    for (const name of OUTSIDE_ACTS) expect([caller.name, name, await world.decide(name, caller)]).toEqual([caller.name, name, terminal]);
    words[caller.name] = terminal.ok ? 'ok' : terminal.reason;
  }
  // what pty.spawn answered, so the table is known to span admission and each refusal
  expect(words).toEqual({
    [owner.name]: 'ok',
    [shell.name]: 'step-up',
    [shellSteppedUp.name]: 'ok',
    [spawnOnly.name]: 'grade',
    [viewOnly.name]: 'grade',
    [webCards.name]: 'class',
    [removed.name]: 'removed',
  });
});
