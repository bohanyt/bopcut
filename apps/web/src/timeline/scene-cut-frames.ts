import { ALL_FORMATS, CanvasSink, Input } from "mediabunny";
import { mediaSource, type MediaFile } from "@/media/media-file";
import { SCENE_FRAME_WIDTH, sceneSignalBuilder, type SceneSignal } from "./scene-cuts";

/**
 * What the scene detector needs of a video at the given source times (seconds, in order): each frame is
 * decoded once, made small and grey, and dropped, so a long clip does not fill the memory.
 */
export async function readSceneSignal({ file, times, signal, onProgress }: {
	file: MediaFile;
	times: number[];
	signal?: AbortSignal;
	onProgress?: (done: number, total: number) => void;
}): Promise<SceneSignal> {
	const input = new Input({ source: mediaSource(file), formats: ALL_FORMATS });
	try {
		const track = await input.getPrimaryVideoTrack();
		if (!track) throw new Error("The clip has no picture");
		const width = Math.max(2, Math.min(SCENE_FRAME_WIDTH, track.displayWidth));
		const height = Math.max(2, Math.round((width * track.displayHeight) / track.displayWidth));
		const sink = new CanvasSink(track, { width, height, fit: "fill", poolSize: 2 });
		const builder = sceneSignalBuilder();
		const grey = new Uint8Array(width * height);
		let done = 0;
		for await (const wrapped of sink.canvasesAtTimestamps(times)) {
			signal?.throwIfAborted();
			const context = wrapped?.canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
			if (context) {
				const { data: rgba } = context.getImageData(0, 0, width, height);
				for (let pixel = 0; pixel < grey.length; pixel++) {
					grey[pixel] = (rgba[pixel * 4] * 299 + rgba[pixel * 4 + 1] * 587 + rgba[pixel * 4 + 2] * 114) / 1000;
				}
			}
			// No frame at this time: the picture before it stays (black before the first), so a gap adds no change;
			// black in the middle would make a cut at each end of it.
			builder.add(grey, width, height);
			done++;
			if (done % 30 === 0 || done === times.length) onProgress?.(done, times.length);
		}
		return builder.done();
	} finally {
		input.dispose();
	}
}
