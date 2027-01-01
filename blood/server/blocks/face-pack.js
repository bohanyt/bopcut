// Face stickers somebody drew: a folder with PNGs, see-through around the drawing, and a pack.json that says what each is:
//
//   {"stickers":[{"file":"eye.png","slot":"eye","look":"open","size":[0.8,0.6]},
//                {"file":"wink.png","slot":"eye","look":"closed","size":[0.8,0.6],"pupil":false}]}
//
// What a sticker takes is in stickers.js. `"style"` keeps the faces of several characters in one pack, `"places"` is where
// a slot goes on a head without a face, and `"only":true` leaves out what the drawn pack would add.

import { readFile, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { nearest } from "../../web/space/act/words.js";
import { drawnFace } from "./drawn-face.js";
import { readPng } from "./read-png.js";
import { SLOTS } from "./stickers.js";

const MOST = 400;
const LARGEST = 2 * 1024 * 1024;
const WORD = /^[\w-]{1,32}$/;
const SLOT_NAMES = Object.keys(SLOTS).join(", ");

const isNumbers = (value, count, least, most) => Array.isArray(value) && value.length === count && value.every((one) => typeof one === "number" && one >= least && one <= most);
/** What each field of a sticker is, and whether a value is one. */
const FIELDS = {
	file: { is: (value) => typeof value === "string" && /^[\w. -]+\.png$/i.test(value), form: "a PNG in the same folder", needed: true },
	slot: { is: (value) => typeof value === "string" && Object.hasOwn(SLOTS, value), form: SLOT_NAMES, needed: true },
	look: { is: (value) => WORD.test(value), form: "one word, such as open, angry or closed", needed: true },
	size: { is: (value) => isNumbers(value, 2, 0.02, 6), form: "[width, height] of the whole picture, in distances between the eyes", needed: true },
	side: { is: (value) => value === "R" || value === "L", form: '"R" or "L", the character\'s own. Leave it out for both' },
	style: { is: (value) => WORD.test(value), form: "one word" },
	shift: { is: (value) => isNumbers(value, 2, -3, 3), form: "[away from the nose, up], in distances between the eyes" },
	pupil: { is: (value) => value === false || isNumbers(value, 3, -3, 3), form: "false for an eye without one, or [away from the nose, up, size]" },
};

/** What is wrong with a sticker as pack.json has it, and with the fields of the whole file. */
function faultsOf({ stickers, places }) {
	if (!Array.isArray(stickers) || !stickers.length || stickers.length > MOST) return [`"stickers" is a list of 1 to ${MOST}, each {"file","slot","look","size"}`];
	const out = stickers.flatMap((raw, i) => {
		if (typeof raw !== "object" || !raw) return [`stickers[${i}] is no sticker`];
		const strange = Object.keys(raw).filter((key) => !Object.hasOwn(FIELDS, key)).map((key) => `stickers[${i}] has "${key}", which means nothing here. It takes ${Object.keys(FIELDS).join(", ")}`);
		const wrong = Object.entries(FIELDS).filter(([key, { is, needed }]) => (raw[key] === undefined ? needed : !is(raw[key])));
		return [...strange, ...wrong.map(([key, { form }]) => `stickers[${i}]: "${key}" is ${form}`)];
	});
	const wrongPlace = Object.entries(places ?? {}).find(([slot, place]) => !Object.hasOwn(SLOTS, slot) || !isNumbers(place, 2, -3, 3));
	if (wrongPlace) out.push(`places: "${wrongPlace[0]}" is one of ${SLOT_NAMES}, with [to the side, up] in distances between the eyes`);
	return out;
}

const refuse = (faults) => Error(`pack.json: ${faults.slice(0, 6).join("; ")}${faults.length > 6 ? `; and ${faults.length - 6} more` : ""}.`);

/** The stickers in a folder, checked, with what the drawn pack adds: `{ stickers, places }`. Throws with what is wrong. */
export async function readPack(folder, style) {
	const text = await readFile(join(folder, "pack.json"), "utf8").catch(() => {
		throw Error('This folder has no pack.json. It says what each picture is, as {"stickers":[{"file":"eye.png","slot":"eye","look":"open","size":[0.8,0.6]}]}.');
	});
	let said;
	try {
		said = JSON.parse(text.replace(/^\uFEFF/, "")) ?? {};
	} catch (error) {
		throw refuse([`it is no JSON (${error.message})`]);
	}
	const faults = faultsOf(said);
	if (faults.length) throw refuse(faults);
	const pictures = new Map();
	for (const { file } of said.stickers) {
		if (pictures.has(file)) continue;
		const path = await realpath(join(folder, file)).catch(() => null);
		// A link to somewhere else is no file of this folder.
		const isHere = path && path === join(await realpath(folder), file);
		const size = isHere ? (await stat(path)).size : 0;
		const png = size && size <= LARGEST ? new Uint8Array(await readFile(path)) : null;
		if (!png || !readPng(png)) faults.push(`"${file}" ${!isHere ? "is not in the folder" : size > LARGEST ? "is larger than 2 MB" : "can't be read: save it as a PNG of 8 bits, not interlaced, at most 1024 pixels wide and high"}`);
		pictures.set(file, png);
	}
	if (faults.length) throw refuse(faults);
	const own = said.stickers.map(({ file, ...sticker }) => ({ ...sticker, png: pictures.get(file) }));
	const styles = [...new Set(own.flatMap((one) => one.style ?? []))];
	if (style !== undefined && !styles.includes(style)) {
		const near = nearest(style, styles);
		throw Error(styles.length ? `This pack has no style "${style}".${near ? ` Did you mean ${near}?` : ""} It has: ${styles.join(", ")}.` : 'This pack has one style only. Leave "style" out.');
	}
	return { stickers: said.only === true ? own : [...own, ...lacking(own.filter((one) => style === undefined || one.style === undefined || one.style === style))], places: said.places ?? {} };
}

/** What the drawn pack has and these do not, so every feeling shows, whatever somebody drew. */
function lacking(own) {
	// What is at rest goes by several names, and a pack needs one of them only.
	const key = ({ slot, look }) => `${slot} ${(slot === "pupil" || slot === "brow") && ["open", "normal", "neutral"].includes(look.toLowerCase()) ? "" : look.toLowerCase()}`;
	const has = new Set(own.map(key));
	return drawnFace().stickers.filter((one) => !has.has(key(one)));
}
