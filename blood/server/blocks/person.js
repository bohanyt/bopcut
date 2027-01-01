// A blocky character as a 3D model, from its skin: a head, a body, two arms and two legs, each a box with a second, larger
// one around it. The body, arms and legs bend in their middle. Its parts have the names every character has here, so it can
// be posed and can act, and mouths, eyelids and brows wait inside its head until they come forward (model/face.blood).
// A square of the skin is a sixteenth of a unit; it is two units high, stands at 0 and looks along +z.

import { emptyGeometry, GlbWriter, linearColor } from "./glb.js";
import { readPng } from "./read-png.js";
import { faceOn, isSlim, sideOf } from "./skin.js";

const SQUARE = 1 / 16;
/** What bends is cut into so many rows, so it goes round the bend. */
const ROWS = 24;
/** So deep inside the head the face waits, in squares in front of its middle. */
const WAITS = 3;

/** The boxes by their part: the lowest corner, the size, where the skin has it and its outer one, and the joint. */
function partsOf({ slim, isOld }) {
	const arm = slim ? 3 : 4;
	return [
		{ name: "Body", at: [0, 12, 0], from: [-4, 12, -2], size: [8, 12, 4], uv: [16, 16], outer: [16, 32], bend: { name: "Chest", y: 18, over: 3.2, up: true } },
		{ name: "Head", on: "Chest", at: [0, 24, 0], from: [-4, 24, -4], size: [8, 8, 8], uv: [0, 0], outer: [32, 0], grows: 0.5 },
		// The right arm is the character's own: at the left for whoever looks at it.
		{ name: "ArmR", on: "Chest", at: [-4 - arm / 2, 22, 0], from: [-4 - arm, 12, -2], size: [arm, 12, 4], uv: [40, 16], outer: [40, 32], bend: { name: "ForearmR", y: 18, over: 1.6 }, end: "HandR" },
		{ name: "ArmL", on: "Chest", at: [4 + arm / 2, 22, 0], from: [4, 12, -2], size: [arm, 12, 4], uv: isOld ? [40, 16] : [32, 48], outer: [48, 48], bend: { name: "ForearmL", y: 18, over: 1.6 }, end: "HandL" },
		{ name: "LegR", at: [-2, 12, 0], from: [-4, 0, -2], size: [4, 12, 4], uv: [0, 16], outer: [0, 32], bend: { name: "ShinR", y: 6, over: 1.6 } },
		{ name: "LegL", at: [2, 12, 0], from: [0, 0, -2], size: [4, 12, 4], uv: isOld ? [0, 16] : [16, 48], outer: [0, 48], bend: { name: "ShinL", y: 6, over: 1.6 } },
	];
}

/** The faces of a box with its part of the skin on them, seen from `about`, in `rows` from the top. */
function wrap({ from, size }, uv, grows, about, high, rows) {
	const out = emptyGeometry();
	const low = from.map((value, i) => (value - grows - about[i]) * SQUARE);
	const top = from.map((value, i) => (value + size[i] + grows - about[i]) * SQUARE);
	const on = { x: uv[0], y: uv[1], wide: size[0], high: size[1], deep: size[2] };
	/** Four corners from the lower left on, as one sees the face, and the piece of the skin that goes there. */
	const face = (corners, [x, y, wide, tall], normal) => {
		const first = out.pos.length / 3;
		const skin = [[x, y + tall], [x + wide, y + tall], [x + wide, y], [x, y]];
		for (const [i, corner] of corners.entries()) {
			out.pos.push(...corner);
			out.normal.push(...normal);
			out.uv.push(skin[i][0] / 64, skin[i][1] / high);
		}
		out.idx.push(first, first + 1, first + 2, first, first + 2, first + 3);
	};
	const [x0, y0, z0] = low;
	const [x1, y1, z1] = top;
	for (const [side, [ax, az], [bx, bz], normal] of [
		["front", [x0, z1], [x1, z1], [0, 0, 1]],
		["back", [x1, z0], [x0, z0], [0, 0, -1]],
		["right", [x0, z0], [x0, z1], [-1, 0, 0]],
		["left", [x1, z1], [x1, z0], [1, 0, 0]],
	]) {
		const [x, y, wide, tall] = sideOf(on, side);
		for (let row = 0; row < rows; row++) {
			const [above, below] = [row, row + 1].map((n) => y1 + ((y0 - y1) * n) / rows);
			face([[ax, below, az], [bx, below, bz], [bx, above, bz], [ax, above, az]], [x, y + (tall * row) / rows, wide, tall / rows], normal);
		}
	}
	face([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], sideOf(on, "top"), [0, 1, 0]);
	face([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], sideOf(on, "bottom"), [0, -1, 0]);
	return out;
}

