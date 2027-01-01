// The skin of a blocky character: the 64 x 64 picture that is wrapped around its boxes. Drawn here from a few words
// about how somebody looks, or read, to find where the face is.

import { nearest } from "../../web/space/act/words.js";
import { encodePng } from "./png.js";

/** Colors with a name, for clothes, hair and walls. */
export const COLORS = {
	black: "#1f1d22", white: "#f1efe9", grey: "#8a8c93", red: "#c0392f", orange: "#de7a2c", yellow: "#e6bd3a", green: "#4d9145", olive: "#6d7834", teal: "#2e8c87",
	blue: "#3465b4", sky: "#6caedd", navy: "#22305a", purple: "#6e48a5", pink: "#da6b9c", brown: "#694226", beige: "#d6bf98", maroon: "#722934", blonde: "#dab55e",
};
const TONES = { pale: "#f2d1bb", light: "#e1ae8b", tan: "#c68b61", brown: "#96613d", dark: "#5d3a27" };
const LISTS = { hairStyle: ["short", "long", "bald", "cap", "hijab"], pattern: ["plain", "stripes", "dots"], sleeves: ["short", "long"] };
const SWITCHES = ["beard", "glasses"];
const PAINTS = ["skin", "eyes", "hair", "headwear", "shirt", "patternColor", "tie", "trousers", "shoes", "plain"];
const FIELDS = [...PAINTS, ...Object.keys(LISTS), ...SWITCHES];

/** The three numbers of a color by its name or as #rrggbb, or null. */
export function colorOf(value, more = {}) {
	const name = String(value).trim().toLowerCase().replace("gray", "grey");
	const [, hex] = /^#([0-9a-f]{6})$/i.exec(Object.hasOwn(more, name) ? more[name] : Object.hasOwn(COLORS, name) ? COLORS[name] : name) ?? [];
	return hex ? [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) : null;
}

/** What is wrong with a description, or null. Each fault says what can be sent instead. */
export function faultOf(look) {
	if (!look || typeof look !== "object" || Array.isArray(look)) return `"look" says how somebody looks, as {"hair":"black","shirt":"red"}. It takes ${FIELDS.join(", ")}.`;
	const rather = (value, all) => {
		const near = nearest(String(value).toLowerCase(), all);
		return near ? ` Did you mean ${near}?` : "";
	};
	for (const [key, value] of Object.entries(look)) {
		if (!FIELDS.includes(key)) return `"look" has no "${key}".${rather(key, FIELDS)} It takes ${FIELDS.join(", ")}.`;
		if (SWITCHES.includes(key)) {
			if (typeof value !== "boolean") return `"${key}" is true or false.`;
		} else if (LISTS[key]) {
			if (!LISTS[key].includes(value)) return `"${key}" is one of ${LISTS[key].join(", ")}.${rather(value, LISTS[key])}`;
		} else if (!colorOf(value, key === "skin" ? TONES : {})) {
			const names = [...(key === "skin" ? Object.keys(TONES) : []), ...Object.keys(COLORS)];
			return `"${key}" is a color: #rrggbb, or ${names.join(", ")}.${rather(value, names)}`;
		}
	}
	return null;
}

// Where the boxes are on the picture: the corner of each, and how wide, high and deep it is. The outer one is a second
// layer a little larger, for hair, hats and jackets.
const box = (x, y, wide, high, deep) => ({ x, y, wide, high, deep });
const HEAD = box(0, 0, 8, 8, 8);
const OVER_HEAD = box(32, 0, 8, 8, 8);
const TRUNK = box(16, 16, 8, 12, 4);
const OVER_TRUNK = box(16, 32, 8, 12, 4);
const ARMS = [box(40, 16, 4, 12, 4), box(32, 48, 4, 12, 4)];
const LEGS = [box(0, 16, 4, 12, 4), box(16, 48, 4, 12, 4)];
const ROUND = ["right", "front", "left", "back"];
const EVERY = [...ROUND, "top", "bottom"];

/** A side of a box on the picture: x, y, wide, high. */
export function sideOf({ x, y, wide, high, deep }, side) {
	if (side === "top") return [x + deep, y, wide, deep];
	if (side === "bottom") return [x + deep + wide, y, wide, deep];
	const from = { right: 0, front: deep, left: deep + wide, back: 2 * deep + wide }[side];
	return [x + from, y + deep, side === "front" || side === "back" ? wide : deep, high];
}

