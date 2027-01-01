// A face of stickers for a 3D character: eyes, pupils, brows, mouths and more, each a picture that lies on the head as it
// curves. One of each is on the face. The others wait inside the head until a keyframe brings them forward, as the mouths
// of a blocky character do, so a face changes by the name of a sticker (model/face.blood) and nobody draws one again.

import { glbJsonRange, partName } from "../../web/space/act/glb.js";
import { at, inverse, readOwnCharacter, reader, skinned, times, worldsOf } from "../../web/space/act/figure.js";
import { emptyGeometry, glbOf, GlbWriter } from "./glb.js";
import { encodePng } from "./png.js";
import { readPng } from "./read-png.js";
import { faceOn } from "./skin.js";

/** What a sticker can be. `lift`: how far it lies off the skin, in distances between the eyes; a pupil lies before the white. `place`: to the side and up from the middle between the eyes. */
export const SLOTS = {
	eye: { lift: 0.008, place: [0.5, 0] },
	pupil: { lift: 0.022, place: [0.5, 0] },
	brow: { lift: 0.012, place: [0.5, 0.42] },
	mouth: { lift: 0.008, place: [0, -0.62] },
	extra: { lift: 0.016, place: [0, 0] },
};
const SIDED = ["eye", "pupil", "brow"];
const SIDES = ["R", "L"];
/** What is on the face when nothing is asked for: the first of these that there is. */
const RESTS = { eye: ["open"], pupil: ["open", "normal"], brow: ["neutral", "normal"], mouth: ["smile", "flat", "neutral"] };
/** The mouth that opens on words. */
const TALKS = ["talk", "open", "o"];
/** So deep inside the head the others wait, as `OUT` in model/face.blood brings them out. */
const WAITS = 1 / 16;
/** On a head without eyes: how far they are apart beside its width, and how high they are beside its height. */
const APART = 0.42;
const HIGH = 0.46;
/** Parts of a face that is there already, by what files call them. */
const OLD = /^(eye(?!wear|glass)|pupil|iris|lid|brow(?!n)|belalak|mata|alis|kelopak|bulu_?mata|lash|mouth|mulut|bibir|lips?(?!stick)|smile|senyum)/i;
/** A sticker is so many fields wide and high, so that it goes round the head. */
const ACROSS = 16;
const UP = 12;
/** A brow turns by so many degrees and goes up and down: it lies so far off that no end of it goes under. */
const TURNS = [-20, -10, 0, 10, 20];
const RAISES = [-0.05, 0, 0.12];

const isRest = (slot, look) => !!RESTS[slot]?.includes(look.toLowerCase());
/** The name of the part. What is at rest has the one that characters of any kind have for it. */
function partOf({ slot, look, side }) {
	if (slot === "mouth") return `Mouth_${look[0].toUpperCase()}${look.slice(1)}`;
	if (slot === "extra") return `Extra_${look}`;
	return `${{ eye: "Eye", pupil: "Pupil", brow: "Eyebrow" }[slot]}${side}${isRest(slot, look) ? "" : `_${look}`}`;
}

/** One sticker for each look of each slot and side. Those of the style come first, then those without one; without a style any. */
function chosen(stickers, style) {
	const best = new Map();
	const key = ({ slot, look }, side) => `${slot} ${side} ${look.toLowerCase()}`;
	const put = (sticker, side, isMirrored) => {
		if (!best.has(key(sticker, side))) best.set(key(sticker, side), { ...sticker, ...(side && { side }), isMirrored });
	};
	const fits = [...stickers.filter((one) => one.style === style), ...stickers.filter((one) => one.style !== style && (style === undefined || one.style === undefined))];
	for (const sticker of fits) {
		if (!SIDED.includes(sticker.slot)) put(sticker, "", false);
		else for (const side of sticker.side ? [sticker.side] : SIDES) put(sticker, side, side === "L" && !sticker.side);
	}
	// One that is drawn for one side only is mirrored on the other.
	for (const sticker of [...best.values()]) if (sticker.side) put(sticker, sticker.side === "R" ? "L" : "R", true);
	return [...best.values()];
}

/** The head seen from the front: how far forward its surface is at a place. */
class Front {
	#cells = new Map();

