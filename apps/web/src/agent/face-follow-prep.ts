// Before a draft with `face-follow` ops runs, the editor (or the server, with ffmpeg) reads each clip's
// frames and follows the point: the op then writes what was found (draft-ops/face-follow), or fails alone
// with the reason.
import type { FollowFailure, FollowPlan, FrameReader } from "@/reframe/follow-trace";
import { traceFace } from "@/reframe/follow-trace";
import type { VideoElement } from "@/timeline/types";
import { TICKS_PER_SECOND } from "@/wasm";

const REASONS: Record<FollowFailure, string> = {
	"not-video": "the clip is not a video",
	"no-media": "the clip's frames could not be read",
	outside: "point is outside the part of the picture the clip may show (in a split layout, the facecam); look at a frame and point at the nose",
	"no-detail": "too little detail at point to follow; point at the nose or an eye",
	gone: "the clip is gone",
};

const round = (value: number) => Math.round(value * 1000) / 1000;
const fraction = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;

/**
 * What following the face of `op` on `clip` (a root video clip) finds, or why it cannot, as a message.
 * `media` is the size of the clip's picture; `readFrames` reads its frames (null: its file is not there).
 */
export async function followForDraft({ op, clip, media, canvas, readFrames }: {
	op: { point?: unknown; at?: unknown }; clip: VideoElement; media: { width?: number; height?: number } | undefined;
	canvas: { width: number; height: number }; readFrames: FrameReader | null;
}): Promise<FollowPlan | string> {
	const point = op.point as { x?: unknown; y?: unknown } | undefined;
	if (!point || typeof point !== "object" || !fraction(point.x) || !fraction(point.y)) return "point must be {x, y} in fractions of the clip's picture, from its top left";
	const start = clip.startTime / TICKS_PER_SECOND;
	const end = start + clip.duration / TICKS_PER_SECOND;
	const at = op.at === undefined ? start : op.at;
	if (typeof at !== "number" || !Number.isFinite(at) || at < start || at > end) return `at must be root timeline seconds inside the clip, from ${round(start)} to ${round(end)}`;
	if (!readFrames || !media?.width || !media.height) return "the clip's media is not loaded";
	try {
		const plan = await traceFace({
			element: clip, media: { width: media.width, height: media.height }, canvas,
			seed: { x: point.x, y: point.y }, seedLocal: at - start, readFrames,
		});
		return typeof plan === "string" ? REASONS[plan] : plan;
	} catch (error) {
		return `the clip's frames could not be read: ${error instanceof Error ? error.message : String(error)}`;
	}
}
