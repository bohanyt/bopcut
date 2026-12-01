// The `replace-media` draft op: clips show a new file and keep everything else (see timeline/replace-media).
import type { AgentAsset, AgentElement } from "./elements";
import type { AgentMatch } from "./scene-graph";

/**
 * Which clips: `mediaId` (every clip showing that file, in every scene of the draft's root, compound
 * content included) or `match` (one clip). The new file: `asset` (loaded like an add's asset) or
 * `toMediaId` (a file already in the project).
 */
export type ReplaceMediaOp = { op: "replace-media"; mediaId?: string; match?: AgentMatch; asset?: AgentAsset; toMediaId?: string };

const replacements = new WeakMap<object, AgentElement>();

/** The new file as an element to load: the same object on every call, so its loaded media can be found again. */
export function replacementOf(op: ReplaceMediaOp): AgentElement {
	let element = replacements.get(op);
	if (!element) {
		if (!op || typeof op !== "object") throw new Error("replace-media needs an op object");
		if ((op.asset === undefined) === (op.toMediaId === undefined)) throw new Error("replace-media needs asset (a new file) or toMediaId (a file of the project), not both");
		if (op.asset !== undefined && (!op.asset || typeof op.asset !== "object")) throw new Error("replace-media: asset must be an object like an add's asset");
		element = { name: op.asset?.name ?? "replacement", ...(op.asset !== undefined ? { asset: op.asset } : { mediaId: op.toMediaId }) } as AgentElement;
		replacements.set(op, element);
	}
	return element;
}
