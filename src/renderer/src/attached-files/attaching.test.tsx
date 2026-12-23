// The person's attaching (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §37, K38):
// a paste into the field reports the pasted files with no name and leaves text to the field, and nothing is added while it
// is disabled, though a file can be taken out where it stays removable.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Attaching, type AttachingFile, type AttachingWords } from './index';

const WORDS: AttachingWords = { attach: 'Attach', attaching: 'Attaching…', remove: 'Remove', removeName: (name) => `Remove ${name}` };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

afterEach(cleanup);

function draw(props: { files?: AttachingFile[]; disabled?: boolean; removable?: boolean } = {}) {
  const onAdd = vi.fn();
  const onRemove = vi.fn();
  render(
    <Attaching files={props.files ?? []} onAdd={onAdd} onRemove={onRemove} words={WORDS} offer disabled={props.disabled} removable={props.removable}>
      <textarea aria-label="note" />
    </Attaching>,
  );
  return { onAdd, onRemove, field: screen.getByLabelText('note') };
}

describe('Attaching (K38)', () => {
  it('a paste into the field reports its files with no name and takes the paste; a paste of text alone is the field’s', () => {
    const { field, onAdd } = draw();
    const pasted = new File([PNG], 'image.png', { type: 'image/png' });
    const event = fireEvent.paste(field, { clipboardData: { files: [pasted], items: [] } });
    expect(onAdd.mock.calls).toEqual([[pasted, null]]);
    expect(event, 'the paste taken: the default prevented').toBe(false);
    onAdd.mockClear();
    expect(fireEvent.paste(field, { clipboardData: { files: [], items: [] } })).toBe(true);
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('a paste whose list of files is empty reads its items of kind file', () => {
    const { field, onAdd } = draw();
    const pasted = new File([PNG], 'image.png', { type: 'image/png' });
    fireEvent.paste(field, { clipboardData: { files: [], items: [{ kind: 'string', getAsFile: () => null }, { kind: 'file', getAsFile: () => pasted }] } });
    expect(onAdd.mock.calls).toEqual([[pasted, null]]);
  });

  it('disabled and removable: nothing is added, and each Remove can still be pressed (a press that waits for its files, which a Remove lets go)', () => {
    const { field, onAdd, onRemove } = draw({ disabled: true, removable: true, files: [{ ref: 'r1', name: 'shot.png', state: 'attaching' }] });
    expect((screen.getByRole('button', { name: 'Attach' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.paste(field, { clipboardData: { files: [new File([PNG], 'image.png')], items: [] } });
    expect(onAdd).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove shot.png' }));
    expect(onRemove).toHaveBeenCalledWith('r1');
  });
});
