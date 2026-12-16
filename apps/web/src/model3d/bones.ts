// The skeleton of a glTF model, read from its JSON alone: whether it has one, and the names its bones have
// as parts on the timeline (see parts.ts). Nothing is drawn, so the server reads it too.
import type { ModelFormat } from "@/media/media-utils";

/** Stable message: error-details.ts translates it where people see it. */
export const MODEL_HAS_BONES = "The 3D model already has a skeleton";

/**
 * The bones a model's meshes hang on: how many, and their names as `part.<name>.*` takes them. A bone without
 * a name, or with one that something else in the file has too (three.js numbers those as it loads them), is
 * counted but not named.
 */
export type ModelBones = { count: number; names: string[] };

type Named = { name?: unknown } | null;
type Node = { name?: unknown; skin?: unknown; mesh?: unknown } | null;
type Skin = { joints?: unknown } | null;
const list = <T>(value: unknown): T[] => (Array.isArray(value) ? value : []);

/** A node's name as three.js reads it: spaces become `_`; `.`, `:`, `/`, `[` and `]` are dropped. */
const partName = (name: string) => name.replace(/\s/g, "_").replace(/[[\].:/]/g, "");

/**
 * The bones of a GLB or glTF that already passed checkModelFile. A skeleton no mesh hangs on (a rigging
 * tool's bones without their skin) moves nothing, so it counts as none.
 */
export function modelBones(bytes: Uint8Array, format: Extract<ModelFormat, "glb" | "gltf">): ModelBones {
	let text = bytes;
	if (format === "glb") {
		const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(12, true);
		text = bytes.subarray(20, 20 + length);
	}
	const json = JSON.parse(new TextDecoder().decode(text)) as Record<string, unknown>;
	const nodes = list<Node>(json.nodes), skins = list<Skin>(json.skins);
	const bones = new Set<number>();
	for (const node of nodes) {
		if (typeof node?.mesh !== "number" || typeof node.skin !== "number") continue;
		for (const joint of list<unknown>(skins[node.skin]?.joints)) if (typeof joint === "number" && nodes[joint]) bones.add(joint);
	}
	const nameOf = (named: Named) => (typeof named?.name === "string" ? partName(named.name) : "");
	const used = new Map<string, number>();
	for (const named of ["nodes", "meshes", "cameras", "scenes"].flatMap((kind) => list<Named>(json[kind]))) used.set(nameOf(named), (used.get(nameOf(named)) ?? 0) + 1);
	return { count: bones.size, names: [...bones].map((index) => nameOf(nodes[index])).filter((name) => name && used.get(name) === 1) };
}
