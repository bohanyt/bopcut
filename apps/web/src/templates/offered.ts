import type { TimelineElement } from "@/timeline";

const HELD: ReadonlySet<TimelineElement["type"]> = new Set<TimelineElement["type"]>(["text", "graphic", "sticker", "effect"]);

/**
 * Whether the clip menu offers to save these clips as a template: one compound clip (`isMulticam` says which are
 * recordings instead), or clips with one among them that a template can hold. What is in the way is said then.
 */
export const offersTemplate = (clips: readonly TimelineElement[], isMulticam: (clip: TimelineElement) => boolean): boolean =>
	(clips.length === 1 && clips[0].type === "compound" ? !isMulticam(clips[0]) : clips.some(({ type }) => HELD.has(type)));