/** The skin of somebody who looks like this, as a PNG. Whatever is not said is as most people have it. */
export function drawSkin(look = {}) {
	const isBare = look.plain !== undefined;
	const paint = (key, usual) => colorOf(look[key] ?? (isBare ? look.plain : usual), key === "skin" ? TONES : {});
	const style = look.hairStyle ?? (isBare ? "bald" : "short");
	const [skin, shirt, trousers, shoes] = [paint("skin", "light"), paint("shirt", "blue"), paint("trousers", "navy"), paint("shoes", "black")];
	const hair = colorOf(look.hair ?? "#2e2018");
	const eyes = colorOf(look.eyes ?? "#1b1410");
	const hat = colorOf(look.headwear ?? (style === "hijab" ? "pink" : "red"));
	const isLight = shirt[0] + shirt[1] + shirt[2] > 420;
	const other = look.patternColor ? colorOf(look.patternColor) : shirt.map((value) => (isLight ? value * 0.7 : value + (255 - value) * 0.45));
	const rgba = new Uint8Array(64 * 64 * 4);

	const dot = (x, y, color, share = 1) => {
		// No two squares beside each other are quite the same, or a shirt looks like plastic.
		const grain = 1 - (isBare ? 0.02 : 0.06) * ((Math.imul(x * 31 + y * 17 + 7, 2654435761) >>> 28) / 15);
		const at = (y * 64 + x) * 4;
		for (let i = 0; i < 3; i++) rgba[at + i] = Math.max(0, Math.min(255, Math.round(color[i] * share * grain)));
		rgba[at + 3] = 255;
	};
	/** Colors the squares of some sides: `color(column, row, side)` may answer nothing, and what is there stays. */
	const cover = (on, sides, color, share) => {
		for (const side of sides) {
			const [x, y, wide, high] = sideOf(on, side);
			for (let row = 0; row < high; row++)
				for (let column = 0; column < wide; column++) {
					const found = color(column, row, side);
					if (found) dot(x + column, y + row, found, share);
				}
		}
	};
	const cloth = (column, row) => {
		if (look.pattern === "stripes") return row % 4 < 2 ? shirt : other;
		if (look.pattern === "dots") return (column * 2 + row * 3) % 7 ? shirt : other;
		return shirt;
	};

	cover(HEAD, EVERY, () => skin);
	if (style === "short" || style === "long" || style === "cap") {
		const down = { front: 2, right: 4, left: 4, back: 6 };
		cover(HEAD, ["top"], () => hair);
		cover(HEAD, ROUND, (column, row, side) => (row < down[side] || (style === "long" && side !== "front") || (side === "front" && row === 2 && column % 7 === 0) ? hair : null));
	}
	const onFace = (column, row, color, share) => dot(8 + column, 8 + row, color, share);
	for (const [outer, inner] of [[1, 2], [6, 5]]) {
		if (!isBare) onFace(outer, 4, [243, 243, 245]);
		onFace(inner, 4, eyes);
	}
	for (const column of [3, 4]) {
		onFace(column, 5, skin, 0.88);
		onFace(column, 6, skin, 0.66);
	}
	if (look.beard) cover(HEAD, ["front"], (column, row) => (row === 7 || (row === 6 && column !== 3 && column !== 4) ? hair : null));
	if (style === "long") {
		cover(OVER_HEAD, ["right", "left", "back", "top"], () => hair);
		cover(OVER_HEAD, ["front"], (column, row) => (row === 0 || column % 7 === 0 ? hair : null));
		cover(OVER_TRUNK, ["back"], (column, row) => (row < 4 && column % 7 ? hair : null));
	} else if (style === "cap") {
		cover(OVER_HEAD, ["top"], () => hat);
		cover(OVER_HEAD, ROUND, (_, row) => (row < 2 ? hat : null));
		// Its peak.
		cover(OVER_HEAD, ["front"], (_, row) => (row === 2 ? hat : null), 0.7);
	} else if (style === "hijab") {
		cover(OVER_HEAD, ["top", "right", "left", "back"], () => hat);
		cover(OVER_HEAD, ["front"], (column, row) => (row < 2 || row === 7 || column % 7 === 0 ? hat : null));
		cover(OVER_TRUNK, ROUND, (_, row, side) => (row < (side === "front" ? 4 : 3) ? hat : null), 0.95);
	}
	if (look.glasses) {
		const frame = ["", "", "", ".xxxxxx.", "x..xx..x", ".xx..xx."];
		cover(OVER_HEAD, ["front"], (column, row) => (frame[row]?.[column] === "x" ? [27, 27, 31] : null));
	}

	cover(TRUNK, EVERY, cloth);
	if (look.tie) {
		const tie = colorOf(look.tie);
		cover(TRUNK, ["front"], (column, row) => (row < 8 && (column === 3 || column === 4) ? tie : row === 0 && column > 1 && column < 6 ? [239, 239, 239] : null));
	}
	// The belt.
	cover(TRUNK, ROUND, (_, row) => (row === 11 ? trousers : null), isBare && !look.trousers ? 1 : 0.7);
	const cuff = look.sleeves === "long" ? 10 : 6;
	for (const arm of ARMS) cover(arm, EVERY, (column, row, side) => (side === "bottom" || (side !== "top" && row >= cuff) ? skin : cloth(column, row)));
	for (const leg of LEGS) cover(leg, EVERY, (_, row, side) => (side === "bottom" || (side !== "top" && row >= 10) ? shoes : trousers));
	return encodePng({ width: 64, height: 64, rgba });
}

