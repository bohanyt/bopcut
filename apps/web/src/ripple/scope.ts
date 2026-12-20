import type { SceneTracks } from "@/timeline/types";

/**
 * Where an edit closes the gap it leaves: nowhere, on Main only (new Editing projects start so, see
 * timeline/ripple-mode), or on any track it edits.
 */
export type RippleScope = "off" | "main" | "all";

export const ripplesOn = (scope: RippleScope, tracks: SceneTracks, trackId: string): boolean =>
	scope === "all" || (scope === "main" && trackId === tracks.main.id);
