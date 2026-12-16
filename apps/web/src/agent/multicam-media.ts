// The `media` of a `multicam` op: recordings that are not on the timeline, as files of the project or new ones.
import type { AgentAsset, AgentElement } from "./elements";

const known = new WeakMap<object, AgentElement[]>();

/** Each recording as an element to load: the same objects on every call, so their loaded media can be found again. */
export function recordingElements(op: { media?: unknown }): AgentElement[] {
	if (!Array.isArray(op.media)) return [];
	let elements = known.get(op);
	if (!elements) {
		// Anything else loads nothing, and the op says what it takes.
		elements = op.media.map((each: unknown) => (typeof each === "string" ? { name: each, mediaId: each }
			: { name: String((each as AgentAsset | null)?.name ?? "recording"), ...(each !== null && typeof each === "object" && { asset: each }) }) as AgentElement);
		known.set(op, elements);
	}
	return elements;
}
