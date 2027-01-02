// One picture of a file, very small, with its colors, for a message that lacks "colors": the color of a background, how
// many points are dark and bright. The package reads the text (picture/small.blood), and web/measure writes the same
// in a page. A moment of a video is the picture that is shown then, taken out as for a still (files.js).

import { rm } from "node:fs/promises";
import { pictureIn, ran } from "./look.js";
import { ONLY_MEDIA } from "./only-media.js";
import { Refusal } from "./refusal.js";

/** The text of a picture: red, green and blue of each point. What shows nothing is black, as a page has it. */
export function colorsText({ width, height, data }) {
	const out = Buffer.alloc(width * height * 3);
	for (let from = 0, to = 0; to < out.length; from += 4, to += 3) if (data[from + 3]) data.copy(out, to, from, from + 3);
	return `c1:${width}:${height}:${out.toString("base64")}`;
}

/**
 * The colors of the file at `path`, upright, `size` points on its longer side at most and never enlarged. For a
 * video `still(path, seconds, to)` writes the picture at `time` to `part`, a file that is gone afterwards.
 */
export async function colorsOf(path, { kind, time = 0, size = 64 }, { still, part, ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg" }) {
	const none = () => new Refusal("call", "The server can't look at files: FFmpeg is not installed.");
	const share = `min(1,${size}/max(iw,ih))`;
	const looks = `scale=w='max(1,round(iw*${share}))':h='max(1,round(ih*${share}))':flags=area,format=rgba`;
	try {
		if (kind === "video" && !(await still(path, time, part))) throw none();
		const args = ["-v", "error", "-nostdin", ...ONLY_MEDIA, "-i", kind === "video" ? part : path, "-map", "0:v:0", "-frames:v", "1", "-vf", looks, "-c:v", "pam", "-f", "image2pipe", "-"];
		const pam = await ran(ffmpeg, args).catch(() => {
			throw new Refusal("call", "This file can't be read as a picture.");
		});
		if (pam === null) throw none();
		return colorsText(pictureIn(pam));
	} finally {
		if (part) await rm(part, { force: true }).catch(() => {});
	}
}
