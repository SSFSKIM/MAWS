// The custom connector's sheet (docs/doperpowers/plans/2026-11-14-ux-wave-U11g-custom-connector.md, "The form's fields",
// "Secrets", "A name the engine empties", §D, §E; the architect's two rulings for M2): drawn by ConnectorSheet for a
// request whose input holds an entry; each type's fields; Add confirms { name, scope, entry } with the page's folder and waits
// for the required fields; and with Details open nothing outside the value fields holds a value, the command reading `•••`
// in its place. The refusals are the form's (custom-form.test.ts).
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestFor, type PluginsRequest } from '../../widgets/plugins/present';
import { ConnectorSheet } from './ConnectorSheet';
import type { ConnectorSheetEnv } from './sheet-parts';

afterEach(cleanup);

const OPENED = requestFor('mcp-add', { name: '', scope: 'user', entry: { type: 'http', url: '', headers: [] } }, null);
const env = (over: Partial<ConnectorSheetEnv> = {}): ConnectorSheetEnv => ({ cwd: '/work/files-lab', runCwd: '/work/files-lab', place: 'files-lab', engine: { state: 'ready', env: { binary: '/engine/claude', configHome: '/cfg', globalConfig: '/cfg/.claude.json' } }, configured: { state: 'read', servers: [] }, retryServers: () => {}, ...over });
const open = (e = env(), request: PluginsRequest = OPENED) => {
  const onConfirm = vi.fn();
  render(<ConnectorSheet request={request} env={e} onConfirm={onConfirm} onClose={() => {}} />);
  return { sheet: screen.getByRole('dialog', { name: 'Add custom connector' }), onConfirm };
};
const add = (sheet: HTMLElement) => within(sheet).getByRole('button', { name: 'Add' }) as HTMLButtonElement;
const field = (sheet: HTMLElement, selector: string) => sheet.querySelector(selector) as HTMLInputElement;
const type = (input: HTMLInputElement, value: string) => fireEvent.change(input, { target: { value } });
const name = (sheet: HTMLElement, value: string) => type(field(sheet, '[data-connector-name]'), value);
const choose = (sheet: HTMLElement, label: string) => fireEvent.click(within(sheet).getByRole('radio', { name: label }));
const problems = (sheet: HTMLElement) => [...sheet.querySelectorAll('[data-connector-problem]')].map((p) => p.textContent);
const rowsOf = (sheet: HTMLElement) => [...sheet.querySelectorAll<HTMLElement>('[data-connector-row]')];
function addRow(sheet: HTMLElement, button: 'Add header' | 'Add variable', rowName: string, value: string) {
  fireEvent.click(within(sheet).getByRole('button', { name: button }));
  const row = rowsOf(sheet).at(-1)!;
  type(row.querySelector('[data-connector-row-name]')!, rowName);
  type(row.querySelector('[data-connector-value]')!, value);
  return row;
}
const openDetails = (sheet: HTMLElement) => {
  const button = within(sheet).getByRole('button', { name: 'Details' });
  if (button.getAttribute('aria-expanded') === 'false') fireEvent.click(button);
};