const apart = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
/** Colors further apart than this are two things, as skin and an eye, and no shades of one. */
const TWO = 90;
/** The white of an eye: a brow has none. */
const isWhite = (color) => Math.min(...color) > 150 && Math.max(...color) - Math.min(...color) < 40;

/**
 * Where the face is on a skin, in squares of the front of its head, from the left and the top as one sees it:
 * `{ left, right, wide, row, rows, mouth, skin, hair }`. `left` and `right` are where the eyes begin, `wide` how many
 * squares each has. Where no eyes can be told from the skin they are where most have them.
 */
export function faceOn({ width, rgba }) {
	const at = (column, row) => Array.from(rgba.subarray(((8 + row) * width + 8 + column) * 4, ((8 + row) * width + 8 + column) * 4 + 3));
	/** The skin beside the eyes, which is shaded from row to row; none where hair hangs over the nose. */
	const between = (row) => (apart(at(3, row), at(4, row)) < TWO ? at(3, row) : null);
	/** The columns of the left eye in a row, when the right one has the same. */
	const eyeIn = (row) => {
		const skin = between(row);
		if (!skin) return [];
		const stands = (column) => apart(at(column, row), skin) >= TWO || (isWhite(at(column, row)) && !isWhite(skin));
		return [1, 2].filter((column) => stands(column) && stands(7 - column));
	};
	const rows = [4, 3, 5, 6, 2].map((row) => ({ row, eye: eyeIn(row) })).filter(({ eye }) => eye.length);
	const hasWhite = ({ row }) => [[1, 2], [5, 6]].every((side) => side.some((column) => isWhite(at(column, row))));
	const found = rows.find(hasWhite) ?? rows[0];
	const [left, wide] = found ? [found.eye[0], found.eye.length] : [1, 2];
	let row = found?.row ?? 4;
	let high = 1;
	/** Whether the eyes are two rows high: the next row has the same columns, in the same colors or with some white. */
	const goesOn = (next) => {
		const eye = eyeIn(next);
		return eye.length === wide && eye[0] === left && (hasWhite({ row: next }) || eye.every((column) => apart(at(column, next), at(column, row)) < TWO / 2));
	};
	if (found && row < 7 && goesOn(row + 1)) high = 2;
	else if (found && row > 1 && goesOn(row - 1)) {
		row -= 1;
		high = 2;
	}
	return { left, right: 8 - left - wide, wide, row, rows: high, mouth: Math.min(7.4, row + high + 1.5), skin: between(row) ?? at(3, Math.min(7, row + 1)), hair: at(3, 0) };
}

/** Whether a skin is made for arms three squares wide: nothing is painted where the fourth would be. */
export function isSlim({ width, height, rgba }) {
	if (height < 64) return false;
	for (let y = 20; y < 32; y++) for (const x of [54, 55]) if (rgba[(y * width + x) * 4 + 3]) return false;
	return true;
}
