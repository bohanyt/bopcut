// The kinds of transition the transition op makes (agent/draft-ops/transition.ts), and how each moves
// its parts. A flash or dip is a shape over the cut; every other kind continues the clip before the cut
// on a track above, and that continuation leaves as its kind says. The slides (and the whip) also move
// the clip after the cut in. The mixed kinds (a wipe, a circle, ...) move nothing: the compositor draws
// the continuation and the clip after the cut together through the kind's shader.

export const TRANSITION_TYPES = [
	"flash", "dip",
	"crossfade", "blur",
	"slide-left", "slide-right", "slide-up", "slide-down",
	"zoom-in", "zoom-out", "spin", "whip",
	"wipe", "circle", "cross-zoom", "glitch",
] as const;
export type TransitionType = (typeof TRANSITION_TYPES)[number];

/** A kind the op makes, told from any string (an agent id's ending, a draft's value). */
export const isTransitionType = (type: unknown): type is TransitionType =>
	typeof type === "string" && (TRANSITION_TYPES as readonly string[]).includes(type);

/** A kind that continues the clip before the cut (so it needs that clip, and footage past its end). */
export type ContinuationType = Exclude<TransitionType, "flash" | "dip">;

/** Whether the kind continues the clip before the cut. */
export const isContinuationType = (type: unknown): type is ContinuationType => isTransitionType(type) && type !== "flash" && type !== "dip";

type Canvas = { width: number; height: number };

/**
 * How a continuation leaves over the transition, from how the clip before looked as it ended: its
 * opacity and size times these, its position and turn (degrees) plus these, and a blur that grows from
 * none to this (the Blur effect's intensity).
 */
export interface Leaving {
	opacity?: number;
	x?: (canvas: Canvas) => number;
	y?: (canvas: Canvas) => number;
	scale?: number;
	rotate?: number;
	blur?: number;
}

export const LEAVING: Record<ContinuationType, Leaving> = {
	crossfade: { opacity: 0 },
	blur: { opacity: 0, blur: 50 },
	"slide-left": { x: ({ width }) => -width },
	"slide-right": { x: ({ width }) => width },
	"slide-up": { y: ({ height }) => -height },
	"slide-down": { y: ({ height }) => height },
	"zoom-in": { opacity: 0, scale: 1.6 },
	"zoom-out": { opacity: 0, scale: 0.5 },
	spin: { opacity: 0, scale: 0.4, rotate: 180 },
	whip: { x: ({ width }) => -width, blur: 60 },
	// Mixed by the compositor: the continuation itself does not move.
	wipe: {},
	circle: {},
	"cross-zoom": {},
	glitch: {},
};

/**
 * The kinds that also move the clip after the cut in, the way the continuation leaves: the position it
 * animates, and how far from its own place it starts (it ends there when the transition does).
 */
export const SLIDE_IN: Partial<Record<TransitionType, { path: "transform.positionX" | "transform.positionY"; from: (canvas: Canvas) => number }>> = {
	"slide-left": { path: "transform.positionX", from: ({ width }) => width },
	whip: { path: "transform.positionX", from: ({ width }) => width },
	"slide-right": { path: "transform.positionX", from: ({ width }) => -width },
	"slide-up": { path: "transform.positionY", from: ({ height }) => height },
	"slide-down": { path: "transform.positionY", from: ({ height }) => -height },
};

/** `~<kind>` at the end of a part's agent id, the kind captured. */
export const PART_TYPE_SUFFIX = new RegExp(`~(${TRANSITION_TYPES.join("|")})$`);

/** The kinds the compositor mixes with a shader (rust/crates/compositor/src/transitions.rs has the same ids). */
export const MIX_TYPES = ["wipe", "circle", "cross-zoom", "glitch"] as const satisfies readonly ContinuationType[];
export type MixType = (typeof MIX_TYPES)[number];

/** Whether the kind is mixed by the compositor (a wipe, a circle, ...), not moved with keyframes. */
export const isMixType = (type: unknown): type is MixType => typeof type === "string" && (MIX_TYPES as readonly string[]).includes(type);

/** A setting of a mixed kind: one of a few words, or a whole number in a range. */
export type MixSetting =
	| { key: string; kind: "choice"; values: readonly string[]; default: string }
	| { key: string; kind: "range"; min: number; max: number; default: number };

/** Each mixed kind's settings, in order (plain data: the server applies transition ops with no tab open). */
export const MIX_SETTINGS: Record<MixType, readonly MixSetting[]> = {
	wipe: [
		{ key: "direction", kind: "choice", values: ["left", "right", "up", "down"], default: "left" },
		{ key: "feather", kind: "range", min: 0, max: 100, default: 20 },
	],
	circle: [
		{ key: "direction", kind: "choice", values: ["open", "close"], default: "open" },
		{ key: "feather", kind: "range", min: 0, max: 100, default: 30 },
	],
	"cross-zoom": [{ key: "intensity", kind: "range", min: 0, max: 100, default: 40 }],
	glitch: [],
};

export type MixSettings = Record<string, string | number>;

/** Where a part keeps a setting of its mixed kind: the param `transition.<key>`. */
export const mixSettingParam = (key: string) => `transition.${key}`;
/** Where a mixed part keeps its curve: "linear", or "x1,y1,x2,y2". */
export const MIX_CURVE_PARAM = "transition.curve";

/** Why `value` is not a valid `setting`; null when it is. */
export function mixSettingError(type: MixType, setting: MixSetting, value: unknown): string | null {
	if (setting.kind === "choice") {
		return typeof value === "string" && setting.values.includes(value) ? null : `${type} ${setting.key} must be one of ${setting.values.join(", ")}`;
	}
	return typeof value === "number" && Number.isFinite(value) && value >= setting.min && value <= setting.max
		? null
		: `${type} ${setting.key} must be a number from ${setting.min} to ${setting.max}`;
}

/** The settings of a mixed part, from its params: each one it does not have (or has wrong) is the default. */
export function readMixSettings(type: MixType, params: Record<string, unknown> | undefined): MixSettings {
	const settings: MixSettings = {};
	for (const setting of MIX_SETTINGS[type]) {
		const value = params?.[mixSettingParam(setting.key)];
		settings[setting.key] = mixSettingError(type, setting, value) === null ? (value as string | number) : setting.default;
	}
	return settings;
}

const WIPE_DIRECTIONS: Record<string, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

/** The numbers the kind's shader reads, in its order (transitions.rs), from the settings. */
export function mixShaderParams(type: MixType, settings: MixSettings): number[] {
	const number = (key: string) => (typeof settings[key] === "number" ? (settings[key] as number) : 0);
	switch (type) {
		case "wipe":
			return [...(WIPE_DIRECTIONS[settings.direction as string] ?? WIPE_DIRECTIONS.left), number("feather") / 100];
		case "circle":
			return [settings.direction === "close" ? 0 : 1, number("feather") / 100];
		case "cross-zoom":
			return [number("intensity") / 100];
		case "glitch":
			return [];
	}
}

/** A curve as a mixed part keeps it (null: even). */
export function writeMixCurve(curve: readonly [number, number, number, number] | null): string {
	return curve ? curve.map((value) => Math.round(value * 10_000) / 10_000).join(",") : "linear";
}

/** A mixed part's curve from its param (null: even, also for a value it cannot read). */
export function readMixCurve(value: unknown): [number, number, number, number] | null {
	if (typeof value !== "string" || value === "linear") return null;
	const numbers = value.split(",").map(Number);
	return numbers.length === 4 && numbers.every(Number.isFinite) ? (numbers as [number, number, number, number]) : null;
}
