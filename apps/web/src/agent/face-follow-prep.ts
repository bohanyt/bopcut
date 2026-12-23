// Before a draft with `face-follow` ops runs, the editor (or the server, with ffmpeg) reads each clip's
// frames and follows the point: the op then writes what was found (draft-ops/face-follow), or fails alone
// with the reason.
import type { FollowedClip, FollowFailure, FrameReader } from "@/reframe/follow-trace";
import { traceFaces } from "@/reframe/follow-trace";
import { piecesOf } from "@/timeline/range-cut";
import type { TimelineElement, VideoElement } from "@/timeline/types";
import { TICKS_PER_SECOND } from "@/wasm";
import { isFraction, seenPoint } from "./seen-point";

const REASONS: Record<FollowFailure, string> = {
	"not-video": "the clip is not a video",
	"no-media": "the clip's frames could not be read",
	outside: "point is outside the part of the picture the clip may show (in a split layout, the facecam); look at a frame and point at the nose",
	"no-detail": "too little detail at point to follow; point at the nose or an eye",
	gone: "the clip is gone",
};

const round = (value: number) => Math.round(value * 1000) / 1000;

/**
 * What following the face of `op` on `clip` (a root video clip) and the pieces cuts split off it on its `track`
 * finds, `clip` first, or why it cannot, as a message.
 * `media` is the size of the clip's picture; `readFrames` reads its frames (null: its file is not there).
 */
export async function followForDraft({ op, clip, track, media, canvas, readFrames }: {
	op: { point?: unknown; seen?: unknown; at?: unknown }; clip: VideoElement; track: { elements: readonly TimelineElement[] }; media: { width?: number; height?: number } | undefined;
	canvas: { width: number; height: number }; readFrames: FrameReader | null;
}): Promise<FollowedClip[] | string> {
	const given = op.point as { x?: unknown; y?: unknown } | undefined;
	if (op.seen === undefined && (!given || typeof given !== "object" || !isFraction(given.x) || !isFraction(given.y))) {
		return "point must be {x, y} in fractions of the clip's picture, from its top left; or give seen {x, y}, in fractions of the frame that get_frames shows";
	}
	if (op.seen !== undefined && op.point !== undefined) return "give seen (in the frame) or point (in the clip's own picture), not both";
	const start = clip.startTime / TICKS_PER_SECOND;
	const end = start + clip.duration / TICKS_PER_SECOND;
	const at = op.at === undefined ? start : op.at;
	if (typeof at !== "number" || !Number.isFinite(at) || at < start || at > end) return `at must be root timeline seconds inside the clip, from ${round(start)} to ${round(end)}`;
	if (!readFrames || !media?.width || !media.height) return "the clip's media is not loaded";
	const point = op.seen === undefined ? (given as { x: number; y: number })
		: seenPoint({ seen: op.seen, clip, media: { width: media.width, height: media.height }, canvas, seconds: at - start });
	if (typeof point === "string") return point;
	try {
		const clips = piecesOf(track, clip).sort((a, b) => a.trimStart - b.trimStart);
		const plans = await traceFaces({
			clips, seedClip: clips.indexOf(clip), media: { width: media.width, height: media.height }, canvas,
			seed: { x: point.x, y: point.y }, seedLocal: at - start, readFrames,
		});
		if (typeof plans === "string") return REASONS[plans];
		return clips.map((each, index) => ({ clip: each, plan: plans[index] })).sort((a, b) => Number(b.clip === clip) - Number(a.clip === clip));
	} catch (error) {
		return `the clip's frames could not be read: ${error instanceof Error ? error.message : String(error)}`;
	}
}
