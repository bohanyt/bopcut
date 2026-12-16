import type { FrameItemDescriptor } from "./types";

/**
 * The mixed transition part whose first item is `items[start]` drawn with the clip after the cut, whose
 * first item is `items[into]`: that item becomes one transition item, mixed by the kind's shader, and the
 * part's own item goes. When the clip after the cut draws nothing now (not loaded yet, say), the part
 * fades out over it instead, as a crossfade would.
 */
export function mixTransitionItems({ items, start, into, kind, params, progress }: {
	items: FrameItemDescriptor[];
	start: number;
	into: number | undefined;
	kind: string;
	params: number[];
	progress: number;
}): void {
	const from = items[start];
	if (from?.type !== "layer") return;
	const to = into !== undefined && into < start ? items[into] : undefined;
	if (to?.type === "layer") {
		const { type: _from, ...fromLayer } = from;
		const { type: _to, ...toLayer } = to;
		items[into!] = { type: "transition", from: fromLayer, to: toLayer, kind, progress, params };
		items.splice(start, 1);
		return;
	}
	const faded = <T extends { opacity: number }>(layer: T): T => ({ ...layer, opacity: layer.opacity * (1 - progress) });
	items[start] = { ...faded(from), ...(from.motion && { motion: from.motion.map(faded) }) };
}
