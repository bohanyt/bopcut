// What a server measures in the pictures of a file, for an agent without an open page: the way of a point, the shake of
// the camera, scene changes. The arithmetic is that of the page (`web/measure`); the pictures come from FFmpeg, small, in
// a thread of its own. What was measured is kept beside the project (outside.js), so asking again costs nothing.

import { cutsOf, pathOf, shakeOf } from "../web/measure/measure.js";
import { inThread } from "./thread.js";

/** The rows a message takes back, by what it needs: the kind of measuring, and how its answer is written. */
const ROWS = {
	path: ["follow", pathOf],
	shake: ["shake", shakeOf],
	cuts: ["cuts", cutsOf],
};
/** What `follow` is asked beside the part. */
const PICK = ["at", "x", "y", "width", "height", "face", "area", "known"];
/** So many measurements of one file are kept, the newest. */
const KEPT = 24;
/** Seconds of the file that count as the same. */
const NEAR = 0.002;

export const MEASURES = new Set(Object.keys(ROWS));

/** The rows for `what` ("path", "shake" or "cuts") of a file. `wish`: `from`, `to`, and for a path `at`, `x`, `y`, `width`, `height`, `face`, `area`, `known`. */
export async function rowsOf(what, path, wish, { signal, told, ffmpeg = process.env.BLOOD_FFMPEG || "ffmpeg", ffprobe = process.env.BLOOD_FFPROBE || "ffprobe" } = {}) {
	const [kind, written] = ROWS[what];
	const wishes = Object.fromEntries(["from", "to", ...(what === "path" ? PICK : [])].filter((name) => wish[name] !== undefined).map((name) => [name, wish[name]]));
	// The faint ones too: the message decides which count, and another sensitivity needs no second look.
	if (what === "cuts") wishes.faint = true;
	const { answer } = await inThread(new URL("./measure-worker.js", import.meta.url), { kind, path, wishes, ffmpeg, ffprobe }, {
		signal,
		told: ({ share }) => told?.({ part: share }),
		longest: 3600000,
		tooLong: "Measuring this takes more than an hour. Ask for a shorter part.",
		fell: "This can't be measured",
	});
	return written(answer);
}

const samePick = (a, b) => PICK.every((name) => JSON.stringify(a[name]) === JSON.stringify(b[name]));
const within = (part, whole) => (whole.from ?? 0) <= (part.from ?? 0) + NEAR && (whole.to ?? Infinity) >= (part.to ?? Infinity) - NEAR;

/** What was measured before for this wish, or null. `stamp` says which bytes the file has now. */
export function known(kept, what, wish, stamp) {
	const one = kept?.find((old) => old.what === what && old.stamp === stamp && within(wish, old) && (what !== "path" || samePick(old, wish)));
	if (!one) return null;
	const [from, to] = [wish.from ?? 0, wish.to ?? Infinity];
	// The picture that is seen at `from` began before it.
	const last = one.rows.findLastIndex(([time]) => time <= from + NEAR);
	const rows = one.rows.filter(([time], i) => (what === "cuts" ? time >= from : i >= last) && time <= to + NEAR);
	// Nothing came before the first picture of a part.
	if (what === "shake" && rows.length) rows[0] = [rows[0][0], 0, 0, 0, 1];
	return rows;
}

/** The kept measurements with a new one. What it covers goes, and so does what is about other bytes. */
export function keep(kept, what, wish, stamp, rows) {
	const about = Object.fromEntries(["from", "to", ...(what === "path" ? PICK : [])].filter((name) => wish[name] !== undefined).map((name) => [name, wish[name]]));
	const others = (kept ?? []).filter((old) => old.stamp === stamp && !(old.what === what && within(old, about) && (what !== "path" || samePick(old, about))));
	return [{ what, stamp, ...about, rows }, ...others].slice(0, KEPT);
}
