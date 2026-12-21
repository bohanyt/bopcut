// A zip file of files that are stored as they are (sound and video do not get smaller), written as a stream: what a
// person opens with a double click on any computer.
import { createReadStream } from "node:fs";
import { crc32 } from "node:zlib";

export type ZipEntry = { path: string } & ({ bytes: Uint8Array } | { file: string; size: number });

/** Without the zip64 fields few programs miss, a zip ends here. */
export const MAX_ZIP_BYTES = 0xffffffff;
const LOCAL = 30, CENTRAL = 46, END = 22;
/** Names are UTF-8. */
const UTF8 = 1 << 11;

const encode = (text: string) => new TextEncoder().encode(text);
const sizeOf = (entry: ZipEntry) => ("bytes" in entry ? entry.bytes.length : entry.size);

export function zipSize(entries: readonly ZipEntry[]): number {
	return entries.reduce((sum, entry) => sum + LOCAL + CENTRAL + 2 * encode(entry.path).length + sizeOf(entry), END);
}

async function* contents(entry: ZipEntry): AsyncGenerator<Uint8Array> {
	if ("bytes" in entry) {
		yield entry.bytes;
		return;
	}
	if (!entry.size) return;
	let read = 0;
	for await (const chunk of createReadStream(entry.file, { start: 0, end: entry.size - 1, highWaterMark: 1024 * 1024 })) {
		const bytes = chunk as Buffer;
		read += bytes.length;
		yield new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length);
	}
	if (read !== entry.size) throw new Error(`${entry.path} got shorter while it was saved`);
}

/** The fields a file's header and its line in the list at the end share: 26 bytes from the version on. */
function fields(view: DataView, at: number, { crc, size, name, time }: { crc: number; size: number; name: number; time: Date }) {
	view.setUint16(at, 20, true);
	view.setUint16(at + 2, UTF8, true);
	view.setUint16(at + 4, 0, true);
	view.setUint16(at + 6, (time.getHours() << 11) | (time.getMinutes() << 5) | (time.getSeconds() >> 1), true);
	view.setUint16(at + 8, ((Math.max(1980, time.getFullYear()) - 1980) << 9) | ((time.getMonth() + 1) << 5) | time.getDate(), true);
	view.setUint32(at + 10, crc, true);
	view.setUint32(at + 14, size, true);
	view.setUint32(at + 18, size, true);
	view.setUint16(at + 22, name, true);
}

async function* parts(entries: readonly ZipEntry[], time: Date): AsyncGenerator<Uint8Array> {
	const list: Uint8Array[] = [];
	let offset = 0;
	for (const entry of entries) {
		const name = encode(entry.path), size = sizeOf(entry);
		// The checksum stands before the content, so a file is read twice: some programs do not take it after.
		let crc = 0;
		for await (const chunk of contents(entry)) crc = crc32(chunk, crc);
		const head = new Uint8Array(LOCAL + name.length), view = new DataView(head.buffer);
		view.setUint32(0, 0x04034b50, true);
		fields(view, 4, { crc, size, name: name.length, time });
		head.set(name, LOCAL);
		yield head;
		yield* contents(entry);
		const line = new Uint8Array(CENTRAL + name.length), listed = new DataView(line.buffer);
		listed.setUint32(0, 0x02014b50, true);
		listed.setUint16(4, 20, true);
		fields(listed, 6, { crc, size, name: name.length, time });
		listed.setUint32(42, offset, true);
		line.set(name, CENTRAL);
		list.push(line);
		offset += head.length + size;
	}
	yield* list;
	const end = new Uint8Array(END), view = new DataView(end.buffer);
	view.setUint32(0, 0x06054b50, true);
	view.setUint16(8, entries.length, true);
	view.setUint16(10, entries.length, true);
	view.setUint32(12, list.reduce((sum, line) => sum + line.length, 0), true);
	view.setUint32(16, offset, true);
	yield end;
}

/** The zip of these files, in this order. Throws when it would be over 4 GB. */
export function zipStream(entries: readonly ZipEntry[], time = new Date()): ReadableStream<Uint8Array> {
	if (zipSize(entries) > MAX_ZIP_BYTES || entries.length > 0xffff) throw new Error("Too much for one zip file (4 GB).");
	const iterator = parts(entries, time);
	return new ReadableStream<Uint8Array>({
		async pull(controller) {
			const { done, value } = await iterator.next();
			if (done) controller.close();
			else controller.enqueue(value);
		},
		async cancel() {
			await iterator.return(undefined);
		},
	});
}
