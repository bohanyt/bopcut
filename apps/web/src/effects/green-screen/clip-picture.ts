import { ALL_FORMATS, CanvasSink, Input } from "mediabunny";
import type { EditorCore } from "@/core";
import { asMeant } from "@/media/hdr-picture";
import { isRemoteMediaFile, mediaSource, type MediaFile } from "@/media/media-file";
import { getSourceTimeAtClipTime } from "@/retime";
import type { ImageElement, TimelineElement, VideoElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { guessKeyColor } from "./key-color";

/** Wide enough to find a screen's color. */
export const GUESS_WIDTH = 320;

/** The clips the green screen works on: they have a picture of their own. */
export const hasOwnPicture = (element: TimelineElement | undefined): element is VideoElement | ImageElement =>
	element?.type === "video" || element?.type === "image";

/** A clip's picture as its file has it, before any effect, at most `maxWidth` pixels wide. */
export async function readPicture({ file, type, seconds, maxWidth }: {
	file: MediaFile;
	type: "video" | "image";
	/** Seconds into the file, for a video. */
	seconds: number;
	maxWidth: number;
}): Promise<ImageData> {
	if (type === "image") {
		const blob = isRemoteMediaFile(file) ? await fetch(file.url).then((response) => {
			if (!response.ok) throw new Error(`The picture could not be read (${response.status})`);
			return response.blob();
		}) : file;
		const bitmap = await createImageBitmap(blob);
		try {
			const scale = Math.min(1, maxWidth / bitmap.width);
			return pixelsOf(bitmap, Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
		} finally {
			bitmap.close();
		}
	}
	const input = new Input({ source: mediaSource(file), formats: ALL_FORMATS });
	try {
		const track = await input.getPrimaryVideoTrack();
		if (!track) throw new Error("The clip has no picture");
		const width = Math.min(maxWidth, track.displayWidth);
		const height = Math.max(1, Math.round((width * track.displayHeight) / track.displayWidth));
		const sink = new CanvasSink(track, { width, height, fit: "fill", poolSize: 1, alpha: true });
		const frame = await sink.getCanvas(Math.max(0, seconds, await track.getFirstTimestamp()));
		if (!frame) throw new Error("The clip has no picture at this moment");
		return pixelsOf(await asMeant(track, frame.canvas), width, height);
	} finally {
		input.dispose();
	}
}

/** The color of the screen a media file shows `seconds` into it, or null when it shows none. */
export async function screenColorOf({ media, seconds }: { media: { file?: MediaFile; type: string } | undefined; seconds: number }): Promise<string | null> {
	if (!media?.file || (media.type !== "video" && media.type !== "image")) return null;
	return guessKeyColor(await readPicture({ file: media.file, type: media.type, seconds, maxWidth: GUESS_WIDTH }));
}

function pixelsOf(source: CanvasImageSource, width: number, height: number): ImageData {
	const canvas = new OffscreenCanvas(width, height);
	const context = canvas.getContext("2d", { willReadFrequently: true });
	if (!context) throw new Error("The browser could not read the picture");
	context.drawImage(source, 0, 0, width, height);
	return context.getImageData(0, 0, width, height);
}

/** The picture of a clip in the open project at a moment of the timeline (ticks), or at its nearest end. */
export async function clipPicture({ editor, clip, at, maxWidth }: {
	editor: EditorCore; clip: VideoElement | ImageElement; at: number; maxWidth: number;
}): Promise<ImageData> {
	const file = editor.media.getAssets().find(({ id }) => id === clip.mediaId)?.file;
	if (!file) throw new Error("The clip's media is not loaded");
	const clipTime = Math.min(Math.max(0, at - clip.startTime), Math.max(0, clip.duration - 1));
	const seconds = clip.type === "video"
		? (clip.trimStart + getSourceTimeAtClipTime({ clipTime, trimStart: clip.trimStart, retime: clip.retime })) / TICKS_PER_SECOND
		: 0;
	return readPicture({ file, type: clip.type, seconds, maxWidth });
}
