import { type ColorCube, readCubeFile } from "@/effects/lut/cube";
import { type MediaFile, wholeMediaFile } from "@/media/media-file";

/** A LUT of the project, read once the first time a frame needs it. */
export class LutFile {
	/** Its colors, once read. */
	cube: ColorCube | undefined;
	private reading: Promise<ColorCube> | null = null;

	constructor(readonly mediaId: string, private readonly file: MediaFile) {}

	/** Reads the file; every later call gets the same colors. A read that failed is tried again by the next call. */
	read(): Promise<ColorCube> {
		this.reading ??= wholeMediaFile(this.file).then(readCubeFile).then((cube) => (this.cube = cube)).catch((error) => {
			this.reading = null;
			throw error;
		});
		return this.reading;
	}

	/** What stands for it where a clip's settings are written out to see whether they changed. */
	toJSON(): string {
		return this.mediaId;
	}
}

const files = new WeakMap<MediaFile, LutFile>();

/** The LUT of a media file: the same one each time a scene is built, so it is read once. */
export function lutFileOf({ id, file }: { id: string; file: MediaFile }): LutFile {
	let lut = files.get(file);
	if (!lut) files.set(file, lut = new LutFile(id, file));
	return lut;
}
