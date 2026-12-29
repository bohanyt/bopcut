// The panel of the project's files. The page fills it by itself: the files are the page's and the
// server's, not the project's. It is drawn like every panel (panel.js).
import { ready, send } from "./bridge.js";
import { bringFromFolder, canOpenFolders, folderParts, goInto, isInFolder, openFolderHere } from "./folders.js";
import { media, SECOND } from "./media.js";
import { bringPicture, openLinks } from "./links.js";
import { isPicture } from "./drop-parse.js";
import { FOR_SERVER } from "./open-file.js";
import { cannotOpen, isProjectFile, isShared, openProjectFile, takeIn } from "./projects.js";
import { findAgain } from "./tile-menu.js";
import { openTrimmer } from "./trimmer.js";
import { say } from "./words.js";

const TYPES = ["video/*", "audio/*", "image/*", ".cube", ".glb", ".json", ".bopcut"];
/** What stands on the tile of a file that has no length. */
const CORNERS = { image: "", lut: "LUT", model: "3D", font: "FONT" };

let nextTicket = 1;
/** Files that go in together have the same number, so that they go in one after another. */
let nextDrop = 1;
export const newDrop = () => nextDrop++;

/** Before the key of a file that is opened to pick a part of it. */
const OPEN = "open ";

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
	const files = media.all().filter(({ role }) => !role);
	const tiles = files.map(({ what, info }) => ({
		kind: "tile",
		key: info.id,
		label: info.name,
		side: CORNERS[what] ?? clock(info.len / SECOND),
		media: info.id,
		// A font has no place on the timeline.
		drag: what !== "font",
		...((what === "video" || what === "sound") && { twice: `${OPEN}${info.id}` }),
	}));
	for (const { id, name } of media.gone)
		tiles.push({ kind: "tile", key: id, label: name, side: missing, media: id, on: isShared() });
	const parts = [{ kind: "button", key: "import", label: bring }];
	if (canOpenFolders()) parts.push({ kind: "button", key: "folder", label: say("Open folder", "Buka folder") });
	if (isShared()) parts.push({ kind: "field", key: "link", label: "Link", side: "" });
	const inFolders = folderParts();
	if (tiles.length + inFolders.length > MANY) parts.push({ kind: "search", key: "search", label: say("Search", "Cari") });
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
	const gone = media.gone.find(({ id }) => id === key);
	if (key === "import") chooseFiles();
	else if (key === "folder") openFolderHere().catch((error) => note(error.message));
	else if (gone) findAgain(gone);
	else if (key.startsWith(OPEN)) openTrimmer(key.slice(OPEN.length)).catch((error) => note(error.message));
	else if (await goInto(key)) return;
	// A table of colors goes on the selected clips, as a press in the panel of the looks does.
	else if (media.get(key)?.what === "lut") onSelected("looks", "press", `lut:${key}`);
	// A font goes on the selected texts.
	else if (media.get(key)?.what === "font") onSelected("text", "typed", "font", media.get(key).font.family);
	// Pictures go after the end of the main track, sound to the playhead.
	else placeFile(key, 0, 0, newDrop());
}

function chooseFiles() {
	const input = document.createElement("input");
	input.type = "file";
	input.multiple = true;
	input.accept = [...TYPES, ...(isShared() ? FOR_SERVER : [])].join();
	input.addEventListener("change", () => bringIn([...input.files]));
	input.click();
}

/** Takes files into the bin, and opens a project file. */
export async function bringIn(files) {
	for (const file of files) {
		if (isProjectFile(file)) {
			await openProjectFile(file);
			continue;
		}
		try {
			await takeIn(file);
		} catch (error) {
			send({ kind: "note", text: cannotOpen(file.name, error) });
		}
	}
}

/** The number a file has until it is open. */
export const takeTicket = () => nextTicket++;

/**
 * Puts a file of the bin on the timeline: at this point of the window, or with the others of `drop`. `part`: only these
 * seconds of it, `[from, to]`.
 */
export async function placeFile(id, x, y, drop = 0, part = null) {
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
	if (part) send({ kind: "part", ticket, from: Math.round(part[0] * SECOND), to: Math.round(part[1] * SECOND) });
	if (file.what === "model") {
		const { shapeOf } = await import("./shape.js");
		// Without it the clip only does not know the names in the file.
		const shape = await shapeOf(file.url).catch((error) => console.info(`${file.info.name}: ${error.message}`));
		if (media.get(id) !== file) return send({ kind: "failed", ticket, why: say("another project was opened", "proyek lain dibuka") });
		if (shape) send({ kind: "shape", media: id, json: JSON.stringify(shape) });
	}
	send({ kind: "opened", ticket, what: file.what, media: file.info });
}