const join = (into, { pos, normal, uv, idx }) => {
	const first = into.pos.length / 3;
	for (const value of pos) into.pos.push(value);
	for (const value of normal) into.normal.push(value);
	for (const value of uv) into.uv.push(value);
	for (const value of idx) into.idx.push(first + value);
};

/** The shapes of the face, each as `[x, y, wide, high]` in squares from the upper left of the face, and its color. */
function facesOf({ left, right, wide, row, rows, mouth, skin, hair }) {
	const darker = (color, share) => color.map((value) => value * share);
	const inside = [73, 20, 25];
	const lips = [91, 33, 35];
	const brow = (x) => ({ middle: [x + wide / 2, row - 0.35], shapes: [[x - 0.15, row - 0.7, wide + 0.3, 0.7]], color: darker(hair, 0.6) });
	const lip = (middle, sides) => ({ middle: [4, mouth], color: lips, shapes: [middle, ...[middle[0] - 0.5, middle[0] + middle[2] - 0.1].map((x) => [x, sides, 0.6, 0.6])] });
	return {
		Mouth: { middle: [4, mouth], shapes: [[3, mouth - 0.6, 2, 1.2]], color: inside },
		Mouth_Happy: lip([2.7, mouth - 0.1, 2.6, 0.6], mouth - 0.6),
		Mouth_Sad: lip([2.8, mouth - 0.5, 2.4, 0.6], mouth),
		Mouth_O: { middle: [4, mouth], shapes: [[3.3, mouth - 0.8, 1.4, 1.5]], color: inside },
		Eyelids: { middle: [4, row + rows / 2], shapes: [left, right].map((x) => [x, row, wide, rows]), color: darker(skin, 0.86) },
		BrowR: brow(left),
		BrowL: brow(right),
	};
}

