// A face of stickers for a 3D character: eyes, pupils, brows, mouths and more, each a picture that lies on the head as
// it curves. One of each is on the face; the others wait inside the head, as the mouths of a blocky character do, until
// the timeline brings them forward. So any animation can change a face by the name of a sticker, and nobody draws one.
// Works on the file alone, without three.js: the server does it.
import { FACE_FORWARD } from "./blocky-character";
import { glbJsonRange } from "./bones";
import { glbOf, GlbWriter } from "./glb-writer";
import { type Gltf, reader, skinned, type Vec3, worldsOf } from "./own-character";

export const FACE_SLOTS = ["eye", "pupil", "brow", "mouth", "extra"] as const;
export type FaceSlot = (typeof FACE_SLOTS)[number];
type Side = "R" | "L";
const SIDES = ["R", "L"] as const;
/**
 * One picture. `size` and `shift` are in distances between the middles of the two eyes, so a sticker fits heads of any size.
 * `side`: the character's own; a sticker without one is for both, mirrored on the left.
 */
export type Sticker = { slot: FaceSlot; look: string; png: Uint8Array; size: readonly [number, number]; side?: Side; style?: string; /** Moved from its slot: away from the nose (of a mouth: to the picture's right) and up. */ shift?: readonly [number, number]; /** What becomes of the pupil under an eye: false hides it (a closed one), or it goes to the side, up, and to another size. */ pupil?: false | readonly [number, number, number] };
export type FacePack = { stickers: readonly Sticker[]; /** Where a slot is on a head without a face: to the side and up from the middle between the eyes. */ places?: Partial<Record<FaceSlot, readonly [number, number]>> };

/** What is on the face when nothing is asked for: the first of these a pack has. */
export const RESTS: Record<Exclude<FaceSlot, "extra">, readonly string[]> = { eye: ["open"], pupil: ["open", "normal"], brow: ["neutral", "normal"], mouth: ["smile", "flat", "neutral"] };
/** The mouth that opens on words. */
const TALKS = ["talk", "open", "o"];
const PLACES: Record<FaceSlot, readonly [number, number]> = { eye: [0.5, 0], pupil: [0.5, 0], brow: [0.5, 0.42], mouth: [0, -0.62], extra: [0, 0] };
/** On a head without eyes: how far they are apart beside its width, and how high beside its height. */
const APART = 0.42, HIGH = 0.46;
/** The parts of a face that is there already, by what files call them. */
const OLD = /^(eye(?!wear|glass)|pupil|iris|lid|brow(?!n)|belalak|mata|alis|kelopak|bulu_?mata|lash|mouth|mulut|bibir|lips?(?!stick)|smile|senyum)/i;
/** Fields a sticker is laid in, along and up. */
const [ACROSS, UP] = [16, 12];
/** How far each lies off the skin, in distances between the eyes; a pupil lies before the white. */
const LIFT: Record<FaceSlot, number> = { eye: 0.008, brow: 0.012, mouth: 0.008, extra: 0.016, pupil: 0.022 };
/** Brows turn (degrees) and go up and down: they lie so far off that no end of them goes under. */
const TURNS = [-20, -10, 0, 10, 20], RAISES = [-0.05, 0, 0.12];

const capital = (look: string) => look.charAt(0).toUpperCase() + look.slice(1);
/** What the part of a sticker is called in the file. A pack's mouth that talks and what is on the face at rest have the names a character of any kind has. */
export const stickerPart = (slot: FaceSlot, look: string, side?: Side): string => (slot === "mouth" ? `Mouth_${capital(look)}` : slot === "extra" ? `Extra_${look}` : `${slot === "eye" ? "Eye" : slot === "pupil" ? "Pupil" : "Eyebrow"}${side}${RESTS[slot].includes(look) ? "" : `_${look}`}`);

