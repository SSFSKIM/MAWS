// P4-R8 (2026-10-21): the app's HTTP servers, bounded at the settings boundary and mapped to the engine's launch flag.
import { describe, expect, it } from 'vitest';
import { MAWS_SERVER_NAME } from '../maws/tools';
import { AppMcpServerSchema, AppMcpServersSchema, RESERVED_SERVER_NAME } from './app-mcp-servers';

const notion = { name: 'notion', type: 'http' as const, url: 'https://mcp.notion.com/mcp' };
const loopback = { name: 'local_tools-1', type: 'http' as const, url: 'http://127.0.0.1:8765/mcp' };

describe('the app MCP servers', () => {
  it('accepts the owner’s Notion entry and a loopback HTTP server unchanged', () => {
    expect(AppMcpServerSchema.parse(notion)).toEqual(notion);
    expect(AppMcpServerSchema.parse(loopback)).toEqual(loopback);
    expect(AppMcpServersSchema.parse([notion, loopback])).toEqual([notion, loopback]);
    expect(RESERVED_SERVER_NAME).toBe(MAWS_SERVER_NAME);
  });

  it.each(['maws', 'two words', 'with.dot', '', 'x'.repeat(65)])('refuses the name %j', (name) => {
    expect(AppMcpServerSchema.safeParse({ ...notion, name }).success).toBe(false);
  });

  // a member of every object, and a name of the engine's own list
  it.each(['constructor', 'claude_ai'])('refuses %j as reserved by Claude Code', (name) => {
    const parsed = AppMcpServerSchema.safeParse({ ...notion, name });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(parsed.error.issues[0]?.message).toBe('reserved by Claude Code');
  });

  it.each(['file:///tmp/mcp', 'ftp://example.test/mcp', ' https://mcp.notion.com/mcp', 'https://mcp.notion.com/mcp ', 'not a URL'])('refuses the URL %j rather than trimming it', (url) => {
    expect(AppMcpServerSchema.safeParse({ ...notion, url }).success).toBe(false);
  });

  it('refuses duplicate names even when their URLs differ', () => {
    expect(AppMcpServersSchema.safeParse([notion, { ...loopback, name: notion.name }]).success).toBe(false);
  });
});
