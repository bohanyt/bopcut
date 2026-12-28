// Looks into a picture, video or sound the user dropped.
import { lengthOf, openVideo } from "./frames.js";
import { PICTURE } from "./media.js";

/** Answers what `media.add` needs, or throws an Error whose text the user may read. */
export async function openFile(file) {
	const kind = file.type.split("/")[0];
	if (!["image", "video", "audio"].includes(kind))
		throw Error("this kind of file is not supported");
	const url = URL.createObjectURL(file);
	const id = crypto.randomUUID();
	try {
		if (kind === "image") {
			const bitmap = await createImageBitmap(file).catch(() => {
				throw Error("the browser can’t read it");
			});
			const { width, height } = bitmap;
			bitmap.close();
			return { id, name: file.name, what: "image", seconds: PICTURE, url, width, height };
		}
		const opened = await openVideo(url);
		const seconds = await lengthOf(opened);
		// A video file can hold only sound.
		const { videoWidth: width, videoHeight: height } = opened;
		if (!width) return { id, name: file.name, what: "sound", seconds, url };
		return { id, name: file.name, what: "video", seconds, url, width, height };
	} catch (error) {
		URL.revokeObjectURL(url);
		throw error;
	}
}
