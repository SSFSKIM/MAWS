// The links (board ticket 934, Add machine over SSH: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M5,
// A32 and §10, Interfaces 7; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at
// 5fc131cb7).
//
// `<userData>/ssh-machines.json`, this Mac's memory that an SSH host is an enrolled machine: per machine ref, the alias or
// the typed target, its platform and processor, and the mawsd last seen there with how it compared and which app build
// it was compared with (`against`). It holds no secret and is not shared with the org; mode 0600, written whole through
// a rename. A file that does not read is logged and read as empty, as `known-machines.json` is. One link per host: a
// host recorded for another ref takes its link over, since the address now leads to that machine. An entry whose ref
// the held head no longer lists is dropped at the next read; with no head held (signed out) nothing is dropped, since
// that says nothing of the org.
//
// `updateOffered` is §10's rule for Update mawsd, computed here in main so the window holds none of it: a Linux link,
// its machine's connection up with a build that is not this app's, not a machine a delegation certified, and no record,
// made by this very app build, of that very build as newer, as one it cannot order, or as one of no readable release:
// that build is the record's full commit when it was read, else the commit the machine was seen running then.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import * as z from 'zod';

export const LINKS_FILE = 'ssh-machines.json';

const StandsSchema = z.enum(['same', 'older', 'newer', 'incomparable', 'unknown']);
const LinkSchema = z.strictObject({
  ref: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/), // RL5's ref, MachineRefSchema's grammar
  host: z.union([z.strictObject({ alias: z.string().min(1) }), z.strictObject({ typed: z.string().min(1) })]),
  platform: z.enum(['linux', 'darwin']),
  arch: z.enum(['x64', 'arm64']),
  // `build`: kept with a record that hides the mark when the release identity did not read (`sha` null): the commit the
  // machine's mawsd was seen running then (its `status` over SSH, else its handshake's build), so that one hides the mark
  // for that build alone (Acceptance 12)
  mawsd: z
    .strictObject({ sha: z.string().regex(/^[0-9a-f]{40}$/).nullable(), stands: StandsSchema, against: z.string(), build: z.string().regex(/^[0-9a-f]{7,40}$/).nullable().optional() })
    .nullable(),
});
const FileSchema = z.strictObject({ version: z.literal(1), machines: z.array(LinkSchema) });

export type LinkRecord = z.infer<typeof LinkSchema>;
export type LinkHost = LinkRecord['host'];

/** The host as the person wrote it: the alias, or the typed target. */
export const hostText = (host: LinkHost): string => ('alias' in host ? host.alias : host.typed);
const sameHost = (a: LinkHost, b: LinkHost) => ('alias' in a) === ('alias' in b) && hostText(a) === hostText(b);

export interface Links {
  /** The links, less those whose ref `listed` says the org no longer lists (dropped from the file then); null: no head held. */
  read(listed: ((ref: string) => boolean) | null): LinkRecord[];
  /** One machine's link, written whole: it replaces the link of its ref, and any link of its host. */
  record(link: LinkRecord): void;
  onChanged(listener: () => void): () => void;
}

export function openLinks(deps: { file: string; log(line: string): void }): Links {
  const listeners = new Set<() => void>();

  function load(): LinkRecord[] {
    let text: string;
    try {
      text = readFileSync(deps.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') deps.log(`ssh-add: ${deps.file} did not read (${(error as Error).message}); no links are known`);
      return [];
    }
    try {
      return FileSchema.parse(JSON.parse(text)).machines;
    } catch (error) {
      deps.log(`ssh-add: ${deps.file} is not a links file (${(error as Error).message.split('\n')[0]}); no links are known`);
      return [];
    }
  }

  function save(machines: LinkRecord[]): void {
    mkdirSync(dirname(deps.file), { recursive: true });
    const partial = `${deps.file}.${process.pid}.tmp`;
    writeFileSync(partial, `${JSON.stringify({ version: 1, machines }, null, 2)}\n`, { mode: 0o600 });
    chmodSync(partial, 0o600);
    renameSync(partial, deps.file);
    for (const listener of [...listeners]) listener();
  }

  return {
    read(listed) {
      const links = load();
      if (listed === null) return links;
      const kept = links.filter((link) => listed(link.ref));
      if (kept.length !== links.length) {
        deps.log(`ssh-add: dropped ${links.length - kept.length} link(s) whose machine the org no longer lists`);
        save(kept);
      }
      return kept;
    },
    record(link) {
      const parsed = LinkSchema.parse(link);
      save([...load().filter((other) => other.ref !== parsed.ref && !sameHost(other.host, parsed.host)), parsed]);
    },
    onChanged(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/**
 * The links `head` lists (all of them with no head held). They are dropped from the file only against the head held now:
 * one an adoption replaced while it was read is the org of a moment ago, and a link recorded since would be lost to it.
 * `head` is the enrollment port's `EnrollHead`, taken by its shape: the e2e project compiles this file without org's.
 */
export function listedLinks(links: Links, head: { lists(ref: string): unknown; held(): boolean } | null): LinkRecord[] {
  if (head === null) return links.read(null);
  const listed = (ref: string) => head.lists(ref) !== null;
  return head.held() ? links.read(listed) : links.read(null).filter((link) => listed(link.ref));
}

/** The commit a handshake's build text names (`<version>+<commit>`), or null. */
export const buildCommit = (build: string | undefined): string | null => (build === undefined ? null : (/\+([0-9a-f]{7,40})$/.exec(build)?.[1] ?? null));

/**
 * §10: whether to offer Update mawsd for a link. `machine` is the machine's state (its connection, and its endpoint's
 * build while an RL2 link is up); `app` is this app's build: its full commit (null for a tree with no git) and the
 * abbreviated one its own build text carries.
 */
export function updateOffered(input: {
  link: LinkRecord;
  machine: { state: string; build?: string } | null;
  certified: boolean;
  app: { sha: string | null; commit: string };
}): boolean {
  const { link, machine, app } = input;
  if (link.platform !== 'linux' || input.certified || machine === null || machine.state !== 'up') return false;
  const there = buildCommit(machine.build);
  if (there === null) return false;
  const same = app.sha !== null ? app.sha.startsWith(there) : app.commit === there;
  if (same) return false;
  const record = link.mawsd;
  if (record === null || app.sha === null || record.against !== app.sha) return true;
  if (record.stands !== 'newer' && record.stands !== 'incomparable' && record.stands !== 'unknown') return true;
  // only that very build is hidden: by its full commit when the record has one, and only then by the commit seen running
  // (a record that names neither hides none)
  const names = (commit: string | null | undefined) => commit != null && (commit.startsWith(there) || there.startsWith(commit));
  return !(record.sha !== null ? names(record.sha) : names(record.build));
}
