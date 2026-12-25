// Range ops on the root timeline: cut a range out of every track, freeze a frame.
import type { DraftContext, OpOf } from "./context";
import { secs } from "../elements";
import { freezePoint, freezeStill } from "../freeze";
import { assertNotStale } from "../stale";
import type { TimelineElement } from "@/timeline";
import { freezeFrameTracks } from "@/timeline/freeze-frame";
import { lockedClipError, lockedElementIds } from "@/timeline/lock";
import { agentIdsOf, cutRange, cutRangeBookmarks, freeAgentId } from "@/timeline/range-cut";
import { followClipLinks } from "@/timeline/caption-link";
import { generateUUID } from "@/utils/id";
import { TICKS_PER_SECOND, type MediaTime } from "@/wasm";

const CUT_FIELDS: ReadonlySet<string> = new Set(["op", "start", "end", "onConflict", "take", "force"]);

export function cutOp(ctx: DraftContext, op: OpOf<"cut">, result: any): void {
	const { rootSceneId, fps, base, now, touched, pieces, editTracks, addresses, bookmarksOfRoot, setRootBookmarks } = ctx;
	const unknown = Object.keys(op).filter((key) => !CUT_FIELDS.has(key));
	if (unknown.length) {
		throw new Error(`cut: unknown field${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")}; it takes start and end, and takes that time out of every track. For one clip: set with its duration or trimStart, or delete`);
	}
	if (typeof op.start !== "number" || typeof op.end !== "number" || !Number.isFinite(op.start) || !Number.isFinite(op.end) || op.start < 0 || op.end <= op.start) {
		throw new Error("cut needs start and end in seconds, start < end");
	}
	// On whole frames: the start rounds up and the end down, so what stays on either side is never cut
	// into (and notes and clips after the cut stay on frames).
	const frameTicks = (TICKS_PER_SECOND * fps.denominator) / fps.numerator;
	const start = Math.round(Math.ceil(secs(op.start) / frameTicks - 1e-9) * frameTicks) as MediaTime;
	const end = Math.round(Math.floor(secs(op.end) / frameTicks + 1e-9) * frameTicks) as MediaTime;
	if (end <= start) throw new Error("cut: the range is shorter than a frame");
	let lockedShifted = 0;
	const cut = editTracks(rootSceneId, (tracks) => {
		const out = cutRange({ tracks, start, end, newId: generateUUID, takenAgentIds: agentIdsOf(ctx.list.map((scene) => scene.tracks)) });
		// A locked clip may move up with the timeline, but is never cut away or trimmed.
		const locked = lockedElementIds(tracks);
		const touchedLocked = [...out.removed, ...out.trimmed].find(({ id }) => locked.has(id));
		if (touchedLocked) throw lockedClipError(touchedLocked);
		lockedShifted = out.shifted.filter(({ id }) => locked.has(id)).length;
		// What the user changed since basedOn is never cut away or trimmed by an older draft.
		for (const element of out.removed) assertNotStale({ base, now, sceneId: rootSceneId, element, fields: "all", scenes: ctx.list });
		// Trimming rewrites fades, keyframes and timing: a clip the user changed in any way is left alone.
		for (const element of out.trimmed) assertNotStale({ base, now, sceneId: rootSceneId, element, fields: "all", scenes: ctx.list });
		// A transition goes with the clip it leads into, here and not only at the end of the draft: a
		// transition added earlier in the same draft follows its clip too.
		const followed = followClipLinks({ before: { ...tracks }, after: out.tracks, space: ctx.sceneOf(rootSceneId).space === "3d" });
		tracks.overlay = followed.overlay;
		tracks.main = followed.main;
		tracks.audio = followed.audio;
		return out;
	}, { noRipple: true });
	setRootBookmarks(cutRangeBookmarks(bookmarksOfRoot(), start, end, Math.round(frameTicks) as MediaTime));
	result.start = start / TICKS_PER_SECOND;
	result.end = end / TICKS_PER_SECOND;
	for (const element of cut.kept) {
		touched.push({ sceneId: rootSceneId, elementId: element.id });
		const from = cut.splitFrom.get(element.id);
		if (from !== undefined) pieces.push({ sceneId: rootSceneId, elementId: element.id, from });
	}
	result.removed = cut.removed.length;
	result.trimmed = cut.trimmed.length;
	result.shifted = cut.shifted.length;
	if (lockedShifted) result.lockedShifted = lockedShifted;
	addresses(result, "kept", cut.kept.map((element) => ({ sceneId: rootSceneId, elementId: element.id })));
}

