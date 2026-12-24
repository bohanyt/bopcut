// The named parts of a file: where the keypad, the slot or the door of a machine is, so that a hand can go there. A part
// is a node with a name and everything that hangs on it, as whoever made the file grouped it.
import { glbJsonRange } from "./bones";
import { type Gltf, spaceOf, type Vec3, worldsOf } from "./own-character";

export type Box = { from: Vec3; to: Vec3 };
/** More named nodes than this are no parts somebody made to be used. */
const MOST = 400;

/** Each named part that shows something, with the box around it in the file's own units. The first of a name counts. */
export function partsOf(glb: Uint8Array): Map<string, Box> {
	const { from: start, to: end } = glbJsonRange(glb), json = JSON.parse(new TextDecoder().decode(glb.subarray(start, end))) as Gltf, worlds = worldsOf(json), nodes = json.nodes ?? [];
	const known = new Map<number, Box | null>(), parts = new Map<string, Box>();
	const boxOf = (index: number): Box | null => {
		if (known.has(index)) return known.get(index)!;
		known.set(index, null);
		const world = worlds.get(index), own = world && spaceOf(glb, end, json, new Map([[index, world]]));
		const boxes = [own, ...(nodes[index]?.children ?? []).map(boxOf)].filter((box): box is Box => !!box);
		const box = boxes.length ? { from: [0, 1, 2].map((i) => Math.min(...boxes.map(({ from }) => from[i]))) as Vec3, to: [0, 1, 2].map((i) => Math.max(...boxes.map(({ to }) => to[i]))) as Vec3 } : null;
		known.set(index, box);
		return box;
	};
	for (const index of worlds.keys()) {
		const { name } = nodes[index] as { name?: string }, box = name && !parts.has(name) && parts.size < MOST ? boxOf(index) : null;
		if (name && box) parts.set(name, box);
	}
	return parts;
}

const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** The part somebody means, however they write it: `slot` is Slot_ATM when no other part has that in its name. */
export function partNamed(names: readonly string[], asked: string): string | undefined {
	const want = plain(asked);
	if (!want) return undefined;
	const having = names.filter((name) => plain(name).includes(want));
	return names.find((name) => name === asked) ?? names.find((name) => plain(name) === want) ?? (having.length === 1 ? having[0] : undefined);
}
