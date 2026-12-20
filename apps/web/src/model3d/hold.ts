// A hand of a 3D character that holds a part of the same model: `hold.<hand>.<channel>` params on the clip.
// The arm follows the part on every frame, after the file's animation and every moved part (see hold-solver).
// Only a clip with a part to hold (`object`) has a hold. Names are the parts' own (see parts).
import type { ElementParamDefinition } from "@/params/registry";
import type { ParamValues } from "@/params";

const NAMES = ["object", "forearm", "upperArm"] as const;
/** The numbers of a hold, all with keyframes. */
export const HOLD_NUMBERS = ["positionX", "positionY", "positionZ", "elbow", "strength"] as const;
export type HoldChannel = (typeof NAMES)[number] | (typeof HOLD_NUMBERS)[number];

export type Hold = {
	hand: string;
	/** The part it holds. */
	object: string;
	/** The arm's two parts, each turning at its own origin; "": the two parts above the hand. */
	forearm: string;
	upperArm: string;
	/** Where on that part the hand's own origin (the wrist) is, in the part's own space. */
	point: [number, number, number];
	/** Turns the elbow around the line from the shoulder to the hand, in radians. */
	elbow: number;
	/** 0 (the arm as posed) to 1 (on the part). */
	strength: number;
};

const KEY = /^hold\.(.+)\.(object|forearm|upperArm|positionX|positionY|positionZ|elbow|strength)$/;

export const holdParamKey = (hand: string, channel: HoldChannel) => `hold.${hand}.${channel}`;

/** The hand and channel of a hold's param key, or null for any other key. */
export function parseHoldKey(key: string): { hand: string; channel: HoldChannel } | null {
	const match = KEY.exec(key);
	return match ? { hand: match[1], channel: match[2] as HoldChannel } : null;
}

export const isHoldNumber = (channel: HoldChannel): boolean => (HOLD_NUMBERS as readonly string[]).includes(channel);

export function holdParamDefinition(hand: string, channel: HoldChannel): ElementParamDefinition {
	const key = holdParamKey(hand, channel);
	switch (channel) {
		case "object": return { key, labelKey: "params.holdObject", type: "text", default: "", keyframable: false };
		case "forearm": return { key, labelKey: "params.holdForearm", type: "text", default: "", keyframable: false };
		case "upperArm": return { key, labelKey: "params.holdUpperArm", type: "text", default: "", keyframable: false };
		case "elbow": return { key, labelKey: "params.holdElbow", type: "number", default: 0, min: -3600, max: 3600, step: 1, slider: { min: -180, max: 180, detent: 0 } };
		case "strength": return { key, labelKey: "params.holdStrength", type: "number", default: 1, min: 0, max: 1, step: 0.01, slider: { min: 0, max: 1 } };
		default: return { key, labelKey: `params.hold${channel[0].toUpperCase()}${channel.slice(1)}` as "params.holdPositionX", type: "number", default: 0, min: -100_000, max: 100_000, step: 0.01 };
	}
}

/** The holds of a clip, from its (already resolved) params; undefined without one, so other clips cost nothing. */
export function modelHolds(params: ParamValues): Hold[] | undefined {
	let holds: Hold[] | undefined;
	for (const [key, object] of Object.entries(params)) {
		const found = parseHoldKey(key);
		if (found?.channel !== "object" || typeof object !== "string" || !object) continue;
		const { hand } = found;
		const number = (channel: HoldChannel, fallback: number) => {
			const value = params[holdParamKey(hand, channel)];
			return typeof value === "number" && Number.isFinite(value) ? value : fallback;
		};
		const name = (channel: HoldChannel) => {
			const value = params[holdParamKey(hand, channel)];
			return typeof value === "string" ? value : "";
		};
		const strength = Math.max(0, Math.min(1, number("strength", 1)));
		if (strength === 0) continue;
		(holds ??= []).push({
			hand, object, forearm: name("forearm"), upperArm: name("upperArm"), strength,
			point: [number("positionX", 0), number("positionY", 0), number("positionZ", 0)],
			elbow: (number("elbow", 0) * Math.PI) / 180,
		});
	}
	return holds;
}

/** The parts a clip's holds name: the hands that hold something, and all of them with their arms and what they hold. */
export function heldParts(params: object): { hands: Set<string>; all: Set<string> } {
	const hands = new Set<string>(), all = new Set<string>();
	for (const [key, value] of Object.entries(params)) {
		const found = parseHoldKey(key);
		if (!found || isHoldNumber(found.channel) || typeof value !== "string" || !value) continue;
		if (!(params as ParamValues)[holdParamKey(found.hand, "object")]) continue;
		hands.add(found.hand);
		all.add(found.hand).add(value);
	}
	return { hands, all };
}
