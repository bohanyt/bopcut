// The size of every angle in the frame at once (#1816): a vertical cut of horizontal cameras is set up on the
// recordings inside the clip, so each piece has it whatever angle it shows.
import { hasKeyframesForPath } from "@/animation";
import type { EditorCore } from "@/core";
import { fillScale, resizeUniformly } from "@/media/fill-scale";
import type { TimelineElement, TimelineTrack, TScene, VideoElement } from "@/timeline";
import { recordHumanTrackEdit } from "@/timeline/human-fields";
import { isLockedElement } from "@/timeline/lock";
import { angleTracks } from "./angles";

type Size = { width: number; height: number };
type InFrame = { canvas: Size | null; sizeOf: (mediaId: string) => Partial<Size> | null | undefined };

const SCALE_X = "transform.scaleX", SCALE_Y = "transform.scaleY";
export const SIZE_FIELDS = [`params.${SCALE_X}`, `params.${SCALE_Y}`];
const scaleOf = (clip: VideoElement, key: string) => (typeof clip.params[key] === "number" ? clip.params[key] : 1);

/** Whether the size of the clip is animated: its keyframes decide, so it is not sized here. */
export const hasSizeKeys = ({ animations }: VideoElement): boolean => [SCALE_X, SCALE_Y].some((propertyPath) => hasKeyframesForPath({ animations, propertyPath }));

/** The recordings of the angles with the scale at which each covers the frame; none of one whose size is animated, or not known. */
function anglePictures(scene: TScene, { canvas, sizeOf }: InFrame): { track: TimelineTrack; clip: VideoElement; cover: number }[] {
	return angleTracks(scene).flatMap((track) => track.elements.flatMap((clip) => {
		if (clip.type !== "video" || hasSizeKeys(clip)) return [];
		const cover = fillScale({ media: sizeOf(clip.mediaId), canvas });
		return cover === null ? [] : [{ track, clip, cover }];
	}));
}

/** Whether a camera has another shape than the frame, so that it either leaves bars or is cropped. */
export const anglesCanFill = (scene: TScene, inFrame: InFrame): boolean => anglePictures(scene, inFrame).some(({ cover }) => cover > 1.001);

/**
 * The scene with every angle covering the whole frame (`fill`), or whole inside it. Locked recordings and those
 * in `keep` stay as they are, as do mirroring and place. The scene itself when nothing changes.
 */
export function sizedAngles(scene: TScene, { fill, keep, ...inFrame }: InFrame & { fill: boolean; keep?: (clip: VideoElement) => boolean }): TScene {
	const sized = new Map<string, TimelineElement>();
	for (const { track, clip, cover } of anglePictures(scene, inFrame)) {
		const now = { x: scaleOf(clip, SCALE_X), y: scaleOf(clip, SCALE_Y) };
		const next = resizeUniformly({ ...now, size: fill ? cover : 1 });
		if (Math.abs(next.x - now.x) <= 1e-6 && Math.abs(next.y - now.y) <= 1e-6) continue;
		if (!isLockedElement(track, clip) && !keep?.(clip)) sized.set(clip.id, { ...clip, params: { ...clip.params, [SCALE_X]: next.x, [SCALE_Y]: next.y } });
	}
	if (sized.size === 0) return scene;
	const overlay = scene.tracks.overlay.map((track) => (track.elements.some(({ id }) => sized.has(id))
		? { ...track, elements: track.elements.map((element) => sized.get(element.id) ?? element) } as typeof track : track));
	return { ...scene, tracks: { ...scene.tracks, overlay }, updatedAt: new Date() };
}

/** The same as the person's own change, which an agent's draft then keeps. */
export function sizedByPerson(scene: TScene, options: Parameters<typeof sizedAngles>[1]): TScene {
	const after = sizedAngles(scene, options);
	return after === scene ? scene : { ...after, tracks: recordHumanTrackEdit(scene.tracks, after.tracks) };
}

/** The open project's frame, and the picture size of its files. */
export const inFrameOf = (editor: EditorCore): InFrame => ({
	canvas: editor.project.getCanvasSizeOrNull(),
	sizeOf: (mediaId) => editor.media.getAssets().find(({ id }) => id === mediaId),
});

/** Sizes every angle of the clip with this content, in one Undo step. */
export function sizeAngles(editor: EditorCore, sceneId: string, fill: boolean): void {
	editor.timeline.changeMulticam({ sceneId, change: (scene) => sizedByPerson(scene, { ...inFrameOf(editor), fill }) });
}
