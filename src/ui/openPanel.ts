import type { PanelId } from './dock';

let opener: ((id: PanelId) => void) | null = null;

/** Lets a panel bring up another one; the dock is only known to the workspace. */
export const setPanelOpener = (open: typeof opener): void => { opener = open; };
export const openPanel = (id: PanelId): void => opener?.(id);
