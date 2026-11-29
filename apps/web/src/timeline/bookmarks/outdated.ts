// Notes that may no longer apply: the clips they were written about changed after them (pure).
import type { Bookmark, SceneTracks, TimelineElement } from "@/timeline";

/**
 * Why an open note may be outdated:
 * - `elementsGone`: a clip the note points to was deleted or replaced;
 * - `newerMedia`: a clip under the note plays media made after the note (a new recording, say);
 * - `emptySpan`: nothing plays where the note is any more.
 */
export type NoteOutdatedReason = "elementsGone" | "newerMedia" | "emptySpan";

function elementsOf(tracks: SceneTracks): TimelineElement[] {
	return [tracks.main, ...tracks.overlay, ...tracks.audio].flatMap((track): TimelineElement[] => track.elements);
}

/**
 * The reasons an open note may be outdated, none for a resolved note or one without text. `mediaTime`
 * gives a media file's time (ms since 1970), when known.
 */
export function noteOutdatedReasons({ bookmark, tracks, mediaTime }: {
	bookmark: Bookmark;
	tracks: SceneTracks;
	mediaTime: (mediaId: string) => number | undefined;
}): NoteOutdatedReason[] {
	if (!bookmark.note?.trim() || bookmark.resolved) return [];
	const elements = elementsOf(tracks);
	const reasons: NoteOutdatedReason[] = [];
	const ids = new Set(elements.map(({ id }) => id));
	if (bookmark.elementIds?.some((id) => !ids.has(id))) reasons.push("elementsGone");
	const start = bookmark.time;
	const end = start + Math.max(1, bookmark.duration ?? 0);
	const under = elements.filter((element) => element.startTime < end && element.startTime + element.duration > start);
	const written = bookmark.createdAt ? Date.parse(bookmark.createdAt) : Number.NaN;
	if (Number.isFinite(written) && under.some((element) => {
		const made = "mediaId" in element && typeof element.mediaId === "string" ? mediaTime(element.mediaId) : undefined;
		return made !== undefined && made > written;
	})) reasons.push("newerMedia");
	if (!under.length) reasons.push("emptySpan");
	return reasons;
}
