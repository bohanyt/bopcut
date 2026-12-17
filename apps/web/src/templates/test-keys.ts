import { getElementKeyframes } from "@/animation";
import type { TimelineElement } from "@/timeline";

/** The moments a clip has keyframes at, each once, in order. */
export const getChannelKeys = ({ animations }: TimelineElement): number[] =>
	[...new Set<number>(getElementKeyframes({ animations }).map(({ time }) => time))].sort((a, b) => a - b);
