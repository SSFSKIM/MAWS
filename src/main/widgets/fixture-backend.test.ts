import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { IpcError } from '@shared/ipc/errors';
import { installWidgetBackend, type WidgetBackendInstall } from './fixture-backend';

const ROOT = join(__dirname, '../../..');
const SCENARIO = 'stub:test/fixtures/shell/nine-sessions.json';

class Refused extends Error {
  constructor(readonly error: IpcError) {
    super(error.message);
  }
}

function deps(env: Record<string, string>): WidgetBackendInstall & { handlers: Map<string, (input: unknown) => unknown>; emitted: string[] } {
  const handlers = new Map<string, (input: unknown) => unknown>();
  const emitted: string[] = [];
  return {
    env,
    packaged: false,
    appRoot: ROOT,
    intercept: (name, handler) => {
      handlers.set(name, handler as (input: unknown) => unknown);
      return () => void handlers.delete(name);
    },
    emit: (name) => void emitted.push(name),
    fail: (error) => new Refused(error),
    handlers,
    emitted,
  };
}

describe('the fixture-backed widget backend in main', () => {
  it('installs only under MAWS_WIDGET_BACKEND=fixtures in launch mode scenario', () => {
    const plain = deps({ MAWS_SESSION_SOURCE: SCENARIO });
    expect(installWidgetBackend(plain)).toBeNull();
    const noScenario = deps({ MAWS_WIDGET_BACKEND: 'fixtures' });
    expect(installWidgetBackend(noScenario)).toBeNull();
    expect(noScenario.handlers.size).toBe(0);
  });
});
