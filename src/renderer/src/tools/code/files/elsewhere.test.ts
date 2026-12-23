// UX wave U6f (docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md, §E; decision 18): what the
// person opened on a machine this run, and which paths that lends. Invented names and paths.
import { beforeEach, describe, expect, it } from 'vitest';
import { OTHER_MACHINE } from '../../../../../../test/support/machine';
import { forgetOpenedThere, openedThere } from './elsewhere';

const THIRD = 'ThirdMachineRef0000000' as typeof OTHER_MACHINE;

beforeEach(() => forgetOpenedThere());

describe('openedThere', () => {
  it('holds what the person opened on a machine, and every path under it, for that machine alone', () => {
    const there = openedThere(OTHER_MACHINE);
    expect(there.has('/home/someone/Documents/notes.txt')).toBe(false);
    there.add('/home/someone/Documents');
    expect(openedThere(OTHER_MACHINE).has('/home/someone/Documents')).toBe(true);
    expect(openedThere(OTHER_MACHINE).has('/home/someone/Documents/a/notes.txt')).toBe(true);
    expect(openedThere(OTHER_MACHINE).has('/home/someone/Documents-old/notes.txt')).toBe(false); // a sibling sharing a prefix
    expect(openedThere(OTHER_MACHINE).has('/home/someone')).toBe(false);
    expect(openedThere(THIRD).has('/home/someone/Documents/notes.txt')).toBe(false);
    openedThere(THIRD).add('/srv/single.txt');
    expect(openedThere(THIRD).has('/srv/single.txt')).toBe(true);
    expect(openedThere(THIRD).has('/srv/single.txt.bak')).toBe(false);
  });

  // Fix wave (review finding 1): containment is proven on a normalized path, so a parent segment cannot leave the folder
  it('lends nothing to a path with a "." or ".." segment, beside a descendant written plainly', () => {
    openedThere(OTHER_MACHINE).add('/home/someone/Documents');
    expect(openedThere(OTHER_MACHINE).has('/home/someone/Documents/minutes/rota.ods')).toBe(true); // the control
    expect(openedThere(OTHER_MACHINE).has('/home/someone/Documents/../Downloads')).toBe(false);
    expect(openedThere(OTHER_MACHINE).has('/home/someone/Documents/../Downloads/notes.txt')).toBe(false);
    expect(openedThere(OTHER_MACHINE).has('/home/someone/Documents/./rota.ods')).toBe(false);
    expect(openedThere(OTHER_MACHINE).has('/home/someone/Documents/minutes/..')).toBe(false);
  });
});
