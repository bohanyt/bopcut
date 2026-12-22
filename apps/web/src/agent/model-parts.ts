// The parts of 3D models a draft names (`part.<node>.*`, `hold.<hand>.*`): a name the model does not have moves
// nothing, and nothing would say so. The names are read from the file before the draft runs, without drawing it.
import { modelFormat } from "@/media/media-utils";
import { glbJsonRange, gltfNames } from "@/model3d/bones";
import { parseHoldKey } from "@/model3d/hold";
import { parsePartKey } from "@/model3d/parts";
import type { ImageElement, TimelineElement, TScene } from "@/timeline";
import { nearest } from "./added-fields";
import type { DraftOp } from "./draft";
import type { AgentElement } from "./elements";
import { orderedTracks, resolveMatch } from "./scene-graph";

/** A .glb's description, or a .gltf, above this is not read for a warning. */
const MAX_DESCRIPTION = 16 * 1024 * 1024;
/** How many parts a warning lists. */
const MAX_LISTED = 24;

type Read = (from: number, to: number) => Promise<Uint8Array>;
export type ModelSource = { name: string; size: number; read: Read };

/** The names a model's parts can have, or null when its file does not say so plainly (other formats than glTF). */
async function partNames({ name, size, read }: ModelSource): Promise<string[] | null> {
	const format = modelFormat(name);
	if (format !== "glb" && format !== "gltf") return null;
	const { from, to } = format === "glb" ? glbJsonRange(await read(0, Math.min(20, size))) : { from: 0, to: size };
	return to > size || to - from > MAX_DESCRIPTION ? null : gltfNames(await read(from, to));
}

/** The models of a draft whose parts it moves, by media id. A file that cannot be read is left out: its clip says so itself. */
export async function modelPartsForDraft({ ops, elementsOf, scenes, rootSceneId, mediaIdOf, open }: {
	ops: readonly DraftOp[]; elementsOf: (op: DraftOp) => AgentElement[]; scenes: TScene[]; rootSceneId: string;
	mediaIdOf: (element: AgentElement) => string | undefined; open: (mediaId: string) => ModelSource | null | Promise<ModelSource | null>;
}): Promise<Map<string, readonly string[]>> {
	const named = new Map<string, readonly string[]>();
	if (!ops.some((op) => op.op === "motion" || /"(part|hold)\.|"motions"/.test(JSON.stringify(op)))) return named;
	const ids = new Set<string | undefined>();
	for (const op of ops) {
		for (const element of elementsOf(op)) if (element) ids.add(mediaIdOf(element));
		const match = (op as { match?: unknown }).match;
		const found = match && typeof match === "object" && !Array.isArray(match) ? resolveMatch(scenes, rootSceneId, match) : null;
		if (found && "hit" in found && found.hit.element.type === "image") ids.add(found.hit.element.mediaId);
	}
	await Promise.all([...ids].map(async (id) => {
		const source = id && await open(id);
		const names = source && await partNames(source).catch(() => null);
		if (names) named.set(id, names);
	}));
	return named;
}

/** A 3D clip is an image clip whose file is a model. */
const picturesIn = (scenes: readonly TScene[]) => scenes.flatMap(({ tracks }) => orderedTracks(tracks).flatMap((track) => (track.elements as TimelineElement[]).filter((element): element is ImageElement => element.type === "image")));

/** The parts a clip names, each with the key that does. */
function namedParts(element: ImageElement): Map<string, string> {
	const parts = new Map<string, string>();
	const name = (part: unknown, key: string) => { if (typeof part === "string" && part && !parts.has(part)) parts.set(part, key); };
	for (const key of [...Object.keys(element.params), ...Object.keys(element.animations ?? {})]) {
		const part = parsePartKey(key), hold = part ? null : parseHoldKey(key);
		if (part) name(part.name, `part.${part.name}.*`);
		if (!hold) continue;
		name(hold.hand, `hold.${hold.hand}.*`);
		if (hold.channel === "object" || hold.channel === "forearm" || hold.channel === "upperArm") name(element.params[key], `${key} "${String(element.params[key])}"`);
	}
	return parts;
}

/** What the clips an op changed name that their model does not have, a line for each clip. What they named before is not told again. */
export function unknownParts({ before, after, partsOf }: { before: readonly TScene[]; after: readonly TScene[]; partsOf: ReadonlyMap<string, readonly string[]> }): string[] {
	if (!partsOf.size) return [];
	const were = new Map(picturesIn(before).map((element) => [element.id, element]));
	return picturesIn(after).flatMap((element) => {
		const was = were.get(element.id), names = was === element ? undefined : partsOf.get(element.mediaId);
		if (!names) return [];
		const known = new Set(names), told = was?.mediaId === element.mediaId ? namedParts(was) : new Map<string, string>();
		// A repeated name, and a piece of a node's mesh, is numbered as the file is read (Arm_1).
		const unknown = [...namedParts(element)].filter(([name]) => !told.has(name) && !known.has(name) && !known.has(name.replace(/_\d+$/, "")));
		if (!unknown.length) return [];
		const each = unknown.map(([name, key]) => {
			const meant = nearest(name, names);
			return `${key}${meant ? ` (did you mean "${meant}"?)` : ""}`;
		});
		const list = !names.length ? "it has no named parts" : `its parts: ${names.slice(0, MAX_LISTED).join(", ")}${names.length > MAX_LISTED ? ` and ${names.length - MAX_LISTED} more` : ""}`;
		return [`${element.agentId ?? element.name}: the model has no such part, so this does nothing: ${each.join(", ")}; ${list}`];
	});
}
