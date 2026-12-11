// The kinds of transition the transition op makes (agent/draft-ops/transition.ts), and how each moves
// its parts. A flash or dip is a shape over the cut; every other kind continues the clip before the cut
// on a track above, and that continuation leaves as its kind says. The slides (and the whip) also move
// the clip after the cut in.

export const TRANSITION_TYPES = [
	"flash", "dip",
	"crossfade", "blur",
	"slide-left", "slide-right", "slide-up", "slide-down",
	"zoom-in", "zoom-out", "spin", "whip",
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
