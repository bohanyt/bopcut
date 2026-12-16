// A multicam clip straight from Media (#1816): the recordings are put on a timeline of their own, lined up there
// and made into the clip as those on the project's timeline are (pure). That timeline itself is never stored.
import type { CompoundElement, CreateTimelineElement, ElementRef, SceneTracks, TScene, TimelineElement } from "@/timeline";
import { DEFAULT_NEW_ELEMENT_DURATION } from "@/timeline/creation";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { buildEmptyTrack } from "@/timeline/placement/track-factory";
import { buildDefaultScene } from "@/timeline/scenes";
import { type MediaTime, mediaTimeFromSeconds } from "@/wasm";
import { buildMulticam, type BuiltMulticam } from "./create";

/** `duration` in seconds. */
export type MediaRecording = { id: string; name: string; type: "video" | "audio"; duration?: number };

/** The recordings, each on a track of its own and all starting together: the first video becomes angle 1. */
export function recordingTracks(media: readonly MediaRecording[], newId: () => string): { tracks: SceneTracks; refs: ElementRef[] } {
	const lengths = media.map(({ duration }) => (duration ? mediaTimeFromSeconds({ seconds: duration }) : DEFAULT_NEW_ELEMENT_DURATION));
	// Late enough that none is moved before 0, where its start would be lost: each shares a part with the one next
	// to it, so even the first of a chain starts less than all their lengths before the last.
	const startTime = lengths.reduce((sum, length) => sum + length, 0) as MediaTime;
	const { tracks } = buildDefaultScene({ name: "", isMain: false });
	const refs: ElementRef[] = [];
	for (const [index, { id, name, type }] of media.entries()) {
		const element = { ...buildElementFromMedia({ mediaId: id, mediaType: type, name, duration: lengths[index], startTime }), id: newId() } as TimelineElement;
		const track = { ...buildEmptyTrack({ id: newId(), type }), elements: [element] };
		// Overlay tracks are listed from the top, and the angles are numbered from the bottom.
		if (track.type === "audio") tracks.audio.push(track as SceneTracks["audio"][number]);
		else tracks.overlay.unshift(track as SceneTracks["overlay"][number]);
		refs.push({ trackId: track.id, elementId: element.id });
	}
	return { tracks, refs };
}

export type MulticamFromMedia = Pick<BuiltMulticam, "angles" | "sound"> & {
	/** What is inside the clip: a new scene for the project. */
	scene: TScene;
	/** The clip itself, to be placed: its start time says nothing. */
	piece: Omit<CompoundElement, "id">;
};

/** The multicam clip of the recordings as they are on `tracks`. `scenes`: the project's, for its name. */
export function multicamFromMedia({ scenes, tracks, ...options }: { tracks: SceneTracks } & Omit<Parameters<typeof buildMulticam>[0], "hostSceneId">): MulticamFromMedia {
	const own = { ...buildDefaultScene({ name: "", isMain: false }), tracks };
	const built = buildMulticam({ ...options, scenes: [...scenes, own], hostSceneId: own.id });
	const find = (id: string) => built.scenes.find((scene) => scene.id === id)!;
	// Where the recordings were on that timeline means nothing to the project.
	const { compoundOrigin: _, ...scene } = find(built.sceneId);
	const left = find(own.id).tracks;
	const { id: _id, ...piece } = [...left.overlay, left.main, ...left.audio].flatMap((track): TimelineElement[] => track.elements).find(({ id }) => id === built.compound.elementId) as CompoundElement;
	return { scene, piece, angles: built.angles, sound: built.sound };
}
