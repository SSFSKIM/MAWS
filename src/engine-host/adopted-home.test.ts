// MAWS #1131: an adopted engine whose launch names no sminos home is proven to be in the home MAWS uses only by its own
// sminos bridge's record there, `<home>/bridge/<engine session id>.parent`, naming the engine's pid's engine record;
// anything else keeps the home unknown, with the reason for the caller's log.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { adoptedSminosHome, BRIDGE_PARENT_MAX_BYTES } from './adopted-home';

const ID = '3f1c2a90-5b7e-4d21-9c3a-6e8f0a1b2c3d';
const PID = 4711;

let home: string;
let parent: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'maws-adopted-home-'));
  mkdirSync(join(home, 'bridge'));
  parent = join(home, 'bridge', `${ID}.parent`);
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const prove = (over: { engineSessionId?: string; pid?: number } = {}, at: string | null = home) => adoptedSminosHome({ engineSessionId: ID, pid: PID, ...over }, at);
const bridgeRecord = (content: unknown) => writeFileSync(parent, typeof content === 'string' ? content : JSON.stringify(content));

describe('the sminos home of an adopted engine whose launch names none', () => {
  it('is the home MAWS uses where its engine’s bridge record there names the engine’s pid', async () => {
    bridgeRecord({ record: `/Users/x/.claude/sessions/${PID}.json`, child: 9001 });
    expect(await prove()).toEqual({ home });
    bridgeRecord({ record: `/Users/x/.config/claude-alt/sessions/${PID}.json`, child: 9001 });
    expect(await prove(), 'in whatever config dir the engine runs').toEqual({ home });
  });

  it('is not proven where there is no bridge record, or MAWS uses no home', async () => {
    expect(await prove()).toEqual({ kept: `no sminos bridge record at ${parent}` });
    bridgeRecord({ record: `/c/sessions/${PID}.json` });
    expect(await prove({}, null)).toEqual({ kept: 'MAWS uses no sminos home' });
    expect(await prove({ engineSessionId: '../../etc/passwd' })).toEqual({ kept: 'its engine session id ../../etc/passwd is not one sminos names a bridge by' });
  });

  it('is not proven where the record names another pid, or none', async () => {
    bridgeRecord({ record: `/c/sessions/${PID + 1}.json`, child: 9001 });
    expect(await prove()).toEqual({ kept: `${parent} names the engine record /c/sessions/${PID + 1}.json, not pid ${PID}'s` });
    bridgeRecord({ record: `/c/sessions/1${PID}.json` });
    expect((await prove() as { kept: string }).kept, 'a pid is the whole name').toContain('not pid');
    for (const content of [{ child: 9001 }, { record: PID }, [`/c/sessions/${PID}.json`], 'null']) {
      bridgeRecord(content);
      expect(await prove(), JSON.stringify(content)).toEqual({ kept: `${parent} names no engine record` });
    }
  });

  it('is not proven where the record is not JSON or cannot be read: a directory, a link, past its bound', async () => {
    bridgeRecord('{"record":');
    expect(await prove()).toEqual({ kept: `${parent} is not JSON` });
    rmSync(parent);
    mkdirSync(parent);
    expect((await prove() as { kept: string }).kept).toMatch(/could not be read/);
    rmSync(parent, { recursive: true });
    writeFileSync(join(home, 'elsewhere.json'), JSON.stringify({ record: `/c/sessions/${PID}.json` }));
    symlinkSync(join(home, 'elsewhere.json'), parent);
    expect((await prove() as { kept: string }).kept, 'a link is not what the bridge writes').toMatch(/could not be read/);
    rmSync(parent);
    bridgeRecord(`{"record":"/c/sessions/${PID}.json"}${' '.repeat(BRIDGE_PARENT_MAX_BYTES)}`);
    expect((await prove() as { kept: string }).kept).toMatch(/could not be read/);
  });
});
