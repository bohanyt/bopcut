// Sound effect library types shared by the server, the agent bridge and the UI.
import type { SoundCredit } from "./sound-credit";

/**
 * `library`: the user's own sound folders. `myinstants`: myinstants.com. `openverse`: openverse.org, only
 * sounds whose licence allows commercial use and changes. Neither online source needs an account or key.
 */
export type SfxSource = "library" | "myinstants" | "openverse";
export const SFX_SOURCES: readonly SfxSource[] = ["library", "myinstants", "openverse"];

export type SfxResult = {
	source: SfxSource;
	/** Opaque reference for `get`. */
	ref: string;
	name: string;
	/** Folder names (library) used as tags. */
	tags: string[];
	/** Playable URL for a quick listen. */
	previewUrl: string;
	pageUrl?: string;
	/** Seconds, when known. */
	duration?: number;
	/** Licence and credit, for a sound from Openverse (also once it is saved in the library). */
	credit?: SoundCredit;
};

/** A sound saved under AGENT_FILES_ROOT, ready to use as an asset `path`. */
export type SfxFile = {
	path: string;
	name: string;
	source: SfxSource;
	pageUrl?: string;
	credit?: SoundCredit;
	cached: boolean;
};
