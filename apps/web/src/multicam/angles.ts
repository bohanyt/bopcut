// Multicam clips (#1816): a compound clip whose scene has a track per angle. Each piece of it on the timeline
// says which angle shows; the sound, and every track that is no angle, is the same under all of them (pure).
import type { AudioTrack, CompoundElement, SceneTracks, TimelineElement, TScene, VideoTrack } from "@/timeline/types";

/** At most this many angles in one multicam clip. */
export const MAX_ANGLES = 9;

type AngleScene = Pick<TScene, "tracks" | "multicam">;
type Piece = Pick<CompoundElement, "angle">;

/**
 * The tracks of the scene's angles, in number order. Empty for a scene that is no multicam clip. Never hidden:
 * hiding one while the clip is open is a way to see the one below it, and the pieces go on as they were.
 */
export function angleTracks({ tracks, multicam }: AngleScene): VideoTrack[] {
	if (!Array.isArray(multicam?.angles)) return [];
	const overlay = new Map(tracks.overlay.map((track) => [track.id, track]));
	return [...new Set(multicam.angles)].flatMap((id) => {
		const track = overlay.get(id);
		return track?.type === "video" ? [track.hidden ? { ...track, hidden: false } : track] : [];
	});
}

/** Whether the scene is the content of a multicam clip: it has at least one angle. */
export const isMulticamScene = (scene: AngleScene | undefined): boolean => !!scene && angleTracks(scene).length > 0;

/** The angle a piece shows: the one it names, else the first. Null in an ordinary compound clip. */
export function angleOf(scene: AngleScene, { angle }: Piece): { number: number; track: VideoTrack } | null {
	const angles = angleTracks(scene);
	if (angles.length === 0) return null;
	const index = Math.max(0, angles.findIndex(({ id }) => id === angle));
	return { number: index + 1, track: angles[index] };
}

const shownTracks = new WeakMap<SceneTracks, Map<string, SceneTracks>>();

/**
 * The scene's tracks as a piece shows them: the other angles are hidden tracks. For the picture only: a hidden
 * track makes no sound, and an angle is heard whether it shows or not.
 */
export function tracksShownBy(scene: AngleScene, piece: Piece): SceneTracks {
	const shown = angleOf(scene, piece);
	if (!shown) return scene.tracks;
	const others = new Set(scene.multicam!.angles.filter((id) => id !== shown.track.id));
	const known = shownTracks.get(scene.tracks) ?? new Map<string, SceneTracks>();
	shownTracks.set(scene.tracks, known);
	const key = [shown.track.id, ...others].join();
	const tracks = known.get(key) ?? { ...scene.tracks, overlay: scene.tracks.overlay.map((track) => (others.has(track.id) ? { ...track, hidden: true } : track.id === shown.track.id ? shown.track : track)) };
	known.set(key, tracks);
	return tracks;
}

/** The scene's tracks as they are heard: every angle, also one that is hidden while the clip is open. */
export function tracksHeard(scene: AngleScene): SceneTracks {
	const angles = new Map(angleTracks(scene).map((track) => [track.id, track]));
	if (!scene.tracks.overlay.some((track) => angles.has(track.id) && track.hidden)) return scene.tracks;
	return { ...scene.tracks, overlay: scene.tracks.overlay.map((track) => angles.get(track.id) ?? track) };
}

/** The angles and sounds that are heard under every piece. `hasAudio`: whether a medium has sound. */
export const heardTracks = (scene: AngleScene, hasAudio: (mediaId: string) => boolean): (VideoTrack | AudioTrack)[] =>
	[...angleTracks(scene), ...scene.tracks.audio].filter((track) => !track.muted && trackHasSound(track, hasAudio));

/** Whether anything on an angle or a sound track can be heard. */
export const trackHasSound = ({ elements }: VideoTrack | AudioTrack, hasAudio: (mediaId: string) => boolean): boolean =>
	elements.some((element) => !("mediaId" in element) || hasAudio(element.mediaId));

/** The scene as a piece shows it (see tracksShownBy). */
export function sceneShownBy<TAngleScene extends AngleScene>(scene: TAngleScene, piece: Piece): TAngleScene {
	const tracks = tracksShownBy(scene, piece);
	return tracks === scene.tracks ? scene : { ...scene, tracks };
}

/** Whether a piece shows this track of the scene. */
export const showsTrack = (scene: AngleScene, piece: Piece, trackId: string): boolean =>
	!angleTracks(scene).some(({ id }) => id === trackId) || angleOf(scene, piece)!.track.id === trackId;

/** From where to where the angle a piece shows has a recording, in the scene's time. Null in an ordinary compound clip. */
export function angleSpan(scene: AngleScene, piece: Piece): { from: number; to: number } | null {
	const elements = angleOf(scene, piece)?.track.elements;
	if (!elements?.length) return null;
	return {
		from: Math.min(...elements.map(({ startTime }) => startTime)),
		to: Math.max(...elements.map(({ startTime, duration }) => startTime + duration)),
	};
}

/** The same for any clip on the timeline: null for one that is no piece of a multicam clip. */
export function shownSpan(element: TimelineElement, scenes: readonly TScene[] | undefined): { from: number; to: number } | null {
	const scene = element.type === "compound" ? scenes?.find(({ id }) => id === element.sceneId) : undefined;
	return scene && element.type === "compound" ? angleSpan(scene, element) : null;
}

/**
 * Where a piece has no picture because its angle was not recorded then, from the start of the piece. Empty for
 * an ordinary compound clip. `angle`: as if it showed that one.
 */
export function partsWithoutPicture(scene: AngleScene, piece: Pick<CompoundElement, "angle" | "trimStart" | "duration">): { from: number; to: number }[] {
	const shown = angleOf(scene, piece);
	if (!shown) return [];
	const { trimStart, duration } = piece;
	const gaps: { from: number; to: number }[] = [];
	let at = 0;
	for (const { startTime, duration: length } of [...shown.track.elements].filter(({ hidden }) => !hidden).sort((a, b) => a.startTime - b.startTime)) {
		const from = Math.min(duration, startTime - trimStart);
		if (from > at) gaps.push({ from: at, to: from });
		at = Math.max(at, startTime + length - trimStart);
	}
	if (at < duration) gaps.push({ from: at, to: duration });
	return gaps;
}

/** Whether the angle was not recorded during any of the piece. */
export function hasNoPicture(scene: AngleScene, piece: Pick<CompoundElement, "angle" | "trimStart" | "duration">): boolean {
	const [gap, more] = partsWithoutPicture(scene, piece);
	return !!gap && !more && gap.from === 0 && gap.to === piece.duration;
}
