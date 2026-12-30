// A moment of the film as a file: a PNG or a JPEG, as large as the film or larger, and a name that says where it is from.

const KINDS = { png: "image/png", jpeg: "image/jpeg" };

/** What no file may be called on one system or another. */
const cleaned = (name) =>
	[...String(name)]
		.map((sign) => (sign < " " || '<>:"/\\|?*'.includes(sign) ? " " : sign))
		.join("")
		.replace(/\s+/g, " ")
		.replace(/^[ .]+|[ .]+$/g, "")
		.slice(0, 80)
		.trim();

/** Minutes, seconds and the picture in the second: "02-05-14". Hours stand before them when there are any. */
export function momentName(seconds, fps) {
	const pictures = Math.floor(seconds * fps + 1e-4);
	const whole = Math.floor(pictures / fps + 1e-6);
	const rest = Math.max(0, pictures - Math.ceil(whole * fps - 1e-6));
	const parts = [Math.floor(whole / 60) % 60, whole % 60, rest];
	if (whole >= 3600) parts.unshift(Math.floor(whole / 3600));
	return parts.map((part) => String(part).padStart(2, "0")).join("-");
}

export async function savedFrame(show, film, { seconds = show.time, type = "png", transparent = false, width, height, times = 1, quality = 0.92, name = "frame", film: other = null } = {}, most = 8192) {
	const kind = KINDS[type === "jpg" ? "jpeg" : type];
	if (!kind) throw Error(`A frame is saved as "png" or "jpeg", not as "${type}".`);
	const from = other ?? film;
	// One side says the other: the picture keeps the shape of the film.
	const share = width > 0 ? width / from.width : height > 0 ? height / from.height : times;
	const size = [from.width, from.height].map((side) => Math.max(1, Math.round(side * share)));
	if (!(share > 0) || Math.max(...size) > most) throw Error(`A frame can be up to ${most} pixels a side.`);
	const at = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
	const notes = [];
	// A JPEG has no see-through places.
	const isClear = transparent && kind === KINDS.png;
	const picture = await show.still({ seconds: at, width: size[0], height: size[1], film: from, transparent: isClear, notes });
	try {
		const canvas = new OffscreenCanvas(...size);
		canvas.getContext("2d", { alpha: isClear }).drawImage(picture, 0, 0);
		const blob = await canvas.convertToBlob({ type: kind, quality });
		return { bytes: new Uint8Array(await blob.arrayBuffer()), type: kind, width: size[0], height: size[1], name: `${cleaned(name) || "frame"} ${momentName(at, from.fps || 30)}.${type === "png" ? "png" : "jpg"}`, notes };
	} finally {
		picture.close();
	}
}
