// The folders of this computer that the person opened, in the bin: what lies in them goes into the project with a press
// or a drag. The server has them (server/folders-http.js); a project that is edited alone has none.
import { bringIn } from "./bin.js";
import { chooseFolderHere } from "./dropped-folders.js";
import { isChosen } from "./chosen.js";
import { media } from "./media.js";
import { askMedia, folderAddress } from "./projects.js";
import { refusedFor } from "./refusals.js";
import { say } from "./words.js";

const SIGNS = { folder: "folder", video: "film", audio: "sound", image: "image", model: "model" };
/** The keys of the tiles: a file, and a folder that is gone into or out of. */
const FILE = "at:";
const INTO = "into:";

/** `[{ path, name, inside, entries, more }]`: `inside` is the folder that is looked at, `path` itself or one below. */
let opened = [];
/** Whether the server can open folders. */
let can = false;
let of = "";

async function ask(rest = "", body) {
	const address = folderAddress();
	// The project was closed meanwhile.
	if (!address) throw Error("no project is open");
	const response = await fetch(`${address}${rest}`, { cache: "no-store", ...(body && { method: "POST", body: JSON.stringify(body) }) });
	const answer = await response.json();
	if (!answer.ok) throw Object.assign(refusedFor(answer.why), { status: response.status });
	return answer;
}

async function look(folder) {
	const { entries, more } = await ask(`?in=${encodeURIComponent(folder.inside)}`).catch(() => ({ entries: [], more: 0 }));
	return { ...folder, entries, more };
}

/** The last look at them. An older one that is answered after it says nothing. */
let looking = null;

/** Looks what lies in the folders now. */
export function lookInFolders() {
	const mine = lookAll(() => mine === looking).then(() => (mine === looking ? undefined : looking));
	looking = mine;
	return mine;
}

async function lookAll(isLast) {
	const address = folderAddress();
	of = address ?? "";
	let found = [];
	let does = false;
	// Whoever asks has to be known as the last one first.
	await null;
	if (address)
		try {
			const { folders } = await ask();
			does = true;
			found = await Promise.all(folders.map((one) => look({ ...one, inside: opened.find(({ path }) => path === one.path)?.inside ?? one.path })));
		} catch {
			// An older server opens no folders.
		}
	if (!isLast() || of !== (folderAddress() ?? "") || (does === can && JSON.stringify(found) === JSON.stringify(opened))) return;
	can = does;
	opened = found;
	media.changes++;
}

export const canOpenFolders = () => can && !!folderAddress();

/** Shows this computer's window to choose a folder, and answers the path of the one that is open then. */
export async function openFolderHere() {
	const { opened: path } = await ask("", { choose: true }).catch((error) => {
		// This computer shows no window for it: the browser has one, which gives the files without their place.
		if (error.status !== 501) throw error;
		return chooseFolderHere().then((files) => files.length && bringIn(files)).then(() => ({}));
	});
	if (path) await lookInFolders();
	return path;
}

export async function closeFolder(path) {
	await ask("", { close: path });
	await lookInFolders();
}

/** `only3d`: of the files only 3D models. */
export function folderParts(only3d = false) {
	if (!canOpenFolders()) return [];
	return opened.flatMap(({ path, name, inside, entries: all, more }) => {
		const entries = only3d ? all.filter(({ kind }) => kind === "folder" || kind === "model") : all;
		const parts = [{ kind: "more", key: `folder ${path}`, label: name, side: "open" }];
		if (inside !== path) parts.push({ kind: "tile", key: `${INTO}${path}|${above(inside)}`, label: say("Back", "Kembali"), draws: "back" });
		for (const { name, path: at, kind } of entries) {
			const isFolder = kind === "folder";
			parts.push({ kind: "tile", key: isFolder ? `${INTO}${path}|${at}` : `${FILE}${at}`, label: name, draws: SIGNS[kind], drag: !isFolder, ...(!isFolder && { many: isChosen }), ...(["video", "audio", "model"].includes(kind) && { twice: `open ${FILE}${at}` }) });
		}
		if (!entries.length) parts.push({ kind: "text", key: `none ${path}`, label: say("Nothing here", "Kosong") });
		if (more) parts.push({ kind: "text", key: `more ${path}`, label: say(`${more} more`, `${more} lagi`) });
		parts.push({ kind: "end", key: `end ${path}` });
		return parts;
	});
}

/** The folder of a tile or of a heading, as `{ path, name, isOpened }`: one the person opened, or one that lies in it. */
export function folderAt(key) {
	const heading = opened.find(({ path }) => key === `folder ${path}`);
	if (heading) return { path: heading.path, name: heading.name, isOpened: true };
	for (const { path, entries } of opened) {
		const inside = entries.find((one) => one.kind === "folder" && key === `${INTO}${path}|${one.path}`);
		if (inside) return { path: inside.path, name: inside.name };
	}
	return null;
}

const above = (path) => path.replace(/[\\/]+[^\\/]+[\\/]*$/, "");

/** Goes into a folder, or back out of it. False when the key is no folder. */
export async function goInto(key) {
	if (!key.startsWith(INTO)) return false;
	const [path, inside] = key.slice(INTO.length).split("|");
	const at = opened.findIndex((one) => one.path === path);
	if (at < 0) return true;
	const folder = await look({ ...opened[at], inside });
	opened = opened.with(at, folder);
	media.changes++;
	return true;
}

export const isInFolder = (key) => key.startsWith(FILE);

/** Brings a file of a folder into the project, and answers its id there. */
export async function bringFromFolder(key) {
	const { media: id } = await askMedia({ do: "add", path: key.slice(FILE.length) });
	return id;
}
