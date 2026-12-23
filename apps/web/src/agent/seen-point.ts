// A place read off a picture of the timeline (get_frames), as a place in a clip's own picture. A wide video in a tall
// frame shows only a part of itself, or has bars around it: whoever looks at the frame sees other fractions than the
// ones of the video, and used to send those.
import { pointInClip } from "@/effects/green-screen/key-color";
import { getElementBounds } from "@/preview/element-bounds";
import type { TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";

type Size = { width: number; height: number };
const round = (value: number) => Math.round(value * 1e4) / 1e4;
export const isFraction = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;

/** The bounds of `clip` in the frame `seconds` after its start. */
const boundsAt = (clip: TimelineElement, media: Size, canvas: Size, seconds: number) =>
	getElementBounds({ element: clip, canvasSize: canvas, mediaAsset: media, localTime: Math.round(seconds * TICKS_PER_SECOND) });

/** A point of the frame (fractions from its top left) in the clip's own picture, or why it is not there. */
export function seenPoint({ seen, clip, media, canvas, seconds }: { seen: unknown; clip: TimelineElement; media: Size; canvas: Size; seconds: number }): { x: number; y: number } | string {
	const at = seen as { x?: unknown; y?: unknown } | null;
	if (!at || typeof at !== "object" || !isFraction(at.x) || !isFraction(at.y)) return "seen must be {x, y} in fractions of the frame that get_frames shows, from its top left";
	const bounds = boundsAt(clip, media, canvas, seconds);
	const point = bounds && pointInClip(bounds, { x: at.x * canvas.width, y: at.y * canvas.height });
	return point ? { x: round(point.x), y: round(point.y) } : "the clip does not show at seen; look at the picture of that second again";
}

/** The same for a part of the frame, kept inside the clip's picture. */
export function seenPart({ seen, clip, media, canvas, seconds }: { seen: unknown; clip: TimelineElement; media: Size; canvas: Size; seconds: number }): { x: number; y: number; width: number; height: number } | string {
	const part = seen as { x?: unknown; y?: unknown; width?: unknown; height?: unknown } | null;
	if (!part || typeof part !== "object" || !isFraction(part.x) || !isFraction(part.y) || !isFraction(part.width) || !isFraction(part.height)) {
		return "seen must be {x, y, width, height} in fractions of the frame that get_frames shows, from its top left";
	}
	const bounds = boundsAt(clip, media, canvas, seconds);
	if (!bounds?.width || !bounds.height) return "the clip does not show at that second";
	if (bounds.rotation) return "the clip is turned; give facecam, in fractions of its own picture";
	const across = [part.x, part.x + part.width].map((x) => (x * canvas.width - bounds.cx) / bounds.width + 0.5).sort((a, b) => a - b);
	const down = [part.y, part.y + part.height].map((y) => (y * canvas.height - bounds.cy) / bounds.height + 0.5).sort((a, b) => a - b);
	const [left, right, top, bottom] = [...across, ...down].map((value) => round(Math.min(1, Math.max(0, value))));
	if (right - left < 0.02 || bottom - top < 0.02) return "the clip does not show at seen; look at the picture of that second again";
	return { x: left, y: top, width: round(right - left), height: round(bottom - top) };
}
