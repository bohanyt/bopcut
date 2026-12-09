// The face-follow op: a clip behind a canvas-locked window (split-layout's facecam) zooms in and moves so
// the face stays at the window's centre, and any other video clip fills the frame and moves so the face
// stays at its centre, with editable position keys. The editor reads the clip's frames and follows the
// point before the draft runs (bridge-drafts); this op writes what it found.
import type { DraftContext, OpOf } from "./context";
import { assertNotStale } from "../stale";
import { canFollowFace, followedElement } from "@/reframe/follow-trace";
import { orderedTracks } from "../scene-graph";

const FIELDS = ["params.transform.positionX", "params.transform.positionY", "params.transform.scaleX", "params.transform.scaleY", "params.transform.rotate", "keyframes"];

export function faceFollowOp(ctx: DraftContext, op: OpOf<"face-follow">, result: any): void {
	const { rootSceneId, base, now, touched, editTracks, find, address } = ctx;
	const hit = find(op.match);
	if (hit.sceneId !== rootSceneId) throw new Error("face-follow works on the root timeline");
	if (!canFollowFace(hit.element)) throw new Error("face-follow needs a video clip");
	const plan = ctx.followOf?.(op);
	if (plan === undefined) {
		throw new Error("face-follow: the clip was not followed; it must be on the timeline before this draft (make a split layout or a Mix in an earlier draft), with its media loaded");
	}
	if (typeof plan === "string") throw new Error(`face-follow: ${plan}`);
	// It sets the zoom and replaces the position keys: stale when the person moved, zoomed or keyed the clip since the snapshot.
	assertNotStale({ base, now, sceneId: hit.sceneId, element: hit.element, fields: FIELDS, scenes: ctx.list });
	const followed = followedElement(hit.element, plan);
	editTracks(hit.sceneId, (tracks) => {
		const track = orderedTracks(tracks).find((t) => t.id === hit.track.id) as { elements: unknown[] } | undefined;
		if (!track) throw new Error("face-follow: the clip's track is gone");
		track.elements[hit.index] = followed;
	}, { noRipple: true });
	result.follow = { keys: plan.keys.length, zoom: Math.round(plan.zoom * 1000) / 1000, lost: Math.round(plan.lostShare * 1000) / 1000, fills: !plan.inWindow };
	touched.push({ sceneId: hit.sceneId, elementId: hit.element.id });
	address(result, "element", hit.sceneId, hit.element.id);
}