	constructor(triangles, wide) {
		this.t = triangles;
		this.cell = wide / 40;
		for (let i = 0; i < triangles.length; i += 9) {
			const [[x0, x1], [y0, y1]] = [0, 1].map((axis) => {
				const all = [0, 3, 6].map((corner) => triangles[i + corner + axis]);
				return [Math.floor(Math.min(...all) / this.cell), Math.floor(Math.max(...all) / this.cell)];
			});
			for (let x = x0; x <= x1; x++)
				for (let y = y0; y <= y1; y++) {
					const key = x * 4096 + y;
					if (!this.#cells.has(key)) this.#cells.set(key, []);
					this.#cells.get(key).push(i);
				}
		}
	}

	/** Every surface at a place, by how far forward it is. */
	all(x, y) {
		const { t, cell } = this;
		return (this.#cells.get(Math.floor(x / cell) * 4096 + Math.floor(y / cell)) ?? []).flatMap((i) => {
			const [bx, by, cx, cy] = [t[i + 3] - t[i], t[i + 4] - t[i + 1], t[i + 6] - t[i], t[i + 7] - t[i + 1]];
			const [px, py, area] = [x - t[i], y - t[i + 1], bx * cy - cx * by];
			if (Math.abs(area) < 1e-14) return [];
			const u = (px * cy - cx * py) / area;
			const v = (bx * py - px * by) / area;
			return u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6 ? [t[i + 2] + u * (t[i + 5] - t[i + 2]) + v * (t[i + 8] - t[i + 2])] : [];
		});
	}

	/** The surface nearest to `near`. */
	at(x, y, near) {
		return this.all(x, y).reduce((best, z) => (best === undefined || Math.abs(z - near) < Math.abs(best - near) ? z : best), undefined);
	}

	/** The skin that a part of the old face was on. That part may have waited inside the head, so one before it counts more than one behind. Without a part: the one furthest forward. */
	skin(x, y, near) {
		const far = (z) => (near === undefined ? -z : z < near ? 4 * (near - z) : z - near);
		return this.all(x, y).reduce((best, z) => (best === undefined || far(z) < far(best) ? z : best), undefined);
	}
}

/** The triangles that belong to some nodes, with bones or without, as they stand where it acts. */
function trianglesOf(glb, end, json, worlds, placed, nodes) {
	const out = [];
	for (const [index, world] of worlds) {
		const { mesh, skin } = json.nodes[index];
		const bones = json.skins?.[skin];
		if (mesh === undefined || (!bones && !nodes.has(index)) || (bones && !bones.joints.some((joint) => nodes.has(joint)))) continue;
		const stands = bones ? skinned(glb, end, json, bones, worlds) : world;
		const goes = stands && times(placed, stands);
		for (const { attributes = {}, indices, mode = 4 } of json.meshes?.[mesh]?.primitives ?? []) {
			const read = (one) => reader(glb, end, json, one);
			const places = read(attributes.POSITION);
			const order = indices === undefined ? undefined : read(indices);
			const [joints, weights] = bones ? [read(attributes.JOINTS_0), read(attributes.WEIGHTS_0)] : [];
			if (mode !== 4 || !places || !goes || order === null || (bones && (!joints || !weights))) continue;
			const isOwn = (item) => !bones || [0, 1, 2, 3].some((i) => weights.at(item, i) > 0 && nodes.has(bones.joints[joints.at(item, i)]));
			const count = order?.count ?? places.count;
			for (let i = 0; i + 2 < count; i += 3) {
				const items = [i, i + 1, i + 2].map((corner) => (order ? order.at(corner, 0) : corner));
				if (items.every(isOwn)) for (const item of items) out.push(...at(goes, [0, 1, 2].map((axis) => places.at(item, axis))));
			}
		}
	}
	return out;
}

/** The box around some points: its middle and its size. */
function boxOf(points) {
	if (!points.length) return null;
	const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
	points.forEach((value, i) => {
		low[i % 3] = Math.min(low[i % 3], value);
		high[i % 3] = Math.max(high[i % 3], value);
	});
	return { low, middle: low.map((value, i) => (value + high[i]) / 2), size: low.map((value, i) => high[i] - value), high };
}

/**
 * The character `glb` with a face of `stickers`, as new bytes: `{ glb, looks, hid }`, `looks` the names there are by slot and
 * `hid` what went. Each sticker is `{ slot, look, png, size, side, style, shift, pupil }`, lengths in distances between the
 * middles of the two eyes: `size` of the whole picture, `shift` from its place away from the nose and up, and `pupil` what
 * becomes of the pupil under an eye: `false` hides it, `[out, up, size]` moves it. Without `side` it is for both, mirrored on the left.
 * `places`: another place for a slot on a head without a face. `hide`: more parts of the head that go. `called`: the model's
 * own name for its head. Throws with what is wrong.
 */