/** The front of a head, asked how far forward it is at a place seen from the front. */
class Front {
	private readonly cells = new Map<number, number[]>();
	private readonly cell: number;
	constructor(private readonly t: Float32Array, wide: number) {
		this.cell = wide / 40;
		for (let at = 0; at < t.length; at += 9) {
			const [x0, x1, y0, y1] = [0, 1].flatMap((axis) => { const own = [t[at + axis], t[at + 3 + axis], t[at + 6 + axis]]; return [Math.floor(Math.min(...own) / this.cell), Math.floor(Math.max(...own) / this.cell)]; });
			for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const key = x * 4096 + y, list = this.cells.get(key); if (list) list.push(at); else this.cells.set(key, [at]); }
		}
	}
	/** Every surface there, by how far forward it is. */
	all(x: number, y: number): number[] {
		const { t } = this, found: number[] = [];
		for (const at of this.cells.get(Math.floor(x / this.cell) * 4096 + Math.floor(y / this.cell)) ?? []) {
			const [bx, by, cx, cy, px, py] = [t[at + 3] - t[at], t[at + 4] - t[at + 1], t[at + 6] - t[at], t[at + 7] - t[at + 1], x - t[at], y - t[at + 1]], area = bx * cy - cx * by;
			if (Math.abs(area) < 1e-14) continue;
			const u = (px * cy - cx * py) / area, v = (bx * py - px * by) / area;
			if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) found.push(t[at + 2] + u * (t[at + 5] - t[at + 2]) + v * (t[at + 8] - t[at + 2]));
		}
		return found;
	}
	/** The skin where a part of the old face is: it may wait inside the head, so rather the surface before it than one behind. */
	over(x: number, y: number, near?: number): number | undefined {
		const all = this.all(x, y), far = (z: number) => (z < near! ? 4 * (near! - z) : z - near!);
		return near === undefined || !all.length ? this.at(x, y, near) : all.reduce((best, z) => (far(z) < far(best) ? z : best));
	}
	/** The surface nearest to `near`, or the one furthest forward. */
	at(x: number, y: number, near?: number): number | undefined {
		const all = this.all(x, y);
		return all.length ? near === undefined ? Math.max(...all) : all.reduce((best, z) => (Math.abs(z - near) < Math.abs(best - near) ? z : best)) : undefined;
	}
}

/** The triangles of all that hangs on some nodes, with or without bones, as it stands. */
function trianglesUnder(glb: Uint8Array, end: number, json: Gltf, nodes: ReadonlySet<number>): Float32Array {
	const all: number[] = [], worlds = worldsOf(json);
	for (const [index, world] of worlds) {
		const { mesh, skin } = json.nodes![index], bones = skin === undefined ? undefined : json.skins?.[skin];
		if (mesh === undefined || (!bones && !nodes.has(index))) continue;
		const stands = bones ? skinned(glb, end, json, bones, worlds) : world;
		for (const primitive of json.meshes?.[mesh]?.primitives ?? []) {
			const { attributes = {}, indices, mode = 4 } = primitive as { attributes?: Record<string, number>; indices?: number; mode?: number }, read = (index: number | undefined) => reader(glb, end, json, index);
			const places = read(attributes.POSITION), order = indices === undefined ? undefined : read(indices), joints = bones && read(attributes.JOINTS_0), weights = bones && read(attributes.WEIGHTS_0);
			if (mode !== 4 || !places || !stands || order === null || (bones && (!joints || !weights))) continue;
			const ofHead = (item: number) => !bones || [0, 1, 2, 3].reduce((sum, i) => sum + (nodes.has(bones.joints[joints!.at(item, i)]) ? weights!.at(item, i) : 0), 0) > 0;
			for (let i = 0; i + 2 < (order?.count ?? places.count); i += 3) {
				const items = [i, i + 1, i + 2].map((corner) => (order ? order.at(corner, 0) : corner));
				if (items.every(ofHead)) for (const item of items) { const [x, y, z] = [0, 1, 2].map((axis) => places.at(item, axis)); all.push(...[0, 1, 2].map((axis) => stands[axis] * x + stands[4 + axis] * y + stands[8 + axis] * z + stands[12 + axis])); }
			}
		}
	}
	return Float32Array.from(all);
}

type Node = NonNullable<Gltf["nodes"]>[number] & { extras?: Record<string, unknown> };
type Box = { from: Vec3; to: Vec3 };
const middleOf = ({ from, to }: Box): Vec3 => [0, 1, 2].map((axis) => (from[axis] + to[axis]) / 2) as Vec3;
const boxOf = (triangles: Float32Array): Box | undefined => {
	const from: Vec3 = [Infinity, Infinity, Infinity], to: Vec3 = [-Infinity, -Infinity, -Infinity];
	triangles.forEach((value, i) => { from[i % 3] = Math.min(from[i % 3], value); to[i % 3] = Math.max(to[i % 3], value); });
	return triangles.length ? { from, to } : undefined;
};

