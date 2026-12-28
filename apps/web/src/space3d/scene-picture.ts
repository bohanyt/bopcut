// A picture of the project that a 3D scene is lit by or wet from, not one it shows as a clip: the 360° photo of a
// `surroundings` light, the mask of a wet ground (lights.ts). Its pixels are read once, the first time a frame needs them.
import { aboveAndBelow, isBrightPicture, type StoredPicture, WIDEST_KEPT } from "@/model3d/hdr";
import { type MediaFile, wholeMediaFile } from "@/media/media-file";

export class ScenePicture {
	/** Its pixels, once read. */
	pixels: StoredPicture | undefined;
	private reading: Promise<StoredPicture> | null = null;
	private halves: ReturnType<typeof aboveAndBelow> | undefined;

	constructor(readonly mediaId: string, private readonly file: MediaFile, /** It holds light brighter than white (model3d/hdr.ts). */ readonly bright: boolean) {}

	/** Reads the file; every later call gets the same pixels. A read that failed is tried again by the next call. */
	read(): Promise<StoredPicture> {
		this.reading ??= wholeMediaFile(this.file).then((file) => readPixels(file, this.bright)).then((pixels) => (this.pixels = pixels)).catch((error) => {
			this.reading = null;
			throw error;
		});
		return this.reading;
	}

	/** Its color above the horizon and below it, as a photo of a place; undefined until it is read. */
	get colors(): ReturnType<typeof aboveAndBelow> | undefined {
		return this.pixels && (this.halves ??= aboveAndBelow(this.pixels));
	}

	/** What stands for it where a scene is written out to see whether its picture changed. */
	toJSON(): string {
		return this.mediaId;
	}
}

/** The pixels of a picture file. An `.hdr` as it is kept comes whole, each byte as stored; another one no wider than `WIDEST_KEPT`. */
async function readPixels(file: Blob, bright: boolean): Promise<StoredPicture> {
	const decoded = await createImageBitmap(file, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
	try {
		const times = bright ? 1 : Math.min(1, WIDEST_KEPT / decoded.width);
		const [width, height] = [Math.max(1, Math.round(decoded.width * times)), Math.max(1, Math.round(decoded.height * times))];
		const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
		if (!context) throw new Error("Could not read the picture of a 3D scene");
		context.imageSmoothingQuality = "high";
		context.drawImage(decoded, 0, 0, width, height);
		return { width, height, rgba: context.getImageData(0, 0, width, height).data, bright };
	} finally {
		decoded.close();
	}
}

const pictures = new WeakMap<MediaFile, ScenePicture>();

/**
 * The picture of a media file: the same one each time a scene is built, so it is read once. What an `.hdr` is kept as
 * is known by the name of its file, which stays whatever the media is called in the project.
 */
export function scenePictureOf({ id, file }: { id: string; file: MediaFile }): ScenePicture {
	let picture = pictures.get(file);
	if (!picture) pictures.set(file, picture = new ScenePicture(id, file, isBrightPicture(file)));
	return picture;
}
