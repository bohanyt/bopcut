// Locked clips and tracks: the person keeps them as they are, and neither an agent's draft nor a stray
// drag changes them until they are unlocked (pure).
import type { ElementRef, SceneTracks, TimelineElement } from "@/timeline";

/** A clip is locked when it is, or when its track is. */
export function isLockedElement(track: { locked?: boolean } | undefined, element: { locked?: boolean }): boolean {
	return !!(track?.locked || element.locked);
}

type AnyTrack = { id: string; locked?: boolean; elements: TimelineElement[] };
const tracksOf = (tracks: SceneTracks) => [tracks.main, ...tracks.overlay, ...tracks.audio] as AnyTrack[];

/** The IDs of the locked clips in these tracks (locked themselves or on a locked track). */
export function lockedElementIds(tracks: SceneTracks): Set<string> {
	return new Set(tracksOf(tracks).flatMap((track) => track.elements.filter((element) => isLockedElement(track, element)).map(({ id }) => id)));
}

/** How many of a track's clips are locked (all of them on a locked track). */
export function lockedClipCount(track: { locked?: boolean; elements: readonly { locked?: boolean }[] }): number {
	return track.elements.filter((element) => isLockedElement(track, element)).length;
}

/** The references that point at locked clips. */
export function lockedRefs(tracks: SceneTracks, refs: readonly ElementRef[]): ElementRef[] {
	const all = tracksOf(tracks);
	return refs.filter(({ trackId, elementId }) => {
		const track = all.find(({ id }) => id === trackId);
		const element = track?.elements.find(({ id }) => id === elementId);
		return !!element && isLockedElement(track, element);
	});
}

/** The error an agent gets for a locked clip. */
export function lockedClipError(element: { agentId?: string; name: string; id: string }): Error {
	return new Error(`locked: ${element.agentId ?? element.name} (${element.id}) is locked in the editor; ask the person to unlock it`);
}