/** The stickers of one style, one for each look of each slot; what the style lacks comes from the stickers without one. No style: any. */
export function stickersOf({ stickers }: FacePack, style?: string): (Sticker & { mirrored?: true })[] {
	const rank = (each: Sticker) => (each.style === style ? 0 : 1), best = new Map<string, Sticker & { mirrored?: true }>();
	for (const sticker of stickers.filter((each) => style === undefined || each.style === style || each.style === undefined).sort((a, b) => rank(a) - rank(b))) {
		const sided = sticker.slot !== "mouth" && sticker.slot !== "extra";
		for (const side of sided ? sticker.side ? [sticker.side] : SIDES : [undefined]) {
			const key = `${sticker.slot} ${side} ${sticker.look.toLowerCase()}`, taken = best.get(key);
			if (!taken) best.set(key, { ...sticker, ...(side && { side }), ...(side === "L" && !sticker.side && { mirrored: true as const }) });
		}
	}
	// Drawn for one side only: the other one has it mirrored.
	for (const sticker of [...best.values()]) {
		const { slot, side, look } = sticker, other = side === "R" ? "L" : "R", twin = `${slot} ${other} ${look.toLowerCase()}`;
		if (side && !best.has(twin)) best.set(twin, { ...sticker, side: other, mirrored: true });
	}
	return [...best.values()];
}

/**
 * The character with a face of stickers. `glb`: as OwnCharacter.build() writes it, so it stands straight, looks at +z and
 * has a joint called Head. The parts of its own face go; where they were, the stickers are.
 */
