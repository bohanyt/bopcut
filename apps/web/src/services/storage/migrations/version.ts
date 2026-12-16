/** The project version this editor writes. Kept apart from the migrations so light pages can read it. */
export const CURRENT_PROJECT_VERSION = 31;

/**
 * The version a project with a multicam clip is stored under, so that a bopcut from before them refuses it
 * instead of showing and exporting the wrong camera. Other projects still open there. The format is that of
 * the current version, so in the editor the project has that one; the next migration starts after this number.
 */
export const MULTICAM_PROJECT_VERSION = 32;

/** The version to store a project with these scenes under, whatever it was stored under before. */
export const storedVersion = (version: number, scenes: readonly { multicam?: unknown }[]): number =>
	scenes.some(({ multicam }) => multicam) ? MULTICAM_PROJECT_VERSION : Math.min(version, CURRENT_PROJECT_VERSION);
