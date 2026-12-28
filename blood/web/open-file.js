// Looks into a picture, video or sound the user dropped.
import { lengthOf, openVideo } from "./frames.js";

/** A picture stays on the timeline this long, in seconds. */
const PICTURE_LENGTH = 3;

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
			bitmap.close();
			return {
				id,
				name: file.name,
				what: "image",
				seconds: PICTURE_LENGTH,
				url,
			};
		}
		const opened = await openVideo(url);
		const seconds = await lengthOf(opened);
		// A video file can hold only sound.
		const what = opened.videoWidth ? "video" : "sound";
		return { id, name: file.name, what, seconds, url };
	} catch (error) {
		URL.revokeObjectURL(url);
		throw error;
	}
}
