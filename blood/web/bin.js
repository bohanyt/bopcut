// The panel of the project's files. The page fills it by itself: the files are the page's and the
// server's, not the project's. It is drawn like every panel (panel.js).
import { ready, send } from "./bridge.js";
import { media, SECOND } from "./media.js";
import { openProject, takeIn } from "./projects.js";

const TYPES = "video/*,audio/*,image/*,.cube,.json";
/** What stands on the tile of a file that has no length. */
const CORNERS = { image: "", lut: "LUT", model: "3D" };

let nextTicket = 1;
/** Files that go in together have the same number, so that they go in one after another. */
let nextDrop = 1;
export const newDrop = () => nextDrop++;

const clock = (seconds) => {
	const whole = Math.max(0, Math.round(seconds));
	const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
	const two = (n) => String(n).padStart(2, "0");
	return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
};

/** What is in the bin, as parts. `words` are `Laid.bin_words`. */
export function binParts([bring, , hint, missing]) {
	const files = media.all();
	const tiles = files.map(({ what, info }) => ({
		kind: "tile",
		key: info.id,
		label: info.name,
		side: CORNERS[what] ?? clock(info.len / SECOND),
		media: info.id,
		drag: what !== "model",
		on: what !== "model",
	}));
	for (const { id, name } of media.gone)
		tiles.push({ kind: "tile", key: id, label: name, side: missing, media: id, on: false });
	const add = { kind: "button", key: "import", label: bring };
	return tiles.length ? [add, ...tiles] : [add, { kind: "text", key: "hint", label: hint, side: "empty" }];
}

/** What a person does in the bin. */
export function binDid({ does, key }) {
	if (does !== "press") return;
	if (key === "import") chooseFiles();
	// A table of colors goes on the selected clips, as a press in the panel of the looks does.
	else if (media.get(key)?.what === "lut") send({ kind: "panel", place: "bin", feature: "looks", does: "press", key: `lut:${key}` });
	// Pictures go after the end of the main track, sound to the playhead.
	else placeFile(key, 0, 0, newDrop());
}

function chooseFiles() {
	const input = document.createElement("input");
	input.type = "file";
	input.multiple = true;
	input.accept = TYPES;
	input.addEventListener("change", () => bringIn([...input.files]));
	input.click();
}

const isProject = (file) => /\.json$/i.test(file.name);

/** Takes files into the bin, and opens a project file. */
export async function bringIn(files) {
	for (const file of files) {
		if (isProject(file)) {
			await openProject(await file.text());
			continue;
		}
		try {
			await takeIn(file);
		} catch (error) {
			send({ kind: "note", text: `Can't open ${file.name}: ${error.message}` });
		}
	}
}

/** The number a file has until it is open. */
export const takeTicket = () => nextTicket++;

/** Puts a file of the bin on the timeline: at this point of the window, or with the others of `drop`. */
export function placeFile(id, x, y, drop = 0) {
	const file = media.get(id);
	if (!file || !ready()) return;
	if (file.what === "lut") {
		send({ kind: "tile", feature: "looks", key: `lut:${id}`, x, y });
		return;
	}
	const ticket = takeTicket();
	send({ kind: "dropped", ticket, name: file.info.name, x, y, drop });
	send({ kind: "opened", ticket, what: file.what, media: file.info });
}
