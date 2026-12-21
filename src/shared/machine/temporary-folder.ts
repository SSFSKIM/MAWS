// A folder nobody keeps work in: the system's temporary ones, and the shared scratch folder agents work in. A project
// found there is a scratch one while nobody added it
// (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "The Projects page"). Told by the path alone, so it
// answers for another machine's folder too.
const TEMPORARY = /^(?:(?:\/private)?\/(?:tmp|var\/folders)|\/(?:Users|home)\/[^/]+\/\.local\/share|\/root\/\.local\/share)(?:\/|$)/;

export const isTemporaryFolder = (path: string): boolean => TEMPORARY.test(path);
