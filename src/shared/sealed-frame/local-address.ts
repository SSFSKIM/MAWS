// Which web addresses are local (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §33;
// J6's first condition, ux-wave's, and the owner's ruling of 2026-12-02, "the public internet only"). One predicate for
// both of its callers: main's request filter, which cancels a sealed frame's request to a local address, and the frame
// component, which opens no frame's link to one. Both are tested against LOCAL_ADDRESS_CASES, so a fetch and an open
// refuse the same set. Neutral: it imports nothing.
//
// The address is judged as written: its host, as the URL parser reads it (which writes an IPv4 address in any of its
// forms as four decimal parts, and an IPv6 one in hex groups), and never a resolution of the name. So a page can reach a
// local https or wss service through a public name that points at this machine, a limit the design states (the
// composite's D9).
//
// Local: loopback (127.0.0.0/8, ::1, `localhost` and any name under it); private (10.0.0.0/8, 172.16.0.0/12,
// 192.168.0.0/16, fc00::/7); link-local (169.254.0.0/16, fe80::/10); the shared space, where the tailnet's addresses lie
// (100.64.0.0/10); and a name under `.local`, `.internal`, `.lan`, `.home.arpa` or `.ts.net`. An IPv4 address written in
// IPv6's mapped form (::ffff:a.b.c.d) is judged as its IPv4. Beyond the condition's list, and for its reason: "this
// network" (0.0.0.0/8) and the unspecified IPv6 address (::), which a system reaches as itself; a name of one label
// (`router`, `nas`), which no public site has and a local resolver answers; and an address with no host, or one that
// does not parse, since what cannot be judged public is not let through.

const LOCAL_NAMES = ['localhost', 'local', 'internal', 'lan', 'home.arpa', 'ts.net'];

// [first address, prefix length] for each local IPv4 range
const LOCAL_V4: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
];

const V4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

// An IPv4 address as a 32-bit number, or null
function v4Of(text: string): number | null {
  const parts = V4.exec(text);
  if (parts === null) return null;
  const bytes = parts.slice(1).map(Number);
  if (bytes.some((byte) => byte > 255)) return null;
  return ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0;
}

function localV4(address: number): boolean {
  return LOCAL_V4.some(([first, bits]) => {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (address & mask) >>> 0 === v4Of(first);
  });
}

// An IPv6 address as its eight 16-bit groups, or null. The URL parser writes every IPv6 host in hex groups, with `::` for
// the longest run of zeros, and never with a dotted IPv4 part (`::ffff:127.0.0.1` reaches here as `::ffff:7f00:1`).
function v6Of(text: string): number[] | null {
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const groups = (part: string): number[] | null => {
    if (part === '') return [];
    const out: number[] = [];
    for (const group of part.split(':')) {
      if (!/^[0-9a-f]{1,4}$/i.test(group)) return null;
      out.push(parseInt(group, 16));
    }
    return out;
  };
  const head = groups(halves[0]!);
  const after = halves.length === 2 ? groups(halves[1]!) : [];
  if (head === null || after === null) return null;
  const written = head.length + after.length;
  if (halves.length === 1 ? written !== 8 : written > 7) return null;
  return [...head, ...Array<number>(8 - written).fill(0), ...after];
}

function localV6(groups: number[]): boolean {
  const first = groups[0]!;
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) return localV4(((groups[6]! << 16) | groups[7]!) >>> 0); // ::ffff:a.b.c.d
  if (groups.slice(0, 7).every((group) => group === 0) && (groups[7] === 0 || groups[7] === 1)) return true; // :: and ::1
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80; // fc00::/7, fe80::/10
}

/** Whether the address's host, as written, is local: loopback, private, link-local, shared or tailnet, or a local name. */
export function isLocalAddress(url: string | URL): boolean {
  let host: string;
  try {
    host = (typeof url === 'string' ? new URL(url) : url).hostname.toLowerCase();
  } catch {
    return true;
  }
  if (host.endsWith('.')) host = host.slice(0, -1); // a name written fully qualified is the same name
  if (host === '') return true;
  if (host.startsWith('[') && host.endsWith(']')) {
    const groups = v6Of(host.slice(1, -1));
    return groups === null || localV6(groups);
  }
  const v4 = v4Of(host);
  if (v4 !== null) return localV4(v4);
  if (!host.includes('.')) return true;
  return LOCAL_NAMES.some((name) => host === name || host.endsWith(`.${name}`));
}

/** The one table both callers' tests read: an address, and whether it is local. */
export const LOCAL_ADDRESS_CASES: readonly (readonly [address: string, local: boolean])[] = [
  // loopback
  ['http://127.0.0.1/', true],
  ['https://127.255.255.255:8443/x', true],
  ['http://128.0.0.0/', false],
  ['http://2130706433/', true], // 127.0.0.1 written as one number, which the parser writes as four parts
  ['http://0x7f.1/', true],
  ['http://[::1]/', true],
  ['http://[::ffff:127.0.0.1]/', true],
  ['http://[::ffff:7f00:1]/', true],
  ['http://localhost/', true],
  ['http://LOCALHOST./', true],
  ['http://a.b.localhost:3000/', true],
  ['http://sealed-frame.localhost:47590/', true],
  ['https://localhost.example.com/', false],
  // this network and the unspecified address
  ['http://0.0.0.0:8000/', true],
  ['http://[::]/', true],
  // private
  ['http://10.0.0.1/', true],
  ['http://10.255.255.255/', true],
  ['http://11.0.0.0/', false],
  ['http://9.255.255.255/', false],
  ['http://172.15.255.255/', false],
  ['http://172.16.0.0/', true],
  ['http://172.31.255.255/', true],
  ['http://172.32.0.0/', false],
  ['http://192.168.0.1/', true],
  ['http://192.168.255.255/', true],
  ['http://192.169.0.0/', false],
  ['http://192.167.255.255/', false],
  ['http://[fc00::1]/', true],
  ['http://[fdff:ffff::1]/', true],
  ['http://[fbff::1]/', false],
  ['http://[fe00::1]/', false],
  ['http://[::ffff:10.1.2.3]/', true],
  ['http://[::ffff:192.168.1.1]/', true],
  // link-local
  ['http://169.254.169.254/latest/meta-data/', true],
  ['http://169.253.255.255/', false],
  ['http://169.255.0.0/', false],
  ['http://[fe80::1]/', true],
  ['http://[febf::1]/', true],
  ['http://[fec0::1]/', false],
  // the shared space, the tailnet's
  ['http://100.63.255.255/', false],
  ['http://100.64.0.0/', true],
  ['http://100.100.100.100/', true],
  ['http://100.127.255.255/', true],
  ['http://100.128.0.0/', false],
  // local names
  ['http://printer.local/', true],
  ['http://db.internal:5432/', true],
  ['http://nas.lan/', true],
  ['http://router.home.arpa/', true],
  ['https://machine.tailnet-name.ts.net/', true],
  ['https://ts.net/', true],
  ['http://router/', true],
  ['https://xlocal.com/', false],
  ['https://example.local.com/', false],
  // public
  ['https://example.com/', false],
  ['https://cdn.jsdelivr.net/npm/x', false],
  ['wss://example.org/socket', false],
  ['ws://10.0.0.2/socket', true],
  ['https://8.8.8.8/', false],
  ['https://1.1.1.1/', false],
  ['https://[2606:4700:4700::1111]/', false],
  ['http://[::ffff:8.8.8.8]/', false],
  // what cannot be judged
  ['not an address', true],
  ['file:///etc/hosts', true],
];
