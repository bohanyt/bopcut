// The tar format a project file uses (#1990): POSIX ustar headers, with a pax header before an entry whose path
// is too long for ustar or whose size is 8 GiB or more. Regular files only: links, devices and the like are
// refused when read, so a file from elsewhere can never point outside the folder it is read into.

const BLOCK = 512;
const USTAR_NAME = 100;
const USTAR_MAX_SIZE = 8 ** 11 - 1;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** The bytes after `size` bytes of content that fill its last block. */
export const padding = (size: number) => (BLOCK - (size % BLOCK)) % BLOCK;

function octal(target: Uint8Array, offset: number, length: number, value: number) {
	target.set(encoder.encode(value.toString(8).padStart(length - 1, "0")), offset);
}

function header(name: string, size: number, type: "0" | "x", mtime: number): Uint8Array {
	const block = new Uint8Array(BLOCK);
	block.set(encoder.encode(name).subarray(0, USTAR_NAME), 0);
	octal(block, 100, 8, 0o644);
	octal(block, 108, 8, 0);
	octal(block, 116, 8, 0);
	octal(block, 124, 12, Math.min(size, USTAR_MAX_SIZE));
	octal(block, 136, 12, Math.floor(mtime / 1000));
	block.fill(0x20, 148, 156);
	block[156] = type.charCodeAt(0);
	block.set(encoder.encode("ustar\u000000"), 257);
	let sum = 0;
	for (const byte of block) sum += byte;
	block.set(encoder.encode(`${sum.toString(8).padStart(6, "0")}\u0000 `), 148);
	return block;
}

/** A pax record, `<length> <key>=<value>\n`, whose length counts itself. */
function paxRecord(key: string, value: string): string {
	const body = ` ${key}=${value}\n`;
	const bodyLength = encoder.encode(body).length;
	let length = bodyLength + String(bodyLength).length;
	while (bodyLength + String(length).length !== length) length = bodyLength + String(length).length;
	return `${length}${body}`;
}

/** The header blocks of one file: a pax header first when ustar cannot hold its path or size. */
export function entryHeader(path: string, size: number, mtime = 0): Uint8Array {
	const long = encoder.encode(path).length > USTAR_NAME;
	const large = size > USTAR_MAX_SIZE;
	const plain = header(long ? path.slice(0, USTAR_NAME) : path, size, "0", mtime);
	if (!long && !large) return plain;
	const pax = encoder.encode((long ? paxRecord("path", path) : "") + (large ? paxRecord("size", String(size)) : ""));
	const out = new Uint8Array(BLOCK + pax.length + padding(pax.length) + BLOCK);
	out.set(header("PaxHeader", pax.length, "x", mtime), 0);
	out.set(pax, BLOCK);
	out.set(plain, BLOCK + pax.length + padding(pax.length));
	return out;
}

/** The two empty blocks that end an archive. */
export const END_OF_ARCHIVE = new Uint8Array(BLOCK * 2);

/** How many bytes `entryHeader(path, size)`, the content and its padding take. */
export const entryBytes = (path: string, size: number) => entryHeader(path, size).length + size + padding(size);

export class TarError extends Error {}
/** The message of a stream that stops before the archive's end. */
export const CUT_OFF = "the file was cut off before its end";

const field = (block: Uint8Array, offset: number, length: number) => {
	const bytes = block.subarray(offset, offset + length);
	const end = bytes.indexOf(0);
	return decoder.decode(end === -1 ? bytes : bytes.subarray(0, end));
};

function readOctal(block: Uint8Array, offset: number, length: number): number {
	const text = field(block, offset, length).trim();
	if (!/^[0-7]*$/.test(text)) throw new TarError("a header has a number that is not octal");
	return text ? Number.parseInt(text, 8) : 0;
}

function checkSum(block: Uint8Array): boolean {
	let sum = 0;
	for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : block[i];
	return sum === readOctal(block, 148, 8);
}

function parsePax(bytes: Uint8Array): Record<string, string> {
	const text = decoder.decode(bytes);
	const records: Record<string, string> = {};
	for (let at = 0; at < text.length;) {
		const space = text.indexOf(" ", at);
		const length = Number(text.slice(at, space));
		if (space === -1 || !Number.isInteger(length) || length <= 0) throw new TarError("a pax header is damaged");
		const record = text.slice(space + 1, at + length - 1);
		const equals = record.indexOf("=");
		if (equals > 0) records[record.slice(0, equals)] = record.slice(equals + 1);
		at += length;
	}
	return records;
}

export type TarEntry = { path: string; size: number };

/**
 * Reads a tar stream: `onEntry` is called for each regular file with its path and size, and returns where its
 * content goes (chunks in order, then `end`). Stops with a TarError when the stream is not a whole archive.
 */
export async function readTar(stream: ReadableStream<Uint8Array>, onEntry: (entry: TarEntry) => Promise<{
	write(chunk: Uint8Array): Promise<void>; end(): Promise<void>;
}>): Promise<void> {
	const reader = stream.getReader();
	let buffer = new Uint8Array(0);
	let finished = false;
	const fill = async (bytes: number) => {
		while (buffer.length < bytes && !finished) {
			const { done, value } = await reader.read();
			if (done) finished = true;
			else if (value.length) {
				const next = new Uint8Array(buffer.length + value.length);
				next.set(buffer);
				next.set(value, buffer.length);
				buffer = next;
			}
		}
		return buffer.length >= bytes;
	};
	const take = (bytes: number) => {
		const out = buffer.subarray(0, bytes);
		buffer = buffer.subarray(bytes);
		return out;
	};
	try {
		let pax: Record<string, string> = {};
		for (;;) {
			if (!(await fill(BLOCK))) throw new TarError(CUT_OFF);
			const block = take(BLOCK).slice();
			if (block.every((byte) => byte === 0)) return;
			if (!checkSum(block)) throw new TarError("a header is damaged");
			const type = String.fromCharCode(block[156] || 0x30);
			let size = readOctal(block, 124, 12);
			if (type === "x" || type === "g") {
				if (size > 1024 * 1024) throw new TarError("a pax header is too large");
				if (!(await fill(size + padding(size)))) throw new TarError(CUT_OFF);
				const records = parsePax(take(size + padding(size)).subarray(0, size));
				if (type === "x") pax = records;
				continue;
			}
			if (type === "5") {
				pax = {};
				continue;
			}
			if (type !== "0") throw new TarError(`it holds something other than files (type ${type})`);
			const prefix = field(block, 345, 155);
			const path = pax.path ?? (prefix ? `${prefix}/${field(block, 0, 100)}` : field(block, 0, 100));
			if (pax.size !== undefined) size = Number(pax.size);
			if (!Number.isSafeInteger(size) || size < 0) throw new TarError("a file has no valid size");
			pax = {};
			const sink = await onEntry({ path, size });
			for (let left = size; left > 0;) {
				if (!buffer.length && !(await fill(1))) throw new TarError(CUT_OFF);
				const chunk = take(Math.min(left, buffer.length));
				await sink.write(chunk);
				left -= chunk.length;
			}
			await sink.end();
			if (!(await fill(padding(size)))) throw new TarError(CUT_OFF);
			take(padding(size));
		}
	} finally {
		reader.releaseLock();
	}
}
