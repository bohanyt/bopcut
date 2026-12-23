// The split-layout op: the game on top and the facecam below, from one video clip.
import type { DraftContext, OpOf } from "./context";
import { TICKS_PER_SECOND } from "@/wasm";
import { resolveMatch } from "../scene-graph";
import { isFraction, seenPart } from "../seen-point";
import { assertNotStale } from "../stale";
import { SPLIT_LIMITS, buildSplitLayout, gameCrop } from "@/reframe/split-layout";

/** The facecam given as the part of the frame it was seen in: the frame of before this draft, which is what was looked at. */
function seenFacecam({ before, rootSceneId, canvas }: DraftContext, op: OpOf<"split-layout">, media: { width: number; height: number }) {
	if (op.facecam !== undefined) throw new Error("split-layout: give seen (in the frame) or facecam (in the clip's own picture), not both");
	const found = resolveMatch(before, rootSceneId, op.match);
	if (!("hit" in found)) throw new Error("split-layout: seen is for a clip that was on the timeline before this draft; give facecam instead");
	const clip = found.hit.element;
	const at = op.at ?? clip.startTime / TICKS_PER_SECOND;
	const seconds = at - clip.startTime / TICKS_PER_SECOND;
	if (!Number.isFinite(at) || seconds < 0 || seconds > clip.duration / TICKS_PER_SECOND) throw new Error("split-layout: at must be a second of the timeline inside the clip");
	const part = seenPart({ seen: op.seen, clip, media, canvas, seconds });
	if (typeof part === "string") throw new Error(`split-layout: ${part}`);
	return part;
}

export function splitLayoutOp(ctx: DraftContext, op: OpOf<"split-layout">, result: any): void {
	const { rootSceneId, canvas, base, now, sizeOf, touched, editTracks, find, address } = ctx;
	const hit = find(op.match);
	if (hit.sceneId !== rootSceneId) throw new Error("split-layout works on the root timeline");
	if (hit.element.type !== "video") throw new Error("split-layout needs a video clip");
	if (canvas.height <= canvas.width) throw new Error("split-layout needs a vertical canvas such as 1080×1920; the project is landscape");
	const size = sizeOf?.(hit.element.mediaId);
	if (!size?.width || !size.height) throw new Error("split-layout: the clip's picture size is not known yet; retry once its media has loaded");
	const facecam = op.seen === undefined ? op.facecam : seenFacecam(ctx, op, size);
	if (!facecam || ![facecam.x, facecam.y, facecam.width, facecam.height].every(isFraction) ||
		facecam.width < 0.02 || facecam.height < 0.02 || facecam.x + facecam.width > 1.0001 || facecam.y + facecam.height > 1.0001) {
		throw new Error("split-layout: facecam must be {x, y, width, height} in fractions of the clip's picture, inside it; or give seen {x, y, width, height}, in fractions of the frame that get_frames shows");
	}
	if (op.split !== undefined && !(typeof op.split === "number" && op.split >= SPLIT_LIMITS.min && op.split <= SPLIT_LIMITS.max)) {
		throw new Error(`split-layout: split is the game's share of the height, from ${SPLIT_LIMITS.min} to ${SPLIT_LIMITS.max}`);
	}
	if (op.gameX !== undefined && !isFraction(op.gameX)) throw new Error("split-layout: gameX is the left edge of the game's crop, from 0 to 1");
	if (ctx.keep && hit.element.agentId) assertNotStale({ base, now, sceneId: hit.sceneId, element: hit.element, fields: ["params.transform.positionX", "params.transform.positionY", "params.transform.scaleX", "params.transform.scaleY", "params.transform.rotate"], scenes: ctx.list });
	const camId = `${hit.element.agentId ?? hit.element.id}~facecam`;
	const layout = editTracks(rootSceneId, (tracks) => {
		const built = buildSplitLayout({
			tracks, clip: { trackId: hit.track.id, elementId: hit.element.id }, facecam: { ...facecam }, split: op.split,
			game: gameCrop({ media: size, canvas, split: op.split, facecam, gameX: op.gameX }),
			media: size, canvas, names: { facecamTrack: "Facecam", facecamClip: (name) => `${name} (facecam)` }, facecamAgentId: camId,
		});
		if (!built) throw new Error("split-layout: the clip could not be split");
		Object.assign(tracks, built.tracks);
		return built;
	}, { noRipple: true });
	touched.push({ sceneId: rootSceneId, elementId: layout.game.elementId }, { sceneId: rootSceneId, elementId: layout.facecam.elementId });
	result.facecam = { agentId: camId, trackId: layout.facecam.trackId };
	address(result, "element", rootSceneId, layout.game.elementId);
}
