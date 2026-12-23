// The face-follow op: a clip behind a canvas-locked window (split-layout's facecam) zooms in and moves so
// the face stays at the window's centre, and any other video clip fills the frame and moves so the face
// stays at its centre, with editable position keys. The editor reads the clip's frames and follows the
// point before the draft runs (bridge-drafts); this op writes what it found, also on the pieces cuts split off
// the clip, before this draft or in it.
import type { DraftContext, OpOf } from "./context";
import { assertNotStale } from "../stale";
import { canFollowFace, followedElement, planForClip } from "@/reframe/follow-trace";
import { lockedElementIds } from "@/timeline/lock";
import { piecesOf } from "@/timeline/range-cut";
import { orderedTracks } from "../scene-graph";

const FIELDS = ["params.transform.positionX", "params.transform.positionY", "params.transform.scaleX", "params.transform.scaleY", "params.transform.rotate", "keyframes"];

export function faceFollowOp(ctx: DraftContext, op: OpOf<"face-follow">, result: any): void {
	const { rootSceneId, base, now, touched, editTracks, find, address } = ctx;
	const hit = find(op.match);
	if (hit.sceneId !== rootSceneId) throw new Error("face-follow works on the root timeline");
	if (!canFollowFace(hit.element)) throw new Error("face-follow needs a video clip");
	const found = ctx.followOf?.(op);
	if (found === undefined) {
		throw new Error("face-follow: the clip was not followed; it must be on the timeline before this draft (make a split layout or a Mix in an earlier draft), with its media loaded");
	}
	if (typeof found === "string") throw new Error(`face-follow: ${found}`);
	const plan = planForClip(hit.element, found);
	if (!plan) throw new Error("face-follow: the clip changed in this draft, so its face is not known there; put face-follow before the other ops");
	// It sets the zoom and replaces the position keys: stale when the person moved, zoomed or keyed the clip since the snapshot.
	assertNotStale({ base, now, sceneId: hit.sceneId, element: hit.element, fields: FIELDS, scenes: ctx.list });
	const followed = new Map([[hit.element.id, followedElement(hit.element, plan)]]);
	const plans = [{ seconds: hit.element.duration, lost: plan.lostShare }];
	const skipped: string[] = [];
	const locked = lockedElementIds(ctx.sceneOf(hit.sceneId).tracks);
	for (const piece of piecesOf(hit.track, hit.element).slice(1)) {
		const own = planForClip(piece, found);
		try {
			if (!own || locked.has(piece.id)) throw new Error("not followed, or locked");
			assertNotStale({ base, now, sceneId: hit.sceneId, element: piece, fields: FIELDS, scenes: ctx.list });
			followed.set(piece.id, followedElement(piece, own));
			plans.push({ seconds: piece.duration, lost: own.lostShare });
		} catch {
			// The person placed or locked it, or it shows another part of the recording: it stays as it is.
			skipped.push(piece.agentId ?? piece.id);
		}
	}
	editTracks(hit.sceneId, (tracks) => {
		const track = orderedTracks(tracks).find((t) => t.id === hit.track.id) as { elements: unknown[] } | undefined;
		if (!track) throw new Error("face-follow: the clip's track is gone");
		track.elements = track.elements.map((element) => followed.get((element as { id: string }).id) ?? element);
	}, { noRipple: true });
	const lost = plans.reduce((sum, each) => sum + each.lost * each.seconds, 0) / plans.reduce((sum, { seconds }) => sum + seconds, 0);
	result.follow = { keys: plan.keys.length, zoom: Math.round(plan.zoom * 1000) / 1000, lost: Math.round(lost * 1000) / 1000, fills: !plan.inWindow, ...(followed.size > 1 && { clips: followed.size }), ...(skipped.length > 0 && { skipped }) };
	for (const elementId of followed.keys()) touched.push({ sceneId: hit.sceneId, elementId });
	address(result, "element", hit.sceneId, hit.element.id);
}
