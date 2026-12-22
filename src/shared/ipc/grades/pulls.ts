// OX9 grade of `pulls.*` (`../grades.ts`): the app's own, on the Mac whose GitHub login they use. No remote caller holds
// `client`, so the endpoint refuses every one, reading included: the login reads every private repository. The router's
// guard (`APP_PAGE_ONLY`, src/main/files/open-file.ts) then refuses every caller but a live page of the app's window.
import type { GradeSpec } from '../grades';

export const grades = 'client' as const satisfies GradeSpec;
