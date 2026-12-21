import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { check } from './paired';

type Machine = { machine: string; ref: string };
type Reader = { daemon: { sminosHome: string } };
type Local = Machine & { daemon: { userData: string } };
type Session = { engine: string; alias?: string; project: string; cwd: string };

export function listed(actor: Local, session: Session, org: string, member: string) {
  const path = join(actor.daemon.userData, 'mawsd', 'endpoint', 'listings.json');
  const rows = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined;
  const body = rows?.[session.engine]?.record.body;
  return body?.session === session.engine && body.machine === actor.ref && body.org === org &&
    body.fields.lane === 'A' && body.fields.project === session.project &&
    body.fields.owners.length === 1 && body.fields.owners[0] === member;
}

// Read the *other* machine's log. A listing, local append or even an upload
// cannot prove a follower imported the endpoint-verified membership.
export function replicated(reader: Reader, writer: Machine, session: Session, seat: boolean) {
  check(/^[a-f0-9-]{36}$/.test(session.project) && /^[a-f0-9-]{36}$/.test(session.engine));
  const dir = join(reader.daemon.sminosHome, 'projects', session.project, 'log');
  if (!existsSync(dir)) return false;
  const base = writer.machine + '.' + session.engine;
  for (const file of readdirSync(dir)) {
    if (!file.startsWith(base) || !/^(~[0-9a-f]{16})?\.jsonl$/.test(file.slice(base.length))) continue;
    const lines = readFileSync(join(dir, file), 'utf8').split('\n');
    lines.pop(); // only complete records from an append-only writer
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.kind !== 'joined' || event.session !== session.engine) continue;
      const signer = event.verified?.signer;
      check(event.writer === file.slice(0, -6).replace('.', '/') && event.machine === writer.machine &&
        event.cwd === session.cwd && signer?.kind === 'machine' && signer.ref === writer.ref &&
        signer.name === writer.machine && signer.keyId && signer.keyId === event.sig?.kid);
      if (!seat || (event.alias === session.alias && event.session_kind === 'seat')) return true;
    }
  }
  return false;
}

// The launcher supplies both machine identities and only the local scratch
// paths. A remote cwd is compared to a signed field, never opened here.
export function peerMembership(local: Local & Reader, remote: Machine, org: string, member: string) {
  async function observed(ready: () => boolean) {
    const deadline = performance.now() + 45_000;
    try {
      while (!ready()) {
        if (performance.now() >= deadline) return false;
        await delay(100);
      }
      return true;
    } catch {
      // A malformed or conflicting record is not a proof. After invocation
      // this must withhold credit without losing a real sender observation.
      return false;
    }
  }
  return {
    listed: (session: Session) => observed(() => listed(local, session, org, member)),
    imported: (session: Session) => observed(() => replicated(local, remote, session, session.alias !== undefined)),
  };
}
