// All shader text as one module, and the names of its passes.

import { EFFECT_WGSL } from "./effects.js";
import { MASK_WGSL } from "./masks.js";
import { E, ENTRIES } from "./passes.js";
import { TRANSITION_WGSL } from "./transitions.js";
import { BLEND, COLOR, HEAD, NOISE, SHADERS } from "./wgsl.js";

export const CODE = [HEAD, COLOR, NOISE, BLEND, MASK_WGSL, EFFECT_WGSL, ...Object.values(SHADERS), TRANSITION_WGSL].join("\n");

for (const [, name] of CODE.matchAll(/@fragment\s+fn\s+(\w+)/g)) {
	E[name] = ENTRIES.length;
	ENTRIES.push({ name, vertex: name.startsWith("place") ? "placed" : "whole" });
}

export { E, ENTRIES };
