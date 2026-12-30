// The line that puts a build of MAWS on a Linux machine (scripts/install-mawsd.sh): shown beside an enrollment's code, for
// which it asks at its end; and as an update, typed or shown where another machine's MAWS is updated at that machine.
/** `build` null: a tree without git, whose line takes the newest published build. */
export function linuxInstall(build: { sha: string; committedAt: string } | null): string {
  const path = build === null ? 'master' : build.sha;
  const pin = build === null ? '' : ` -s -- ${build.sha} ${build.committedAt.slice(0, 10)}`;
  return `curl -fsSL https://raw.githubusercontent.com/SSFSKIM/MAWS/${path}/scripts/install-mawsd.sh | sh${pin}`;
}
/** For a machine that is enrolled already: it ends once the build runs there, asks for no code, and refuses in place of a newer one. */
export const linuxUpdate = (build: { sha: string; committedAt: string }): string => `${linuxInstall(build)} update`;
