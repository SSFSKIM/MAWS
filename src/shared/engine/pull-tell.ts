// The message "Tell the session about changes" sends (docs/doperpowers/specs/2026-12-22-pull-requests-design.md): MAWS's
// own words, one line, which reach the engine by the same road as a prompt but are nobody's. A leaf: the writer
// (src/main/pulls/tell.ts) and the readers that must not take it for the person's word share it.
export const PULL_TELL_CLOSING = 'MAWS sends this because the person asked it to tell this session about changes.';

/** The message about the pull request `name` with its `link`; `what` came of it. */
export const pullTell = (name: string, link: string, what: string): string => `Pull request ${name} (${link}): ${what}. ${PULL_TELL_CLOSING}`;

/** Whether a prompt is that message and nothing else; one the person's words were joined to is theirs. */
export const isPullTell = (text: string): boolean => text.startsWith('Pull request ') && text.endsWith(PULL_TELL_CLOSING) && !text.includes('\n');
