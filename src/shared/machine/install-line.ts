// The line that puts a build of MAWS on a Linux machine, or a newer one in place of the one there (scripts/install-mawsd.sh):
// shown beside an enrollment's code, and where another machine's MAWS is updated at that machine.
/** `build` null: a tree without git, whose line takes the newest published build. */
export function linuxInstall(build: { sha: string; committedAt: string } | null): string {
  const path = build === null ? 'master' : build.sha;
  const pin = build === null ? '' : ` -s -- ${build.sha} ${build.committedAt.slice(0, 10)}`;
  return `curl -fsSL https://raw.githubusercontent.com/SSFSKIM/MAWS/${path}/scripts/install-mawsd.sh | sh${pin}`;
}
