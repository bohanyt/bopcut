// The line-up op: recordings of the same moment are moved to where their sound matches, as Line up by sound
// in the editor does. Their sound is compared before the draft runs (line-up-prep).
import type { DraftContext, OpOf } from "./context";
import { type ElementHit, orderedTracks, resolveMatch } from "../scene-graph";
import { assertNotStale } from "../stale";
import { placesNextTo } from "@/multicam/line-up-answer";
import { chooseLineUp, type LinedUp, type LineUpRow, placeLinedUp } from "@/multicam/line-up-clips";
import type { ElementRef, SceneTracks, TimelineElement } from "@/timeline";
import { generateUUID } from "@/utils/id";

const FIELDS = new Set(["op", "match", "move", "onConflict", "take", "force"]);
const round3 = (value: number) => Math.round(value * 1000) / 1000 + 0;

type LineUpOf = OpOf<"line-up"> | OpOf<"multicam">;
export type LineUpAnswer = { agentId?: string; id?: string; media?: string; by: number; why?: string; trimmed?: true; drift?: number; confidence?: number };

export function lineUpOp(ctx: DraftContext, op: OpOf<"line-up">, result: any): void {
	const { rootSceneId, touched, editTracks, addresses } = ctx;
	for (const key of Object.keys(op)) if (!FIELDS.has(key)) throw new Error(`line-up: unknown field ${key}`);
	if (!Array.isArray(op.match) || op.match.length < 2) throw new Error("line-up needs match:[...] with two or more clips");
	if (op.move !== undefined && typeof op.move !== "boolean") throw new Error("line-up: move must be true or false");
	// A locked clip can be the one that stays, so it is not refused here.
	const hits = op.match.map((match): ElementHit => {
		const found = resolveMatch(ctx.list, rootSceneId, match);
		if ("error" in found) throw new Error(found.error);
		return found.hit;
	});
	const [{ sceneId }] = hits;
	if (hits.some((hit) => hit.sceneId !== sceneId)) throw new Error("line-up: all clips must be in the same scene");
	const { lined, stays, clips } = linedUpClips(ctx, op, { sceneId, tracks: ctx.sceneOf(sceneId).tracks, refs: refsOf(hits) });
	result.stays = stays;
	result.clips = clips;
	if (op.move === false || lined.moved === 0) return;
	const refs = movedBy(ctx, op, sceneId, lined);
	editTracks(sceneId, (draft) => {
		draft.overlay = lined.tracks.overlay;
		draft.main = lined.tracks.main;
		draft.audio = lined.tracks.audio;
	}, { noRipple: true });
	touched.push(...refs);
	addresses(result, "elements", refs);
}

export const refsOf = (hits: readonly ElementHit[]): ElementRef[] => hits.map(({ track, element }) => ({ trackId: track.id, elementId: element.id }));

/** Clips of a scene, or (`byMedia`) recordings that are on no timeline of the project, told by their media ids. */
export type RecordingsAt = { sceneId: string; tracks: SceneTracks; refs: ElementRef[]; byMedia?: true };

/** Where the sound of these clips puts them, with a row for each recording but the one that stays. Nothing is moved yet. */
export function linedUpClips(ctx: DraftContext, op: LineUpOf, { sceneId, tracks, refs, byMedia }: RecordingsAt): { lined: LinedUp; stays: string; clips: LineUpAnswer[] } {
	const { fps } = ctx;
	const answer = ctx.lineUpOf?.(op);
	if (typeof answer === "string") throw new Error(`${op.op}: ${answer}`);
	const elements = new Map(orderedTracks(tracks).flatMap((track): TimelineElement[] => track.elements).map((element) => [element.id, element] as const));
	const compared = new Set(answer?.map(({ id }) => id));
	const choice = chooseLineUp({ tracks, refs, fps, hasSound: (id) => compared.has(id) });
	const nameOf = (clips: readonly { elementId: string }[]) => {
		if (byMedia) return { media: (elements.get(clips[0].elementId) as { mediaId: string }).mediaId };
		const named = clips.map(({ elementId }) => elements.get(elementId)).find((element) => element?.agentId);
		return named ? { agentId: named.agentId } : { id: clips[0].elementId };
	};
	const rowOf = ({ clips, by, why, trimmed, drift, agreement }: Omit<LineUpRow, "why"> & { why?: string }): LineUpAnswer => ({
		...nameOf(clips), by: round3(by), ...(why && { why }), ...(trimmed && { trimmed }), ...(drift !== undefined && { drift: round3(drift) }), ...(agreement !== undefined && { confidence: agreement }),
	});
	if (!choice.anchor) {
		const why = choice.left.map(({ clips, why }) => `${Object.values(nameOf(clips.map(({ clip }) => ({ elementId: clip.id }))))[0]}: ${why}`);
		throw new Error(`${op.op} needs two recordings with sound that can be compared${why.length ? ` (${why.join(", ")})` : ""}`);
	}
	// Where the person put a clip stays, unless the op takes it back.
	const start = (element: TimelineElement) => [...(element.humanFields ?? []), ...ctx.changedByPerson({ sceneId, element })].includes("start");
	const theirs = ctx.keep && !op.take?.includes("start") ? choice.others.filter(({ clips }) => clips.some(({ clip }) => clip.agentId && start(clip))) : [];
	const lined = placeLinedUp({
		tracks, choice: { ...choice, anchor: choice.anchor, others: choice.others.filter((one) => !theirs.includes(one)) },
		places: placesNextTo(answer ?? [], choice.anchor.mediaId), fps, newId: generateUUID,
	});
	const clips = [...lined.rows.map(rowOf), ...theirs.map(({ mediaId, name, clips }) => rowOf({ mediaId, name, clips: clips.map(({ clip, track }) => ({ trackId: track.id, elementId: clip.id })), by: 0, why: "kept" }))];
	return { lined, stays: Object.values(nameOf(lined.anchor.clips))[0]!, clips };
}

/** The clips a line-up moves, once none of them is one the person changed meanwhile. */
export function movedBy({ base, now, keep, list, release, sceneOf }: DraftContext, op: LineUpOf, sceneId: string, lined: LinedUp): { sceneId: string; elementId: string }[] {
	const elements = new Map(orderedTracks(sceneOf(sceneId).tracks).flatMap((track): TimelineElement[] => track.elements).map((element) => [element.id, element] as const));
	const refs = lined.rows.filter(({ by }) => by !== 0).flatMap(({ clips }) => clips.map(({ elementId }) => ({ sceneId, elementId })));
	for (const { elementId } of refs) {
		const element = elements.get(elementId)!;
		if (!keep || !element.agentId) assertNotStale({ base, now, sceneId, element, fields: ["start", "duration", "trimStart"], scenes: list });
		else if (op.take?.includes("start")) release(elementId, ["start"]);
	}
	return refs;
}
