// The live rigs' teardown of what an engine leaves (question sheet C6.3 M7; the parent's C5 found a shell and a
// file-wait loop under each engine outliving a kill of the engine's pid): which processes a kill must reach, read from
// one table of the machine's processes. Pure: the table is the test's.
import { describe, expect, it } from 'vitest';
import { parseProcessTable, treeOf, type ProcessRow } from './process-tree';

const row = (pid: number, ppid: number, pgid: number, command = `proc ${pid}`): ProcessRow => ({ pid, ppid, pgid, command });
const SELF = { pid: 500, pgid: 500 };

describe('the processes a teardown ends', () => {
  it('takes an engine, its children and their children, by parent', () => {
    const table = [row(1, 0, 1), row(10, 1, 10), row(11, 10, 10), row(12, 11, 12), row(13, 12, 12), row(20, 1, 20)];
    expect(treeOf(table, [10], SELF)).toEqual([10, 11, 12, 13]);
  });

  it('takes a member of a group the tree leads though its parent has died (re-parented to launchd), and leaves other groups', () => {
    // the engine 10; its shell 11 leads group 11; the shell's file-wait 12 was orphaned to pid 1 but stays in group 11
    const table = [row(1, 0, 1), row(10, 1, 10), row(11, 10, 11), row(12, 1, 11), row(30, 1, 30), row(31, 30, 30)];
    expect(treeOf(table, [10], SELF)).toEqual([10, 11, 12]);
  });

  it('never widens to the runner’s own group, nor to launchd’s, nor takes the runner itself', () => {
    // the daemon 40 was spawned by the runner and shares its group; its engine host 41 leads a group of its own
    const table = [row(1, 0, 1), row(500, 1, 500), row(501, 500, 500, 'pnpm'), row(40, 500, 500), row(41, 40, 41), row(42, 1, 1), row(43, 41, 41)];
    expect(treeOf(table, [40, 500], SELF)).toEqual([40, 41, 43]);
  });

  it('answers each pid once whatever reaches it twice, and nothing for a root that is gone', () => {
    const table = [row(1, 0, 1), row(10, 1, 10), row(11, 10, 10)];
    expect(treeOf(table, [10, 11, 99], SELF)).toEqual([10, 11]);
  });

  it('reads `ps -axo pid=,ppid=,pgid=,command=`, a command with spaces whole', () => {
    expect(parseProcessTable('    1     0     1 /sbin/launchd\n  812   810   812 /bin/bash -c while [ ! -f /tmp/x ]; do sleep 1; done\n\n')).toEqual([
      row(1, 0, 1, '/sbin/launchd'),
      row(812, 810, 812, '/bin/bash -c while [ ! -f /tmp/x ]; do sleep 1; done'),
    ]);
  });
});
