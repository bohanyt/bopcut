// Changes to a multicam clip (#1816): which angle pieces of it show, and the angles and sounds inside (pure).
import type { ElementRef, SceneTracks, TimelineElement, TimelineTrack, TScene } from "@/timeline";
import { followClipLinks } from "@/timeline/caption-link";
import { angleOf, angleTracks } from "./angles";

/**
 * The tracks with these pieces showing angle `number`, as much as each one's clip has that many. Transitions
 * that go on showing a piece follow. `tracks` itself when nothing changes.
 */
export function withAngle({ tracks, scenes, refs, number }: { tracks: SceneTracks; scenes: readonly TScene[]; refs: readonly ElementRef[]; number: number }): SceneTracks {
	const asked = new Set(refs.map(({ elementId }) => elementId));
	let changed = false;
	const set = <TTrack extends TimelineTrack>(track: TTrack): TTrack => {
		if (!track.elements.some(({ id }) => asked.has(id))) return track;
		return { ...track, elements: track.elements.map((element): TimelineElement => {
			const scene = asked.has(element.id) && element.type === "compound" ? scenes.find(({ id }) => id === element.sceneId) : undefined;
			const angle = scene && angleTracks(scene)[number - 1];
			if (element.type !== "compound" || !angle || angleOf(scene, element)?.number === number) return element;
			changed = true;
			return { ...element, angle: angle.id };
		}) } as TTrack;
	};
	const after = { ...tracks, overlay: tracks.overlay.map(set), main: set(tracks.main), audio: tracks.audio.map(set) };
	return changed ? followClipLinks({ before: tracks, after }) : tracks;
}

const onTracks = (scene: TScene, change: <TTrack extends TimelineTrack>(track: TTrack) => TTrack): TScene => ({
	...scene, updatedAt: new Date(),
	tracks: { ...scene.tracks, overlay: scene.tracks.overlay.map(change), audio: scene.tracks.audio.map(change) },
});

/** Another name for an angle or a sound: the one its track has when the clip is open. */
export const renamedTrack = (scene: TScene, trackId: string, name: string): TScene =>
	onTracks(scene, (track) => (track.id === trackId ? { ...track, name } : track));

/** An angle or a sound heard or not heard, under every piece. */
export const heardTrack = (scene: TScene, trackId: string, heard: boolean): TScene =>
	onTracks(scene, (track) => (track.id === trackId && "muted" in track ? { ...track, muted: !heard } : track));

/** An angle at another place in the order: every piece goes on showing what it showed, under its new number. */
export function movedAngle(scene: TScene, trackId: string, to: number): TScene {
	const ids = angleTracks(scene).map(({ id }) => id);
	const from = ids.indexOf(trackId);
	if (from < 0) return scene;
	const angles = ids.toSpliced(from, 1);
	angles.splice(Math.max(0, Math.min(angles.length, to)), 0, trackId);
	if (angles.every((id, index) => id === ids[index])) return scene;
	return { ...scene, multicam: { angles }, updatedAt: new Date() };
}
