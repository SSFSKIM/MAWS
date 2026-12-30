// The latency engine's control seam, not a provider: only the callback for the offered redirect can connect the server.
const servers = ['plugin:docs:notes', 'tasks'];
const redirects = new Map();
const authorized = new Set();
const connected = new Set();

export default function answer({ subtype, serverName, redirectUri, callbackUrl }) {
  if (subtype === 'mcp_status') {
    return { mcpServers: servers.map((name) => ({
      name, status: connected.has(name) ? 'connected' : 'needs-auth', scope: 'dynamic', source: 'dynamic',
      transport: 'http', config: { type: 'http', url: 'https://notes.example/server' }, tools: [],
    })) };
  }
  if (!servers.includes(serverName)) return;
  if (subtype === 'mcp_authenticate') {
    redirects.set(serverName, redirectUri);
    return {
      authUrl: 'https://notes.example/auth?redirect_uri=' + encodeURIComponent(redirectUri),
      requiresUserAction: true, callbackExpected: true, redirectScheme: 'custom', state: 'fixture',
    };
  }
  if (subtype === 'mcp_oauth_callback_url' && callbackUrl === redirects.get(serverName) + '?code=fixture&state=fixture') {
    authorized.add(serverName);
    return {};
  }
  if (subtype === 'mcp_reconnect' && authorized.has(serverName)) {
    connected.add(serverName);
    return {};
  }
}
