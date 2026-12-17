// The pictures of a template on its card: 16 moments of it side by side in one WebP, close around the design.
import type { MediaAsset } from "@/media/types";
import { releaseMediaAssetUrls } from "@/media/url-release";
import { CanvasRenderer } from "@/services/renderer/canvas-renderer";
import { buildScene } from "@/services/renderer/scene-builder";
import type { SceneTracks } from "@/timeline";
import { buildEmptyTrack } from "@/timeline/placement/track-factory";
import { DEFAULT_FPS } from "@/fps/defaults";
import { mediaTimeFromSeconds } from "@/wasm";
import type { Frame } from "./definition";
import { TEMPLATE_LIMITS, type TemplateFile } from "./file";
import { buildOwnTemplate, picturesAsNamed } from "./build-own";
import { pictureFile } from "./pictures";
import { STRIP_BACKGROUND, STRIP_FRAMES, stripMoments } from "./strip-look";

/** The longest side of one picture. */
const LONGEST = 320;
/** How large a frame is drawn before it is cut to the design, along its longest side. */
const DRAWN = 960;
/** At least this much of the frame's width shows, and this much is left free around the design. */
const LEAST = 0.34, AROUND = 0.06;

type Box = { left: number; top: number; right: number; bottom: number };

/** The box around everything in a picture that is not its background, in pixels; null when it is all background. */
export function drawnBox(data: Uint8ClampedArray, width: number, height: number, background: readonly [number, number, number]): Box | null {
	let [left, top, right, bottom] = [width, height, -1, -1];
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const at = (y * width + x) * 4;
			if (Math.abs(data[at] - background[0]) + Math.abs(data[at + 1] - background[1]) + Math.abs(data[at + 2] - background[2]) < 24) continue;
			if (x < left) left = x;
			if (x > right) right = x;
			if (y < top) top = y;
			bottom = y;
		}
	}
	return right < 0 ? null : { left, top, right: right + 1, bottom: bottom + 1 };
}

/** The part of the frame to show: around all the boxes, as wide for its height as the frame is. */
export function cropAround(boxes: readonly (Box | null)[], { width, height }: Frame): { x: number; y: number; width: number; height: number } {
	const found = boxes.filter((box) => box !== null);
	if (found.length === 0) return { x: 0, y: 0, width, height };
	const [left, top] = [Math.min(...found.map((box) => box.left)), Math.min(...found.map((box) => box.top))];
	const [right, bottom] = [Math.max(...found.map((box) => box.right)), Math.max(...found.map((box) => box.bottom))];
	const share = Math.min(1, Math.max(LEAST, (right - left) / width + 2 * AROUND, (bottom - top) / height + 2 * AROUND));
	const within = (middle: number, size: number, whole: number) => Math.min(whole - size, Math.max(0, middle - size / 2));
	return { x: within((left + right) / 2, share * width, width), y: within((top + bottom) / 2, share * height, height), width: share * width, height: share * height };
}

const hexChannels = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];

/** The strip of a template file as a data URL, `duration` seconds long or as long as it is; undefined when the browser cannot write WebP or it is too large. */
export async function drawStrip(file: TemplateFile, { duration = file.duration, shouldStop = () => false }: { duration?: number; shouldStop?: () => boolean } = {}): Promise<string | undefined> {
	const { frame } = file;
	const { scene, element } = buildOwnTemplate({ file, hash: "", media: picturesAsNamed(file), frame, duration });
	const layer = { ...buildEmptyTrack({ id: "strip", type: "video" }), elements: [element] };
	const tracks = { overlay: [layer], main: buildEmptyTrack({ id: "main", type: "video" }), audio: [] } as unknown as SceneTracks;
	// Its pictures as they are in the file: it is drawn without a project.
	const mediaAssets = Object.entries(file.pictures ?? {}).map(([id, picture]): MediaAsset => {
		const source = pictureFile(picture, id);
		return { id, name: source.name, type: "image", file: source, url: URL.createObjectURL(source) };
	});
	const tree = buildScene({ tracks, mediaAssets, duration: element.duration, canvasSize: frame, background: { type: "color", color: STRIP_BACKGROUND }, scenes: [scene] });
	const renderScale = Math.min(1, DRAWN / Math.max(frame.width, frame.height));
	const renderer = new CanvasRenderer({ width: frame.width, height: frame.height, fps: DEFAULT_FPS, renderScale, exactFrames: true });
	const copy = (source: CanvasImageSource & { width: number; height: number }) => {
		const canvas = document.createElement("canvas");
		canvas.width = source.width;
		canvas.height = source.height;
		const context = canvas.getContext("2d", { willReadFrequently: true })!;
		context.drawImage(source, 0, 0);
		return { canvas, context };
	};
	const pictures: ReturnType<typeof copy>[] = [];
	try {
		for (const seconds of stripMoments({ duration, in: file.in, out: file.out })) {
			if (shouldStop()) return undefined;
			await renderer.render({ node: tree, time: mediaTimeFromSeconds({ seconds }) });
			pictures.push(copy(renderer.getOutputCanvas()));
		}
	} finally {
		renderer.videoCache.clear();
		mediaAssets.forEach(releaseMediaAssetUrls);
	}
	const { width, height } = pictures[0].canvas;
	const background = hexChannels(STRIP_BACKGROUND);
	const part = cropAround(pictures.map(({ context }) => drawnBox(context.getImageData(0, 0, width, height).data, width, height, background)), { width, height });
	const scale = LONGEST / Math.max(width, height);
	const strip = document.createElement("canvas");
	const [wide, high] = [Math.round(width * scale), Math.round(height * scale)];
	strip.width = wide * STRIP_FRAMES;
	strip.height = high;
	const context = strip.getContext("2d")!;
	context.imageSmoothingQuality = "high";
	for (const [index, { canvas }] of pictures.entries()) context.drawImage(canvas, part.x, part.y, part.width, part.height, index * wide, 0, wide, high);
	for (const quality of [0.8, 0.5]) {
		const url = strip.toDataURL("image/webp", quality);
		if (!url.startsWith("data:image/webp")) return undefined;
		if (url.length <= TEMPLATE_LIMITS.strip) return url;
	}
	return undefined;
}
