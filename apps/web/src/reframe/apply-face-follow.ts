import { TracksSnapshotCommand } from "@/commands/timeline";
import type { EditorCore } from "@/core";
import { getVisibleElementsWithBounds } from "@/preview/element-bounds";
import { isLockedElement } from "@/timeline/lock";
import type { ElementRef, SceneTracks, TimelineTrack } from "@/timeline/types";
import { TICKS_PER_SECOND } from "@/wasm";
import { canFollowFace, followedElement, followFrame, planForClip, replacedTransformKeys, traceFace, type FollowFailure, type FrameRequest } from "./follow-trace";
import type { GrayFrame } from "./point-track";
import type { MediaFile } from "@/media/media-file";
import { readGrayFrames } from "./read-frames";

export { canFollowFace, type FollowFailure } from "./follow-trace";

/** Why a follow from the editor did not change the clip: the trace's reasons, or stopped by the person. */
export type FaceFollowFailure = FollowFailure | "stopped";

/**
 * Follows the face under `point` (canvas pixels, at the playhead) through the whole clip and writes
 * the clip's zoom and position keyframes, so the face stays at the centre of its window, in one Undo
 * step. The facecam's part of the picture bounds the window, so it never shows the game around it.
 * A clip without a window fills the frame and keeps the face at its centre, as far as the picture reaches.
 * `replacedKeys`: the moments the clip had its own transform keyframes, which the follow's replace.
 */
export async function followFace(editor: EditorCore, { clip, point, signal, onProgress, readFrames = readGrayFrames }: {
	clip: ElementRef;
	point: { x: number; y: number };
	signal?: AbortSignal;
	onProgress?: (done: number, total: number) => void;
	readFrames?: (request: FrameRequest & { file: MediaFile }) => Promise<GrayFrame[]>;
}): Promise<{ ok: true; keys: number; zoom: number; lostShare: number; inWindow: boolean; replacedKeys: number } | { ok: false; reason: FaceFollowFailure }> {
	const canvas = editor.project.getCanvasSize();
	const found = editor.timeline.getElementsWithTracks({ elements: [clip] })[0]?.element;
	if (!canFollowFace(found)) return { ok: false, reason: "not-video" };
	const element = found;
	const asset = editor.media.getAssets().find(({ id }) => id === element.mediaId);
	if (!asset?.file || !asset.width || !asset.height) return { ok: false, reason: "no-media" };
	const media = { width: asset.width, height: asset.height };

	// The clicked point, through the clip as it is drawn at the playhead (keyframes included).
	const time = editor.playback.getCurrentTime();
	const [entry] = getVisibleElementsWithBounds({
		tracks: editor.scenes.getActiveScene().tracks, currentTime: time, canvasSize: canvas,
		mediaAssets: editor.media.getAssets(), onlyElements: [clip],
	});
	if (!entry) return { ok: false, reason: "outside" };
	const { bounds } = entry;
	// A flipped clip has a size below 0: its picture runs the other way.
	const seed = {
		x: (point.x - (bounds.cx - bounds.width / 2)) / bounds.width,
		y: (point.y - (bounds.cy - bounds.height / 2)) / bounds.height,
	};
	const { allowed } = followFrame({ element, media, canvas, localTime: time - element.startTime });
	if (seed.x < allowed.x || seed.x > allowed.x + allowed.width || seed.y < allowed.y || seed.y > allowed.y + allowed.height) {
		return { ok: false, reason: "outside" };
	}
	const file = asset.file;
	let plan: Awaited<ReturnType<typeof traceFace>>;
	try {
		plan = await traceFace({
			element, media, canvas, seed, seedLocal: (time - element.startTime) / TICKS_PER_SECOND,
			readFrames: (request) => readFrames({ ...request, file }), signal, onProgress,
		});
	} catch (error) {
		if (signal?.aborted) return { ok: false, reason: "stopped" };
		throw error;
	}
	// Stopped as the last frames came in: nothing changes.
	if (signal?.aborted) return { ok: false, reason: "stopped" };
	if (typeof plan === "string") return { ok: false, reason: plan };

	// The timeline may have changed while the frames were read: the clip is replaced as it is now, with the
	// part of the plan it still plays when it was trimmed or cut.
	const scene = editor.scenes.getActiveScene();
	const { element: current, track } = editor.timeline.getElementsWithTracks({ elements: [clip] })[0] ?? {};
	if (!track || !canFollowFace(current) || isLockedElement(track, current)) return { ok: false, reason: "gone" };
	const own = planForClip(current, [{ clip: element, plan }]);
	if (!own) return { ok: false, reason: "gone" };
	const followed = followedElement(current, own);
	const replaced = replacedTransformKeys(current);
	const replace = <T extends TimelineTrack>(candidate: T): T =>
		({ ...candidate, elements: candidate.elements.map((item) => (item.id === element.id ? followed : item)) }) as T;
	const after: SceneTracks = { overlay: scene.tracks.overlay.map(replace), main: replace(scene.tracks.main), audio: scene.tracks.audio.map(replace) };
	editor.command.execute({ command: new TracksSnapshotCommand({ before: scene.tracks, after, ripples: false }) });
	return { ok: true, keys: own.keys.length, zoom: plan.zoom, lostShare: plan.lostShare, inWindow: plan.inWindow, replacedKeys: replaced };
}
