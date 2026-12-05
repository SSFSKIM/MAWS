// The attached-file component (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §35),
// as a surface imports it: this file alone. Neutral: it imports R/ui, the tokens and @shared/attached-files, nothing of
// the board or the question sheet, and takes what it needs of a surface through AttachedFileHost
// (@shared/attached-files/host) and its words. The person's attaching (§37) is `Attaching`: what it is handed and what it
// reports, and the staging is its caller's. For styles, a surface's Tailwind `@source` names this directory.
export { AttachedFile, type AttachedFileProps } from './AttachedFile';
export { AttachedFileLink, type AttachedFileLinkProps } from './AttachedFileLink';
export { Attaching, type AttachingFile, type AttachingProps, type AttachingWords } from './Attaching';
export { AttachedFiles, type AttachedFilesProps } from './AttachedFiles';
export { FullSize, type FullSizeProps } from './FullSize';
export { AttachedFileScope } from './scope';
export { middleCut, type AttachedFileWords } from './words';
