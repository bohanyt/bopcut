import type { StaticMessageKey } from "@/i18n/translate";
import type { NormalizedCubicBezier } from "@/animation/types";

export const PRESET_MATCH_TOLERANCE = 0.02;

export interface EasingPreset {
	id: string;
	label: string;
	value: NormalizedCubicBezier;
	isCustom?: boolean;
}

export const BUILTIN_PRESETS: (Omit<EasingPreset, "label"> & { labelKey: StaticMessageKey })[] = [
	{ id: "smooth", labelKey: "graph.smooth", value: [0.25, 0.1, 0.25, 1] },
	{ id: "ease-out", labelKey: "graph.easeOut", value: [0, 0, 0.2, 1] },
	{ id: "ease-in", labelKey: "graph.easeIn", value: [0.8, 0, 1, 1] },
	{ id: "ease-in-out", labelKey: "graph.easeInOut", value: [0.4, 0, 0.2, 1] },
	{ id: "pop", labelKey: "graph.pop", value: [0.175, 0.885, 0.32, 1.275] },
	{ id: "linear", labelKey: "graph.linear", value: [0, 0, 1, 1] },
	// The cubic curves as other editors name them (easeInCubic and the rest).
	{ id: "cubic-in", labelKey: "graph.cubicIn", value: [0.32, 0, 0.67, 0] },
	{ id: "cubic-out", labelKey: "graph.cubicOut", value: [0.33, 1, 0.68, 1] },
	{ id: "cubic-in-out", labelKey: "graph.cubicInOut", value: [0.65, 0, 0.35, 1] },
];

/** The curves a keyframe's right-click menu offers, in the order people reach for them. */
export const KEYFRAME_MENU_PRESET_IDS = ["linear", "ease-in", "ease-out", "ease-in-out", "cubic-in", "cubic-out", "cubic-in-out", "smooth", "pop"] as const;