export function withStickers(glb, { stickers, places = {} }, { style, hide = [], head: called } = {}) {
	const { to: end, from } = glbJsonRange(glb);
	const json = JSON.parse(new TextDecoder().decode(glb.subarray(from, end)));
	const { nodes = [] } = json;
	const names = [...new Set(nodes.flatMap(({ name }) => (name ? [partName(name)] : [])))];
	if (!names.includes(partName(called ?? "Head")))
		throw Error(`No part of this model is called ${called ?? "Head"}. Send "head" with the name of the part that is its head. It has: ${names.slice(0, 40).join(", ") || "no names"}.`);
	const { stands, file, came } = readOwnCharacter(glb, called ? { Head: called } : {});
	const head = stands.get("Head").index;
	const worlds = worldsOf(json);
	const { placed } = file;
	const under = (index) => [index, ...(nodes[index].children ?? []).flatMap(under)];

	// What goes: its own face, and what is named. A bone stays, as the skin hangs on it.
	const whole = under(head).slice(1);
	const named = whole.flatMap((index) => nodes[index].name ?? []);
	const unknown = hide.filter((name) => !named.includes(name));
	if (unknown.length) throw Error(`"hide": the head has no part "${unknown[0]}". It has: ${named.slice(0, 40).join(", ") || "none"}.`);
	const bones = new Set((json.skins ?? []).flatMap(({ joints }) => joints));
	const gone = whole.filter((index) => !bones.has(index) && (OLD.test(nodes[index].name ?? "") || hide.includes(nodes[index].name)));
	const hid = [...new Set(gone.flatMap((index) => nodes[index].name ?? []))];
	/** Where a part of its own face is; of several the one that is furthest forward. */
	const was = (pattern) =>
		gone
			.filter((index) => pattern.test(nodes[index].name ?? ""))
			.flatMap((index) => boxOf(trianglesOf(glb, end, json, worlds, placed, new Set(under(index))))?.middle ?? [])
			.reduce((all, value, i) => (i % 3 ? all.at(-1).push(value) : all.push([value]), all), [])
			.sort((a, b) => b[2] - a[2])[0];
	const old = {
		eyeR: was(/^(eye|mata)_?(r|kanan)/i),
		eyeL: was(/^(eye|mata)_?(l(?!id|ash)|kiri)/i),
		browR: was(/^(eye_?brow|brow|alis)_?(r|kanan)/i),
		browL: was(/^(eye_?brow|brow|alis)_?(l|kiri)/i),
		mouth: was(/^(mouth|mulut|smile|senyum)/i),
	};
	const isGone = new Set(gone);
	for (const node of nodes)
		if (node.children) {
			node.children = node.children.filter((child) => !isGone.has(child));
			if (!node.children.length) delete node.children;
		}

	const skin = trianglesOf(glb, end, json, worldsOf(json), placed, new Set(under(head)));
	const box = boxOf(skin);
	if (!box) throw Error("The head of this character can't be read: its surface is stored in a way that is not known here.");
	const front = new Front(skin, box.size[0]);
	const hasEyes = old.eyeR && old.eyeL && Math.abs(old.eyeR[0] - old.eyeL[0]) > 0.05 * box.size[0];
	const unit = hasEyes ? Math.abs(old.eyeL[0] - old.eyeR[0]) : APART * box.size[0];
	const middle = hasEyes ? [0, 1].map((axis) => (old.eyeR[axis] + old.eyeL[axis]) / 2) : [box.middle[0], box.low[1] + HIGH * box.size[1]];
	/** Where the middle of a slot is, seen from the front. The character's right is at -x. */
	const spotOf = (slot, side) => {
		const known = hasEyes && old[{ eye: `eye${side}`, pupil: `eye${side}`, brow: `brow${side}`, mouth: "mouth" }[slot]];
		if (known) return { x: known[0], y: known[1], near: known[2] };
		const [out, up] = places[slot] ?? SLOTS[slot].place;
		return { x: middle[0] + (side === "R" ? -out : out) * unit, y: middle[1] + up * unit };
	};

	// The stickers hang on the head. Where the file has it turned or in another size, a holder between makes that good: a
	// key that brings one forward is then as long for this character as for any other.
	const neck = stands.get("Head").place;
	const size = came.size > 0.25 && came.size < 4 ? came.size : 1;
	const holds = times(inverse(times(placed, worlds.get(head))), [size, 0, 0, 0, 0, size, 0, 0, 0, 0, size, 0, ...neck, 1]);
	const isStraight = holds.every((value, i) => Math.abs(value - (i % 5 ? 0 : 1)) < 1e-4);

	const writer = new GlbWriter();
	const [accessor, view] = [json.accessors?.length ?? 0, json.bufferViews?.length ?? 0];
	const list = (name) => (json[name] ??= []);
	for (const index of eyesOnSkin(json, under(head))) {
		const image = json.images[index];
		const { byteOffset = 0, byteLength } = json.bufferViews[image.bufferView];
		const plain = withoutEyes(glb.subarray(end + 8 + byteOffset, end + 8 + byteOffset + byteLength));
		if (plain) image.bufferView = writer.view(plain) + view;
	}
	const sampler = list("samplers").push({ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }) - 1;
	const materials = new Map();
	const materialOf = (png) => {
		if (materials.has(png)) return materials.get(png);
		const source = list("images").push({ bufferView: writer.view(png) + view, mimeType: "image/png" }) - 1;
		const index = list("textures").push({ sampler, source }) - 1;
		const made = { name: "Face sticker", doubleSided: true, alphaMode: "MASK", alphaCutoff: 0.46, pbrMetallicRoughness: { baseColorTexture: { index }, metallicFactor: 0, roughnessFactor: 1 }, extensions: { KHR_materials_unlit: {} } };
		materials.set(png, list("materials").push(made) - 1);
		return materials.get(png);
	};

	const added = [];
	const looks = Object.fromEntries(Object.keys(SLOTS).map((slot) => [slot, []]));
	const fits = chosen(stickers, style);
	const pick = (slot, names, side) => names.flatMap((name) => fits.find((one) => one.slot === slot && (one.side ?? "") === (side ?? "") && one.look.toLowerCase() === name) ?? [])[0];
	const lay = (sticker, name, isWaiting) => {
		const { slot, side, look, size: [wide, high], shift = [0, 0], isMirrored, png } = sticker;
		// Under an eye that says nothing of it, the pupil is where it always is. Each look has one of its own, so the eye
		// at rest can go with its pupil.
		const plain = slot === "eye" && name !== `Eye${side}` && pick("pupil", RESTS.pupil, side);
		const pupil = plain ? (sticker.pupil ?? [0, 0, 1]) : slot === "eye" && name !== `Eye${side}` ? false : undefined;
		const spot = spotOf(slot, side);
		const x = spot.x + (side === "R" ? -shift[0] : shift[0]) * unit;
		const y = spot.y + shift[1] * unit;
		const start = front.skin(x, y, spot.near) ?? spot.near ?? box.high[2];
		const depth = depthsOf({ front, x, y, start, unit, wide: wide * unit, high: high * unit, moves: slot === "brow" });
		const shape = emptyGeometry();
		for (let j = 0; j <= UP; j++)
			for (let i = 0; i <= ACROSS; i++) {
				shape.pos.push(...[(i / ACROSS - 0.5) * wide * unit, (j / UP - 0.5) * high * unit, depth[j][i] - start + SLOTS[slot].lift * unit].map((value) => value / size));
				shape.normal.push(0, 0, 1);
				shape.uv.push(isMirrored ? 1 - i / ACROSS : i / ACROSS, 1 - j / UP);
				const [a, above] = [j * (ACROSS + 1) + i, (j + 1) * (ACROSS + 1) + i];
				if (i < ACROSS && j < UP) shape.idx.push(a, a + 1, above, a + 1, above + 1, above);
			}
		const made = writer.primitive(shape, materialOf(png));
		const attributes = Object.fromEntries(Object.entries(made.attributes).map(([key, value]) => [key, value + accessor]));
		const mesh = list("meshes").push({ name, primitives: [{ ...made, attributes, indices: made.indices + accessor }] }) - 1;
		const translation = [x, y, start].map((value, i) => (value - neck[i]) / size - (i === 2 && isWaiting ? WAITS : 0));
		added.push({ name, mesh, translation, ...(pupil !== undefined && { extras: { pupil: pupil ? "own" : "none" } }) });
		if (!looks[slot].includes(look)) looks[slot].push(look);
		// A pupil that goes with this eye only, where it belongs.
		if (pupil) lay({ ...plain, size: plain.size.map((value) => value * pupil[2]), shift: [pupil[0], pupil[1]] }, `Pupil${side}_${look}`, true);
	};

	const shown = new Set();
	const rest = (sticker, name) => {
		if (!sticker) return;
		shown.add(sticker);
		lay(sticker, name, false);
	};
	for (const slot of SIDED) for (const side of SIDES) rest(pick(slot, RESTS[slot], side), partOf({ slot, look: RESTS[slot][0], side }));
	const smile = pick("mouth", RESTS.mouth) ?? fits.find(({ slot }) => slot === "mouth");
	rest(smile, smile && partOf(smile));
	const talks = pick("mouth", TALKS) ?? smile;
	if (talks) lay(talks, "Mouth", true);
	for (const sticker of fits) if (!shown.has(sticker)) lay(sticker, partOf(sticker), true);
	if (!looks.eye.length && !looks.mouth.length) throw Error("There are neither eyes nor mouths among these stickers.");

	// What is not on the head any more keeps no name, and what else had one of these names loses it.
	for (const index of new Set(gone.flatMap(under))) delete nodes[index].name;
	const taken = new Set(added.map(({ name }) => name));
	for (const node of nodes) if (taken.has(node.name)) node.name += "_of_file";
	const first = nodes.push(...added) - added.length;
	const mine = added.map((_, i) => first + i);
	(nodes[head].children ??= []).push(...(isStraight ? mine : [nodes.push({ name: "Face", matrix: holds, children: mine }) - 1]));
	json.extensionsUsed = [...new Set([...(json.extensionsUsed ?? []), "KHR_materials_unlit"])];

	// Everything new goes after what the file has.
	const { data, views } = writer.data();
	const own = glb.subarray(Math.min(glb.length, end + 8));
	const begins = Math.ceil(own.length / 4) * 4;
	const bytes = new Uint8Array(begins + data.length);
	bytes.set(own);
	bytes.set(data, begins);
	json.accessors = [...(json.accessors ?? []), ...writer.accessors.map((each) => ({ ...each, bufferView: each.bufferView + view }))];
	json.bufferViews = [...(json.bufferViews ?? []), ...views.map((each) => ({ ...each, byteOffset: each.byteOffset + begins }))];
	json.buffers = [{ ...json.buffers?.[0], byteLength: bytes.length }];
	return { glb: glbOf(json, bytes), looks, hid };
}

