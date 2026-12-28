// Compares the byte layouts the two sides use: the structs the toolkit writes a frame with
// (blood/pkg/ui) and the offsets the page's host reads it with (web/host/abi.js, web/draw/frame.js):
//   node blood/check/layout.mjs
//
// A struct that changes with a newer toolkit, or an offset mistyped on the page, would otherwise
// only show as a frame that is drawn wrong.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as abi from "../web/host/abi.js";
import { IMAGE } from "../web/draw/frame.js";

const blood = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(blood, file), "utf8");

const SIZES = { u8: 1, i8: 1, u16: 2, i16: 2, f16: 2, u32: 4, i32: 4, f32: 4, u64: 8, i64: 8, f64: 8 };

/** `[size, alignment]` of a field's type. */
function measure(type) {
	if (SIZES[type]) return [SIZES[type], SIZES[type]];
	const many = /^simd<(\w+), (\d+)>$/.exec(type);
	if (many) {
		const size = SIZES[many[1]] * Number(many[2]);
		return [size, Math.min(size, 16)];
	}
	const list = /^\[(\w+); (\d+)\]$/.exec(type);
	if (list) return [SIZES[list[1]] * Number(list[2]), SIZES[list[1]]];
	throw Error(`a type this check does not know: ${type}`);
}

/** The fields of a `@repr(C, nopad)` struct: `{ size, at: { field: offset } }`. */
function layout(source, name) {
	const body = new RegExp(
		`@repr\\(C, nopad\\)[^\\n]*\\npub struct ${name} \\{\\n([\\s\\S]*?)\\n\\}`,
	).exec(source)?.[1];
	if (!body) throw Error(`no struct ${name}`);
	const at = {};
	let size = 0;
	let widest = 1;
	for (const line of body.split("\n")) {
		const field = /^\s*(?:pub )?(\w+): ([^=/]+?)\s*(?:=.*)?$/.exec(line);
		if (!field || line.trim().startsWith("//")) continue;
		const [bytes, alignment] = measure(field[2]);
		if (size % alignment)
			throw Error(`${name}.${field[1]} would need padding before it`);
		at[field[1]] = size;
		size += bytes;
		widest = Math.max(widest, alignment);
	}
	if (size % widest) throw Error(`${name} would need padding at its end`);
	return { size, at };
}

const snake = (name) => name.replace(/[A-Z]/g, (big) => `_${big.toLowerCase()}`);
const gpu = read("pkg/ui/gpu/abi.blood");
const surface = read("pkg/ui/web/surface.blood");
/** The struct, where it is, the page's size of one, and the page's offsets with their names there. */
const PAIRS = [
	["QuadInst", gpu, "quad", abi.QUAD],
	["TextRun", gpu, "run", abi.RUN],
	["StrokeInst", gpu, "stroke", abi.STROKE],
	["ClipRect", gpu, "clip", abi.CLIP],
	["ImageInst", gpu, "image", IMAGE, { alpha: ["tint", 6], id: ["image", 0] }],
	["TriInst", gpu, "tri"],
	["IconRun", gpu, "icon"],
	["GlyphInst", gpu, "glyph"],
	["FrameUniforms", gpu, "uniforms"],
	["A11yNode", read("pkg/ui/a11y.blood"), "control", abi.A11Y],
	["SurfaceWire", surface, "surface", abi.SURFACE],
];

const wrong = [];
let compared = 0;
const same = (what, page, toolkit) => {
	compared++;
	if (page !== toolkit) wrong.push(`${what}: the page has ${page}, the toolkit ${toolkit}`);
};
for (const [name, source, stride, offsets = {}, renamed = {}] of PAIRS) {
	const { size, at } = layout(source, name);
	same(`size of ${name}`, abi.STRIDE[stride], size);
	for (const [field, offset] of Object.entries(offsets)) {
		const [theirs, into] = renamed[field] ?? [snake(field), 0];
		if (at[theirs] === undefined) wrong.push(`${name} has no field ${theirs}`);
		else same(`${name}.${theirs}`, offset, at[theirs] + into);
	}
}
const constant = (source, name) =>
	Number(new RegExp(`pub const ${name}: \\w+ = (\\d+)`).exec(source)?.[1]);
same("words in the header", abi.HEADER_WORDS, constant(surface, "HEADER_WORDS"));
same("version", abi.ABI_VERSION, constant(surface, "ABI_VERSION"));

if (wrong.length) {
	console.log(wrong.join("\n"));
	process.exit(1);
}
console.log(`${compared} sizes and offsets are the same on both sides`);
