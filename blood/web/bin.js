// The panel of the project's files. The page fills it by itself: the files are the page's and the
// server's, not the project's. It is drawn like every panel (panel.js).
import { ready, send, wake } from "./bridge.js";
import { isChosen } from "./chosen.js";
import { bringFromFolder, canOpenFolders, folderParts, goInto, isInFolder, openFolderHere } from "./folders.js";
import { media, SECOND } from "./media.js";
import { infoFor } from "./rate.js";
import { howMany, missingFiles, RELINK } from "./missing.js";
import { bringPicture, openLinks } from "./links.js";
import { isPicture } from "./drop-parse.js";
import { chooseFolderHere } from "./dropped-folders.js";
import { openModel } from "./model-view.js";
import { FOR_SERVER, lottieOf, OTHER_MODELS } from "./open-file.js";
import { cannotOpen, isProjectFile, bring, isShared, openProjectFile, sameIn } from "./projects.js";
import { isSubtitles, SUBTITLES, takeSubtitles } from "./subtitle-file.js";
import { findAgain, relink } from "./again.js";
import { elsewhereParts, pressedElsewhere } from "./elsewhere-bin.js";
import { arranged, hasHead, isFiltered } from "./bin-head.js";
import { isLong, openTrimmer } from "./trimmer.js";
import { say } from "./words.js";

const TYPES = ["video/*", "audio/*", "image/*", ".cube", ".glb", ...OTHER_MODELS, ".ttf", ".otf", ".woff", ".woff2", ".lottie", ".json", ".bopcut"];
/** What stands on the tile of a file that has no length. */
const CORNERS = { image: "", lut: "LUT", model: "3D", font: "FONT" };

let nextTicket = 1;
/** Files that go in together have the same number, so that they go in one after another. */
let nextDrop = 1;
export const newDrop = () => nextDrop++;

/** Before the key of a file that is opened to pick a part of it. */
const OPEN = "open ";

/** The key of the button that leaves only 3D models in the bin, and whether it is pressed. */
const ONLY_3D = "only 3d";
let only3d = false;

/** With more files than this there is a field to look for one. */
const MANY = 12;

const note = (text) => send({ kind: "note", text });

const clock = (seconds) => {
	const whole = Math.max(0, Math.round(seconds));
	const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
	const two = (n) => String(n).padStart(2, "0");
	return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
};

/** What is in the bin, as parts. `words` are `Laid.bin_words`. */
export function binParts([bring, , hint, missing]) {
	const all = media.all().filter(({ role }) => !role);
	const hasModels = all.some(({ what }) => what === "model");
	// In another project all files are shown again.
	if (!hasModels) only3d = false;
	const hasOwnHead = hasHead();
	if (hasOwnHead) only3d = false;
	const files = arranged(only3d ? all.filter(({ what }) => what === "model") : all);
	const tiles = files.map(({ what, info }) => ({
		kind: "tile",
		key: info.id,
		label: info.name,
		side: CORNERS[what] ?? clock(info.len / SECOND),
		media: info.id,
		// A font has no place on the timeline.
		drag: what !== "font",
		many: isChosen,
		...(["video", "sound", "model"].includes(what) && { twice: `${OPEN}${info.id}` }),
	}));
	// What is missing stands before the rest, with how to get it back.
	const gone = only3d || (hasOwnHead && isFiltered()) ? [] : missingFiles();
	tiles.unshift(...gone.map(({ id, name, kind }) => ({ kind: "tile", key: id, label: name, side: missing, media: id, opens: true, many: isChosen, draws: { video: "film", image: "image", model: "model" }[kind] })));
	const lacks = gone.length ? [{ kind: "text", key: "missing", label: howMany(gone.length) }, { kind: "button", key: "relink", label: say(...RELINK), sign: "link" }] : [];
	if (!only3d && !(hasOwnHead && isFiltered())) lacks.push(...elsewhereParts());
	if (hasOwnHead) {
		const inFolders = folderParts(false);
		if (!tiles.length && isFiltered()) tiles.push({ kind: "text", key: "none", label: say("No file like that", "Tidak ada file seperti itu"), side: "empty" });
		else if (!tiles.length && !inFolders.length) {
			tiles.push({ kind: "landing", key: "import", label: hint });
			if (isShared()) tiles.push({ kind: "button", key: "from link", label: say("Add from a link", "Tambah dari link"), sign: "link" });
		}
		return [...lacks, ...tiles, ...inFolders];
	}
	const parts = [{ kind: "button", key: "import", label: bring }];
	if (canOpenFolders()) parts.push({ kind: "button", key: "folder", label: say("Open folder", "Buka folder") });
	if (isShared()) parts.push({ kind: "field", key: "link", label: "Link", side: "" });
	if (hasModels) parts.push({ kind: "button", key: ONLY_3D, label: "3D", side: only3d ? "now" : "" });
	const inFolders = folderParts(only3d);
	if (tiles.length + inFolders.length > MANY) parts.push({ kind: "search", key: "search", label: say("Search", "Cari") });
	parts.push(...lacks);
	if (tiles.length) parts.push(...tiles);
	else if (!inFolders.length) parts.push({ kind: "text", key: "hint", label: hint, side: "empty" });
	return [...parts, ...inFolders];
}

