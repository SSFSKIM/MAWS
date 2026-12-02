// Add machine over SSH (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M5, §12;
// the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7): one
// fixture per enrollment failure, made here by running the endpoint's own `enroll` command over a fetch double, and
// printed as `mawsd`'s command line prints a module's answer (stdout for exit 0 and 4, else stderr), so the sentences the
// run's reduction reads are the code's and cannot drift. Each fixture is read to its reason.
import { generateSigningKey, keyId } from 'org-protocol';
import { encodeEnrollmentCodeV2 } from 'desk-hub/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { createEndpoint, type Endpoint } from '../../src/endpoint';
import { enrollTechnical, readEnroll } from '../../src/main/ssh-add/enroll-output';
import { fakeServices, type FakeServices } from './fake-services';

const started: Array<{ endpoint: Endpoint; services: FakeServices }> = [];
afterEach(async () => {
  for (const { endpoint, services } of started.splice(0)) {
    await endpoint.stop();
    services.cleanup();
  }
});

/** What `mawsd enroll --name build-box --json` prints against a hub that answers every request with `answer`. */
async function enrollAgainst(answer: () => Promise<Response>): Promise<{ code: number; stdout: string; stderr: string }> {
  const services = fakeServices();
  const endpoint = createEndpoint({ fetch: () => answer(), sleep: async () => {} });
  await endpoint.start(services);
  started.push({ endpoint, services });
  const code = encodeEnrollmentCodeV2({ hub: 'https://hub.example.test', token: 't'.repeat(32), roots: [await keyId((await generateSigningKey()).pub)], recoveryPub: (await generateSigningKey()).pub, k: 'k'.repeat(43), machine: 'build-box' });
  const out = await endpoint.cli('enroll', ['--name', 'build-box', '--json'], code);
  const text = out.out === '' || out.out.endsWith('\n') ? out.out : `${out.out}\n`;
  return out.code === 0 || out.code === 4 ? { code: out.code, stdout: text, stderr: '' } : { code: out.code, stdout: '', stderr: text };
}

describe("the enroll step's failures, from the endpoint's own command", () => {
  it('a hub that cannot be reached is `hub-unreachable`', async () => {
    const printed = await enrollAgainst(() => Promise.reject(new TypeError('fetch failed')));
    expect(printed.code).toBe(1);
    const reading = readEnroll(printed);
    expect(reading).toEqual({ kind: 'refused', exit: 1, reason: 'hub-unreachable', status: null, error: null });
    expect(enrollTechnical(reading)).toBe('mawsd enroll exited 1 · the hub was not reached');
  });

  it('409 name-taken is `hub-name-taken`', async () => {
    const reading = readEnroll(await enrollAgainst(async () => Response.json({ error: 'name-taken' }, { status: 409 })));
    expect(reading).toEqual({ kind: 'refused', exit: 1, reason: 'hub-name-taken', status: '409', error: 'name-taken' });
    expect(enrollTechnical(reading)).toBe('mawsd enroll exited 1 · the hub answered 409 name-taken');
  });

  it('410 expired is `hub-refused`', async () => {
    const reading = readEnroll(await enrollAgainst(async () => Response.json({ error: 'expired' }, { status: 410 })));
    expect(reading).toEqual({ kind: 'refused', exit: 1, reason: 'hub-refused', status: '410', error: 'expired' });
  });

  it("an error word that is not one of the hub's own is dropped, however well it fits the grammar: only the status is said", async () => {
    const reading = readEnroll(await enrollAgainst(async () => Response.json({ error: 'q7f-x0k2zz' }, { status: 409 })));
    expect(reading).toEqual({ kind: 'refused', exit: 1, reason: 'hub-refused', status: '409', error: null });
    expect(enrollTechnical(reading)).toBe('mawsd enroll exited 1 · the hub answered 409');
  });

  it('a thrown error of any other kind is `enroll`', async () => {
    const reading = readEnroll(await enrollAgainst(() => Promise.reject(new Error('the socket hung up'))));
    expect(reading).toEqual({ kind: 'refused', exit: 1, reason: 'enroll', status: null, error: null });
    expect(enrollTechnical(reading)).toBe('mawsd enroll exited 1');
  });
});
