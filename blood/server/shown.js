// How a video is seen: upright, with square points, and from when to when.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ONLY_MEDIA } from "./only-media.js";

/**
 * What the file at `path` says of its picture: `{ coded, shown, first, end, matrix }`, the size its points are stored in and
 * the one it is seen at, both upright, the seconds of its first picture and of its end, and how its colours were written.
 */
export async function shownOf(path, ffprobe) {
	const args = ["-v", "error", ...ONLY_MEDIA, "-select_streams", "v:0", "-show_entries", "stream=width,height,sample_aspect_ratio,start_time,duration,color_space:stream_side_data=rotation:stream_tags=rotate:format=start_time,duration", "-of", "json", path];
	const { stdout } = await promisify(execFile)(ffprobe, args, { windowsHide: true, timeout: 20000, maxBuffer: 1 << 20 }).catch((error) => {
		// Its own words have the path in them.
		throw error.code === "ENOENT" ? error : Error("This file can't be read as a video.");
	});
	const { streams: [picture] = [], format = {} } = JSON.parse(stdout);
	if (!(picture?.width > 0)) throw Error("This file has no picture.");
	const turn = Number(picture.side_data_list?.find((side) => side.rotation !== undefined)?.rotation ?? picture.tags?.rotate ?? 0);
	const [across, down] = String(picture.sample_aspect_ratio ?? "").split(":").map(Number);
	const wide = across > 0 && down > 0 ? across / down : 1;
	const upright = (width, height) => (Math.abs(turn) % 180 === 90 ? [height, width] : [width, height]);
	const known = (...values) => values.map(Number).find(Number.isFinite);
	const first = known(picture.start_time, format.start_time, 0);
	const long = known(picture.duration, format.duration);
	if (!(long > 0)) throw Error("This file doesn't say how long it is.");
	return { coded: upright(picture.width, picture.height), shown: upright(picture.width * Math.max(1, wide), picture.height * Math.max(1, 1 / wide)), first, end: first + long, matrix: picture.color_space ?? "unknown" };
}
