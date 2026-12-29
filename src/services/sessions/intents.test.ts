import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { SetupIntentSchema } from '@shared/sessions/intent';
import type { Elsewhere } from '@shared/machine/folder-binding';
import type { MachineRef } from '@shared/machine/ref';
import { tempDir } from '../../../test/support/index-fixture';
import { intentFor } from '../../../test/support/session-host';
import { FileIntentStore } from './intents';

const A = '11111111-1111-4111-8111-111111111111' as AppSessionId;
const B = '22222222-2222-4222-8222-222222222222' as AppSessionId;

describe('intents', () => {
  let dir: ReturnType<typeof tempDir>;
  beforeEach(() => {
    dir = tempDir('maws-intents-');
  });
  afterEach(() => dir.dispose());

  it('persists an intent under its id, whole, and a fresh store loads it back', async () => {
    const store = new FileIntentStore(join(dir.path, 'intents'));
    await store.load(); // no directory yet: nothing, no error
    const intent = intentFor(A, { model: 'sonnet' });
    await store.put(intent);
    expect(store.get(A)).toEqual(intent);
    expect(readdirSync(join(dir.path, 'intents'))).toEqual([`${A}.json`]); // no temp file left behind
    expect(JSON.parse(readFileSync(join(dir.path, 'intents', `${A}.json`), 'utf8'))).toEqual(intent);
    const again = new FileIntentStore(join(dir.path, 'intents'));
    await again.load();
    expect(again.list()).toEqual([intent]);
  });

  it('skips, with a warning, a file that does not parse, is not an intent, or is filed under another id; ignores temp files', async () => {
    const intents = join(dir.path, 'intents');
    mkdirSync(intents);
    writeFileSync(join(intents, `${A}.json`), '{ torn');
    writeFileSync(join(intents, `${B}.json`), JSON.stringify(intentFor(A)));
    writeFileSync(join(intents, 'x.json'), JSON.stringify({ hello: 1 }));
    writeFileSync(join(intents, `.${A}.abc.tmp`), '');
    const warn = vi.fn();
    const store = new FileIntentStore(intents, warn);
    await store.load();
    expect(store.list()).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(3);
    expect(readdirSync(intents).sort()).toEqual([`.${A}.abc.tmp`, `${A}.json`, `${B}.json`, 'x.json'].sort()); // kept for a person
  });

  // RW9 F1: where a chat runs on another machine. The intent is read strictly, so a build without the field would leave
  // out a chat whose file held it, with its draft
  describe('elsewhere', () => {
    const elsewhere: Elsewhere = { machine: 'studio-machine-ref-1' as MachineRef, name: 'Studio', checkout: '/Users/me/Code/site', key: null, folder: { path: '/Users/me/Code/site', id: 'id', binding: 'f1.x' } };
    const intents = () => join(dir.path, 'intents');
    const fresh = async () => {
      const store = new FileIntentStore(intents());
      await store.load();
      return store;
    };

    it('is kept, and leaves the intent’s own file one an earlier build reads', async () => {
      const draft = { doc: { text: 'keep me' }, attachments: [], updatedAt: '2026-12-30T00:00:00Z' };
      const intent = intentFor(A, { draft, elsewhere });
      await (await fresh()).put(intent);
      const own = JSON.parse(readFileSync(join(intents(), `${A}.json`), 'utf8')) as unknown;
      expect(SetupIntentSchema.omit({ elsewhere: true }).safeParse(own)).toMatchObject({ success: true, data: { draft } }); // the earlier build's schema
      expect(readdirSync(intents()).filter((name) => name.endsWith('.json'))).toEqual([`${A}.json`]); // nothing it would take for an intent
      expect((await fresh()).get(A)).toEqual(intent);
    });

    it('goes when the chat is on this machine again, and with the intent', async () => {
      const store = await fresh();
      await store.put(intentFor(A, { elsewhere }));
      await store.put(intentFor(A));
      expect((await fresh()).get(A)).toEqual(intentFor(A));
      await store.put(intentFor(A, { elsewhere }));
      await store.remove(A);
      await store.put(intentFor(A));
      expect((await fresh()).get(A)?.elsewhere).toBeUndefined();
    });

    it('is no more once an earlier build put the chat in another project here', async () => {
      await (await fresh()).put(intentFor(A, { elsewhere }));
      const file = join(intents(), `${A}.json`);
      writeFileSync(file, JSON.stringify({ ...(JSON.parse(readFileSync(file, 'utf8')) as object), location: { kind: 'directory', path: '/Users/me/Code/other' } }));
      expect((await fresh()).get(A)?.elsewhere).toBeUndefined();
    });

    // a chat that was to run elsewhere and can't say where doesn't become one in a folder of this machine
    it('unread, leaves the chat and its draft in no place', async () => {
      const draft = { doc: { text: 'keep me' }, attachments: [], updatedAt: '2026-12-30T00:00:00Z' };
      await (await fresh()).put(intentFor(A, { draft, elsewhere }));
      writeFileSync(join(intents(), 'elsewhere', `${A}.json`), '{ torn');
      const warn = vi.fn();
      const store = new FileIntentStore(intents(), warn);
      await store.load();
      expect(store.get(A)).toEqual(intentFor(A, { draft, location: null, projectId: null }));
      expect(warn).toHaveBeenCalled();
      writeFileSync(join(intents(), 'elsewhere', `${A}.json`), JSON.stringify({ elsewhere: { ...elsewhere, later: true }, location: null })); // a later build's
      expect((await fresh()).get(A)).toEqual(intentFor(A, { draft, location: null, projectId: null }));
    });
  });

  it('refuses an id that is not one plain path component', async () => {
    const store = new FileIntentStore(join(dir.path, 'intents'));
    await expect(store.remove('../escape' as AppSessionId)).rejects.toThrow('not a file-safe id');
  });
});
