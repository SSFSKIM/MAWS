// The board's registration file (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md §10; X4): held to the
// sheet pin's surface schema as the pin itself has it, under the sheet registration's confinement. The heartbeat that
// writes it and the stop that removes it are board.test.ts's; across a stop and a kill of a built daemon,
// process-sheet-page-board.test.ts's.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { surfaceSchemaErrors } from '../../../test/support/surface-schema';
import { boardUrl } from './board';
import { boardSurfacesDir, removeBoardRegistration, writeBoardRegistration } from './board-registration';
import { CONFINED_FILE_MAX } from './confined-file';
import type { Registration } from './registration';

let scratch: string;
let home: string;
beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'maws-board-reg-'));
  home = join(scratch, 'sminos');
  mkdirSync(home);
});
afterEach(() => rmSync(scratch, { recursive: true, force: true }));

const registration = (over: Partial<Registration> = {}): Registration => ({ v: 1, name: 'mawsd-0123456789ab', pid: process.pid, url: boardUrl(47590), reach: 'local', heartbeatAt: new Date(Date.parse('2026-11-28T10:00:00.000Z')).toISOString(), ...over });
const fileOf = (name = 'mawsd-0123456789ab') => join(boardSurfacesDir(home), `${name}.json`);
const mode = (path: string) => lstatSync(path).mode & 0o777;

describe('the file', () => {
  it('is the board’s complete address, and what is written holds to the sheet pin’s surface schema', () => {
    expect(boardUrl(47590)).toBe('http://sheet.localhost:47590/tasks');
    expect(writeBoardRegistration(home, registration())).toBe('written');
    const written = JSON.parse(readFileSync(fileOf(), 'utf8')) as unknown;
    expect(written).toEqual(registration());
    expect(surfaceSchemaErrors(written)).toEqual([]);
  });

  it('is read by a schema reader that refuses what the pin refuses, so it is no looser than the pin', () => {
    for (const bad of [{ ...registration(), extra: 1 }, { ...registration(), reach: 'far' }, { ...registration(), pid: 0 }, { ...registration(), heartbeatAt: '2026-11-28T10:00:00Z' }, { ...registration(), name: 'a/b' }, { ...registration(), v: 2 }, { ...registration(), url: '' }]) expect(surfaceSchemaErrors(bad), JSON.stringify(bad)).not.toEqual([]);
    const missing: Partial<Registration> = registration();
    delete missing.pid;
    expect(surfaceSchemaErrors(missing)).toEqual(['pid is missing']);
    // own properties only: an inherited field is no field, and a name an object inherits is no rule
    expect(surfaceSchemaErrors(Object.create(registration()) as unknown)).toEqual(['v is missing', 'name is missing', 'pid is missing', 'url is missing', 'reach is missing', 'heartbeatAt is missing']);
    expect(surfaceSchemaErrors({ ...registration(), constructor: 1 })).toEqual(['constructor is not a property']);
  });

  it('makes tasks/ and tasks/surfaces/ at 0700 when absent and writes the file at 0600, leaving no temporary file', () => {
    writeBoardRegistration(home, registration());
    expect(mode(join(home, 'tasks'))).toBe(0o700);
    expect(mode(boardSurfacesDir(home))).toBe(0o700);
    expect(mode(fileOf())).toBe(0o600);
    expect(readdirSync(boardSurfacesDir(home))).toEqual(['mawsd-0123456789ab.json']);
    expect(existsSync(join(home, 'tasks', 'state.json'))).toBe(false); // the store stays the command's: still no store
  });

  it('writes beside a tasks/ the command made, and leaves its store as it was', () => {
    mkdirSync(join(home, 'tasks'), { mode: 0o700 });
    writeFileSync(join(home, 'tasks', 'state.json'), '{"v":1}\n');
    expect(writeBoardRegistration(home, registration())).toBe('written');
    expect(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')).toBe('{"v":1}\n');
  });
});

describe('the confinement', () => {
  it('writes nothing and makes nothing where the home does not exist', () => {
    rmSync(home, { recursive: true });
    expect(writeBoardRegistration(home, registration())).toBe('no-home');
    expect(existsSync(home)).toBe(false);
  });

  it('refuses a tasks/ or a tasks/surfaces/ that is a link, or not a directory, and writes nothing through it', () => {
    const elsewhere = join(scratch, 'elsewhere');
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(home, 'tasks'));
    expect(writeBoardRegistration(home, registration())).toBe('refused');
    expect(readdirSync(elsewhere)).toEqual([]);
    rmSync(join(home, 'tasks'));
    mkdirSync(join(home, 'tasks'));
    symlinkSync(elsewhere, boardSurfacesDir(home));
    expect(writeBoardRegistration(home, registration())).toBe('refused');
    expect(readdirSync(elsewhere)).toEqual([]);
    rmSync(boardSurfacesDir(home));
    writeFileSync(boardSurfacesDir(home), 'a file');
    expect(writeBoardRegistration(home, registration())).toBe('refused');
  });
});

describe('the removal', () => {
  it('removes the file that names this process, and leaves one that names another', () => {
    writeBoardRegistration(home, registration());
    expect(removeBoardRegistration(home, 'mawsd-0123456789ab', process.pid + 1)).toBe('left');
    expect(existsSync(fileOf())).toBe(true);
    expect(removeBoardRegistration(home, 'mawsd-0123456789ab', process.pid)).toBe('removed');
    expect(existsSync(fileOf())).toBe(false);
    expect(removeBoardRegistration(home, 'mawsd-0123456789ab', process.pid)).toBe('left'); // already gone
  });

  it('leaves, unread, a file at its name larger than a registration can be, though it names this process', () => {
    mkdirSync(boardSurfacesDir(home), { recursive: true });
    const large = JSON.stringify({ ...registration(), pad: 'x'.repeat(CONFINED_FILE_MAX) });
    writeFileSync(fileOf(), large);
    expect(removeBoardRegistration(home, 'mawsd-0123456789ab', process.pid)).toBe('left');
    expect(readFileSync(fileOf(), 'utf8')).toBe(large);
    writeFileSync(fileOf(), JSON.stringify({ ...registration(), pad: 'x'.repeat(CONFINED_FILE_MAX - 300) })); // within the bound: ours
    expect(removeBoardRegistration(home, 'mawsd-0123456789ab', process.pid)).toBe('removed');
  });

  it('leaves a link, a FIFO and a directory at the file’s name, and makes nothing in a home without tasks/', () => {
    expect(removeBoardRegistration(home, 'mawsd', process.pid)).toBe('left');
    expect(existsSync(join(home, 'tasks'))).toBe(false);
    mkdirSync(boardSurfacesDir(home), { recursive: true });
    const target = join(scratch, 'target.json');
    writeFileSync(target, JSON.stringify(registration({ name: 'mawsd' })));
    symlinkSync(target, fileOf('mawsd'));
    expect(removeBoardRegistration(home, 'mawsd', process.pid)).toBe('left');
    expect(existsSync(target)).toBe(true);
    rmSync(fileOf('mawsd'));
    execFileSync('mkfifo', [fileOf('mawsd')]);
    expect(removeBoardRegistration(home, 'mawsd', process.pid)).toBe('left');
    rmSync(fileOf('mawsd'));
    mkdirSync(fileOf('mawsd'));
    expect(removeBoardRegistration(home, 'mawsd', process.pid)).toBe('left');
  });
});
