// A project as one file (`.bopcut`), to send or to keep: its text, what is kept beside it, the words of
// its recordings and, when asked, the files themselves. It is a tar archive, so any archive program
// opens it:
//
//   project/project.json          the text
//   project/kept/<package>.json   what the packages keep; in the bin a file has its name, and no path
//   project/words/<id>.json       the words of a recording
//   project/media/<number>.mp4    the files, when they come along
//   bopcut-project.json           the list, last: { format, version, id, name, media, files: [{ path,
//                                 bytes, sha256, id, name }], missing }
//
// Where the files lie on this computer is not told, and neither are the earlier versions of the
// project: who gets the file sees the project as it is now. A file that is opened is not trusted: only
// these places, each named in the list, with its length and its sum, and a project the editor opens.
// Until all of that is looked at it lies beside the projects, and a project that is there is never replaced:
// one that was opened before, or a copy kept for bad days, comes in beside it under another id.
//
// The files of the editor before this one have the same ending and are opened too: they hold its folder of the
// project, which is then taken over as from its data folder (takeover.js).

import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, link, mkdir, open, readdir, readFile, rm, stat, statfs, writeFile } from "node:fs/promises";
import { basename, extname, resolve } from "node:path";
import { renameSoon } from "./disk.js";
import { kindOf } from "./files.js";
import { removedIn } from "../web/removed-lists.js";
import { FORMAT as FORMAT_NOW } from "./format.js";
import { pictureIn } from "./picture.js";
import { cameIn, Outside, read } from "./outside.js";
import { REMOVED } from "./removed-name.js";
import { Refusal } from "./refusal.js";
import { isDevice } from "./names.js";
import { isNewer, isSent, makeProject } from "./store.js";
import { namedIn } from "./templates.js";
import { examine, shortOf, takeOver } from "./takeover.js";
import { Versions } from "./versions.js";

const FORMAT = "bopcut-steps-project";
const VERSION = 1;
/** The file of the editor before this one, and the newest of its versions that is known. */
const [BEFORE, BEFORE_VERSION] = ["bopcut-project", 1];
const LIST = "bopcut-project.json";
const BLOCK = 512;
/** The most the list, the text and what is kept may take together: they are held in memory. */
const SMALL = 512 * 1048576;
/** What stays free on the disk after a project was opened. */
const SPARE = 256 * 1048576;
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
/** The other editor allows longer ones. */
const ID_BEFORE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const PLACES = /^project\/(project\.json|kept\/[a-z][a-z0-9]*\.json|words\/[\p{L}\p{N}_-]{1,60}\.json|media\/\d{1,6}\.[a-z0-9]{1,5})$/u;

/** What is read of a file of the editor before this one: the text, the files, and what is known of them. */
const PLACES_BEFORE = /^project\/(project\.json|thumbnail|media\/[A-Za-z0-9][A-Za-z0-9_-]{0,79}\.[A-Za-z0-9]{1,5}|media\/_metadata\/[A-Za-z0-9][A-Za-z0-9_-]{0,79}\.json|versions\/(index\.json|\d{13,15}-[a-z]{1,9}\.json\.gz))$/;
/** What else it holds, as its undo and the waves of its sounds (`media/_waveforms/ID.0.bin`), is left where it is. */
const LEFT_BEFORE = /^project(\/[\w.-]+){1,3}$/;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const damaged = (why) => Object.assign(new Refusal("damage", `This project file can't be opened: ${why}.`), { status: 422 });
const padded = (size) => Math.ceil(size / BLOCK) * BLOCK;

/** The block before a file in a tar archive. */
function headOf(path, size) {
	const block = Buffer.alloc(BLOCK);
	const name = encoder.encode(path);
	if (name.length > 100) throw new Refusal("call", `"${path}" is too long a name.`);
	block.set(name, 0);
	block.write("0000644\0", 100);
	block.write("0000000\0", 108);
	block.write("0000000\0", 116);
	// From 8 GB on the length is written in bytes and not in digits.
	if (size < 8 ** 11) block.write(`${size.toString(8).padStart(11, "0")}\0`, 124);
	else {
		block[124] = 0x80;
		block.writeBigUInt64BE(BigInt(size), 128);
	}
	block.write("00000000000\0", 136);
	block.write("        ", 148);
	block.write("0", 156);
	block.write("ustar\0", 257);
	block.write("00", 263);
	block.write(`${sumOf(block).toString(8).padStart(6, "0")}\0 `, 148);
	return block;
}

const sumOf = (block) => block.reduce((sum, byte, at) => sum + (at >= 148 && at < 156 ? 32 : byte), 0);

