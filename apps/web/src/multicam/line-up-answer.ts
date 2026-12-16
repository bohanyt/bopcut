// What the server found about recordings that were compared (line-up-server.ts), for the editor and for drafts.
import type { FoundPlace } from "./line-up-clips";

export type LinedRecording = {
	/** The media id. */
	id: string;
	/** Recordings with the same number line up with each other. */
	group: number;
	/** Where it starts, in seconds from the start of its group's first one. */
	at: number;
	/** Seconds it gets ahead over the part it shares with the recording it was compared with. */
	drift?: number;
	/** 0 to 1: how many of the places compared agree. */
	agreement?: number;
	/** How far its loud moments are above its quiet ones, in dB. */
	range?: number;
};

/** At most this many recordings at once. */
export const MAX_RECORDINGS = 12;

/** Where each recording starts next to `anchor`; null for those that do not line up with it. */
export function placesNextTo(recordings: readonly LinedRecording[], anchor: string): Map<string, FoundPlace> {
	const stays = recordings.find(({ id }) => id === anchor);
	return new Map(recordings.map(({ id, group, at, drift, agreement }) => [
		id, stays && stays.group === group ? { at: at - stays.at, ...(drift !== undefined && { drift }), ...(agreement !== undefined && { agreement }) } : null,
	]));
}