export function maskFace(glb: Uint8Array, pack: FacePack, { style, hide = [] }: { style?: string; /** More parts of the head that go. */ hide?: readonly string[] } = {}): { glb: Uint8Array; looks: Record<FaceSlot, string[]>; hid: string[] } {
	const { from, to } = glbJsonRange(glb), json = JSON.parse(new TextDecoder().decode(glb.subarray(from, to))) as Gltf, nodes = (json.nodes ??= []) as Node[], worlds = worldsOf(json);
	const head = nodes.findIndex(({ name }, index) => name === "Head" && worlds.has(index));
	if (head < 0) throw new Error("The character has no part called Head, so there is nothing to put a face on.");
	const under = (index: number): number[] => [index, ...(nodes[index].children ?? []).flatMap(under)], place = worlds.get(head)!.slice(12, 15);
	const gone = new Map<number, string>(), whole = under(head);
	const missing = hide.filter((name) => !whole.some((index) => nodes[index].name === name));
	if (missing.length) throw new Error(`hide: the head has no part called ${missing.join(", ")}. Its parts: ${whole.flatMap((index) => nodes[index].name ?? []).slice(0, 60).join(", ")}`);
	for (const index of whole.slice(1)) { const { name = "" } = nodes[index]; if (OLD.test(name) || hide.includes(name)) gone.set(index, name); }

	// Where its own face has them.
	const own = (pattern: RegExp): Vec3 | undefined => {
		// Of several mouths, the one that is on the face.
		const found = [...gone].filter(([, name]) => pattern.test(name)).flatMap(([index]) => { const box = boxOf(trianglesUnder(glb, to, json, new Set(under(index).filter((each) => nodes[each].skin === undefined)))); return box ? [middleOf(box)] : []; });
		return found.sort((a, b) => b[2] - a[2])[0];
	};
	const eyes = { R: own(/^(eye|mata)_?(r|kanan)/i), L: own(/^(eye|mata)_?(l(?!id|ash)|kiri)/i) }, brows = { R: own(/^(eye_?brow|brow|alis)_?(r|kanan)/i), L: own(/^(eye_?brow|brow|alis)_?(l|kiri)/i) }, lips = own(/^(mouth|mulut|smile|senyum)/i);
	for (const node of nodes) if (node.children) { node.children = node.children.filter((child) => !gone.has(child)); if (!node.children.length) delete node.children; }

	const skin = trianglesUnder(glb, to, json, new Set(under(head))), box = boxOf(skin);
	if (!box) throw new Error("The head of the character has no surface this can read.");
	const wide = box.to[0] - box.from[0], front = new Front(skin, wide), two = eyes.R && eyes.L && Math.abs(eyes.R[0] - eyes.L[0]) > 0.05 * wide;
	const unit = two ? Math.abs(eyes.L![0] - eyes.R![0]) : APART * wide, centre: [number, number] = two ? [(eyes.R![0] + eyes.L![0]) / 2, (eyes.R![1] + eyes.L![1]) / 2] : [middleOf(box)[0], box.from[1] + HIGH * (box.to[1] - box.from[1])];
	const placeOf = (slot: FaceSlot, side?: Side): { x: number; y: number; near?: number } => {
		const known = two ? slot === "eye" || slot === "pupil" ? eyes[side!] : slot === "brow" ? brows[side!] : slot === "mouth" ? lips : undefined : undefined;
		if (known) return { x: known[0], y: known[1], near: known[2] };
		const [out, up] = pack.places?.[slot] ?? PLACES[slot];
		// The character's right is at -x.
		return { x: centre[0] + (side === "R" ? -1 : side === "L" ? 1 : 1) * out * unit, y: centre[1] + up * unit };
	};

	const file = new GlbWriter(), added: Node[] = [], images: object[] = [], pictures = new Map<Uint8Array, number>(), materials = (json.materials ??= []) as object[], meshes = (json.meshes ??= []) as object[];
	const more = json as Gltf & { textures?: object[]; images?: object[]; samplers?: object[]; extensionsUsed?: string[]; accessors?: object[]; bufferViews?: object[] };
	const accessor = more.accessors?.length ?? 0, view = more.bufferViews?.length ?? 0, sampler = (more.samplers ??= []).push({ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }) - 1;
	const materialOf = (png: Uint8Array): number => {
		const known = pictures.get(png);
		if (known !== undefined) return known;
		images.push({ bufferView: file.view(png) + view, mimeType: "image/png" });
		const texture = (more.textures ??= []).push({ sampler, source: (more.images?.length ?? 0) + images.length - 1 }) - 1;
		const material = materials.push({ name: "Face sticker", doubleSided: true, alphaMode: "MASK", alphaCutoff: 0.46, pbrMetallicRoughness: { baseColorTexture: { index: texture }, metallicFactor: 0, roughnessFactor: 1 }, extensions: { KHR_materials_unlit: {} } }) - 1;
		pictures.set(png, material);
		return material;
	};
	const looks: Record<FaceSlot, string[]> = { eye: [], pupil: [], brow: [], mouth: [], extra: [] }, stickers = stickersOf(pack, style);
	const pick = (slot: FaceSlot, wanted: readonly string[], side?: Side) => wanted.flatMap((name) => stickers.find((each) => each.slot === slot && each.side === side && each.look.toLowerCase() === name) ?? [])[0];
	const lay = (sticker: Sticker & { mirrored?: true }, name: string, waits: boolean) => {
		const { slot, side, size, shift = [0, 0], mirrored, png, pupil } = sticker, spot = placeOf(slot, side), x = spot.x + (side === "R" ? -1 : 1) * shift[0] * unit, y = spot.y + shift[1] * unit, [w, h] = size.map((value) => value * unit);
		const start = front.over(x, y, spot.near) ?? spot.near ?? box.to[2];
		// From the middle out, each beside one that is known, so a lock of hair before the face is not climbed.
		const depth = Array.from({ length: UP + 1 }, () => new Array<number>(ACROSS + 1).fill(start));
		const steps = Array.from({ length: (UP + 1) * (ACROSS + 1) }, (_, i) => ({ i: i % (ACROSS + 1), j: Math.floor(i / (ACROSS + 1)) })).map((each) => ({ ...each, far: Math.max(Math.abs(each.i - ACROSS / 2), Math.abs(each.j - UP / 2)) })).sort((a, b) => a.far - b.far);
		const toward = (value: number, middle: number) => value + Math.sign(middle - value);
		for (const { i, j } of steps) {
			const [dx, dy] = [(i / ACROSS - 0.5) * w, (j / UP - 0.5) * h], near = depth[toward(j, UP / 2)][toward(i, ACROSS / 2)], ways = slot === "brow" ? TURNS.flatMap((turn) => RAISES.map((raise) => { const angle = (turn * Math.PI) / 180; return [dx * Math.cos(angle) - dy * Math.sin(angle), dx * Math.sin(angle) + dy * Math.cos(angle) + raise * unit]; })) : [[dx, dy]];
			const found = ways.flatMap(([a, b]) => { const z = front.at(x + a, y + b, near); return z === undefined || Math.abs(z - near) > 0.5 * unit ? [] : [z]; });
			depth[j][i] = found.length ? Math.max(...found) : near;
		}
		const pos: number[] = [], normal: number[] = [], uv: number[] = [], idx: number[] = [];
		for (let j = 0; j <= UP; j++) for (let i = 0; i <= ACROSS; i++) {
			pos.push((i / ACROSS - 0.5) * w, (j / UP - 0.5) * h, depth[j][i] - start + LIFT[slot] * unit);
			normal.push(0, 0, 1);
			uv.push(mirrored ? 1 - i / ACROSS : i / ACROSS, 1 - j / UP);
			if (i < ACROSS && j < UP) { const a = j * (ACROSS + 1) + i, up = a + ACROSS + 1; idx.push(a, a + 1, up, a + 1, up + 1, up); }
		}
		const shape = file.primitive({ pos, normal, uv, idx }, materialOf(png));
		meshes.push({ name, primitives: [{ ...shape, indices: shape.indices + accessor, attributes: Object.fromEntries(Object.entries(shape.attributes).map(([key, value]) => [key, value + accessor])) }] });
		added.push({ name, mesh: meshes.length - 1, translation: [x - place[0], y - place[1], start - place[2] - (waits ? FACE_FORWARD : 0)], ...(pupil !== undefined && { extras: { pupil: pupil ? "own" : "none" } }) });
		// A pupil that goes with this eye only, laid where it belongs.
		const plain = pupil && slot === "eye" && pick("pupil", RESTS.pupil, side);
		if (pupil && plain) lay({ ...plain, size: [plain.size[0] * pupil[2], plain.size[1] * pupil[2]], shift: [pupil[0], pupil[1]] }, `Pupil${side}_${sticker.look}`, true);
		if (!looks[slot].includes(sticker.look)) looks[slot].push(sticker.look);
	};
	const rests = new Set<Sticker>();
	for (const slot of ["eye", "pupil", "brow"] as const) for (const side of SIDES) {
		const rest = pick(slot, RESTS[slot], side);
		if (rest) { rests.add(rest); lay(rest, stickerPart(slot, RESTS[slot][0], side), false); }
	}
	const smile = pick("mouth", RESTS.mouth) ?? stickers.find((each) => each.slot === "mouth"), talk = pick("mouth", TALKS) ?? smile;
	if (smile) { rests.add(smile); lay(smile, stickerPart("mouth", smile.look), false); }
	if (talk) lay(talk, "Mouth", true);
	for (const sticker of stickers) if (!rests.has(sticker)) lay(sticker, stickerPart(sticker.slot, sticker.look, sticker.side), true);
	if (!looks.eye.length && !looks.mouth.length) throw new Error("The pack has neither eyes nor mouths.");

	// What had one of these names loses it.
	const taken = new Set(added.flatMap(({ name }) => name ?? []));
	for (const node of nodes) if (node.name && taken.has(node.name)) node.name = `${node.name}_of_file`;
	const first = nodes.push(...added) - added.length;
	(nodes[head].children ??= []).push(...added.map((_, i) => first + i));
	more.images = [...(more.images ?? []), ...images];
	more.extensionsUsed = [...new Set([...(more.extensionsUsed ?? []), "KHR_materials_unlit"])];

	for (const index of new Set([...gone.keys()].flatMap(under))) delete nodes[index].name;

	const { data, views } = file.data(), old = glb.subarray(Math.min(glb.length, to + 8)), begins = Math.ceil(old.length / 4) * 4, bytes = new Uint8Array(begins + data.length);
	bytes.set(old);
	bytes.set(data, begins);
	more.accessors = [...(more.accessors ?? []), ...file.accessors.map((each) => ({ ...each, bufferView: (each.bufferView as number) + view }))];
	more.bufferViews = [...(more.bufferViews ?? []), ...views.map((each) => ({ ...each, byteOffset: each.byteOffset + begins }))] as typeof more.bufferViews;
	json.buffers = [{ ...json.buffers?.[0], byteLength: bytes.length }];
	return { glb: glbOf(json, bytes), looks, hid: [...new Set([...gone.values()].filter((name) => !name.endsWith("_of_file")))] };
}
