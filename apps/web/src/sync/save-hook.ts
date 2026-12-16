// How the project save reaches live sync without the storage layer knowing the editor: the sync
// client registers here while a project syncs, and the disk adapter asks it for headers and reports
// what the server merged.
export type SyncSaveHook = {
	/** Headers that make a save "based on event N" of this project, or null when it does not sync. */
	headers(projectId: string): Record<string, string> | null;
	/** The server's answer to a synced save (JSON text: the new number and any refused changes). */
	saved(projectId: string, body: string): void;
	/** The server no longer knows the save's base: the tab reloads the project's timeline. */
	reload(projectId: string): void;
	/** The tab is reading the project's stored timeline again: its saves wait (they would be based on a timeline the server no longer knows). */
	reloading?(projectId: string): boolean;
};

let hook: SyncSaveHook | null = null;

export function setSyncSaveHook(next: SyncSaveHook | null): void {
	hook = next;
}

export function syncSaveHook(): SyncSaveHook | null {
	return hook;
}