/** The character of a skin: a PNG of 64 x 64 squares, or 64 x 32 as they were once. Throws with what is wrong. */
export function personOf(skin, { slim } = {}) {
	const picture = readPng(skin);
	if (!picture || picture.width !== 64 || (picture.height !== 64 && picture.height !== 32))
		throw Error(`A skin is a PNG of 64 x 64 pixels${picture ? `, and this one has ${picture.width} x ${picture.height}` : ", and this file can't be read as one"}. Without a skin, send "look" to have one drawn.`);
	const isOld = picture.height === 32;
	const parts = partsOf({ slim: slim ?? isSlim(picture), isOld });
	const file = new GlbWriter();
	const meshes = [];
	const skins = [];
	const nodes = [{ name: "Character", children: [] }];
	const where = new Map([["Character", { index: 0, at: [0, 0, 0] }]]);
	const hang = (node, on) => {
		const index = nodes.push(node) - 1;
		(nodes[where.get(on).index].children ??= []).push(index);
		return index;
	};
	const joint = (name, at, on, mesh) => {
		const from = where.get(on).at;
		where.set(name, { at, index: hang({ name, ...(mesh !== undefined && { mesh }), translation: at.map((value, i) => (value - from[i]) * SQUARE) }, on) });
	};
	const bending = [];

	for (const { name, on = "Character", at, uv, outer, grows = 0.25, bend, end, ...box } of parts) {
		const primitives = [];
		for (const [material, [corner, more]] of [[uv, 0], [outer, grows]].entries()) {
			// The old kind has a second layer on the head alone.
			if (material && isOld && name !== "Head") continue;
			const geometry = emptyGeometry();
			join(geometry, wrap(box, corner, more, bend ? [0, 0, 0] : at, picture.height, bend ? ROWS : 1));
			const made = file.primitive(geometry, material);
			if (bend) {
				// How much of each point goes with the second joint: none above the bend, all below it, and smoothly between.
				const shares = geometry.pos.filter((_, i) => i % 3 === 1).map((y) => {
					const t = Math.min(1, Math.max(0, (bend.y + bend.over - y / SQUARE) / (2 * bend.over)));
					const below = Math.round(255 * t * t * (3 - 2 * t));
					return bend.up ? 255 - below : below;
				});
				made.attributes.JOINTS_0 = file.accessor({ bufferView: file.view(new Uint8Array(shares.flatMap(() => [0, 1, 0, 0])), 34962), componentType: 5121, count: shares.length, type: "VEC4" });
				made.attributes.WEIGHTS_0 = file.bytes(shares.flatMap((share) => [255 - share, share, 0, 0]));
			}
			primitives.push(made);
		}
		const mesh = meshes.push({ ...(!bend && { name }), primitives }) - 1;
		joint(name, at, on, bend ? undefined : mesh);
		if (!bend) continue;
		joint(bend.name, [at[0], bend.y, at[2]], name);
		if (end) joint(end, [at[0], 13, at[2]], bend.name);
		const back = [name, bend.name].flatMap((each) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...where.get(each).at.map((value) => -value * SQUARE), 1]);
		const inverse = file.accessor({ bufferView: file.view(new Uint8Array(new Float32Array(back).buffer)), componentType: 5126, count: 2, type: "MAT4" });
		bending.push({ mesh, skin: skins.push({ inverseBindMatrices: inverse, joints: [name, bend.name].map((each) => where.get(each).index), skeleton: where.get(name).index }) - 1 });
	}
	for (const node of bending) hang(node, "Character");

	const surface = (name, more) => ({ name, pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1, ...more } });
	const ofSkin = { baseColorTexture: { index: 0 } };
	const materials = [
		{ ...surface("Skin", ofSkin), alphaMode: "MASK", alphaCutoff: 0.5 },
		{ ...surface("Over it", ofSkin), alphaMode: "MASK", alphaCutoff: 0.5, doubleSided: true },
	];
	for (const [name, { middle, shapes, color }] of Object.entries(facesOf(faceOn(picture)))) {
		const geometry = emptyGeometry();
		for (const [x, y, wide, high] of shapes) {
			const first = geometry.pos.length / 3;
			for (const [cx, cy] of [[x, y + high], [x + wide, y + high], [x + wide, y], [x, y]]) {
				geometry.pos.push((cx - middle[0]) * SQUARE, (middle[1] - cy) * SQUARE, 0);
				geometry.normal.push(0, 0, 1);
				geometry.uv.push(0, 0);
			}
			geometry.idx.push(first, first + 1, first + 2, first, first + 2, first + 3);
		}
		const material = materials.push(surface(name, { baseColorFactor: [...linearColor(color), 1] })) - 1;
		joint(name, [middle[0] - 4, 32 - middle[1], WAITS + 0.1], "Head", meshes.push({ name, primitives: [file.primitive(geometry, material)] }) - 1);
	}

	return file.finish({
		asset: { version: "2.0", generator: "bopcut blocky character" },
		scene: 0,
		scenes: [{ nodes: [0] }],
		nodes,
		meshes,
		skins,
		materials,
		// The nearest square counts, so they stay sharp.
		samplers: [{ magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 }],
		textures: [{ source: 0, sampler: 0 }],
		images: [{ bufferView: file.view(skin), mimeType: "image/png" }],
	});
}
