// Two setups of Claude Code beside each other, as RW10 G11's drawings have them: this Mac's and studio's. Each is a machine's
// statement under one key.
import { connectorRow } from '../../src/shared/customized/connector';
import type { Customized, Look } from '../../src/shared/customized/contract';
import { marksUnder } from '../../src/shared/customized/marks';

const mark = marksUnder('d'.repeat(64));
type Plugin = Look['plugins']['rows'][number];
const plugin = (id: string, version: string, over: Partial<Plugin> = {}): Plugin => ({ id, version, on: true, faulty: false, runs: [], set: [], ...over });
const market = (name: string, from: string): Look['marketplaces']['rows'][number] => ({ name, from, local: false, mark: mark(['marketplace', name], from) });
const file = (path: string, says: string, at: number, over: object = {}) => ({ path, size: says.length, at, mark: mark(['file', path], says), ...over });
const setting = (key: string, value: string | number | boolean) => ({ key, value, mark: mark(['setting', key], value) });
const rule = (key: string, entry: string) => ({ key, entry, mark: mark(['entry', key], entry) });

/** `now`: when it is drawn, which the files' times are before. */
export function twoSetups(now: number): { here: Customized; there: Customized } {
  const day = 86_400_000;
  const alike = ['frontend-design', 'hookify', 'commit-commands', 'pr-review', 'docs-lookup'].map((name, at) => plugin(`${name}@claude-plugins-official`, `1.${at}.3`));
  const skill = (id: string) => ({ id, about: `About ${id}`, files: [file('SKILL.md', id, now - 40 * day)] });
  const settings = [setting('model', 'opus'), setting('theme', 'dark'), setting('language', 'English'), setting('alwaysThinkingEnabled', true), setting('cleanupPeriodDays', 90)];
  const own = (key: string, value: string | number | boolean, compared = true) => ({ key, value, mark: mark(['maws', key], value), compared });
  const maws = (archive: number, memory: number): Customized['maws'] => ({ read: true, connectors: [], rows: [own('agentModel', ''), own('autoFallback', 'acceptEdits'), own('archiveDays', archive), own('toHuman', true), own('memoryLimit', memory, false)] });
  const here: Customized = {
    maws: maws(14, 24_576),
    look: {
      folder: '/Users/j/.claude', has: {},
      plugins: { read: true, rows: [plugin('map-review@cartographers', '0.4.0', { runs: ['hooks', 'servers'] }), plugin('code-review@claude-plugins-official', '1.4.0'), plugin('sketch-kit@tide-tools', '2.1.0'), plugin('git-helpers@tide-tools', '0.9.1'), ...alike] },
      marketplaces: { read: true, rows: [market('cartographers', 'cartographers/maps'), market('claude-plugins-official', 'anthropics/claude-plugins-official'), market('tide-tools', 'tide-tools/plugins')] },
      skills: { read: true, rows: [
        { id: 'label-placement', files: [file('.env', 'k', now - day, { key: true }), file('SKILL.md', 'l', now - day), file('place.py', 'p', now - day, { program: true })] },
        { id: 'survey-import', files: [file('SKILL.md', 'old', now - 9 * day), file('scripts/convert.py', 'new', now - 5 * 3_600_000), file('notes.md', 'n', now - 40 * day), file('fields.json', 'f', now - 40 * day)] },
        skill('tide-tables'), skill('release-notes'), skill('chart-legend'),
      ] },
      instructions: { read: true, rows: [{ id: 'CLAUDE.md', is: 'memory', file: file('CLAUDE.md', 'here', now - 6 * day) }, { id: 'agents/reviewer.md', is: 'agent', file: file('agents/reviewer.md', 'r', now - day) }, { id: 'rules/units.md', is: 'rule', file: file('rules/units.md', 'u', now - 90 * day) }] },
      connectors: { read: true, rows: [
        connectorRow('connector', 'linear', { type: 'http', url: 'https://mcp.linear.app/mcp', headers: { 'X-Team': 'maps' } }, mark), connectorRow('connector', 'tiles', { command: 'uvx', args: ['tiles'] }, mark), connectorRow('connector', 'notes', { type: 'http', url: 'https://notes.example/mcp', headers: { 'X-Space': 'a' } }, mark),
      ] },
      settings: { read: true, values: [...settings, setting('permissions.defaultMode', 'auto')], entries: [rule('permissions.allow', 'Bash(git push *)'), rule('permissions.allow', 'Bash(pnpm *)'), rule('permissions.allow', 'Bash(gh pr *)'), rule('permissions.allow', 'WebSearch'), rule('permissions.deny', 'Read(.env)')], runs: [{ key: 'hooks', on: 'Stop', program: 'notify.sh', byPath: true, found: true, script: 'hooks/notify.sh', file: file('hooks/notify.sh', 'n', now - day), mark: mark(['run'], 'n') }], variables: [{ key: 'TILES_REGION', mark: mark(['variable'], 'eu') }] },
    },
  };
  const there: Customized = {
    maws: maws(7, 8_192),
    look: {
      folder: '/Users/dev/.claude', has: { uvx: false },
      plugins: { read: true, rows: [plugin('code-review@claude-plugins-official', '1.2.0'), plugin('sketch-kit@tide-tools', '2.1.0', { on: false }), plugin('git-helpers@tide-tools', '0.9.1'), plugin('sheet-export@tide-tools', '1.0.0'), ...alike] },
      marketplaces: { read: true, rows: here.look.marketplaces.rows.slice(1) },
      skills: { read: true, rows: [{ id: 'survey-import', files: [file('SKILL.md', 'newer', now - 2 * day), file('scripts/convert.py', 'older', now - 9 * day), file('notes.md', 'n', now), file('fields.json', 'f', now)] }, ...here.look.skills.rows.slice(2)] },
      instructions: { read: true, rows: [{ id: 'CLAUDE.md', is: 'memory', file: file('CLAUDE.md', 'there', now - 2 * day) }, here.look.instructions.rows[2]!] },
      connectors: { read: true, rows: [connectorRow('connector', 'notes', { type: 'http', url: 'https://notes.example/mcp', headers: { 'X-Space': 'b' } }, mark)] },
      settings: { ...here.look.settings, values: [...settings, setting('permissions.defaultMode', 'plan')], entries: [...here.look.settings.entries.slice(3), rule('permissions.allow', 'Bash(rsync *)')] },
    },
  };
  return { here, there };
}
