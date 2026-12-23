// The parts of 3D models a draft names (`part.<node>.*`, `hold.<hand>.*`): a name the model does not have moves
// nothing, and nothing would say so. The names are read from the file before the draft runs, without drawing it. So is
// whether its materials take light: one whose file says they do not ignores every light of its 3D scene.
import { modelFormat } from "@/media/media-utils";
import { glbJsonRange, gltfNames, gltfUnlit } from "@/model3d/bones";
import { parseHoldKey } from "@/model3d/hold";
import { parsePartKey } from "@/model3d/parts";
import { LIGHT_3D_ID } from "@/space3d/lights";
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
/** What a model's file says: the names its parts can have, and whether all its materials are unlit. */
export type ModelFacts = { names: readonly string[]; unlit: boolean };

/** What a model's file says, or null when it does not say so plainly (other formats than glTF). */
async function modelFacts({ name, size, read }: ModelSource): Promise<ModelFacts | null> {
	const format = modelFormat(name);
	if (format !== "glb" && format !== "gltf") return null;
	const { from, to } = format === "glb" ? glbJsonRange(await read(0, Math.min(20, size))) : { from: 0, to: size };
	if (to > size || to - from > MAX_DESCRIPTION) return null;
	const text = await read(from, to);
	return { names: gltfNames(text), unlit: gltfUnlit(text) };
}

/** The models of a draft whose parts it moves, or that it lights in a 3D scene, by media id. A file that cannot be read is left out: its clip says so itself. */
export async function modelPartsForDraft({ ops, elementsOf, scenes, rootSceneId, mediaIdOf, open }: {
	ops: readonly DraftOp[]; elementsOf: (op: DraftOp) => AgentElement[]; scenes: TScene[]; rootSceneId: string;
	mediaIdOf: (element: AgentElement) => string | undefined; open: (mediaId: string) => ModelSource | null | Promise<ModelSource | null>;
}): Promise<Map<string, ModelFacts>> {
	const facts = new Map<string, ModelFacts>();
	const texts = ops.map((op) => JSON.stringify(op)), lights = texts.some((text) => text.includes(`"${LIGHT_3D_ID}"`));
	if (!lights && !ops.some((op, i) => op.op === "motion" || /"(part|hold)\.|"motions"|"space":"3d"/.test(texts[i]))) return facts;
	// A light may be new to a scene whose models the draft does not name.
	const ids = new Set<string | undefined>(lights ? picturesIn(scenes.filter(({ space }) => space === "3d")).map(({ mediaId }) => mediaId) : []);
	for (const op of ops) {
		for (const element of elementsOf(op)) if (element) ids.add(mediaIdOf(element));
		const match = (op as { match?: unknown }).match;
		const found = match && typeof match === "object" && !Array.isArray(match) ? resolveMatch(scenes, rootSceneId, match) : null;
		if (found && "hit" in found && found.hit.element.type === "image") ids.add(found.hit.element.mediaId);
	}
	await Promise.all([...ids].map(async (id) => {
		const source = id && await open(id);
		const found = source && await modelFacts(source).catch(() => null);
		if (found) facts.set(id, found);
	}));
	return facts;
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
export function unknownParts({ before, after, models }: { before: readonly TScene[]; after: readonly TScene[]; models: ReadonlyMap<string, ModelFacts> }): string[] {
	if (!models.size) return [];
	const were = new Map(picturesIn(before).map((element) => [element.id, element]));
	return picturesIn(after).flatMap((element) => {
		const was = were.get(element.id), names = was === element ? undefined : models.get(element.mediaId)?.names;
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

const hasLight = (scene: TScene | undefined) => scene !== undefined && orderedTracks(scene.tracks).some((track) => (track.elements as TimelineElement[]).some((element) => element.type === "graphic" && element.definitionId === LIGHT_3D_ID));

/** The models an op put in a 3D scene with lights (or whose scene it gave its first) that take no light, as their file's materials are unlit. */
export function unlitModels({ before, after, models }: { before: readonly TScene[]; after: readonly TScene[]; models: ReadonlyMap<string, ModelFacts> }): string[] {
	if (![...models.values()].some(({ unlit }) => unlit)) return [];
	const ignores = (element: ImageElement | undefined) => element !== undefined && models.get(element.mediaId)?.unlit === true && (element.params.modelShading ?? "file") === "file";
	return after.filter((scene) => scene.space === "3d" && hasLight(scene)).flatMap((scene) => {
		const was = before.find(({ id }) => id === scene.id);
		const told = new Set(hasLight(was) ? picturesIn([was!]).filter(ignores).map(({ id }) => id) : []);
		return picturesIn([scene]).filter((element) => ignores(element) && !told.has(element.id))
			.map((element) => `${element.agentId ?? element.name}: the materials in this model's file are unlit, so the scene's lights do not change it; set params.modelShading to "flat" or "toon"`);
	});
}
