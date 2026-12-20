import { OUTLINE_COMPOSITE_SHADER } from "@/effects/definitions/outline";
import type { FrameDescriptor, LayerDescriptor } from "./types";

type Look = Pick<LayerDescriptor, "opacity" | "effectPassGroups">;

/**
 * The layer with its opacity given to its outline instead. A layer is drawn at its opacity before its effects
 * run; an outline follows the edge of what it sees there, so a clip that is half faded would get a thin one or
 * none. Here the outline is drawn around the solid clip, and then both fade (the last outline, with several).
 */
function fadedLast<T extends Look>(layer: T): T {
	if (layer.opacity === 1) return layer;
	const group = layer.effectPassGroups.findLastIndex((passes) => passes.at(-1)?.shader === OUTLINE_COMPOSITE_SHADER);
	if (group < 0) return layer;
	return {
		...layer,
		opacity: 1,
		effectPassGroups: layer.effectPassGroups.map((passes, index) => index !== group ? passes : passes.map((pass) =>
			pass.shader === OUTLINE_COMPOSITE_SHADER ? { ...pass, uniforms: { ...pass.uniforms, u_opacity: layer.opacity } } : pass)),
	};
}

const settled = <T extends LayerDescriptor>(layer: T): T => {
	const faded = fadedLast(layer);
	return layer.motion ? { ...faded, motion: layer.motion.map(fadedLast) } : faded;
};

/** The frame as it is drawn, after everything that fades a layer (its opacity, presets, transitions). */
export function withOutlineOpacity(frame: FrameDescriptor): FrameDescriptor {
	return {
		...frame,
		items: frame.items.map((item) => {
			if (item.type === "layer") return settled(item);
			return item.type === "transition" ? { ...item, from: settled(item.from), to: settled(item.to) } : item;
		}),
	};
}