describe('the custom connector sheet', () => {
  it('a remote connector: Add confirms { name, scope, entry } with the page’s folder, the header sent, nothing of the local type', () => {
    const { sheet, onConfirm } = open();
    name(sheet, 'files-probe');
    choose(sheet, 'Local command');
    type(field(sheet, '[data-connector-command-field]'), '/opt/probe/bin/files-probe');
    addRow(sheet, 'Add variable', 'MODE', 'value-two');
    choose(sheet, 'Remote (SSE)');
    type(field(sheet, '[data-connector-url-field]'), 'https://files.example.test/sse');
    addRow(sheet, 'Add header', 'X-Probe-Key', 'value-one');
    choose(sheet, 'files-lab, shared in its .mcp.json');
    fireEvent.click(add(sheet));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    const [confirmed, binary] = onConfirm.mock.calls[0] as [PluginsRequest, string];
    expect(binary).toBe('/engine/claude');
    expect(confirmed.action).toBe('mcp-add');
    expect(confirmed.input).toEqual({ name: 'files-probe', scope: 'project', entry: { type: 'sse', url: 'https://files.example.test/sse', headers: [{ name: 'X-Probe-Key', value: 'value-one' }] } });
    expect(confirmed.folder).toBe('/work/files-lab');
  });

  it('a local command: the command, the arguments as split and the variables; what was typed for the other type kept, not sent', () => {
    const { sheet, onConfirm } = open();
    name(sheet, 'files-probe');
    type(field(sheet, '[data-connector-url-field]'), 'https://files.example.test/mcp');
    choose(sheet, 'Local command');
    expect(within(sheet).queryByRole('textbox', { name: 'URL' })).toBeNull();
    expect(within(sheet).getByRole('group', { name: 'Environment' })).toBeTruthy();
    type(field(sheet, '[data-connector-command-field]'), ' /opt/probe/bin/files-probe ');
    type(field(sheet, '[data-connector-args-field]'), '--root "/tmp/my files" -v');
    addRow(sheet, 'Add variable', 'MODE', 'value-one');
    choose(sheet, 'files-lab only');
    choose(sheet, 'Remote (HTTP)');
    expect(field(sheet, '[data-connector-url-field]').value).toBe('https://files.example.test/mcp');
    choose(sheet, 'Local command');
    expect(field(sheet, '[data-connector-command-field]').value).toBe(' /opt/probe/bin/files-probe ');
    fireEvent.click(add(sheet));
    expect((onConfirm.mock.calls[0][0] as PluginsRequest).input).toEqual({ name: 'files-probe', scope: 'local', entry: { type: 'stdio', command: '/opt/probe/bin/files-probe', args: ['--root', '/tmp/my files', '-v'], env: [{ name: 'MODE', value: 'value-one' }] } });
  });

  it('R11: Add stays unavailable while a required field is empty, untouched or emptied; its sentence shows only once it was typed in', () => {
    const { sheet } = open();
    type(field(sheet, '[data-connector-url-field]'), 'https://files.example.test/mcp');
    expect(add(sheet).disabled).toBe(true); // the name untouched and empty
    expect(problems(sheet)).toEqual([]);
    name(sheet, 'files-probe');
    expect(add(sheet).disabled).toBe(false);
    name(sheet, '');
    expect(add(sheet).disabled).toBe(true);
    expect(problems(sheet)).toEqual(['Enter a name.']);
  });

  describe('Details: the command with ••• in each value slot, and the file it changes', () => {
    const VALUES = ['value-one', 'value-two'];
    const holds = (text: string) => VALUES.some((value) => text.includes(value));
    // every text and attribute of the sheet but the value fields' own
    const outsideValueFields = (sheet: HTMLElement) => {
      const found: string[] = [];
      for (const element of [sheet, ...sheet.querySelectorAll('*')]) {
        if (element.matches('[data-connector-value]')) continue;
        for (const attribute of element.attributes) if (holds(attribute.value)) found.push(`${element.tagName} ${attribute.name}`);
        for (const node of element.childNodes) if (node.nodeType === Node.TEXT_NODE && holds(node.textContent ?? '')) found.push(`${element.tagName} text`);
      }
      return found;
    };

    it('a remote entry: no text and no attribute outside the value fields holds a value; ••• in its place; the file', () => {
      const { sheet } = open();
      name(sheet, 'files-probe');
      type(field(sheet, '[data-connector-url-field]'), 'https://files.example.test/mcp');
      addRow(sheet, 'Add header', 'X-Probe-Key', 'value-one');
      addRow(sheet, 'Add header', 'X-Probe-Mode', 'value-two');
      choose(sheet, 'files-lab, shared in its .mcp.json');
      openDetails(sheet);
      expect(outsideValueFields(sheet)).toEqual([]);
      expect([...sheet.querySelectorAll<HTMLInputElement>('[data-connector-value]')].map((input) => input.value)).toEqual(['value-one', 'value-two']);
      const argv = JSON.parse(sheet.querySelector('[data-plugins-argv]')!.getAttribute('data-plugins-argv')!) as string[];
      expect(argv).toEqual(['mcp', 'add-json', 'files-probe', '{"type":"http","url":"https://files.example.test/mcp","headers":{"X-Probe-Key":"•••","X-Probe-Mode":"•••"}}', '--scope', 'project']);
      expect(sheet.querySelector('[data-plugins-argv]')!.textContent).toBe(`claude mcp add-json files-probe '{"type":"http","url":"https://files.example.test/mcp","headers":{"X-Probe-Key":"•••","X-Probe-Mode":"•••"}}' --scope project`);
      expect(sheet.querySelector('[data-connector-writes]')!.textContent).toBe('/work/files-lab/.mcp.json');
    });
  });
});
