// P5 O5 M3 (docs/doperpowers/plans/2026-10-31-p5-o5-chromium.md, M3 "One library, two roots, one registration rule"):
// the render library composed under a stand-in for each of its roots answers alike. The embedded root's `call` is main's
// host dispatch narrowed to the engine host (a `CommandResult` straight from the host); the render host's is its
// `machine.sock` client's `invoke` through the typed adapter (a `HostResponse` turned into one). Both serve the same
// exporter registry, kind by kind and format by format, and the library's export of an html page copies the same
// file through either.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ARTIFACT_KINDS } from '@shared/artifacts/entity';
import { ipcError } from '@shared/ipc/errors';
import type { HostResponse } from '@shared/ipc/host-protocol';
import type { CommandName, CommandResult } from '@shared/ipc/schema';
import { ARTIFACT_EXPORT_FORMATS } from '@shared/maws/tools';
import { hostCall } from '../render-host/client';
import { composeRender, type HostCall, type Render } from './compose';

vi.mock('electron', () => ({ BrowserWindow: class {} }));

const PAGE = '3d4e5f6a-7b8c-4d9e-8f0a-2b3c4d5e6f7a'; // UX wave U10b: an html page, its stored file under the stand-in store
// a page whose bytes are not UTF-8, which only a copy keeps
const PAGE_BYTES = Buffer.concat([Buffer.from('<!doctype html><p>caf'), Buffer.from([0xe9, 0xff, 0xc0]), Buffer.from('</p>\n')]);

// The engine host both roots reach: an html page at revision 6
function engineHost(): (name: string) => CommandResult<CommandName> {
  return (name) => {
    switch (name) {
      case 'artifacts.get':
        return { ok: true, value: { artifact: { id: PAGE, kind: 'html', title: 'Pricing page', revision: 6 } } } as never;
      case 'artifacts.content': {
        const page = join(root!, PAGE, 'files', 'page.html');
        mkdirSync(dirname(page), { recursive: true });
        writeFileSync(page, PAGE_BYTES);
        return { ok: true, value: { revision: 6, kind: 'html', name: 'index.html', size: PAGE_BYTES.length, sha256: createHash('sha256').update(PAGE_BYTES).digest('hex'), path: page } } as never;
      }
      default:
        return { ok: false, error: ipcError('host_unavailable', `the stand-in engine host answers no ${name}`) };
    }
  };
}

let root: string | null = null;
const composed: Render[] = [];
afterEach(() => {
  for (const render of composed.splice(0)) render.stop();
  if (root) rmSync(root, { recursive: true, force: true });
  root = null;
});

function roots(): { embedded: Render; renderHost: Render } {
  root = mkdtempSync(join(tmpdir(), 'maws-compose-'));
  const host = engineHost();
  // main's embedded root: hosts.dispatch('engine-host', …) narrowed, a CommandResult as the host answered it
  const embeddedCall: HostCall = async (name) => host(name) as never;
  // the render host's: machine.sock's HostResponse through the typed adapter
  const invoke = async (name: string): Promise<HostResponse> => {
    const result = host(name);
    return result.ok ? { t: 'res', id: 'r', ok: true, value: result.value } : { t: 'res', id: 'r', ok: false, error: result.error };
  };
  const renderHostCall = hostCall(invoke);
  const make = (call: HostCall) => {
    const render = composeRender({ call, content: (input) => call('artifacts.content', input), root: root!, env: {} });
    composed.push(render);
    return render;
  };
  return { embedded: make(embeddedCall), renderHost: make(renderHostCall) };
}

const servable = (render: Render) => ARTIFACT_KINDS.flatMap((kind) => ARTIFACT_EXPORT_FORMATS.filter((format) => render.exporters.get(kind, format) !== undefined).map((format) => `${kind}/${format}`));

describe('composeRender under both roots', () => {
  it('serves the same exporter registry under the embedded root and the render host', () => {
    const { embedded, renderHost } = roots();
    expect(servable(renderHost)).toEqual(servable(embedded));
    expect(servable(embedded).sort()).toEqual(
      ['dashboard/docx', 'dashboard/html', 'dashboard/md', 'dashboard/pdf', 'design/pdf', 'design/png', 'design_system/claude', 'document/docx', 'document/html', 'document/md', 'document/pdf', 'document/png', 'html/html', 'html/pdf', 'html/png', 'presentation/claude', 'presentation/html', 'presentation/pdf', 'presentation/png', 'presentation/pngs', 'presentation/pptx'].sort(),
    );
  });

  // UX wave U10b (l6-artifacts-18, §A.3): an html page exported as html is its stored file, copied unchanged
  it('exports an html page as html: the stored file byte for byte, through either root', async () => {
    const { embedded, renderHost } = roots();
    const sha = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
    for (const render of [embedded, renderHost]) {
      const exported = await render.exportForLibrary({ artifactId: PAGE, format: 'html', ownFile: true });
      expect(exported.revision).toBe(6);
      expect(exported.path.startsWith(join(root!, PAGE, 'exports'))).toBe(true);
      expect(exported.path.endsWith('.html')).toBe(true);
      expect(sha(exported.path)).toBe(createHash('sha256').update(PAGE_BYTES).digest('hex'));
    }
  });
});