/** What a file does to the selected clips, as if its panel had been used. */
const onSelected = (feature, does, key, text = "") => send({ kind: "panel", place: "bin", feature, does, key, text, held: false });

/** What a person does in the bin. */
export async function binDid({ does, key, text }) {
	if (does === "typed" && key === "link" && text.trim()) {
		const link = text.trim();
		if (isPicture(link)) bringPicture(link);
		else openLinks(link);
	}
	if (does !== "press") return;
	const gone = missingFiles().find(({ id }) => id === key);
	if (pressedElsewhere(key)) return;
	if (key === "relink") relink();
	else if (key === "import") chooseFiles();
	else if (key === "from link") openLinks("");
	else if (key === "folder") openFolder().catch((error) => note(error.message));
	else if (key === ONLY_3D) {
		only3d = !only3d;
		media.changes++;
		wake();
	} else if (gone) findAgain(gone);
	else if (key.startsWith(OPEN)) lookAt(key.slice(OPEN.length)).catch((error) => note(error.message));
	else if (await goInto(key)) return;
	// A table of colors goes on the selected clips, as a press in the panel of the looks does.
	else if (media.get(key)?.what === "lut") onSelected("looks", "press", `lut:${key}`);
	// A font goes on the selected texts.
	else if (media.get(key)?.what === "font") onSelected("text", "typed", "font", media.get(key).font.family);
	else add(key).catch((error) => note(error.message));
}

/** Puts a file on the timeline: a picture after the end of the main track, sound at the playhead. Of a long recording a part is picked first. */
async function add(key) {
	const id = isInFolder(key) ? await bringFromFolder(key) : key;
	return isLong(id) ? openTrimmer(id) : placeFile(id, 0, 0, newDrop());
}

/** Opens a file before it is placed. What one of a folder is, is known once it is in the project. */
async function lookAt(key) {
	const id = isInFolder(key) ? await bringFromFolder(key) : key;
	return media.get(id)?.what === "model" ? openModel(id) : openTrimmer(id);
}

/** Where this computer shows no window for folders the browser has one, which gives the files without their place. */
async function openFolder() {
	try {
		await openFolderHere();
	} catch (error) {
		if (error.status !== 501) throw error;
		const { files, why } = await chooseFolderHere();
		if (files.length) await bringIn(files);
		if (why) note(why);
	}
}

/** Opens the browser's window to choose files, `only` with these endings if it says so, and gives them to `take`. */
export function chooseFiles(only, take = bringIn) {
	const input = document.createElement("input");
	input.type = "file";
	input.multiple = true;
	input.accept = only ? only.join() : [...TYPES, ...SUBTITLES, ...(isShared() ? FOR_SERVER : [])].join();
	input.addEventListener("change", () => take([...input.files]));
	input.click();
}

export const chooseCaptions = () => chooseFiles(SUBTITLES);

