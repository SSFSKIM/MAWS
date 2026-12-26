// The actions this window offers: all of them in a development build and under the end-to-end harness, which main says in
// the page's address (`developer=1`, src/main/window.ts), and in a packaged app all but `DEVELOPER_ACTIONS`.
import { DEVELOPER_ACTIONS, type ActionId } from '@shared/keymap/actions';

export const developerPage = (dev: boolean, search: string): boolean => dev || new URLSearchParams(search).get('developer') === '1';
export const offered = (id: ActionId, developer: boolean = developerPage(import.meta.env.DEV, location.search)): boolean => developer || !DEVELOPER_ACTIONS.has(id);
