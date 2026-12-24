import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EMPTY_CATALOG, projectCatalog, type SessionCatalog } from '../../stores/catalog';
import { slashItems, type SlashItem } from './items';
import { paletteRows, rememberChosen, resetChosen, ROW_LIMIT } from './rank';
import { registerSlashWidget, registeredWidgetNames, WIDGET_COMMANDS } from './widgets';

// The engine's catalogue of `pass2/auto-routed` as C3's `session.catalog` answers it: the initialize response's commands
// and agents (seq 4) and the first system/init's skills and terminal-only commands (seq 9).
function autoRouted() {
  const rows = readFileSync(join(__dirname, '../../../../../spikes/protocol-probe/fixtures/pass2/auto-routed.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { seq: number; frame: Record<string, unknown> });
  const init = rows.find((r) => r.seq === 4)!.frame as { response: { response: { commands: unknown[]; agents: unknown[] } } };
  const sys = rows.find((r) => r.seq === 9)!.frame as { skills: unknown[]; terminal_slash_commands: unknown[] };
  return projectCatalog('L1', { commands: init.response.response.commands, agents: init.response.response.agents, skills: sys.skills, terminalSlashCommands: sys.terminal_slash_commands, revision: 2 });
}

// UX wave U4a: the catalogue of `uxwave/u4p1-a-seeded-1` (engine 2.1.322): the initialize response's commands (seq 4)
// and the first system/init's skills and terminal-only commands (seq 17).
function seeded() {
  const rows = readFileSync(join(__dirname, '../../../../../spikes/protocol-probe/fixtures/uxwave/u4p1-a-seeded-1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { seq: number; frame: Record<string, unknown> });
  const init = rows.find((r) => r.seq === 4)!.frame as { response: { response: { commands: unknown[]; agents: unknown[] } } };
  const sys = rows.find((r) => r.seq === 17)!.frame as { skills: unknown[]; terminal_slash_commands: unknown[] };
  return projectCatalog('L3', { commands: init.response.response.commands, agents: init.response.response.agents, skills: sys.skills, terminalSlashCommands: sys.terminal_slash_commands, revision: 2 });
}

const Widget = () => null;
const offs: (() => void)[] = [];
afterEach(() => {
  offs.splice(0).forEach((off) => off());
  resetChosen();
});

const byName = (items: SlashItem[], name: string) => items.find((i) => i.name === name)!;

describe('slash items union the catalogue, the widget catalogue and MAWS actions', () => {
  it('projects the catalogue and drops entries that do not parse', () => {
    const c = autoRouted();
    expect(c.commands).toHaveLength(52);
    expect(c.commands[0]).toEqual({ name: 'deep-research', description: expect.stringContaining('Deep research'), argumentHint: null, builtin: true });
    expect(c.agents).toHaveLength(5);
    expect(c.skills).toHaveLength(18);
    expect(c.terminalOnly).toEqual(['doctor', 'color', 'focus', 'reload-plugins']);
    const odd = projectCatalog('L2', { commands: [{ name: 'ok', description: 'd', argumentHint: '<x>', builtin: false }, { name: 3 }, 'x'], agents: [{}], skills: ['s', 4], terminalSlashCommands: [], revision: 1 });
    expect(odd.commands).toEqual([{ name: 'ok', description: 'd', argumentHint: '<x>', builtin: false }]);
    expect(odd.agents).toEqual([]);
    expect(odd.skills).toEqual(['s']);
  });

  // UX wave U4a (decision 17): no `__` name, no "(removed)" entry MAWS draws no panel for, none of MAWS's window actions
  it('marks origins and applies one dispatch rule: a panel, else headless text, else unavailable; never a hidden name', () => {
    const items = slashItems(autoRouted(), registeredWidgetNames());
    expect(byName(items, 'compact')).toMatchObject({ origin: 'engine', action: { kind: 'text' } });
    expect(byName(items, 'model')).toMatchObject({ origin: 'engine', action: { kind: 'text' } });
    expect(byName(items, 'doctor')).toMatchObject({ origin: 'engine', action: { kind: 'unavailable', hint: 'Terminal only' } }); // W2: the engine runs it only in its terminal
    expect(byName(items, 'permissions')).toMatchObject({ origin: 'widget', action: { kind: 'unavailable', hint: 'Not available here' } }); // W2: no host registered the widget
    // every declared widget name the engine does not hide is an item, whether or not the engine lists it
    for (const w of WIDGET_COMMANDS.filter((w) => w.name !== 'agents')) expect(items.some((i) => i.name === w.name), w.name).toBe(true);
    expect(items.some((i) => i.name.startsWith('__'))).toBe(false); // `__remote-workflow`
    expect(items.some((i) => i.name === 'agents')).toBe(false); // the engine's "(removed) …", and no panel registered
    expect(items.some((i) => i.name === 'split' || i.name === 'new-chat')).toBe(false); // ⌘K's
    expect(new Set(items.map((i) => i.origin))).toEqual(new Set(['engine', 'widget']));
  });

  it('opens a registered widget for its name whatever the origin, as a row of MAWS’s panels', () => {
    for (const name of ['model', 'compact', 'permissions', 'reload-plugins', 'agents'] as const) offs.push(registerSlashWidget(name, { title: name, component: Widget }));
    const items = slashItems(autoRouted(), registeredWidgetNames());
    // E11 §2.2: the engine's terminal-only /reload-plugins is MAWS's action once its widget is registered
    for (const name of ['model', 'compact', 'permissions', 'reload-plugins']) expect(byName(items, name)).toMatchObject({ origin: 'widget', action: { kind: 'widget' } });
    // the engine lists /agents as "(removed) …" and MAWS draws it: listed once, as MAWS's, with the panel's own words
    expect(items.filter((i) => i.name === 'agents')).toEqual([{ name: 'agents', title: '/agents', description: 'Browse and manage agents', argumentHint: null, origin: 'widget', action: { kind: 'widget' } }]);
    expect(items.filter((i) => i.name === 'model')).toHaveLength(1);
    offs.splice(0).forEach((off) => off());
    expect(byName(slashItems(autoRouted(), registeredWidgetNames()), 'model')).toMatchObject({ origin: 'engine', action: { kind: 'text' } });
  });
});

// UX wave U4a (decision 17 h; the owner's answer to "/ order", "MAWS's panels first"): with nothing typed, the panels this
// session has in the order WIDGET_COMMANDS declares them, then the catalogue's entries in its order (built in, then
// skills, plugin commands and custom commands), then what cannot run from here, which is left out until typed; the cut
// at 40 after all of that.
describe('the order with nothing typed', () => {
  const PANELS = WIDGET_COMMANDS.map((w) => w.name);
  const everyPanel = new Set<string>(PANELS);
  const names = (items: SlashItem[]) => items.map((i) => i.name);

  it('puts the engine’s built-in commands first, then skills, plugin commands and custom commands, each in the catalogue’s order', () => {
    const c = projectCatalog('L', {
      commands: [
        { name: 'mine', description: 'a user command', argumentHint: '', builtin: false },
        { name: 'tool:go', description: 'a plugin command', argumentHint: '', builtin: false },
        { name: 'zeta', description: 'built in', argumentHint: '', builtin: true },
        { name: 'skilly', description: 'a skill', argumentHint: '', builtin: false },
        { name: 'alpha', description: 'built in', argumentHint: '', builtin: true },
        { name: 'another', description: 'a user command', argumentHint: '', builtin: false },
        { name: 'model', description: 'the engine’s own', argumentHint: '<model>', builtin: true },
      ],
      agents: [], skills: ['skilly'], terminalSlashCommands: [], revision: 1,
    });
    expect(names(paletteRows('', slashItems(c, new Set(['btw', 'model']))))).toEqual(['model', 'btw', 'zeta', 'alpha', 'skilly', 'tool:go', 'mine', 'another']);
    // a panel's row reads the panel's words, not the engine's
    expect(byName(slashItems(c, new Set(['model'])), 'model')).toMatchObject({ description: 'Choose the model for this session', argumentHint: null, origin: 'widget' });
  });

  it('on a terminal session: the six panels its bridge backs, then the bridge’s catalogue in its order; a declared name with no panel there absent until typed', () => {
    const backed = new Set(['model', 'effort', 'fast', 'compact', 'mcp', 'btw']);
    const unavailable: Record<string, string> = {};
    for (const { name } of WIDGET_COMMANDS) if (!backed.has(name) && name !== 'context') unavailable[name] = 'Not in a terminal session';
    unavailable['ship'] = 'Opens a panel in the terminal';
    const catalog: SessionCatalog = {
      ...EMPTY_CATALOG,
      launchId: 'lane-a:x',
      revision: 1,
      commands: [
        { name: 'review', description: 'Review the change', argumentHint: null, builtin: true },
        { name: 'context', description: 'Show context usage', argumentHint: null, builtin: true }, // a declared name the bridge runs
        { name: 'ship', description: 'Ship it', argumentHint: null, builtin: true },
        { name: 'compact', description: 'Compact', argumentHint: null, builtin: true },
        { name: 'notes', description: 'Take notes', argumentHint: null, builtin: false },
      ],
      unavailable,
    };
    const items = slashItems(catalog, backed);
    expect(names(paletteRows('', items))).toEqual(['model', 'effort', 'fast', 'mcp', 'compact', 'btw', 'review', 'context', 'notes']);
    expect(byName(items, 'context')).toMatchObject({ origin: 'engine', action: { kind: 'text' } });
    const typed = paletteRows('permissions', items);
    expect(typed.map((r) => [r.name, r.action])).toEqual([['permissions', { kind: 'unavailable', hint: 'Not in a terminal session' }]]);
    expect(paletteRows('fork', items)[0]).toMatchObject({ name: 'fork', action: { kind: 'unavailable', hint: 'Not in a terminal session' } });
    expect(paletteRows('ship', items)[0]).toMatchObject({ name: 'ship', action: { kind: 'unavailable', hint: 'Opens a panel in the terminal' } });
  });

  it('never reveals a row that cannot run for a word of its description alone, where a row that can run still matches so', () => {
    const items = slashItems(autoRouted(), new Set());
    // the declared /fork, /rewind and /export (no panel registered) speak of "the conversation"; the engine's /compact too
    const rows = paletteRows('conversation', items).map((r) => r.name);
    expect(rows).toContain('compact');
    for (const name of ['fork', 'rewind', 'export']) expect(rows, name).not.toContain(name);
    // /fork refused on another machine, every other panel drawn: the same word lists /rewind and /export, not /fork
    const far = paletteRows('conversation', slashItems(seeded(), everyPanel, { fork: 'Not on another machine yet: forking a session' })).map((r) => r.name);
    expect(far).toEqual(expect.arrayContaining(['rewind', 'export']));
    expect(far).not.toContain('fork');
    expect(paletteRows('fo', slashItems(seeded(), everyPanel, { fork: 'Not on another machine yet: forking a session' })).map((r) => r.name)).toContain('fork'); // by its name
  });

  it('keeps a name chosen earlier in this run first with nothing typed', () => {
    const items = slashItems(seeded(), everyPanel);
    rememberChosen('clear');
    const rows = paletteRows('', items);
    expect(names(rows.slice(0, 3))).toEqual(['clear', 'model', 'effort']);
    expect(rows).toHaveLength(ROW_LIMIT);
  });
});
