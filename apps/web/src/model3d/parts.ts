// Parts of a 3D model, moved on their own: every named node of the file (a character's arm, a lock's
// shackle) takes `part.<node>.<channel>` params on the clip, keyframable like any other. They apply on
// top of the file's own animation and pose: a position offset in the node's parent space, a turn in
// degrees about the node's own axes, and a scale. Node names are the file's, as three.js reads them
// (spaces become `_`; `.`, `:`, `/`, `[` and `]` are dropped; repeats get `_1`, `_2`), so a key never
// has a dot inside the name.
import type { ElementParamDefinition } from "@/params/registry";
import type { ParamValues } from "@/params";

export const PART_CHANNELS = ["positionX", "positionY", "positionZ", "rotationX", "rotationY", "rotationZ", "scale"] as const;
export type PartChannel = (typeof PART_CHANNELS)[number];
export type PartOffset = { position: [number, number, number]; rotation: [number, number, number]; scale: number };

const KEY = /^part\.(.+)\.(positionX|positionY|positionZ|rotationX|rotationY|rotationZ|scale)$/;

export const partParamKey = (name: string, channel: PartChannel) => `part.${name}.${channel}`;

/** The node and channel of a part param key, or null for any other key. */
export function parsePartKey(key: string): { name: string; channel: PartChannel } | null {
	const match = KEY.exec(key);
	return match ? { name: match[1], channel: match[2] as PartChannel } : null;
}

/** The parts a clip moves: those with keyframes, or a value that differs from rest. */
export function movedParts({ params, animations }: { params: object; animations?: object }): Set<string> {
	return new Set([...partOffsets(params as ParamValues).keys(), ...Object.keys(animations ?? {}).flatMap((key) => parsePartKey(key)?.name ?? [])]);
}

const LABELS = {
	positionX: "params.partPositionX", positionY: "params.partPositionY", positionZ: "params.partPositionZ",
	rotationX: "params.rotationX", rotationY: "params.rotationY", rotationZ: "params.rotationZ", scale: "params.partScale",
} as const;

/** The param of one channel of a part: 0 offsets and turns, a scale of 1. */
export function partParamDefinition(name: string, channel: PartChannel): ElementParamDefinition {
	const key = partParamKey(name, channel);
	if (channel === "scale") return { key, labelKey: LABELS.scale, type: "number", default: 1, min: 0, max: 20, step: 0.01, slider: { min: 0, max: 3, detent: 1 } };
	if (channel.startsWith("rotation")) return { key, labelKey: LABELS[channel], type: "number", default: 0, min: -3600, max: 3600, step: 1, slider: { min: -180, max: 180, detent: 0 } };
	return { key, labelKey: LABELS[channel], type: "number", default: 0, min: -100_000, max: 100_000, step: 0.01 };
}

/** The parts a clip moves, from its (already resolved) params: only those that differ from rest. */
export function partOffsets(params: ParamValues): Map<string, PartOffset> {
	const parts = new Map<string, PartOffset>();
	for (const [key, value] of Object.entries(params)) {
		const part = parsePartKey(key);
		if (!part || typeof value !== "number" || !Number.isFinite(value)) continue;
		if (part.channel === "scale" ? value === 1 : value === 0) continue;
		let offset = parts.get(part.name);
		if (!offset) parts.set(part.name, offset = { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 });
		const axis = part.channel.endsWith("X") ? 0 : part.channel.endsWith("Y") ? 1 : 2;
		if (part.channel === "scale") offset.scale = Math.max(0, value);
		else if (part.channel.startsWith("rotation")) offset.rotation[axis] = (value * Math.PI) / 180;
		else offset.position[axis] = value;
	}
	return parts;
}
