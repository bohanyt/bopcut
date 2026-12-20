// The follow-point op: a clip stays on a point of a video's picture, as with "A point in a video…" in the editor
// (attach/point-plan). The point was followed through the video before the draft ran (point-follow-prep).
import { elementsById } from "@/attach/follow";
import { alongPaths } from "@/attach/point-growth";
import { type PointRefusal, isVideo, pointTimes, sharedTime, withPoint } from "@/attach/point-plan";
import { hasPlace } from "@/attach/links";
import type { TimelineElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { keepOf, videoTiming } from "../point-follow-prep";
import { orderedTracks, resolveMatch } from "../scene-graph";
import { assertNotStale } from "../stale";
import type { DraftContext, OpOf } from "./context";

const REFUSALS: Record<PointRefusal, string> = {
	gone: "only clips with a place in the picture can follow a point, not audio or adjustment layers",
	loop: "the video follows this clip already: it would follow itself",
	tooSmall: "the video is shrunk to nothing at that moment; give another `at`",
};
/** With the point out of sight for more of the time than this, it was not the one that was meant. */
const MOSTLY = 0.9;
const to2 = (value: number) => Math.round(value * 100) / 100;
const seconds = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;

export function followPointOp(ctx: DraftContext, op: OpOf<"follow-point">, result: any): void {
	const { rootSceneId, base, now, touched, editTracks, find, address, canvas, fps } = ctx;
	const refuse: (why: string) => never = (why) => { throw new Error(`follow-point: ${why}`); };
	const hit = find(op.match);
	// The video is only looked at: it can be locked.
	const named = resolveMatch(ctx.list, rootSceneId, op.video);
	if ("error" in named) return refuse(`video: ${named.error}`);
	const film = named.hit;
	if (hit.sceneId !== rootSceneId || film.sceneId !== rootSceneId) refuse("both clips must be on the root timeline");
	const scene = ctx.list.find(({ id }) => id === rootSceneId)!;
	if (scene.space === "3d") refuse("not in a 3D scene");
	if (!hasPlace(hit.element)) refuse(REFUSALS.gone);
	if (!isVideo(film.element)) refuse("`video` must name a video clip");
	if (hit.element.id === film.element.id) refuse(REFUSALS.loop);
	const plan = ctx.pointOf?.(op);
	if (plan === undefined) return refuse("the point was not followed; the video must be on the timeline before this draft, and the clip there too or added by this draft with a start");
	if (typeof plan === "string") return refuse(plan);
	if (videoTiming(film.element) !== plan.timing) refuse("this draft moved, cut or retimed the video; follow the point in the next draft");
	// The clip's place (and size and turn) changes, and the point was read off the video as it was in the snapshot.
	const along = alongPaths({ size: op.size ? 1 : undefined, turn: op.turn ? 0 : undefined });
	assertNotStale({ base, now, sceneId: hit.sceneId, element: hit.element, fields: ["params.transform.positionX", "params.transform.positionY", ...along.map((path) => `params.${path}`), "keyframes", "attachTo"], scenes: ctx.list });
	assertNotStale({ base, now, sceneId: film.sceneId, element: film.element, fields: ["start", "duration", "trimStart", "retime"], scenes: ctx.list });

	const keep = keepOf(op, fps) as number | undefined;
	const again = keep !== undefined;
	if (again && !(hit.element.attachedTo?.offset && hit.element.attachedTo.to.includes(film.element.id))) refuse("`from` is for a clip that follows a point of this video already; leave it out to start anew");
	const pick = { follower: hit.element.id, video: film.element.id, at: plan.at, point: plan.point, again, ...(again && { keep }), ...(op.offset && { offset: op.offset }), size: op.size, turn: op.turn, since: plan.since };
	const times = pointTimes({ tracks: scene.tracks, pick, fps });
	if (!times) return refuse("the two clips are not both there at `at`");
	const seen = [...times.before, times.at, ...times.after].map((time) => {
		const place = plan.seen.get(time);
		return place ? { time, ...place } : refuse("this draft changed when the clip is there; give it its start and duration where it is added, or follow the point in the next draft");
	});
	const done = withPoint({ tracks: scene.tracks, pick, seen, media: plan.media, canvas });
	if (typeof done === "string") return refuse(REFUSALS[done]);
	if (done.lostShare > MOSTLY) refuse("the point was lost right away; point at something sharper, or check that `at` is the moment the picture was read at");

	const before = elementsById(scene.tracks), after = elementsById(done.tracks);
	editTracks(rootSceneId, (tracks) => {
		for (const track of orderedTracks(tracks)) {
			const elements = track.elements as TimelineElement[];
			for (const [index, { id }] of elements.entries()) if (after.get(id) !== before.get(id)) elements[index] = after.get(id)!;
		}
	}, { noRipple: true });
	const { to } = sharedTime(hit.element, film.element);
	result.follow = {
		keys: done.keys, range: [seconds(seen[0].time), seconds(to)], lost: done.lost.map(({ from, to }) => [seconds(from), seconds(to)]),
		lostShare: Math.round(done.lostShare * 1000) / 1000, travel: done.travel, ...(done.size && { size: done.size.map(to2) }), ...(done.turn && { turn: done.turn.map(to2) }), ...(done.replaced && { replaced: true }),
	};
	touched.push({ sceneId: hit.sceneId, elementId: hit.element.id });
	address(result, "element", hit.sceneId, hit.element.id);
}
