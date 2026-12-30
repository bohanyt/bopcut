// What a Lottie animation is, told from its bytes alone: the server and the page both ask. Drawing it is lottie.js.
// It is JSON, or a zip (`.lottie`) with that JSON in its folder "a" or "animations".

/** The largest file that is opened, in bytes, and the longest its text may be when it is unpacked. */
export const LARGEST_LOTTIE = 20 * 1024 * 1024;
const LONGEST = 100 * 1024 * 1024;

/** Whether the first bytes can be those of a Lottie animation, which no picture begins with. */
export function mayBeLottie(bytes) {
	if (isZip(bytes)) return true;
	const start = new TextDecoder().decode(bytes.subarray(0, 64)).trimStart();
	return start.startsWith("{");
}

const isZip = (bytes) => bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4;

/** How wide, high and long an animation is, `{ width, height, seconds }`, or null when these bytes are none. */
export async function lottieFacts(bytes) {
	if (bytes.length > LARGEST_LOTTIE || !mayBeLottie(bytes)) return null;
	try {
		const { v, ip, op, fr, w, h, layers } = JSON.parse(isZip(bytes) ? await textInZip(bytes) : new TextDecoder().decode(bytes));
		const seconds = (op - ip) / fr;
		if (v === undefined || !Array.isArray(layers) || ![w, h].every((side) => side >= 1 && side <= 100000) || !(fr > 0) || !(seconds > 0 && Number.isFinite(seconds))) return null;
		return { width: Math.round(w), height: Math.round(h), seconds };
	} catch {
		return null;
	}
}

/** The first animation in a zip. Its list stands at the end of the file. */
async function textInZip(bytes) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let end = bytes.length - 22;
	while (end >= 0 && end > bytes.length - 65558 && view.getUint32(end, true) !== 0x06054b50) end--;
	let at = view.getUint32(end + 16, true);
	for (let left = view.getUint16(end + 10, true); left > 0 && view.getUint32(at, true) === 0x02014b50; left--) {
		const [how, packed, whole] = [view.getUint16(at + 10, true), view.getUint32(at + 20, true), view.getUint32(at + 24, true)];
		const [name, extra, note] = [28, 30, 32].map((where) => view.getUint16(at + where, true));
		const begins = view.getUint32(at + 42, true);
		if (/^(a|animations)\/.+\.json$/i.test(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + name)))) {
			if (whole > LONGEST) throw Error("too long");
			const from = begins + 30 + view.getUint16(begins + 26, true) + view.getUint16(begins + 28, true);
			const inside = bytes.subarray(from, from + packed);
			return how ? unpacked(inside) : new TextDecoder().decode(inside);
		}
		at += 46 + name + extra + note;
	}
	throw Error("no animation in it");
}

/** What the zip says of its length can be wrong, so it is counted while it is unpacked. */
async function unpacked(inside) {
	const text = new TextDecoder();
	let [out, length] = ["", 0];
	for await (const part of new Blob([inside]).stream().pipeThrough(new DecompressionStream("deflate-raw"))) {
		length += part.length;
		if (length > LONGEST) throw Error("too long");
		out += text.decode(part, { stream: true });
	}
	return out + text.decode();
}
