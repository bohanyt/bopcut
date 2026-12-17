// The pictures of a design on their way into a template's file: as they are when they are small and say nothing
// more than they show, else drawn again.
import { wholeMediaFile } from "@/media/media-file";
import { isBeyondBox, shapeOf } from "@/media/picture-box";
import type { MediaAsset } from "@/media/types";
import type { SceneTracks } from "@/timeline";
import { PICTURE_LIMITS, readPicture, saysMore, type TemplatePicture, toPictureData } from "./picture-data";
import type { SavedPicture, SavedPictures } from "./save";
import { clipList } from "./tracks";

/** The longest side of one that is drawn again: as large as a frame needs it. */
const DRAWN_SIDE = 2048;
/** All pictures of a file together, in bytes: in base64 they leave room for the clips and the moving card. */
const ALL_BYTES = 4.5 * 1024 * 1024;
/** Below it a picture is not worth keeping. */
const SMALLEST_SIDE = 64;

/** A picture of Media that cannot be read, by its name. */
export class PictureUnreadable extends Error {}

type Loaded = { image: CanvasImageSource; width: number; height: number };
export type LoadPicture = (file: File) => Promise<Loaded>;

async function loadPicture(file: File): Promise<Loaded> {
	const url = URL.createObjectURL(file);
	try {
		const image = new Image();
		await new Promise<void>((resolve, reject) => {
			image.onload = () => resolve();
			image.onerror = () => reject(new Error("not a picture"));
			image.src = url;
		});
		if (!image.naturalWidth || !image.naturalHeight) throw new Error("a picture without a size");
		// Decoded while its file is there.
		await image.decode();
		return { image, width: image.naturalWidth, height: image.naturalHeight };
	} finally {
		URL.revokeObjectURL(url);
	}
}

function drawn({ image, width, height }: Loaded, longest: number) {
	const share = Math.min(1, longest / Math.max(width, height));
	const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * share)), Math.max(1, Math.round(height * share)));
	const context = canvas.getContext("2d");
	if (!context) throw new Error("no canvas");
	context.drawImage(image, 0, 0, canvas.width, canvas.height);
	return { canvas, context };
}

/** Whether something behind the picture would show through it. */
function isClear(loaded: Loaded): boolean {
	const { canvas, context } = drawn(loaded, 96);
	const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
	for (let at = 3; at < data.length; at += 4) if (data[at] < 250) return true;
	return false;
}

/** `most`: how many bytes it may take. */
async function readOne(asset: MediaAsset, most: number, load: LoadPicture): Promise<SavedPicture> {
	const file = await wholeMediaFile(asset.file);
	const bytes = new Uint8Array(await file.arrayBuffer());
	const found = readPicture(bytes);
	const loaded = await load(file);
	const saved = (type: TemplatePicture["type"], data: Uint8Array): SavedPicture => ({
		picture: { type, data: toPictureData(data), name: asset.name, ...(asset.credit && { credit: asset.credit }) },
		shape: shapeOf(loaded), whole: isBeyondBox(loaded) || (found?.type !== "image/jpeg" && isClear(loaded)),
	});
	if (found && bytes.length <= most && Math.max(found.width, found.height) <= PICTURE_LIMITS.side && !saysMore(bytes)) return saved(found.type, bytes);
	for (let side = Math.min(DRAWN_SIDE, Math.max(loaded.width, loaded.height)); ; side = Math.round(side * 0.7)) {
		const again = new Uint8Array(await (await drawn(loaded, side).canvas.convertToBlob({ type: "image/webp", quality: 0.92 })).arrayBuffer());
		// A browser that cannot write WebP gives a PNG.
		const type = readPicture(again)?.type;
		if (type && again.length <= most) return saved(type, again);
		if (!type || side < SMALLEST_SIDE) throw new Error("cannot be drawn again");
	}
}

/** The pictures these clips show, by media id. Throws `PictureUnreadable` for one that cannot be read. */
export async function readPictures({ tracks, assets, load = loadPicture }: { tracks: SceneTracks; assets: readonly MediaAsset[]; load?: LoadPicture }): Promise<SavedPictures> {
	const ids = new Set(clipList(tracks).flatMap((element) => (element.type === "image" && element.mediaId ? [element.mediaId] : [])));
	const most = Math.min(PICTURE_LIMITS.bytes, Math.floor(ALL_BYTES / Math.max(1, ids.size)));
	const pictures = new Map<string, SavedPicture>();
	// One after another: each is held whole while it is drawn.
	for (const id of ids) {
		const asset = assets.find((candidate) => candidate.id === id);
		try {
			if (!asset) throw new Error("not in the project");
			pictures.set(id, await readOne(asset, most, load));
		} catch (error) {
			console.warn("Could not read a picture for the template:", error);
			throw new PictureUnreadable(asset?.name ?? id);
		}
	}
	return pictures;
}
