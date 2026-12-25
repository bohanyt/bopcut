// The mix op: a new Mix (a user scene, AGENT.md *Mixes*) copied from one of the project's cuts,
// optionally with its own frame. Later drafts edit it by passing its sceneId.
import type { DraftContext, OpOf } from "./context";
import { SHAPES } from "../shapes";
import { getUserScenes } from "@/timeline/compound";
import { copyMix, mixCanvasError } from "@/timeline/mixes";

export const MAX_MIX_NAME = 100;

export function mixOp(ctx: DraftContext, op: OpOf<"mix">, result: any): void {
	const name = typeof op.name === "string" ? op.name.trim() : "";
	if (!name || name.length > MAX_MIX_NAME) throw new Error(`mix needs a name of 1 to ${MAX_MIX_NAME} characters`);
	const users = getUserScenes({ scenes: ctx.list });
	if (users.some((scene) => scene.name === name)) throw new Error(`a scene is already named "${name}"; choose another name`);
	if (op.empty !== undefined && typeof op.empty !== "boolean") throw new Error("empty must be true or false");
	const sized = op.width !== undefined || op.height !== undefined;
	const shape = op.shape;
	if (shape !== undefined && (sized || typeof shape !== "string" || !Object.hasOwn(SHAPES, shape))) throw new Error(`mix: shape is ${Object.keys(SHAPES).join(", ")}, without width and height`);
	const sizeError = sized ? mixCanvasError(op) : null;
	if (sizeError) throw new Error(`mix ${sizeError}`);
	const from = op.from ?? ctx.rootSceneId;
	if (typeof from !== "string") throw new Error("from must be a scene id or name (list_mixes)");
	const source = users.find((scene) => scene.id === from) ?? users.find((scene) => scene.name === from);
	if (!source) throw new Error(`from: no scene ${from} (list_mixes lists the project's scenes)`);
	// Without a size the copy keeps its source's frame: its own, or the project's for the main scene.
	const canvasSize = shape ? { ...SHAPES[shape] } : sized ? { width: op.width as number, height: op.height as number } : source.isMain ? undefined : source.canvasSize;
	const { mix, nested } = copyMix({ scenes: ctx.list, source, name, canvasSize, empty: op.empty === true });
	ctx.list = [...ctx.list, mix, ...nested];
	result.sceneId = mix.id;
	result.name = name;
	result.from = source.id;
	result.canvas = mix.canvasSize ?? null;
}
