// The split-shots op: the matched video clip is split where its picture changes shot, as the editor's
// Split into shots does. The editor (or the server, with ffmpeg) reads the clip's frames and finds the
// cuts before the draft runs (split-shots-prep); this op splits the clip there.
import type { DraftContext, OpOf } from "./context";
import { assertNotStale } from "../stale";
import { sameAsRead } from "../split-shots-prep";
import { followClipLinks } from "@/timeline/caption-link";
import { agentIdsOf, freeAgentId } from "@/timeline/range-cut";
import { isTransitionPart } from "@/timeline/transition-link";
import { splitClipAtTimes } from "@/timeline/scene-cuts";
import { generateUUID } from "@/utils/id";
import { TICKS_PER_SECOND } from "@/wasm";

export function splitShotsOp(ctx: DraftContext, op: OpOf<"split-shots">, result: any): void {
	const { rootSceneId, base, now, touched, pieces, editTracks, find, addresses } = ctx;
	const hit = find(op.match);
	if (hit.sceneId !== rootSceneId) throw new Error("split-shots works on the root timeline");
	if (hit.element.type !== "video") throw new Error("split-shots needs a video clip");
	const clip = hit.element;
	// The editor does not offer it there either: the part's shots are its clip's.
	if (isTransitionPart(clip)) throw new Error("split-shots: that is a transition part; match the clip it belongs to");
	const plan = ctx.shotsOf?.(op);
	if (plan === undefined) {
		throw new Error("split-shots: the clip's frames were not read; it must be on the timeline before this draft, with its media loaded");
	}
	if (typeof plan === "string") throw new Error(`split-shots: ${plan}`);
	// The cuts are where the shots changed when the frames were read: an earlier op of this draft that moved,
	// trimmed or sped up the clip moved them.
	if (!sameAsRead(clip, plan.read)) throw new Error("split-shots: the clip changed before this op (in this draft or since its frames were read); split it in a draft of its own");
	result.found = plan.found;
	result.cuts = plan.cuts.map((at) => at / TICKS_PER_SECOND);
	if (!plan.cuts.length) {
		addresses(result, "parts", [{ sceneId: rootSceneId, elementId: clip.id }]);
		return;
	}
	// Splitting rewrites the clip's span, fades and keyframes: a clip the user changed is left alone.
	assertNotStale({ base, now, sceneId: rootSceneId, element: clip, fields: "all", scenes: ctx.list });
	const split = editTracks(rootSceneId, (tracks) => {
		// Later ops can tell the parts apart: the second and later get agentIds of their own (`~shot2`, …).
		const taken = agentIdsOf(ctx.list.map((scene) => scene.tracks));
		const out = splitClipAtTimes({
			tracks, trackId: hit.track.id, elementId: clip.id, times: plan.cuts, newId: generateUUID,
			partOf: (part, index) => (index > 0 && clip.agentId ? { ...part, agentId: freeAgentId(`${clip.agentId}~shot${index + 1}`, taken) } : part),
		});
		if (!out) throw new Error("split-shots: the clip could not be split there");
		// Its captions and transitions follow the parts, as after the editor's split.
		const followed = followClipLinks({ before: { ...tracks }, after: out.tracks });
		tracks.overlay = followed.overlay;
		tracks.main = followed.main;
		tracks.audio = followed.audio;
		return out;
	}, { noRipple: true });
	const refs = split.parts.map((elementId) => ({ sceneId: rootSceneId, elementId }));
	touched.push(...refs);
	// Each part has a new cut at its start or end (#1161).
	split.parts.forEach((elementId, index) => pieces.push({ sceneId: rootSceneId, elementId, ...(index > 0 && { from: clip.id }) }));
	addresses(result, "parts", refs);
}