/** Takes files into the bin, and opens a project file. */
export async function bringIn(files) {
	const same = [];
	const missed = [];
	const group = {};
	const takes = async (file) => {
		try {
			if (isSubtitles(file)) await takeSubtitles(file);
			else if ((await bring(file, group))?.isSame) same.push(file.name);
		} catch (error) {
			// Who stopped it knows that.
			if (error.isStop) return;
			missed.push(`${file.name}: ${error.message}`);
			send({ kind: "note", text: cannotOpen(file.name, error) });
		}
	};
	// All at once, so that those that wait for something are seen waiting.
	let all = [];
	for (const one of files) {
		const file = (await lottieOf(one)) ?? one;
		if (!isProjectFile(file)) {
			all.push(takes(file));
			continue;
		}
		// What came before it goes into the project that is open now.
		await Promise.all(all);
		all = [];
		await openProjectFile(file);
	}
	await Promise.all(all);
	if (missed.length && files.length > 1)
		send({ kind: "note", text: `${say(`${files.length - missed.length} of ${files.length} files added. ${missed.length} could not be opened.`, `${files.length - missed.length} dari ${files.length} file ditambahkan. ${missed.length} tidak bisa dibuka.`)} ${missed[0]}` });
	else if (same.length) send({ kind: "note", text: sameIn(same) });
}

/** The number a file has until it is open. */
export const takeTicket = () => nextTicket++;

/**
 * Puts a file of the bin on the timeline: at this point of the window, or with the others of `drop`. `part`: only these
 * seconds of it, `[from, to]`. `seen`: a 3D model from this side, `{ x, y, animation, still }`, see `News.Seen`.
 */
export async function placeFile(id, x, y, drop = 0, part = null, seen = null) {
	if (isInFolder(id)) {
		try {
			id = await bringFromFolder(id);
		} catch (error) {
			note(error.message);
			return;
		}
	}
	const file = media.get(id);
	if (!file || !ready()) return;
	if (file.what === "lut") {
		send({ kind: "tile", feature: "looks", key: `lut:${id}`, x, y });
		return;
	}
	const ticket = takeTicket();
	send({ kind: "dropped", ticket, name: file.info.name, x, y, drop });
	// The others of this drop are told of first.
	if (drop) await null;
	await openAs(ticket, id, file, part, seen);
}

/** Whether a file of the bin, by its key, has a place on the timeline of its own. A table of colors and a font go on what is there. */
export const goesOnTimeline = (key) => isInFolder(key) || !["lut", "font", undefined].includes(media.get(key)?.what);

/**
 * Puts these files of the bin on the timeline as one step: at this point of the window every sound, and from there the
 * videos and pictures one after another in this order; or with 0, 0 as `add` does. Those of a folder come into the
 * project first, because what is open already would not wait for them.
 */
export async function placeFiles(keys, x, y) {
	if (keys.length === 1) return placeFile(keys[0], x, y);
	const files = [];
	for (const key of keys) {
		try {
			const id = isInFolder(key) ? await bringFromFolder(key) : key;
			if (media.get(id) && goesOnTimeline(id)) files.push([id, media.get(id)]);
		} catch (error) {
			note(error.message);
		}
	}
	// Another project was opened meanwhile.
	if (!ready() || files.some(([id, file]) => media.get(id) !== file)) return;
	const drop = files.length > 1 ? newDrop() : 0;
	const tickets = files.map(([, { info }]) => {
		const ticket = takeTicket();
		send({ kind: "dropped", ticket, name: info.name, x, y, drop });
		return ticket;
	});
	await Promise.all(files.map(([id, file], i) => openAs(tickets[i], id, file)));
}

/** Gives a file to the clip that waits for it under this number. `part` and `seen` as for `placeFile`. */
async function openAs(ticket, id, file, part = null, seen = null) {
	if (part) send({ kind: "part", ticket, from: Math.round(part[0] * SECOND), to: Math.round(part[1] * SECOND) });
	if (seen) send({ kind: "seen", ticket, ...seen });
	if (file.what === "model") {
		const { shapeOf } = await import("./shape.js");
		// Without it the clip only does not know the names in the file.
		const shape = await shapeOf(file.url).catch((error) => console.info(`${file.info.name}: ${error.message}`));
		if (media.get(id) !== file) return send({ kind: "failed", ticket, why: say("another project was opened", "proyek lain dibuka") });
		if (shape) send({ kind: "shape", media: id, json: JSON.stringify(shape) });
	}
	const info = await infoFor(id);
	if (!info) return send({ kind: "failed", ticket, why: say("another project was opened", "proyek lain dibuka") });
	send({ kind: "opened", ticket, what: file.what, media: info });
}
