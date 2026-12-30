// A project of this browser as one file, with its media inside. It is the file of the installed version (`.bopcut`,
// server/bundle.js says what is in it), so each opens those of the other. Nothing large is read into memory: what is
// made is a `Blob` that names the stored files, and what is opened stays in the person's own file until it is copied.
import { PIECE, Trouble } from "./store.js";
import { Sum } from "./sum.js";

const FORMAT = "bopcut-steps-project";
const VERSION = 1;
/** The files of the editor before this one have the same ending. */
const BEFORE = "bopcut-project";
const LIST = "bopcut-project.json";
const BLOCK = 512;
/** The most a list, a text or what is kept may take: they are held in memory. */
const SMALL = 512 << 20;
const PLACES = /^project\/(project\.json|kept\/[a-z][a-z0-9]*\.json|words\/[\p{L}\p{N}_-]{1,60}\.json|media\/\d{1,6}\.[a-z0-9]{1,5})$/u;

/** What a file of each kind can end with (KINDS in server/files.js), and what the browser calls it. */
const ENDINGS = {
	video: { mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", mkv: "video/x-matroska", avi: "", mts: "", m2ts: "", mpg: "", mpeg: "", ogv: "video/ogg", wmv: "", flv: "", "3gp": "video/3gpp" },
	audio: { mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav", ogg: "audio/ogg", opus: "audio/ogg", flac: "audio/flac", wma: "", aif: "", aiff: "" },
	image: { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", bmp: "image/bmp", avif: "image/avif", svg: "image/svg+xml", heic: "image/heic", heif: "image/heif", hdr: "", lottie: "application/zip" },
	model: { glb: "model/gltf-binary", litematic: "", schem: "", schematic: "", nbt: "" },
	lut: { cube: "" },
	font: { ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2" },
};
const kindOf = (what) => (what === "sound" ? "audio" : what);
const endingOf = (name) => (/\.([a-z0-9]{1,5})$/i.exec(name)?.[1] ?? "").toLowerCase();

/** The name of a file with an ending the installed version knows it by. */
function withEnding(name, what, type) {
	const known = ENDINGS[kindOf(what)] ?? {};
	if (endingOf(name) in known) return name;
	const [ending] = Object.entries(known).find(([, one]) => one && one === type?.split(";")[0]) ?? Object.entries(known)[0] ?? [""];
	return `${name}.${ending}`;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const padded = (size) => Math.ceil(size / BLOCK) * BLOCK;
const damaged = (why) => new Trouble("damage", why);

// Making one ---------------------------------------------------------------------------------------

/** The sum of the bytes of a head, whose own place counts as spaces. */
const checked = (block) => block.reduce((sum, byte, at) => sum + (at >= 148 && at < 156 ? 32 : byte), 0);

/** The block before a file in a tar archive. */
function headOf(path, size) {
	const block = new Uint8Array(BLOCK);
	const put = (text, at) => block.set(encoder.encode(text), at);
	put(path, 0);
	put("0000644\0", 100);
	put("0000000\0", 108);
	put("0000000\0", 116);
	if (size < 8 ** 11) put(`${size.toString(8).padStart(11, "0")}\0`, 124);
	else {
		block[124] = 0x80;
		new DataView(block.buffer).setBigUint64(128, BigInt(size));
	}
	put("00000000000\0", 136);
	put("0", 156);
	put("ustar\0", 257);
	put("00", 263);
	put(`${checked(block).toString(8).padStart(6, "0")}\0 `, 148);
	return block;
}

/** The sum of a blob, read piece by piece. `tell` hears how many bytes were read since it was told last. */
async function sumOf(blob, tell) {
	const sum = new Sum();
	for (let at = 0; at < blob.size; at += PIECE) {
		const piece = new Uint8Array(
			await blob
				.slice(at, at + PIECE)
				.arrayBuffer()
				.catch(() => {
					throw new Trouble("gone", "a file can't be read any more");
				}),
		);
		sum.add(piece);
		tell(piece.length);
	}
	return sum.done();
}

/**
 * The file of a project: `text` are the bytes of the project, `files` what the store has of its media, each with its `blob`,
 * null when it is missing, and `beside` what came with the project and is no use here, `[{ path, blob }]`. Answers
 * `{ blob, name, missing }`. `tell(bytes)` hears how much was read.
 */
export async function pack({ text, files, beside = [] }, tell = () => {}) {
	let read = 0;
	const more = (bytes) => tell((read += bytes));
	const name = JSON.parse(new TextDecoder().decode(text)).metadata?.name || "Untitled";
	const parts = [{ path: "project/project.json", blob: new Blob([text]) }, ...beside];
	const missing = [];
	const bin = [];
	let number = 0;
	for (const { id, name: called, what, seconds, width, height, silent, sounds, credit, font, role, type, more: rest, blob } of files) {
		const file = withEnding(called, what, type);
		const audio = sounds ?? (silent ? 0 : undefined);
		bin.push({ ...rest, id, name: file, path: file, kind: kindOf(what), ...(["video", "sound"].includes(what) && { duration: seconds }), width, height, audio, credit, for: role, ...font, ...(blob && { bytes: blob.size }) });
		if (blob) parts.push({ path: `project/media/${++number}.${endingOf(file)}`, blob, id, name: file });
		else missing.push(called);
	}
	parts.push({ path: "project/kept/media.json", blob: new Blob([JSON.stringify({ files: bin })]) });
	const list = [];
	const out = [];
	const add = (path, blob) => out.push(headOf(path, blob.size), blob, new Uint8Array(padded(blob.size) - blob.size));
	for (const { path, blob, id, name: file } of parts) {
		list.push({ path, bytes: blob.size, sha256: await sumOf(blob, more), ...(id && { id, name: file }) });
		add(path, blob);
	}
	// Each file has an id of its own: the installed version never replaces a project it has.
	const id = `here-${crypto.randomUUID().slice(0, 13)}`;
	add(LIST, new Blob([JSON.stringify({ format: FORMAT, version: VERSION, id, name, media: true, files: list, missing })]));
	return { blob: new Blob([...out, new Uint8Array(2 * BLOCK)], { type: "application/octet-stream" }), name, missing };
}

// Opening one --------------------------------------------------------------------------------------

function readHead(block) {
	const text = (from, to) => {
		const end = block.indexOf(0, from);
		return new TextDecoder().decode(block.subarray(from, end < 0 || end > to ? to : end));
	};
	if (Number.parseInt(text(148, 156).trim(), 8) !== checked(block)) throw damaged("damaged");
	const size = block[124] & 0x80 ? Number(new DataView(block.buffer, block.byteOffset).getBigUint64(128)) : Number.parseInt(text(124, 136).trim() || "0", 8);
	if (!["0", ""].includes(text(156, 157)) || !Number.isSafeInteger(size) || size < 0) throw damaged("damaged");
	return { path: `${text(345, 500) && `${text(345, 500)}/`}${text(0, 100)}`, size };
}

const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
const jsonOf = async (blob) => {
	if (blob.size > SMALL) throw damaged("damaged");
	try {
		return JSON.parse(decoder.decode(await bytesOf(blob)));
	} catch {
		throw damaged("damaged");
	}
};

/**
 * What is in the file of a project, as `pack` takes it: `{ text, files, beside }`. Each `blob` is a part of `file` itself. Nothing in it is
 * trusted: only the known places, each named in the list, with its length and its sum. Fails with the kind "damage", and
 * "before" for a file of the editor before this one.
 */
export async function unpack(file, tell = () => {}) {
	const got = new Map();
	let at = 0;
	for (;;) {
		if (at + BLOCK > file.size) throw damaged("cut");
		const block = await bytesOf(file.slice(at, at + BLOCK));
		if (block.every((byte) => byte === 0)) break;
		const { path, size } = readHead(block);
		at += BLOCK;
		if (at + size > file.size) throw damaged("cut");
		if (got.has(path)) throw damaged("damaged");
		got.set(path, file.slice(at, at + size));
		at += padded(size);
	}
	if (!got.has(LIST)) throw damaged("damaged");
	const list = await jsonOf(got.get(LIST));
	if (list?.format === BEFORE) throw new Trouble("before");
	if (list?.format !== FORMAT || !Array.isArray(list.files)) throw damaged("damaged");
	if (!(list.version <= VERSION)) throw new Trouble("newer");
	got.delete(LIST);
	if (list.files.length !== got.size) throw damaged("damaged");
	let read = 0;
	const named = new Map();
	for (const { path, bytes, sha256, id, name } of list.files) {
		const blob = got.get(path);
		if (!blob || !PLACES.test(path) || blob.size !== bytes || (await sumOf(blob, (more) => tell((read += more)))) !== sha256) throw damaged("damaged");
		if (path.startsWith("project/media/")) named.set(id, { blob, name });
	}
	const text = got.get("project/project.json");
	if (!text || text.size > SMALL) throw damaged("damaged");
	const bin = got.has("project/kept/media.json") ? await jsonOf(got.get("project/kept/media.json")) : {};
	const files = [];
	for (const { id, name, path: _path, copied: _copied, bytes, kind, duration, width, height, audio, credit, for: role, family, weight, italic, ...more } of Array.isArray(bin.files) ? bin.files : []) {
		if (typeof id !== "string" || !id || !(kind in ENDINGS)) continue;
		const there = named.get(id);
		const type = ENDINGS[kind][endingOf(there?.name ?? name ?? "")] || undefined;
		files.push({
			id,
			name: String(name ?? id),
			what: kind === "audio" ? "sound" : kind,
			seconds: duration,
			width,
			height,
			silent: kind === "video" && audio === 0,
			sounds: audio,
			credit,
			font: kind === "font" ? { family, weight, italic } : undefined,
			role,
			type,
			bytes: there?.blob.size ?? bytes ?? null,
			...(Object.keys(more).length && { more }),
			blob: there ? there.blob.slice(0, there.blob.size, type) : null,
		});
	}
	const beside = [...got].filter(([path]) => /^project\/(kept|words)\//.test(path) && path !== "project/kept/media.json").map(([path, blob]) => ({ path, blob }));
	return { text: await bytesOf(text), files, beside };
}
