// The guards for a line of sminos's channel door and for its verdict (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md,
// F9, F10 and M3; contract V4): written by hand to the subset of the pinned set's schemas (`channel-act/set/`, whose
// provenance is `channel-act/PROVENANCE.md`), which `acts.test.ts` holds them to. The `channel` kind reads a press's one
// line and the door's printed verdict through these and nothing else; FV4's page writes its lines to the same table.
//
// What the schema does not say and a parsed line cannot show: `v` written `1.0`. A press arrives parsed, so the line
// written to the door is the press's line serialised again, whose `v` reads `1`.

export const CHANNEL_ACTS = ['add', 'remove', 'pin', 'unpin', 'retire', 'create'] as const;
export type ChannelAct = (typeof CHANNEL_ACTS)[number];

/** The acts on a thread, whose line names the thread's session (F9). */
export const THREAD_ACTS: ReadonlySet<ChannelAct> = new Set<ChannelAct>(['add', 'remove', 'retire', 'create']);
/**
 * The door's set an act on a thread needs: set 2's lines, whose requests set 3 writes in the form a sminos before set 3
 * skips, so no carrier places a session the thread went on in (the pinned set's README). A door below it takes a pin
 * and an unpin alone.
 */
export const THREAD_ACT_FLOOR = 3;

/** Each act's fields, exactly, in the set's order. */
export const ACT_FIELDS: Record<ChannelAct, readonly string[]> = {
  add: ['v', 'key', 'act', 'channel', 'thread', 'session'],
  remove: ['v', 'key', 'act', 'channel', 'thread', 'session'],
  pin: ['v', 'key', 'act', 'channel', 'machine'],
  unpin: ['v', 'key', 'act', 'channel', 'machine'],
  retire: ['v', 'key', 'act', 'thread', 'session'],
  create: ['v', 'key', 'act', 'name', 'thread', 'session'],
};

/** The schemas' patterns, by their `$defs` names. */
export const PATTERNS = {
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  channel: /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  machine: /^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/,
  request: /^[0-9a-f]{32}$/,
} as const;

type Head = { v: 1; key: string };
export type ActLine =
  | (Head & { act: 'add' | 'remove'; channel: string; thread: string; session: string })
  | (Head & { act: 'pin' | 'unpin'; channel: string; machine: string })
  | (Head & { act: 'retire'; thread: string; session: string })
  | (Head & { act: 'create'; name: string; thread: string; session: string });
export type ThreadActLine = Extract<ActLine, { thread: string }>;

export type ActVerdict = Head & {
  act: ChannelAct;
  verdict: 'applied' | 'pending' | 'refused';
  channel?: string;
  request?: string;
  reason?: 'key-reused';
  words: string;
};

const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
/** Exactly these own keys, no more and no fewer. */
const exactly = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
};
const matches = (value: unknown, pattern: RegExp): value is string => typeof value === 'string' && pattern.test(value);
const isAct = (value: unknown): value is ChannelAct => typeof value === 'string' && (CHANNEL_ACTS as readonly string[]).includes(value);
/** 1 to 64 characters, counted as the schema counts them, with no lone surrogate. */
const isName = (value: unknown): value is string => {
  if (typeof value !== 'string' || LONE_SURROGATE.test(value)) return false;
  const length = [...value].length;
  return length >= 1 && length <= 64;
};

const FIELD: Record<string, (value: unknown) => boolean> = {
  v: (value) => value === 1,
  key: (value) => matches(value, PATTERNS.uuid),
  act: isAct,
  channel: (value) => matches(value, PATTERNS.channel),
  thread: (value) => matches(value, PATTERNS.uuid),
  session: (value) => matches(value, PATTERNS.uuid),
  machine: (value) => matches(value, PATTERNS.machine),
  name: isName,
};

/** One line of the door, in its exact shape. */
export function isActLine(value: unknown): value is ActLine {
  if (!record(value) || !isAct(value.act)) return false;
  const fields = ACT_FIELDS[value.act];
  return exactly(value, fields) && fields.every((field) => FIELD[field]!(value[field]));
}

/** Whether a line is an act on a thread (it names the thread's session). */
export const onThread = (line: ActLine): line is ThreadActLine => THREAD_ACTS.has(line.act);

/** One verdict the door prints, in one of the set's shapes. */
export function isActVerdict(value: unknown): value is ActVerdict {
  if (!record(value) || value.v !== 1 || !matches(value.key, PATTERNS.uuid) || !isAct(value.act) || typeof value.words !== 'string') return false;
  const { act } = value;
  const keys = (...more: string[]) => exactly(value, ['v', 'key', 'act', 'verdict', ...more, 'words']);
  const channel = () => matches(value.channel, PATTERNS.channel);
  const request = () => matches(value.request, PATTERNS.request);
  const writesRequest = act === 'add' || act === 'remove' || act === 'create';
  switch (value.verdict) {
    case 'applied':
      if (writesRequest) return keys('channel', 'request') && channel() && request();
      if (act === 'pin' || act === 'unpin') return keys('channel') && channel();
      return keys();
    case 'pending':
      return writesRequest && keys('channel', 'request') && channel() && request();
    case 'refused':
      return keys() || (keys('reason') && value.reason === 'key-reused');
    default:
      return false;
  }
}
