// Parts of a 3D model, moved on their own: every named node of the file (a character's arm, a lock's
// shackle) takes `part.<node>.<channel>` params on the clip, keyframable like any other. They apply on
// top of the file's own animation and pose: a position offset in the node's parent space, a turn in
// degrees about the node's own axes, and a scale. A hidden part (`visible`: false) is not drawn and casts no
// shadow, with everything below it. In a 3D scene a part can be wet (`wet`, `puddles`: a floor that mirrors what
// stands on it, see SceneWet in space3d/lights.ts). Node names are the file's, as three.js reads them
// (spaces become `_`; `.`, `:`, `/`, `[` and `]` are dropped; repeats get `_1`, `_2`), so a key never
// has a dot inside the name.
import type { ElementParamDefinition } from "@/params/registry";
import type { ParamValues } from "@/params";
import { holdParamDefinition, parseHoldKey } from "./hold";

export const PART_CHANNELS = ["visible", "positionX", "positionY", "positionZ", "rotationX", "rotationY", "rotationZ", "scale"] as const;
/** How wet a part's surface is, and how much of that is in puddles: each 0 to 1. Not for the letters of a 3D text. */
export const PART_SURFACE = ["wet", "puddles"] as const;
export type PartChannel = (typeof PART_CHANNELS)[number] | (typeof PART_SURFACE)[number];
export type PartOffset = {
	position: [number, number, number]; rotation: [number, number, number]; scale: number; /** Not drawn, nor anything below it. */ hidden?: true;
	/** Wet, with everything below it: only a 3D scene draws that. */
	wet?: number; puddles?: number;
};

const KEY = /^part\.(.+)\.(visible|positionX|positionY|positionZ|rotationX|rotationY|rotationZ|scale|wet|puddles)$/;

export const partParamKey = (name: string, channel: PartChannel) => `part.${name}.${channel}`;

/** The node and channel of a part param key, or null for any other key. */
export function parsePartKey(key: string): { name: string; channel: PartChannel } | null {
	const match = KEY.exec(key);
	return match ? { name: match[1], channel: match[2] as PartChannel } : null;
}

/** The param of a part's channel (`part.<node>.<channel>`) or of a hand that holds one (`hold.<hand>.<channel>`), or null for any other key. */
export function modelPartParam(key: string): ElementParamDefinition | null {
	const part = parsePartKey(key);
	if (part) return partParamDefinition(part.name, part.channel);
	const hold = parseHoldKey(key);
	return hold && holdParamDefinition(hold.hand, hold.channel);
}

/** The parts a clip moves: those with keyframes, or a value that differs from rest. */
export function movedParts({ params, animations }: { params: object; animations?: object }): Set<string> {
	return new Set([...partOffsets(params as ParamValues).keys(), ...Object.keys(animations ?? {}).flatMap((key) => parsePartKey(key)?.name ?? [])]);
}

const LABELS = {
	visible: "params.partVisible",
	positionX: "params.partPositionX", positionY: "params.partPositionY", positionZ: "params.partPositionZ",
	rotationX: "params.rotationX", rotationY: "params.rotationY", rotationZ: "params.rotationZ", scale: "params.partScale",
	wet: "params.groundWet", puddles: "params.groundPuddles",
} as const;

/** The param of one channel of a part: shown, 0 offsets and turns, a scale of 1. Shown or hidden has nothing in between: its keyframes hold. */
export function partParamDefinition(name: string, channel: PartChannel): ElementParamDefinition {
	const key = partParamKey(name, channel);
	if (channel === "visible") return { key, labelKey: LABELS.visible, type: "boolean", default: true };
	if (channel === "wet" || channel === "puddles") return { key, labelKey: LABELS[channel], type: "number", default: 0, min: 0, max: 1, step: 0.01, slider: {} };
	if (channel === "scale") return { key, labelKey: LABELS.scale, type: "number", default: 1, min: 0, max: 20, step: 0.01, slider: { min: 0, max: 3, detent: 1 } };
	if (channel.startsWith("rotation")) return { key, labelKey: LABELS[channel], type: "number", default: 0, min: -3600, max: 3600, step: 0.1, slider: { min: -180, max: 180, step: 1, detent: 0 } };
	// A pupil goes 0.003 to the side, and a small file is not a unit high.
	return { key, labelKey: LABELS[channel], type: "number", default: 0, min: -100_000, max: 100_000, step: 0.0001, scrubPerPixel: 0.005 };
}

/** The parts a clip moves, from its (already resolved) params: only those that differ from rest. */
export function partOffsets(params: ParamValues): Map<string, PartOffset> {
	const parts = new Map<string, PartOffset>();
	for (const [key, value] of Object.entries(params)) {
		const part = parsePartKey(key);
		if (!part) continue;
		if (part.channel === "visible" ? value !== false : typeof value !== "number" || !Number.isFinite(value) || value === (part.channel === "scale" ? 1 : 0)) continue;
		let offset = parts.get(part.name);
		if (!offset) parts.set(part.name, offset = { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 });
		if (typeof value !== "number") {
			offset.hidden = true;
			continue;
		}
		if (part.channel === "wet" || part.channel === "puddles") {
			offset[part.channel] = Math.max(0, Math.min(1, value));
			continue;
		}
		const axis = part.channel.endsWith("X") ? 0 : part.channel.endsWith("Y") ? 1 : 2;
		if (part.channel === "scale") offset.scale = Math.max(0, value);
		else if (part.channel.startsWith("rotation")) offset.rotation[axis] = (value * Math.PI) / 180;
		else offset.position[axis] = value;
	}
	return parts;
}