/** The pictures of a head that may be the skin of a blocky character, which has its eyes painted on. */
function eyesOnSkin({ nodes, meshes, materials, textures, images }, head) {
	const all = head.flatMap((index) => meshes?.[nodes[index].mesh]?.primitives ?? []).map(({ material }) => textures?.[materials?.[material]?.pbrMetallicRoughness?.baseColorTexture?.index]?.source);
	return [...new Set(all)].filter((source) => images?.[source]?.mimeType === "image/png" && images[source].bufferView !== undefined);
}

/** A skin with the color of the face where its eyes were; null for another picture. */
function withoutEyes(png) {
	if (png.length > 65536) return null;
	const picture = readPng(png);
	if (picture?.width !== 64 || ![32, 64].includes(picture.height)) return null;
	const { left, right, wide, row, rows } = faceOn(picture);
	const at = (column, line) => ((8 + line) * 64 + 8 + column) * 4;
	const rgba = Uint8Array.from(picture.rgba);
	// Each row keeps its own shade, from between the eyes.
	for (let line = row; line < row + rows; line++) for (const from of [left, right]) for (let i = 0; i < wide; i++) rgba.copyWithin(at(from + i, line), at(3, line), at(3, line) + 4);
	return encodePng({ width: 64, height: picture.height, rgba });
}

