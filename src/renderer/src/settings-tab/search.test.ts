// U11a M10 (l8-settings-06, A7; the execution document's Interfaces §G, "Search"): the search over the row table, the
// state each drawn row shows now, the keyboard's bindings and the Org page's group headings. A result
// never names text the page will not show in its present state, and is the row's name with its section under it. The word
// cut (G13 to G15, G9): a row's note is on the page (it opens when the landing gives the row the keyboard), so its words
// find the row; a whole section's result is its name alone.
import { describe, expect, it } from 'vitest';
import { SETTINGS_ROWS } from './rows';
import { searchSettings, type SettingsResult } from './search';

// The page as it opens with the defaults: every row no other reveals, in its first state, and the memory budget on, so
// its two rows are drawn too.
const DEFAULT_PAGE: Readonly<Record<string, string>> = {
  ...Object.fromEntries(SETTINGS_ROWS.filter((row) => row.revealedBy === undefined).map((row) => [row.id, Object.keys(row.states)[0]!])),
  'supervisor.memoryBudget': 'on',
  'supervisor.limit': 'sized',
  'supervisor.stateful': 'default',
};
const page = (states: Readonly<Record<string, string>> = {}, without: readonly string[] = []): ReadonlyMap<string, string> =>
  new Map(Object.entries({ ...DEFAULT_PAGE, ...states }).filter(([id]) => !without.includes(id)));
const BINDINGS = [
  { id: 'session.new', title: 'New chat' },
  { id: 'tab.close', title: 'Close tab' },
];
const ORG_GROUPS = ['You', 'People', 'Machines', 'Org'];

const search = (query: string, shown = page(), orgGroups = ORG_GROUPS): SettingsResult[] => searchSettings(query, { rows: SETTINGS_ROWS, shown, bindings: BINDINGS, orgGroups });
const ids = (query: string, shown = page()) => search(query, shown).map((r) => r.id);

describe('Search settings', () => {
  it('requires every word of the query and ignores case', () => {
    expect(ids('MEMORY Budget')).toEqual(['supervisor.memoryBudget']); // its label until the word cut, now a keyword
    expect(ids('memory zebra')).toEqual([]);
    expect(ids('mcp stateful')).toEqual(['supervisor.idleExit', 'supervisor.stateful']); // perf-under-load M14: the idle row's note names them (DL-21)
    expect(search('')).toEqual([]);
    expect(search('   ')).toEqual([]);
  });

  it('lists a section by its name and an Org group by its heading, but never the Org page’s own group headed Org', () => {
    expect(search('people')).toEqual([{ id: 'org:People', name: 'People', under: 'Org', target: 'org:People' }]);
    expect(search('org').filter((r) => r.name === 'Org')).toEqual([{ id: 'section:org', name: 'Org', under: null, target: 'section:org' }]);
    expect(search('Supervisor')[0]).toEqual({ id: 'section:supervisor', name: 'Supervisor', under: null, target: 'section:supervisor' });
    // a group the page does not draw (a Mac not in an org) is no result
    expect(search('people', page(), ['Org'])).toEqual([]);
  });

  it('finds a key binding by its action’s title alone, under Keyboard, while the bindings are drawn', () => {
    expect(search('new chat')).toContainEqual({ id: 'binding:session.new', name: 'New chat', under: 'Keyboard', target: 'binding:session.new' });
    expect(ids('close tab')).toContain('binding:tab.close');
    expect(ids('keyboard close')).not.toContain('binding:tab.close'); // not by its section's name
    expect(search('new chat', page({}, ['keyboard.bindings'])).map((r) => r.id)).not.toContain('binding:session.new');
  });

  it('finds a word in the note a row shows now, and a word at rest beside it; never a word only in another state’s note', () => {
    // the installed binary's note names the shell's PATH; a chosen binary's does not
    expect(search('PATH').filter((r) => r.id === 'engine.binary')).toEqual([{ id: 'engine.binary', name: 'Binary', under: 'Engine', target: 'engine.binary' }]);
    expect(ids('PATH', page({ 'engine.binary': 'chosen' }))).not.toContain('engine.binary');
    expect(ids('released')).toContain('supervisor.limit');
    expect(ids('restored sidebar')).toEqual(['sessions.archive']); // the plain note, once the line
    expect(ids('every hook stateful')).toEqual([]);
    expect(ids('hook launch')).toEqual(['sessions.hooks']); // the line at rest and the note together
    expect(ids('CLAUDE_CODE_SUBAGENT_MODEL')).toEqual(['sessions.subagent']);
  });

  it('finds a row that is not drawn as the row that reveals it, by its label and keywords only', () => {
    const off = page({ 'supervisor.memoryBudget': 'off', 'supervisor.idleExit': 'never' }, ['supervisor.limit', 'supervisor.stateful']); // perf-under-load M14: the stateful row hides only with the idle release off too
    expect(search('stateful', off)).toEqual([{ id: 'supervisor.memoryBudget', name: 'Release idle sessions over a memory limit', under: 'Supervisor', target: 'supervisor.memoryBudget', via: 'supervisor.stateful' }]);
    expect(ids('memory limit', off)).toEqual(['supervisor.memoryBudget']);
    expect(ids('released', off)).toEqual([]); // the hidden Limit's own note is not on the page
    expect(ids('helper')).toEqual(['voice.language']); // the Helper row, drawn on trouble, as the row whose probe reveals it
    expect(search('machine daemon')).toEqual([{ id: 'supervisor.status', name: 'Status', under: 'Supervisor', target: 'supervisor.status', via: 'supervisor.daemon' }]); // the landing looks for what shows the daemon's words
    expect(search('status')[0]).not.toHaveProperty('via'); // found by its own words
    expect(ids('RAM', off)).toEqual(['supervisor.memoryBudget']); // one result, though both carry the word
  });

  it('finds a repeating row once by its declared label, landing on its first item, or on the row that reveals it when it has none', () => {
    const populated = page({ 'browser.importedProfile': 'default', 'browser.extension': 'default' });
    expect(search('extensions', populated).filter((r) => r.id === 'browser.extension')).toEqual([{ id: 'browser.extension', name: 'Extensions', under: 'Browser', target: 'browser.extension' }]);
    const imported = (shown: ReadonlyMap<string, string>) => search('imported chrome profile', shown).filter((r) => r.id === 'browser.importedProfile');
    expect(imported(populated)).toEqual([{ id: 'browser.importedProfile', name: 'Imported Chrome profile', under: 'Browser', target: 'browser.importedProfile' }]);
    expect(search('extensions').filter((r) => r.id === 'browser.extension')).toEqual([{ id: 'browser.extension', name: 'Extensions', under: 'Browser', target: 'browser.chromeProfile' }]);
    expect(imported(page())).toEqual([{ id: 'browser.importedProfile', name: 'Imported Chrome profile', under: 'Browser', target: 'browser.chromeProfile' }]);
  });
});
