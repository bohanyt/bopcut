"use client";

import { ALL_FORMATS, CanvasSink, Input } from "mediabunny";
import { mediaSource, type MediaFile } from "@/media/media-file";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import type { EditorCore } from "@/core";
import { frameRateToFloat } from "@/fps/utils";
import { getSourceTimeAtClipTime } from "@/retime";
import { generateUUID } from "@/utils/id";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";
import { DEFAULT_FREEZE_SECONDS, findVideoClip, freezeFrameTracks, stillFileName } from "./freeze-frame";
import { isLockedElement } from "./lock";

/** The frame a video shows at `time` (seconds of the file), at its full size, as a PNG. */
export async function readFrameImage({ file, time }: { file: MediaFile; time: number }): Promise<Blob> {
	const input = new Input({ source: mediaSource(file), formats: ALL_FORMATS });
	try {
		const track = await input.getPrimaryVideoTrack();
		if (!track) throw new Error("The clip has no picture to freeze");
		const frame = await new CanvasSink(track, { poolSize: 1 }).getCanvas(Math.max(0, time));
		if (!frame) throw new Error("The clip has no picture at this moment");
		const canvas = frame.canvas;
		if ("convertToBlob" in canvas) return await canvas.convertToBlob({ type: "image/png" });
		return await new Promise<Blob>((resolve, reject) => {
			canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The frame could not be saved"))), "image/png");
		});
	} finally {
		input.dispose();
	}
}

export type FreezeOutcome = "done" | "noClip" | "locked" | "failed";

/**
 * Freezes the frame at the playhead of the selected video clip: the still is saved as image media and
 * held for two seconds, as one Undo step. With ripple editing on, every track makes room for it.
 */
export async function freezeFrameAtPlayhead(editor: EditorCore, { seconds = DEFAULT_FREEZE_SECONDS }: { seconds?: number } = {}): Promise<FreezeOutcome> {
	const at = editor.playback.getCurrentTime();
	const scene = editor.scenes.getActiveSceneOrNull();
	const project = editor.project.getActiveOrNull();
	if (!scene || !project) return "noClip";
	const target = editor.selection.getSelectedElements()
		.map((ref) => ({ ref, clip: findVideoClip(scene.tracks, ref.trackId, ref.elementId) }))
		.find(({ clip }) => clip && at >= clip.startTime && at < clip.startTime + clip.duration);
	if (!target?.clip) return "noClip";
	const { ref, clip } = target;
	if (isLockedElement([...scene.tracks.overlay, scene.tracks.main, ...scene.tracks.audio].find((track) => track.id === ref.trackId), clip)) return "locked";
	const asset = editor.media.getAssets().find(({ id }) => id === clip.mediaId);
	if (!asset?.file) return "failed";
	const session = editor.media.startImport();
	if (!session) return "failed";
	try {
		const clipSeconds = (at - clip.startTime) / TICKS_PER_SECOND;
		const sourceSeconds = (clip.trimStart + getSourceTimeAtClipTime({ clipTime: clipSeconds * TICKS_PER_SECOND, trimStart: clip.trimStart, retime: clip.retime })) / TICKS_PER_SECOND;
		const png = await readFrameImage({ file: asset.file, time: sourceSeconds });
		const name = stillFileName(clip.name, sourceSeconds);
		const still = await editor.media.importFile({ session, file: new File([png], name, { type: "image/png" }), ratchetFps: false });
		if (!still) return "failed";
		// The timeline as it is now: it may have changed while the frame was read.
		const tracks = editor.scenes.getActiveScene().tracks;
		const frame = TICKS_PER_SECOND / frameRateToFloat(project.settings.fps);
		const duration = Math.max(frame, Math.round((seconds * TICKS_PER_SECOND) / frame) * frame) as MediaTime;
		const result = freezeFrameTracks({
			tracks, trackId: ref.trackId, elementId: ref.elementId, at, duration, mediaId: still.id, newId: generateUUID,
			ripple: editor.command.isRippleEnabled,
		});
		if (!result) return "noClip";
		editor.command.execute({
			command: new TracksSnapshotCommand({
				before: tracks, after: result.tracks, ripples: false,
				selectedElements: [{ trackId: ref.trackId, elementId: result.stillId }],
			}),
		});
		return "done";
	} catch (error) {
		console.error("Freeze frame failed:", error);
		return "failed";
	}
}
