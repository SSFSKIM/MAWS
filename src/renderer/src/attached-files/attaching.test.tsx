// The person's attaching (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §37, K38):
// Attach picks files and reports each with its own name; a paste into the field reports the pasted files with none and
// leaves text to the field; each tile says what became of its file and offers its Remove; nothing is offered or taken
// where the surface does not offer it, and nothing is added while it is disabled, nor taken out unless it stays removable.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Attaching, type AttachingFile, type AttachingWords } from './index';

const WORDS: AttachingWords = { attach: 'Attach', attaching: 'Attaching…', remove: 'Remove', removeName: (name) => `Remove ${name}` };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

afterEach(cleanup);

function draw(props: { files?: AttachingFile[]; offer?: boolean; disabled?: boolean; removable?: boolean } = {}) {
  const onAdd = vi.fn();
  const onRemove = vi.fn();
  const view = render(
    <Attaching files={props.files ?? []} onAdd={onAdd} onRemove={onRemove} words={WORDS} offer={props.offer ?? true} disabled={props.disabled} removable={props.removable}>
      <textarea aria-label="note" />
    </Attaching>,
  );
  return { view, onAdd, onRemove, field: screen.getByLabelText('note'), picker: () => view.container.querySelector('input[type="file"]') as HTMLInputElement | null };
}

describe('Attaching (K38)', () => {
  it('draws the field, then Attach, whose picker takes the seven kinds and reports each file picked with its own name', () => {
    const { picker, onAdd } = draw();
    expect(screen.getByRole('button', { name: 'Attach' })).toBeTruthy();
    expect(picker()!.accept).toBe('image/png,image/jpeg,image/gif,image/webp,video/quicktime,video/mp4,video/webm');
    expect(picker()!.multiple).toBe(true);
    const click = vi.spyOn(picker()!, 'click');
    fireEvent.click(screen.getByRole('button', { name: 'Attach' }));
    expect(click).toHaveBeenCalled();
    const shot = new File([PNG], 'shot.png', { type: 'image/png' });
    const run = new File([PNG], 'run.mp4', { type: 'video/mp4' });
    fireEvent.change(picker()!, { target: { files: [shot, run] } });
    expect(onAdd.mock.calls).toEqual([
      [shot, 'shot.png'],
      [run, 'run.mp4'],
    ]);
  });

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

  it('draws each file chosen as a tile with what became of it and its Remove, which reports its reference', () => {
    const files: AttachingFile[] = [
      { ref: 'r1', name: 'shot.png', state: 'attaching' },
      { ref: 'r2', name: 'notes.txt', state: 'refused', note: 'Not a picture or a video the board takes.' },
      { ref: 'r3', name: 'run.mp4', state: 'attached', note: '6.6 KB' },
    ];
    const { view, onRemove } = draw({ files });
    const tiles = [...view.container.querySelectorAll('[data-attaching-file]')];
    expect(tiles.map((tile) => [tile.getAttribute('data-attaching-file'), tile.getAttribute('data-attaching-state'), tile.querySelector('[data-attaching-note]')!.textContent])).toEqual([
      ['shot.png', 'attaching', 'Attaching…'],
      ['notes.txt', 'refused', 'Not a picture or a video the board takes.'],
      ['run.mp4', 'attached', '6.6 KB'],
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove notes.txt' }));
    expect(onRemove).toHaveBeenCalledWith('r2');
  });

  it('not offered: no Attach and no picker, a paste of files left to the field, the tiles chosen before still standing with their Remove', () => {
    const { field, onAdd, picker } = draw({ offer: false, files: [{ ref: 'r1', name: 'shot.png', state: 'attached' }] });
    expect(screen.queryByRole('button', { name: 'Attach' })).toBeNull();
    expect(picker()).toBeNull();
    expect(fireEvent.paste(field, { clipboardData: { files: [new File([PNG], 'image.png')], items: [] } })).toBe(true);
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Remove shot.png' })).toBeTruthy();
  });

  it('disabled: Attach and each Remove cannot be pressed, and a paste attaches nothing', () => {
    const { field, onAdd } = draw({ disabled: true, files: [{ ref: 'r1', name: 'shot.png', state: 'attached' }] });
    expect((screen.getByRole('button', { name: 'Attach' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Remove shot.png' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.paste(field, { clipboardData: { files: [new File([PNG], 'image.png')], items: [] } });
    expect(onAdd).not.toHaveBeenCalled();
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