function readHead(block) {
	const text = (from, to) => {
		const end = block.indexOf(0, from);
		return block.toString("utf8", from, end < 0 || end > to ? to : end);
	};
	if (Number.parseInt(text(148, 156).trim(), 8) !== sumOf(block)) throw damaged("it is no project file, or it is damaged");
	const kind = text(156, 157);
	const size = block[124] & 0x80 ? Number(block.readBigUInt64BE(128)) : Number.parseInt(text(124, 136).trim() || "0", 8);
	if (kind !== "0" && kind !== "") throw damaged("it holds something that is no file");
	if (!Number.isSafeInteger(size) || size < 0) throw damaged("a length in it makes no sense");
	const before = text(345, 500);
	return { path: `${before ? `${before}/` : ""}${text(0, 100)}`, size };
}

/** A brief whose sources are files has only their names: where they lie on this computer is nobody else's. */
const withoutPlaces = (brief) => (Array.isArray(brief?.sources) ? { ...brief, sources: brief.sources.map((one) => (one?.kind !== "note" && one?.kind !== "document" && isPlace(one?.value) ? { ...one, value: one.value.trim().split(/[\\/]/).findLast(Boolean) ?? "" } : one)) } : brief);
const isPlace = (value) => typeof value === "string" && !value.includes("\n") && /^\s*(file:\/|[a-z]:[\\/]|\\\\|~?\/)/i.test(value);

/**
 * What goes into the file of a project. `text` is the project as it is now, `outside` and `files` are
 * where the rest is (outside.js, files.js). Answers `{ name, bytes, stream(), missing }`: `stream()` gives
 * the parts one after another, `missing` the names of files that are not where they were.
 */
export async function packed(id, text, { outside, files, media = true }) {
	const name = JSON.parse(decoder.decode(text)).metadata?.name || id;
	const parts = [{ path: "project/project.json", body: text }];
	const missing = [];
	const folder = `${outside.root}/${id}`;
	for (const file of (await readdir(`${folder}/kept`).catch(() => [])).sort()) {
		if (!/^[a-z][a-z0-9]*\.json$/.test(file) || file === "media.json") continue;
		const value = outside.kept(id, file.slice(0, -5));
		parts.push({ path: `project/kept/${file}`, body: encoder.encode(JSON.stringify(file === "brief.json" ? withoutPlaces(value) : value)) });
	}
	const bin = outside.kept(id, "media");
	if (bin) {
		const told = [];
		const { removed: _away, ...rest } = bin;
		for (const { path, copied: _, original: _made, ...file } of bin.files ?? []) {
			// Where it was is nobody else's: its name is enough to look for it.
			const one = { ...file, path: basename(String(path ?? "")) };
			told.push(one);
			const words = outside.words(id, file.id);
			if (words) parts.push({ path: `project/words/${file.id}.json`, body: encoder.encode(JSON.stringify(words)) });
			if (!media) continue;
			// Only what the server would serve to a page comes along.
			const real = await files.find(id, path).catch(() => null);
			const size = real && (await stat(real).catch(() => null))?.size;
			if (!size) {
				missing.push(file.name);
				continue;
			}
			const number = parts.filter((part) => part.from).length + 1;
			parts.push({ path: `project/media/${number}${extname(real).toLowerCase()}`, from: real, size, id: file.id, name: basename(real) });
		}
		parts.push({ path: "project/kept/media.json", body: encoder.encode(JSON.stringify({ ...rest, files: told })) });
	}
	const listed = (sums) =>
		encoder.encode(JSON.stringify({ format: FORMAT, version: VERSION, id, name, media, files: parts.map((part, i) => ({ path: part.path, bytes: part.body?.length ?? part.size, sha256: sums[i], ...(part.id && { id: part.id, name: part.name }) })), missing }));
	// A sum is always as long, so the whole length is known before anything is read.
	const last = listed(parts.map(() => "0".repeat(64))).length;
	const bytes = [...parts.map((part) => part.body?.length ?? part.size), last].reduce((sum, size) => sum + BLOCK + padded(size), 0) + 2 * BLOCK;
	async function* stream() {
		const sums = [];
		for (const { path, body, from, size } of parts) {
			const sum = createHash("sha256");
			yield headOf(path, body?.length ?? size);
			let sent = 0;
			for await (const part of body ? [body] : createReadStream(from, { highWaterMark: 1 << 18 })) {
				sent += part.length;
				if (sent > (body?.length ?? size)) break;
				sum.update(part);
				yield part;
			}
			if (sent !== (body?.length ?? size)) throw new Refusal("trouble", `"${basename(from)}" changed while it was read. Try again.`);
			yield Buffer.alloc(padded(sent) - sent);
			sums.push(sum.digest("hex"));
		}
		const list = listed(sums);
		yield headOf(LIST, list.length);
		yield list;
		yield Buffer.alloc(padded(list.length) - list.length + 2 * BLOCK);
	}
	return { name, bytes, stream, missing };
}

