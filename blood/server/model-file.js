// What a 3D model file has in it, read from its first part without a 3D library: a .glb begins with
// 12 bytes ("glTF", the version, the length) and a piece of JSON that names every part, animation and
// measure. Its pictures and points are not read, but for one matrix of a character's skeleton.
//
//   modelOf(path)   { parts: ["Head"], animations: [{ name: "Walk", seconds: 1.2 }], height: 1.9 }
//
// The names are the ones the engine gives the parts: a space is "_", the signs a setting's name can't
// have are dropped, and a name that is there already gets "_1", "_2", in the order the parts are met
// from the top. `height` is from the lowest to the highest point as the file stands, in its units.

import { closeSync, fstatSync, openSync, readSync } from "node:fs";

/** The JSON of a model with thousands of parts has a few megabytes. */
const LARGEST = 64 * 1024 * 1024;
const JSON_PIECE = 0x4e4f534a;
/** The files read last, by path: a message about a model asks each time. */
const known = new Map();
const MOST_KNOWN = 32;

const ONE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Two matrices one after the other, column by column as the file has them. */
function times(a, b) {
	const out = Array(16).fill(0);
	for (let column = 0; column < 4; column += 1)
		for (let row = 0; row < 4; row += 1) for (let i = 0; i < 4; i += 1) out[column * 4 + row] += a[i * 4 + row] * b[column * 4 + i];
	return out;
}

/** Where a part stands in the one above it. */
function placeOf({ matrix, translation: [x, y, z] = [0, 0, 0], rotation: [i, j, k, w] = [0, 0, 0, 1], scale: [a, b, c] = [1, 1, 1] }) {
	if (matrix?.length === 16) return matrix;
	return [
		(1 - 2 * (j * j + k * k)) * a, 2 * (i * j + k * w) * a, 2 * (i * k - j * w) * a, 0,
		2 * (i * j - k * w) * b, (1 - 2 * (i * i + k * k)) * b, 2 * (j * k + i * w) * b, 0,
		2 * (i * k + j * w) * c, 2 * (j * k - i * w) * c, (1 - 2 * (i * i + j * j)) * c, 0,
		x, y, z, 1,
	];
}

const list = (value) => (Array.isArray(value) ? value : []);

/** The facts of a file's JSON. `matrixOf(accessor)` answers the first matrix of an accessor, or null. */
export function modelFacts(json, matrixOf = () => null) {
	const nodes = list(json?.nodes);
	const places = nodes.map(() => null);
	const parts = [];
	const taken = new Map();
	const nameOf = (written) => {
		const plain = String(written).replace(/\s/g, "_").replace(/[[\].:/]/g, "");
		const again = taken.get(plain);
		taken.set(plain, (again ?? -1) + 1);
		return again === undefined ? plain : `${plain}_${again + 1}`;
	};
	const scene = list(json?.scenes)[json?.scene ?? 0];
	// Without calling itself: a long chain of parts, or one that goes in a circle, ends too.
	const open = list(scene?.nodes).toReversed().map((index) => [index, ONE]);
	while (open.length) {
		const [index, above] = open.pop();
		const node = nodes[index];
		if (!node || places[index]) continue;
		places[index] = times(above, placeOf(node));
		if (node.name) parts.push(nameOf(node.name));
		for (const child of list(node.children).toReversed()) open.push([child, places[index]]);
	}
	let [low, high] = [Infinity, -Infinity];
	nodes.forEach((node, index) => {
		if (!places[index] || node.mesh === undefined) return;
		let place = places[index];
		const skin = node.skin === undefined ? null : json.skins?.[node.skin];
		if (skin) {
			// The points of a character go where its bones are, not where its part is.
			const bone = places[skin.joints?.[0]];
			const back = skin.inverseBindMatrices === undefined ? ONE : matrixOf(json.accessors?.[skin.inverseBindMatrices]);
			if (bone && back) place = times(bone, back);
		}
		for (const { attributes } of list(json.meshes?.[node.mesh]?.primitives)) {
			const { min, max } = json.accessors?.[attributes?.POSITION] ?? {};
			if (min?.length !== 3 || max?.length !== 3) continue;
			for (let corner = 0; corner < 8; corner += 1) {
				const [x, y, z] = [0, 1, 2].map((axis) => (corner & (1 << axis) ? max : min)[axis]);
				const at = place[1] * x + place[5] * y + place[9] * z + place[13];
				low = Math.min(low, at);
				high = Math.max(high, at);
			}
		}
	});
	const animations = list(json?.animations).map(({ name, samplers }, index) => {
		const seconds = Math.max(0, ...list(samplers).map((one) => Number(json.accessors?.[one.input]?.max?.[0]) || 0));
		return { name: name || `animation_${index}`, seconds: Math.round(seconds * 1000) / 1000 };
	});
	const height = Math.round((high - low) * 10000) / 10000;
	return { parts, animations, ...(height > 0 && Number.isFinite(height) && { height }) };
}

/** The facts of the model file at `path`, or null when it is none. */
export function modelOf(path) {
	let file = null;
	try {
		file = openSync(path, "r");
		const { size, mtimeMs } = fstatSync(file);
		const mark = `${size} ${mtimeMs}`;
		const before = known.get(path);
		if (before?.mark === mark) return before.facts;
		const bytes = (at, length) => {
			const out = Buffer.alloc(length);
			return readSync(file, out, 0, length, at) === length ? out : null;
		};
		const head = size >= 20 ? bytes(0, 20) : null;
		if (head?.toString("latin1", 0, 4) !== "glTF" || head.readUInt32LE(16) !== JSON_PIECE) return null;
		const length = head.readUInt32LE(12);
		const text = length <= Math.min(LARGEST, size - 20) ? bytes(20, length) : null;
		if (!text) return null;
		const json = JSON.parse(text.toString("utf8"));
		const matrixOf = (accessor) => {
			const view = json.bufferViews?.[accessor?.bufferView];
			// Only the file's own bytes, which come after the JSON: 32-bit numbers.
			if (!view || view.buffer !== 0 || accessor.componentType !== 5126 || json.buffers?.[0]?.uri) return null;
			const at = 20 + length + 8 + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
			const found = at + 64 <= size ? bytes(at, 64) : null;
			return found && Array.from({ length: 16 }, (_, i) => found.readFloatLE(i * 4));
		};
		const facts = modelFacts(json, matrixOf);
		known.delete(path);
		known.set(path, { mark, facts });
		if (known.size > MOST_KNOWN) known.delete(known.keys().next().value);
		return facts;
	} catch {
		return null;
	} finally {
		if (file !== null) closeSync(file);
	}
}
