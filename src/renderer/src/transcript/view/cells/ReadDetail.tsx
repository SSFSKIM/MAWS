// A read's detail (a merged read cell lists every file): path chips that open the file at the first line of the range
// read, then what the reads returned, bounded.
import { Tip } from '../../../ui/tip';
import { baseName } from '../../model/copy';
import type { CellDetail } from '../../model/rows';
import { useGiven, useRowSession } from '../context';
import { Output } from './Truncated';

const WORDS_CHIP = 'transcript-chip select-text rounded-sm outline-accent focus-visible:outline-2'; // RW10 P5: of a mount that opens no file
type Read = Extract<CellDetail, { kind: 'read' }>;

export function ReadDetail({ detail }: { detail: Read }) {
  const openFile = useGiven('openFile');
  const session = useRowSession();
  return (
    <div className="transcript-read">
      <div className="transcript-chips">
        {detail.files.map((file, i) => {
          const name = (
            <>
              {baseName(file.path)}
              {file.range && <span className="transcript-chip-detail">{`:${file.range[0]}–${file.range[1]}`}</span>}
            </>
          );
          return (
            // ticket 815: the full path is the chip's tip, which the keyboard reaches
            <Tip key={i} content={file.path} description={file.path}>
              {openFile === null ? <span className={WORDS_CHIP} tabIndex={0}>{name}</span> : <button type="button" className="transcript-chip" onClick={() => openFile(file.path, file.range?.[0], session)}>{name}</button>}
            </Tip>
          );
        })}
      </div>
      {detail.preview && <Output text={detail.preview} />}
    </div>
  );
}