/** Reads so many bytes at a time from what is sent. */
class Reader {
	#parts;
	#rest = Buffer.alloc(0);
	constructor(stream) {
		this.#parts = stream[Symbol.asyncIterator]();
	}
	/** Lets go of the stream, so that its owner can read the rest of it, or not. */
	async close() {
		await this.#parts.return?.();
	}
	/** Hands `size` bytes to `take`, part by part, and answers how many there were. */
	async pass(size, take) {
		let left = size;
		while (left > 0) {
			if (!this.#rest.length) {
				const { value, done } = await this.#parts.next();
				if (done) break;
				this.#rest = Buffer.from(value.buffer, value.byteOffset, value.length);
				continue;
			}
			const part = this.#rest.subarray(0, left);
			this.#rest = this.#rest.subarray(part.length);
			left -= part.length;
			await take(part);
		}
		return size - left;
	}
	async whole(size) {
		const parts = [];
		const got = await this.pass(size, (part) => void parts.push(Buffer.from(part)));
		if (got < size) throw damaged("it ends too early: it was not copied or downloaded whole");
		return Buffer.concat(parts);
	}
}

/**
 * Opens the file of a project that comes in as `stream`, and makes a project of it under `root`. `makeHost()`
 * answers a host to look at its text with, and `facts(path)` what a file is (files.js). Answers
 * `{ id, name, media, missing }`, and for one of the editor before this one `wanted`, the fonts it lacks: `has` and what it
 * means are in takeover.js. `most`: so many bytes of it are held in memory.
 */