export function freezeOp(ctx: DraftContext, op: OpOf<"freeze">, result: any): void {
	const { rootSceneId, fps, ripple, base, now, mediaFor, touched, pieces, editTracks, find, address } = ctx;
	const hit = find(op.match);
	if (hit.sceneId !== rootSceneId) throw new Error("freeze works on the root timeline");
	if (hit.element.type !== "video") throw new Error("freeze needs a video clip");
	const clip = hit.element;
	const point = freezePoint({ op, clip, fps });
	const still = freezeStill(op);
	const loaded = mediaFor(still);
	if (!loaded || loaded.type !== "image" || still.sourceSeconds === undefined) throw new Error("freeze: the frame was not read");
	// The frame was read before the timeline was read again: the clip must still show it there.
	if (Math.abs(still.sourceSeconds - point.sourceSeconds) * fps.numerator / fps.denominator > 0.5) {
		throw new Error("freeze: the clip changed while its frame was read; resend");
	}
	// Splitting rewrites the clip's span, fades and keyframes: a clip the user changed is left alone.
	assertNotStale({ base, now, sceneId: rootSceneId, element: clip, fields: "all", scenes: ctx.list });
	const frozen = editTracks(rootSceneId, (tracks) => {
		const out = freezeFrameTracks({
			tracks, trackId: hit.track.id, elementId: clip.id, at: point.at, duration: point.duration, mediaId: loaded.id, newId: generateUUID, ripple, space: ctx.sceneOf(rootSceneId).space === "3d",
		});
		if (!out) throw new Error("freeze: the clip could not be split there");
		// Later ops can tell the parts apart: the still and the part after get their own agentIds, numbered
		// when a freeze or cut of the same clip took them already.
		const taken = agentIdsOf(ctx.list.map((scene) => scene.tracks));
		const ids = new Map<string, string>(clip.agentId ? [[out.stillId, freeAgentId(`${clip.agentId}~freeze`, taken)], ...(out.afterId !== clip.id ? [[out.afterId, freeAgentId(`${clip.agentId}~after`, taken)] as [string, string]] : [])] : []);
		const named = <T extends { elements: TimelineElement[] }>(track: T): T => ({ ...track, elements: track.elements.map((element) => ids.has(element.id) ? { ...element, agentId: ids.get(element.id) } : element) });
		tracks.main = named(out.tracks.main);
		tracks.overlay = out.tracks.overlay.map(named);
		tracks.audio = out.tracks.audio.map(named);
		return out;
	}, { noRipple: true });
	touched.push({ sceneId: rootSceneId, elementId: frozen.stillId });
	// The clip now ends at the frame and the part after starts there: cuts of this op (#1161).
	pieces.push({ sceneId: rootSceneId, elementId: clip.id });
	if (frozen.afterId !== clip.id) pieces.push({ sceneId: rootSceneId, elementId: frozen.afterId, from: clip.id });
	result.at = point.at / TICKS_PER_SECOND;
	result.duration = point.duration / TICKS_PER_SECOND;
	result.sourceTime = Math.round(point.sourceSeconds * 1000) / 1000;
	address(result, "element", rootSceneId, frozen.stillId);
	address(result, "after", rootSceneId, frozen.afterId);
}
