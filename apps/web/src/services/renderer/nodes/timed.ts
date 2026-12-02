import type { AnyBaseNode } from "./base-node";
import { BlurBackgroundNode } from "./blur-background-node";
import { EffectLayerNode } from "./effect-layer-node";
import { TextNode } from "./text-node";
import { VisualNode } from "./visual-node";

type TimedNode = VisualNode | BlurBackgroundNode | EffectLayerNode | TextNode;

/** A clip: a node shown for part of the timeline only. The root and the background colour show the whole time. */
export function isTimedNode(node: AnyBaseNode): node is TimedNode {
	return node instanceof VisualNode || node instanceof TextNode || node instanceof BlurBackgroundNode || node instanceof EffectLayerNode;
}

/**
 * Whether a clip is outside its half-open time [start, end) at this time, compared as its resolver
 * compares it, so a clip skipped here is one its resolver would have left empty. A node shown the whole
 * time never is.
 */
export function isOffTime(node: AnyBaseNode, time: number): boolean {
	if (node instanceof TextNode) {
		return time < node.params.startTime || time >= node.params.startTime + node.params.duration;
	}
	if (!(node instanceof VisualNode || node instanceof BlurBackgroundNode || node instanceof EffectLayerNode)) return false;
	const clipTime = time - node.params.timeOffset;
	return clipTime < 0 || clipTime >= node.params.duration;
}