export async function unpacked(stream, { root, makeHost, facts = async () => ({}), has, most = SMALL }) {
	const beside = `${root}/.opened-${randomUUID()}`;
	const reader = new Reader(stream);
	const got = new Map();
	let list = null;
	let held = 0;
	try {
		for (const name of await readdir(root)) {
			// What a server that stopped left behind.
			if (/^\.opened-/.test(name) && Date.now() - (await stat(`${root}/${name}`)).mtimeMs > 86400000) await rm(`${root}/${name}`, { recursive: true, force: true });
		}
		await mkdir(`${beside}/media`, { recursive: true });
		for (;;) {
			const block = await reader.whole(BLOCK);
			if (block.every((byte) => byte === 0)) break;
			const { path, size } = readHead(block);
			const isKept = path === LIST || PLACES.test(path) || PLACES_BEFORE.test(path);
			if (list || got.has(path) || (!isKept && !LEFT_BEFORE.test(path))) throw damaged(`it holds "${path.slice(0, 80)}", which has no place in it`);
			if (isDevice(basename(path))) throw damaged(`it holds "${path.slice(0, 80)}", which has no place in it`);
			const small = !path.startsWith("project/media/") || path.startsWith("project/media/_metadata/");
			if (small && isKept) held += size;
			if (held > most) throw damaged("a part of it is too large");
			const { bavail, bsize } = await statfs(root);
			if (size > bavail * bsize - SPARE) throw Object.assign(new Refusal("full", "There is not enough room on the disk for this project."), { status: 507 });
			const sum = createHash("sha256");
			if (!isKept) {
				if ((await reader.pass(size, (part) => void sum.update(part))) < size) throw damaged("it ends too early: it was not copied or downloaded whole");
				got.set(path, { size, sum: sum.digest("hex") });
			} else if (small) {
				const body = await reader.whole(size);
				if (path === LIST) list = JSON.parse(decoder.decode(body));
				else got.set(path, { size, sum: sum.update(body).digest("hex"), body });
			} else {
				const file = await open(`${beside}/media/${basename(path)}`, "wx");
				try {
					const came = await reader.pass(size, async (part) => {
						sum.update(part);
						await file.writeFile(part);
					});
					if (came < size) throw damaged("it ends too early: it was not copied or downloaded whole");
				} finally {
					await file.close();
				}
				got.set(path, { size, sum: sum.digest("hex") });
			}
			await reader.whole(padded(size) - size);
		}
		return await checked(list, got, { root, beside, makeHost, facts, has });
	} catch (error) {
		if (error instanceof SyntaxError || error?.code === "ERR_ENCODING_INVALID_ENCODED_DATA") throw damaged("what it says of itself can't be read");
		throw error;
	} finally {
		await reader.close();
		await rm(beside, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
	}
}

/** A file of a bin that somebody else sent. Nothing is fetched from its link by itself: the full version of a small copy waits until the person asks for it. */
const sentFile = (file) => (file?.light ? { ...file, light: { ...file.light, stopped: true } } : file);

async function checked(list, got, { root, beside, makeHost, facts, has }) {
	const isBefore = list?.format === BEFORE;
	if (list?.format !== FORMAT && !isBefore) throw damaged(list ? "another program made it" : "its list is missing");
	const strange = isBefore ? undefined : [...got.keys()].find((path) => !PLACES.test(path));
	if (strange) throw damaged(`it holds "${strange.slice(0, 80)}", which has no place in it`);
	if (!(list.version <= (isBefore ? BEFORE_VERSION : VERSION))) throw damaged("it is from a newer version of the editor");
	const { files } = list;
	if (!(isBefore ? ID_BEFORE : ID).test(String(list.id)) || !Array.isArray(files)) throw damaged("its list makes no sense");
	const text = got.get("project/project.json")?.body;
	if (!text || files.length !== got.size || new Set(files.map((one) => one?.path)).size !== got.size) throw damaged("its list and what is in it are not the same");
	for (const { path, bytes, size = bytes, sha256 } of files) {
		const one = got.get(path);
		if (!one || one.size !== size || one.sum !== sha256) throw damaged(`"${String(path).slice(0, 80)}" in it is not what its list says`);
	}
	const isTaken = (id) => stat(`${root}/${id}`).then(() => true, () => false);
	let id = shortOf(list.id);
	// A name that Windows keeps for a device is no folder there.
	for (let next = 2; isDevice(id) || (await isTaken(id)); next++) id = `${list.id.slice(0, 70)}-${next}`;
	if (isBefore) return await before(id, list.id, got, { root, beside, makeHost, facts, has });
	const host = makeHost();
	const names = [];
	const told = new Map();
	try {
		if (host.ready) await host.ready;
		const at = host.open(text, { as: "writer", writer: "nobody", seen: 0 });
		if (!at.ok) throw damaged(at.why ?? "its timeline can't be read");
		for (const file of files.filter((one) => one.path.startsWith("project/media/"))) {
			// The name comes from who made the file: it becomes one that is a name on this computer too.
			const named = host.message("media.name", { name: String(file.name ?? basename(file.path)), taken: names });
			const name = named.ok ? named.got.name : basename(file.path);
			if (!kindOf(name) || extname(name).toLowerCase() !== extname(file.path)) throw damaged(`"${name.slice(0, 80)}" in it is no video, picture, sound, 3D model, file of colors or font`);
			names.push(name);
			await renameSoon(`${beside}/media/${basename(file.path)}`, `${beside}/media/${name}`);
			told.set(file.id, name);
		}
	} finally {
		host.dispose();
	}
	for (const [path, { body }] of got) {
		if (!/^project\/(kept|words)\//.test(path)) continue;
		let value = JSON.parse(decoder.decode(body));
		if (path === "project/kept/media.json") {
			// A file that did not come along has only its name: it is missing, and can be found again.
			value = { ...value, removed: undefined, files: (value.files ?? []).map(sentFile).map(({ path: was, copied: _, original: _made, ...file }) => (told.has(file.id) ? { ...file, path: `${root}/${id}/media/${told.get(file.id)}`, copied: true } : { ...file, path: basename(String(was ?? "")) })) };
		}
		// An agent takes the brief for the person's own words, and these may be somebody else's (brief.js).
		if (path === "project/kept/brief.json") value = { ...value, sent: true };
		await mkdir(`${beside}/${path.split("/")[1]}`, { recursive: true });
		await writeFile(`${beside}/${path.slice(8)}`, JSON.stringify(value));
	}
	await makeProject(beside, text, { from: { what: "file", of: String(list.name ?? "").slice(0, 200) } });
	if (await isTaken(id)) throw Object.assign(new Refusal("taken", `There is a project "${id}" here already, and it is not replaced.`), { status: 409 });
	await renameSoon(beside, `${root}/${id}`);
	return { id, name: String(list.name ?? id), media: told.size, missing: (Array.isArray(list.missing) ? list.missing : []).map(String) };
}

/** Lays the folder of the editor before this one out again, and takes the project over from there. */
async function before(id, of, got, { root, beside, makeHost, facts, has }) {
	const folder = `${beside}/projects/${id}`;
	await mkdir(folder, { recursive: true });
	await renameSoon(`${beside}/media`, `${folder}/media`);
	for (const name of ["media/_metadata", "versions"]) await mkdir(`${folder}/${name}`);
	for (const [path, { body }] of got) if (body) await writeFile(`${folder}/${path.slice(8)}`, body);
	const one = await examine({ data: beside, id, root, makeHost, has });
	// Who opens a file can't be asked whether an earlier version will do.
	if (one.refused || one.damaged) throw damaged(one.damaged ? "its file is damaged" : one.refused);
	// When its text was written there, and not when it was laid out here. Which folder it lay in nobody knows.
	const updated = Date.parse(JSON.parse(decoder.decode(one.text)).metadata?.updatedAt);
	const origin = { of, folder: undefined, stamp: undefined, rest: undefined, at: updated > 0 ? updated : undefined };
	const known = async (path) => ({ ...(await facts(path)), unread: undefined });
	await takeOver(one, { root, how: "link", facts: known, origin }).catch((error) => {
		if (error?.kind !== "drive") throw error;
		return takeOver(one, { root, how: "copy", facts: known, origin });
	});
	return { id, name: one.name, media: one.files.length, missing: one.missing, ...(one.wanted.length && { wanted: one.wanted }) };
}

/** The bytes of all files in a folder and the folders in it, without the folder `but`. */
async function sizeOf(folder, but) {
	if (but && resolve(folder) === resolve(but)) return 0;
	let bytes = 0;
	for (const one of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
		const path = `${folder}/${one.name}`;
		if (one.isDirectory()) bytes += await sizeOf(path, but);
		else if (one.isFile()) bytes += (await stat(path).catch(() => null))?.size ?? 0;
	}
	return bytes;
}

/**
 * The files in a folder and the folders in it, each once however many names it has there:
 * `[{ key, size, names, others }]`, `key` the file itself whatever its name, `others` how many names it has elsewhere.
 */
export async function filesIn(folder) {
	const files = new Map();
	const walk = async (inside) => {
		for (const one of await readdir(`${folder}${inside}`, { withFileTypes: true }).catch(() => [])) {
			const name = `${inside}/${one.name}`;
			if (one.isDirectory()) await walk(name);
			if (!one.isFile()) continue;
			const facts = await stat(`${folder}${name}`, { bigint: true }).catch(() => null);
			if (!facts) continue;
			// Some drives do not number their files: there each name is a file.
			const key = facts.ino ? `${facts.dev}:${facts.ino}` : name;
			const file = files.get(key) ?? { size: Number(facts.size), names: [], links: facts.ino ? Number(facts.nlink) : 1 };
			file.names.push(name);
			files.set(key, file);
		}
	};
	await walk("");
	return [...files].map(([key, { size, names, links }]) => ({ key, size, names, others: Math.max(0, links - names.length) }));
}

/** One file as `filesIn` says it, in a list, or none when it is not there. */
export async function fileAt(path) {
	const facts = await stat(path, { bigint: true }).catch(() => null);
	return facts ? [{ key: facts.ino ? `${facts.dev}:${facts.ino}` : path, size: Number(facts.size), names: [path], others: facts.ino ? Number(facts.nlink) - 1 : 0 }] : [];
}

const together = (files) => files.reduce((sum, { size }) => sum + size, 0);

/**
 * What takes space, looked at when somebody asks: `projects` as `[{ id, bytes, shared, media, versions, films, loose }]`,
 * the largest first, `shared`, what several projects have, each file once, `fetching`, what lies there of links,
 * `library`, the person's own sounds and styles, `models`, `removed`, the projects that were thrown away and can come back, and `left`, what was deleted and could not be removed then.
 * Of a project `bytes` is what comes free when it is deleted, `media`, `versions`, `films` (what was exported into its
 * folder) and `loose` are parts of it, and `shared` is what others have too, which stays. `loose` are copies in a
 * project's folder that its bin does not have. Files in the folders a person opened are theirs, and not counted.
 * With `app`, the folder of the editor itself, its size is there as `app`, without `data`.
 */
export async function space(root, ids, outside, { app, data } = {}) {
	const projects = [];
	/** Files with a name elsewhere too: their size by what they are. */
	const several = new Map();
	for (const id of ids) {
		const all = await filesIn(`${root}/${id}`);
		const own = all.filter(({ others }) => !others);
		for (const { key, size, others } of all) if (others) several.set(key, size);
		// What the bin of a newer version says is not read here.
		const isLoose = (await isNewer(`${root}/${id}`)) ? () => false : looseIn(outside, id);
		const under = (folder, is = () => true) => together(own.filter(({ names }) => names.every((name) => name.startsWith(`/${folder}/`) && is(basename(name)))));
		projects.push({ id, bytes: together(own), shared: together(all) - together(own), media: under("media"), versions: under("versions"), films: under("exports"), loose: under("media", isLoose) });
	}
	projects.sort((a, b) => b.bytes - a.bytes || (a.id < b.id ? -1 : 1));
	const [fetching, library, models] = [await sizeOf(`${root}/.fetch`), await sizeOf(`${root}/.library`), await sizeOf(`${root}/.models`)];
	let left = 0;
	// What only projects have that were thrown away, each file once: one that is in a project too is counted there.
	const thrown = new Map();
	for (const name of await readdir(root)) if (REMOVED.test(name)) for (const { key, size } of await filesIn(`${root}/${name}`)) if (!several.has(key)) thrown.set(key.startsWith("/") ? name + key : key, size);
	const removed = [...thrown.values()].reduce((sum, size) => sum + size, 0);
	for (const name of await leftIn(root)) left += await sizeOf(name);
	return { projects, shared: [...several.values()].reduce((sum, size) => sum + size, 0), fetching, library, models, left, removed, ...(app && { app: await sizeOf(app, data) }) };
}

/** The folders of deleted projects that are still there, and of projects that never came in whole. */
async function leftIn(root) {
	const out = [];
	for (const { name } of await readdir(root, { withFileTypes: true }).catch(() => [])) {
		const [, what] = /^\.(deleted|opened)-[0-9a-f-]{36}$/.exec(name) ?? [];
		// One that is being unpacked or copied is no such one: it is let be for a day.
		if (what === "deleted" || (what && Date.now() - ((await stat(`${root}/${name}`).catch(() => null))?.mtimeMs ?? Infinity) > 86400000)) out.push(`${root}/${name}`);
	}
	return out;
}

/** Takes what was left behind away. Answers how many bytes that made free. */
export async function clearLeft(root) {
	let bytes = 0;
	for (const folder of await leftIn(root)) bytes += await leftOf(folder);
	return bytes;
}

/** Takes one such folder away. Answers how many bytes that made free. */
export async function leftOf(folder) {
	const before = await filesIn(folder);
	// A file that is still in use stays for the next time.
	await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
	const still = new Set((await filesIn(folder)).map(({ key }) => key));
	return together(before.filter(({ key, others }) => !others && !still.has(key)));
}

/**
 * The projects for a list, the one changed last first: `[{ id, name, changed, made, mode, deep, agent, seconds, width, height, archived, picture }]`. `deep`: it has a 3D scene.
 * `changed` is when the project was written last; a copy has the time of its original until then (takeover.js). `picture`
 * is the step its small picture shows, when it has one. One whose file can't be read is there by its id. One that a newer
 * version of the editor wrote (`format` is what this one reads) has `newer`: true, and `before`: true when there is the
 * text from before that (`fromBefore`).
 */
export async function named(root, ids, format) {
	const out = await Promise.all(
		ids.map(async (id) => {
			const [file, log, away, picture] = await Promise.all([...["project.json", "steps.log", AWAY].map((name) => stat(`${root}/${id}/${name}`).catch(() => null)), pictureIn(`${root}/${id}`)]);
			const at = Math.max(file?.mtimeMs ?? 0, log?.mtimeMs ?? 0);
			const key = `${root}/${id}`;
			if (known.get(key)?.at !== at) known.set(key, { at, about: { ...(await aboutOf(`${key}/project.json`)), agent: agentAt(root, id), ...((await isNewer(key, format)) && { newer: true, before: !!textBefore(root, id, format) }) } });
			return { id, changed: new Date(at).toISOString(), ...known.get(key).about, name: known.get(key).about.name || id, ...(away && { archived: true }), ...(picture && { picture: picture.step }) };
		}),
	);
	return out.sort((a, b) => (a.changed < b.changed ? 1 : a.changed > b.changed ? -1 : a.id < b.id ? -1 : 1));
}
const known = new Map();

/** What says that the person put a project away: it is still there, and the list of projects leaves it out. */
const AWAY = "archived";

/** Puts a project away, or takes it back. Nothing of it changes. */
export async function putAway(folder, isAway) {
	if (isAway) await writeFile(`${folder}/${AWAY}`, "");
	else await rm(`${folder}/${AWAY}`, { force: true });
}

/** When an agent last began to work at a project: it is kept as it was before that. */
const agentAt = (root, id) => new Versions({ root }).list(id).find(({ kind }) => kind === "draft")?.at;

/** Whether the film has a 3D scene in it, also inside another scene. One that nothing shows any more does not count. */
function isDeep(scenes = []) {
	const all = new Map(scenes.map((scene) => [scene.id, scene]));
	const waits = scenes.filter(({ isMain }) => isMain);
	for (const scene of waits) {
		if (scene.space === "3d") return true;
		const { main, overlay = [], audio = [] } = scene.tracks ?? {};
		for (const track of [main, ...overlay, ...audio])
			for (const { sceneId } of track?.elements ?? []) {
				if (all.has(sceneId)) waits.push(all.get(sceneId));
				all.delete(sceneId);
			}
	}
	return false;
}

async function aboutOf(path) {
	try {
		const { metadata, settings, scenes } = JSON.parse(await readFile(path, "utf8"));
		return { name: metadata?.name, made: metadata?.createdAt, mode: metadata?.mode, seconds: Math.round((metadata?.duration ?? 0) / 120) / 1000, width: settings?.canvasSize?.width, height: settings?.canvasSize?.height, ...(isDeep(scenes) && { deep: true }) };
	} catch {
		return {};
	}
}

/** The kept text of a project from before a newer version of the editor changed it (room.js), one that this version reads. */
const textBefore = (root, id, format = FORMAT_NOW) => new Versions({ root }).list(id).find((one) => one.kind === "update" && (one.format ?? 1) <= format);

/**
 * Makes a project beside `id`, which a newer version of the editor wrote, from the text it had before. That one is not
 * touched: its files get a second name, and what is kept beside it is copied. Answers `{ id, made }`; `made` is false when
 * it was made before. `name` is what it is called.
 */
export async function fromBefore(root, id, { name, makeHost, format }) {
	const kept = textBefore(root, id, format);
	if (!kept) throw new Refusal("gone", "There is no earlier text of this project that this version opens.");
	const from = { what: "before", of: id, version: kept.id };
	const all = await readdir(root);
	for (const one of all) {
		const owner = await readFile(`${root}/${one}/owner.json`, "utf8").then(JSON.parse).catch(() => null);
		if (owner?.from?.what === from.what && owner.from.of === id && owner.from.version === kept.id) return { id: one, made: false };
	}
	const text = JSON.parse(new Versions({ root }).text(id, kept.id).toString("utf8"));
	if (typeof name === "string" && name.trim() && text.metadata) text.metadata.name = name.trim().slice(0, 200);
	const bytes = Buffer.from(JSON.stringify(text));
	const host = makeHost();
	try {
		if (host.ready) await host.ready;
		const at = host.open(bytes, { as: "writer", writer: "nobody", seen: 0 });
		if (!at.ok) throw new Refusal("call", at.why ?? "This project can't be opened.");
	} finally {
		host.dispose();
	}
	return { id: await putBeside(root, id, `${id.slice(0, 70)}-before`, bytes, { from }), made: true };
}

/**
 * Makes a second project like `id`, whose text is `text` now. Its files get a second name and take no room. It is called
 * as it was with a number before: "(1) Film", then "(2) Film". Answers its id.
 */
export async function duplicate(root, id, text, names) {
	const project = JSON.parse(Buffer.from(text).toString("utf8"));
	const plain = (name) => /^\((\d+)\)\s+(.+)$/.exec(name) ?? [name, "0", name];
	const [, , base] = plain(project.metadata?.name || id);
	const last = Math.max(0, ...names.map(plain).flatMap(([, count, name]) => (name === base ? [Number(count)] : [])));
	const now = new Date().toISOString();
	project.metadata = { ...project.metadata, name: `(${last + 1}) ${base}`.slice(0, 200), createdAt: now, updatedAt: now };
	return putBeside(root, id, `${id.replace(/-copy(-\d+)?$/, "").slice(0, 70)}-copy`, Buffer.from(JSON.stringify(project)), { from: { what: "copy", of: id }, picture: true });
}

/** Puts a project with the text `bytes` beside `id`, with its files and what is kept of it. `wanted` is its id, or one with a number. */
async function putBeside(root, id, wanted, bytes, { from, picture = false }) {
	const all = await readdir(root);
	let next = wanted;
	for (let count = 2; all.includes(next); count++) next = `${wanted}-${count}`;
	// What was thrown away there is not thrown away here: it stays out, but for what this text plays.
	const { ids } = namedIn(JSON.parse(bytes.toString("utf8")).scenes);
	const nameOf = (file) => basename(String(file?.path ?? "").replaceAll("\\", "/"));
	// That the list came back from its copy is written down: files that are not in it would be loose ones otherwise (`looseIn`).
	const bin = new Outside({ root }).kept(id, "media");
	const thrown = removedIn(bin);
	const played = thrown.filter(({ name }) => ids.has(name)).map(({ item }) => item);
	const out = new Set(thrown.filter(({ name, item }) => item?.copied && !ids.has(name)).map(({ item }) => nameOf(item)));
	const beside = `${root}/.opened-${randomUUID()}`;
	try {
		await mkdir(`${beside}/media`, { recursive: true });
		const has = new Set();
		for (const one of await readdir(`${root}/${id}/media`, { withFileTypes: true }).catch(() => [])) {
			if (!one.isFile() || one.name.endsWith(".part") || out.has(one.name)) continue;
			has.add(one.name);
			const [was, is] = [`${root}/${id}/media/${one.name}`, `${beside}/media/${one.name}`];
			await link(was, is).catch(() => copyFile(was, is));
		}
		for (const folder of ["kept", "words"]) {
			// One that is spoilt or gone may have a copy, which counts then (outside.js).
			const names = new Set((await readdir(`${root}/${id}/${folder}`).catch(() => [])).map((name) => name.replace(/\.copy$/, "")).filter((name) => name.endsWith(".json")));
			for (const name of names) {
				const isBin = folder === "kept" && name === "media.json";
				const kept = isBin ? bin : read(`${root}/${id}/${folder}/${name}`);
				if (!kept) continue;
				let body = JSON.stringify(kept);
				if (isBin) {
					const { removed: _, ...said } = kept;
					const own = `${root}/${id}/media/`;
					// Its own files are known by their names: the folder may be written in another way there, or have been moved.
					const files = [...(Array.isArray(said.files) ? said.files : []), ...played].map((file) => {
						const path = String(file.path ?? "").replaceAll("\\", "/");
						const name = path.slice(path.lastIndexOf("/") + 1);
						return path.startsWith(own) || (file.copied && has.has(name)) ? { ...file, path: `${root}/${next}/media/${name}` } : file;
					});
					body = JSON.stringify({ ...said, files });
				}
				await mkdir(`${beside}/${folder}`, { recursive: true });
				await writeFile(`${beside}/${folder}/${name}`, body);
			}
		}
		// A copy of what somebody else sent is theirs as well.
		const was = await readFile(`${root}/${id}/owner.json`, "utf8").then(JSON.parse).catch(() => null);
		await makeProject(beside, bytes, { from: { ...from, ...(isSent(was?.from) && { sent: true }) } });
		// It looks the same. Its own log begins at 0.
		const shown = picture && (await pictureIn(`${root}/${id}`));
		if (shown) await copyFile(`${root}/${id}/${shown.name}`, `${beside}/picture-0${extname(shown.name)}`).catch(() => {});
		await renameSoon(beside, `${root}/${next}`);
	} finally {
		await rm(beside, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
	}
	return next;
}

/**
 * Whether a file in a project's own folder is one nothing knows of, also not as one that was thrown away (removed.js). One
 * that is just being sent is left alone, and so is one that came while a list was written which is lost now (`cameBack` of
 * outside.js). Without the list of its files nobody knows which are loose: then none is.
 */
function looseIn(outside, id) {
	const bin = outside.kept(id, "media");
	if (!Array.isArray(bin?.files)) return () => false;
	const known = new Set([...bin.files, ...removedIn(bin).map(({ item }) => item)].map((file) => basename(String(file?.path ?? ""))));
	const back = outside.cameBack?.(id);
	return (name) => !known.has(name) && !name.endsWith(".part") && !(back && cameIn(back, `${outside.copies(id)}/${name}`));
}

/** Takes the loose copies of a project away. Answers how many bytes that made free. */
export async function clear(root, id, outside) {
	const folder = `${root}/${id}/media`;
	const isLoose = looseIn(outside, id);
	let bytes = 0;
	for (const one of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
		if (!one.isFile() || !isLoose(one.name)) continue;
		const facts = await stat(`${folder}/${one.name}`).catch(() => null);
		// One that came a moment ago may still be on its way into the bin.
		if (!facts || Date.now() - facts.mtimeMs < 600000) continue;
		await rm(`${folder}/${one.name}`, { force: true });
		// One that another project has too stays there.
		if (facts.nlink <= 1) bytes += facts.size;
	}
	return bytes;
}
