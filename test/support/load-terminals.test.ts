// test/support/load-terminals.ts and terminal-emitter.mjs (MAWS #1049's reading): the slope per unshown terminal, its
// spread and floor, what counts for nothing, and the lines each writer leaves, by which the scene proves its load.
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { costLines, launchSlope, OPEN_LEVELS, perTerminal, terminalCosts, type Level, type Stretch, type TerminalLaunch } from './load-terminals';

const stretch = (renderer: number | null, invalid: string | null = null): Stretch => ({ invalid, setAside: null, cpu: { renderer: { cpu: renderer, wakeups: 0 } }, longTasks: null });
const level = (open: number, mem: number | null, idle: Stretch, over: Partial<Level> = {}): Level => ({ open, mem: { renderer: mem }, uncollected: [], gpuBeforeMiB: 100 + 20 * open, heapMiB: null, idle, ...over });
// a launch whose renderer holds `each` MiB a terminal over 300, and gives all but 10 MiB back
const launch = (each: number, slow = 3): TerminalLaunch => ({
  levels: OPEN_LEVELS.map((n) => level(n, 300 + each * n, stretch(1), { ...(n >= 5 && { slow: stretch(1 + slow * n) }), ...(n === 10 && { fast: stretch(3) }) })),
  closed: level(0, 310, stretch(1)),
});

describe('the cost of one more unshown terminal', () => {
  test('a slope a launch, their mean and spread, and how many terminals reach the floor', () => {
    const costs = terminalCosts([launch(12), launch(13)]);
    expect(costs.memMiB.renderer).toEqual({ perLaunch: [12, 13], mean: 12.5, spread: 1, clear: true, floorAt: 2.4 });
    expect(costs.memGivenBackMiB.renderer).toEqual({ perLaunch: [11, 12], mean: 11.5, spread: 1, clear: true, floorAt: 2.6 });
    expect(costs.memBeforeMiB.gpu.mean).toBe(20);
    expect(costs.cpuIdle.renderer).toMatchObject({ mean: 0, floorAt: null });
    expect(costs.cpuSlow.renderer).toMatchObject({ mean: 3, floorAt: 0.2 }); // 0, 5 and 10, the idle stretch standing at 0
    expect(costs.cpuFast.renderer.mean).toBe(0.2); // (3 - 1) over ten
  });
  test('a process not read is unavailable, never zero', () => {
    expect(terminalCosts([launch(12)]).memMiB['pty-host']).toEqual({ perLaunch: [null], mean: null, spread: null, clear: null, floorAt: null });
  });
  test('a stretch that does not count leaves its level out of the slope; without the top level there is none', () => {
    const l = launch(12);
    l.levels[2]!.slow = stretch(999, 'other work used 4.0 cores (limit 3.4)');
    expect(terminalCosts([l]).cpuSlow.renderer.mean).toBe(3);
    l.levels[3]!.slow = stretch(31, 'other work used 4.0 cores (limit 3.4)');
    expect(terminalCosts([l]).cpuSlow.renderer.mean).toBeNull();
    expect(launchSlope([{ open: 0, value: 1 }, { open: 10, value: null }])).toBeNull();
  });
  test('clear is a mean past twice the spread; one launch has no spread to say', () => {
    expect(perTerminal([1, 3], 30).clear).toBe(false);
    expect(perTerminal([4, null], 30)).toMatchObject({ mean: 4, spread: null, clear: null, floorAt: 7.5 });
  });
  test('the log carries a line a reading and process', () => {
    const lines = costLines(terminalCosts([launch(12), launch(13)]));
    expect(lines.find((l) => l.startsWith('memMiB') && l.includes('renderer'))).toMatch(/MiB +12\.500 +spread +1\.000 +clear +floor at 2\.4$/);
  });
});

describe('the writer in each shell', () => {
  const emitter = join(__dirname, 'terminal-emitter.mjs');
  // eslint-disable-next-line no-control-regex -- the pens' escapes, taken off to read the text
  const plain = (text: string) => text.replace(/\x1b\[\d+m/g, '').split('\r\n').filter(Boolean);
  test('fill writes its lines numbered from 1, each 54 columns as drawn, then says so', () => {
    const lines = plain(execFileSync(process.execPath, [emitter, 'fill', '300'], { encoding: 'utf8' }));
    expect(lines).toHaveLength(301);
    expect(lines[299]).toBe('12:00:00 info #0000300 GET /assets/app.js 200 in 12 ms');
    expect(lines[299]).toHaveLength(54); // load-terminals.ts LINE_COLS
    expect(lines[300]).toBe('fill done 300');
  });
  test('stream numbers on from where it is told, and closes with its last number on a Ctrl-C', async () => {
    const child = spawn(process.execPath, [emitter, 'stream', '20', '12001'], { stdio: ['ignore', 'pipe', 'inherit'] });
    let text = '';
    for await (const chunk of child.stdout) {
      text += String(chunk);
      if (text.includes('#0012003')) child.kill('SIGINT');
    }
    if (child.exitCode === null) await once(child, 'exit');
    const lines = plain(text);
    const last = Number(/#(\d{7})/.exec(lines.at(-2)!)![1]);
    expect(lines[0]).toContain('#0012001');
    expect(last).toBeGreaterThanOrEqual(12_003);
    expect(lines.at(-1)).toBe(`stream done ${last}`);
  });
});
