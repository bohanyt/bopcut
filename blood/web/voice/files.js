// Several files in one: a zip without packing, as sound doesn't get smaller by it.

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
	let value = n;
	for (let k = 0; k < 8; k++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
	return value;
});

/** The sum a zip has of each file, read a piece at a time. */
async function sumOf(blob) {
	let sum = 0xffffffff;
	const reader = blob.stream().getReader();
	for (let next = await reader.read(); !next.done; next = await reader.read()) for (const byte of next.value) sum = TABLE[(sum ^ byte) & 0xff] ^ (sum >>> 8);
	return (sum ^ 0xffffffff) >>> 0;
}

/** Numbers of two and four bytes, one after another: `[size, value]`. */
export function numbers(all) {
	const view = new DataView(new ArrayBuffer(all.reduce((sum, [size]) => sum + size, 0)));
	let at = 0;
	for (const [size, value] of all) {
		if (size === 2) view.setUint16(at, value, true);
		else view.setUint32(at, value, true);
		at += size;
	}
	return view.buffer;
}

/** `files` is `[[name, Blob], …]`. */
export async function zip(files) {
	const parts = [];
	const list = [];
	let at = 0;
	for (const [name, blob] of files) {
		const letters = new TextEncoder().encode(name);
		// The names are UTF-8 (0x800), nothing is packed (0), and the day is the first a zip knows.
		const about = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 0x21], [4, await sumOf(blob)], [4, blob.size], [4, blob.size], [2, letters.length], [2, 0]];
		const head = numbers([[4, 0x04034b50], ...about]);
		list.push(numbers([[4, 0x02014b50], [2, 20], ...about, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]), letters);
		parts.push(head, letters, blob);
		at += head.byteLength + letters.length + blob.size;
		if (at > 0xfffffff0) throw new Error("These takes are larger than one zip can be: 4 GB.");
	}
	const size = list.reduce((sum, one) => sum + one.byteLength, 0);
	const end = numbers([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, at], [2, 0]]);
	return new Blob([...parts, ...list, end], { type: "application/zip" });
}