/**
 * How far forward each corner of a sticker lies: from its middle outwards, each at the surface beside one that is known, so
 * a lock of hair before the face is not climbed. One that `moves` lies over all it can come to.
 */
function depthsOf({ front, x, y, start, unit, wide, high, moves }) {
	const depth = Array.from({ length: UP + 1 }, () => Array(ACROSS + 1).fill(start));
	const inward = (value, middle) => value + Math.sign(middle - value);
	const corners = depth.flatMap((row, j) => row.map((_, i) => ({ i, j, far: Math.max(Math.abs(i - ACROSS / 2), Math.abs(j - UP / 2)) }))).sort((a, b) => a.far - b.far);
	for (const { i, j } of corners) {
		const [dx, dy] = [(i / ACROSS - 0.5) * wide, (j / UP - 0.5) * high];
		const near = depth[inward(j, UP / 2)][inward(i, ACROSS / 2)];
		const ways = moves
			? TURNS.flatMap((turn) => {
					const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
					return RAISES.map((raise) => [dx * cos - dy * sin, dx * sin + dy * cos + raise * unit]);
				})
			: [[dx, dy]];
		const found = ways.map(([a, b]) => front.at(x + a, y + b, near)).filter((z) => z !== undefined && Math.abs(z - near) <= 0.5 * unit);
		depth[j][i] = found.length ? Math.max(...found) : near;
	}
	return depth;
}
