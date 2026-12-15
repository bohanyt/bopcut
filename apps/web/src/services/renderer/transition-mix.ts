// Transitions the compositor mixes (a wipe, a circle, ...: timeline/transition-types.ts, MIX_TYPES). The
// scene builder marks each clip's nodes with the clip's id, and a mixed part's nodes with what they mix
// into; the resolver works out how far each part is at the frame's time; the frame builder then draws the
// part and the clip after the cut as one transition item (compositor/frame-descriptor.ts).
import { getBezierPoint } from "@/animation/bezier";
import type { TimelineElement } from "@/timeline";
import { transitionPartType } from "@/timeline/transition-link";
import { isMixType, MIX_CURVE_PARAM, type MixType, mixShaderParams, readMixCurve, readMixSettings } from "@/timeline/transition-types";
import type { FrameRate } from "opencut-wasm";
import { TICKS_PER_SECOND } from "@/wasm";
import type { AnyBaseNode } from "./nodes/base-node";

export type TransitionMix = {
	kind: MixType;
	/** The numbers the kind's shader reads. */
	params: number[];
	/** The id of the clip after the cut. */
	into: string;
	curve: [number, number, number, number] | null;
	/** The part's start and length, in ticks of its scene. */
	start: number;
	duration: number;
};

const elementIds = new WeakMap<AnyBaseNode, string>();
const mixes = new WeakMap<AnyBaseNode, TransitionMix>();
const progresses = new WeakMap<AnyBaseNode, number>();

/** What a mixed part mixes, from the part; undefined for every other element. */
export function transitionMixOf(element: TimelineElement): TransitionMix | undefined {
	const kind = transitionPartType(element);
	if (!isMixType(kind) || element.transitionOf === undefined) return undefined;
	return {
		kind,
		params: mixShaderParams(kind, readMixSettings(kind, element.params)),
		into: element.transitionOf,
		curve: readMixCurve(element.params?.[MIX_CURVE_PARAM]),
		start: element.startTime,
		duration: element.duration,
	};
}

/** Marks the nodes built for `element`: its id, and what it mixes when it is a mixed part. */
export function markElementNodes(nodes: readonly AnyBaseNode[], element: TimelineElement): void {
	const mix = transitionMixOf(element);
	for (const node of nodes) {
		elementIds.set(node, element.id);
		if (mix) mixes.set(node, mix);
	}
}

export const nodeElementId = (node: AnyBaseNode): string | undefined => elementIds.get(node);
export const nodeTransitionMix = (node: AnyBaseNode): TransitionMix | undefined => mixes.get(node);
/** How far the mixed part `node` is at the frame last resolved (0 to 1, eased). */
export const nodeMixProgress = (node: AnyBaseNode): number => progresses.get(node) ?? 0;

/** Works out how far the mixed part `node` is at `time` (ticks of its scene); other nodes are left alone. */
export function resolveMixProgress(node: AnyBaseNode, time: number, fps: FrameRate | undefined): void {
	const mix = mixes.get(node);
	if (!mix) return;
	const frameTicks = fps ? (TICKS_PER_SECOND * fps.denominator) / fps.numerator : TICKS_PER_SECOND / 30;
	progresses.set(node, transitionProgress({ time, start: mix.start, duration: mix.duration, frameTicks, curve: mix.curve }));
}

/**
 * How far a transition is at `time`: 0 on its first frame and 1 on its last (also after a trim made it
 * shorter), shaped by its curve.
 */
export function transitionProgress({ time, start, duration, frameTicks, curve }: {
	time: number;
	start: number;
	duration: number;
	frameTicks: number;
	curve: readonly [number, number, number, number] | null;
}): number {
	const span = Math.max(1, duration - frameTicks);
	const linear = Math.min(1, Math.max(0, (time - start) / span));
	return curve ? easeAlong(curve, linear) : linear;
}

/** The cubic-bezier `curve` (x1, y1, x2, y2) at `x`. */
export function easeAlong([x1, y1, x2, y2]: readonly [number, number, number, number], x: number): number {
	if (x <= 0) return 0;
	if (x >= 1) return 1;
	let lower = 0;
	let upper = 1;
	for (let step = 0; step < 24; step++) {
		const middle = (lower + upper) / 2;
		if (getBezierPoint({ progress: middle, p0: 0, p1: x1, p2: x2, p3: 1 }) < x) lower = middle;
		else upper = middle;
	}
	return getBezierPoint({ progress: (lower + upper) / 2, p0: 0, p1: y1, p2: y2, p3: 1 });
}
