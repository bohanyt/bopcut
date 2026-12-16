// The angles op: which camera of a multicam clip shows from each time on, as a whole list at once. Its pieces
// are cut where the camera changes and joined where it does not (multicam/switch), as choosing an angle by the
// preview does.
import type { DraftContext, OpOf } from "./context";
import { takeHumanFields } from "../human-conflicts";
import { hasSizeKeys, SIZE_FIELDS, sizedAngles } from "@/multicam/framing";
import { assertNotStale } from "../stale";
import { fillScale } from "@/media/fill-scale";
import { angleTracks, isMulticamScene } from "@/multicam/angles";
import { type AngleCut, hasPictureAt, switchAngles } from "@/multicam/switch";
import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import { frameTicksOf } from "@/timeline/cuts";
import { withHumanFields } from "@/timeline/human-fields";
import { isLockedElement, lockedClipError } from "@/timeline/lock";
import type { CompoundElement } from "@/timeline/types";
import { generateUUID } from "@/utils/id";
import { TICKS_PER_SECOND } from "@/wasm";
import { orderedTracks, resolveMatch } from "../scene-graph";

const FIELDS = new Set(["op", "match", "cuts", "to", "fill", "onConflict", "take", "force"]);
const seconds = (ticks: number) => Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000;
const endOf = ({ startTime, duration }: TimelineElement) => startTime + duration;

export type PictureSizes = ReadonlyMap<string, { width?: number; height?: number }>;

/**
 * Every angle of the clip with this content covers the frame, or is whole inside it. `sizes`: of files this
 * draft brings in. With `onConflict:"keep"` a size the person chose stays.
 */
export function fillAngles(ctx: DraftContext, sceneId: string, fill: boolean, result: any, sizes?: PictureSizes): void {
	const { base, now, keep, canvas } = ctx;
	const scene = ctx.sceneOf(sceneId);
	const sizeOf = (mediaId: string) => ctx.sizeOf?.(mediaId) ?? sizes?.get(mediaId);
	const cameras = angleTracks(scene).flatMap((track) => track.elements.flatMap((clip) => (clip.type === "video" ? [clip] : [])));
	const unknown = cameras.find(({ mediaId }) => !fillScale({ media: sizeOf(mediaId), canvas }));
	if (unknown) throw new Error(`fill: the picture size of ${unknown.name} is not known yet; retry once its media has loaded`);
	const animated = cameras.find(hasSizeKeys);
	if (animated) throw new Error(`fill: ${animated.agentId ?? animated.name} has keyframes for its size; remove them, or set each camera by itself`);
	const kept: string[] = [];
	const after = sizedAngles(scene, { canvas, sizeOf, fill, keep: (element) => {
		if (!keep || !element.agentId) {
			assertNotStale({ base, now, sceneId, element, fields: SIZE_FIELDS, scenes: ctx.list });
			return false;
		}
		const theirs = [...(element.humanFields ?? []), ...ctx.changedByPerson({ sceneId, element })].some((field) => SIZE_FIELDS.includes(field));
		if (theirs) kept.push(element.agentId);
		return theirs;
	} });
	if (kept.length > 0) result.keptSize = kept;
	if (after === scene) return;
	ctx.list = ctx.list.map((each) => (each.id === sceneId ? after : each));
}

export function anglesOp(ctx: DraftContext, op: OpOf<"angles">, result: any): void {
	const { rootSceneId, base, now, fps, keep } = ctx;
	for (const key of Object.keys(op)) if (!FIELDS.has(key)) throw new Error(`angles: unknown field ${key}`);
	const found = resolveMatch(ctx.list, rootSceneId, op.match);
	if ("error" in found) throw new Error(found.error);
	const { element, sceneId, track } = found.hit;
	const label = element.agentId ?? element.name;
	const scene = element.type === "compound" ? ctx.sceneOf(element.sceneId) : undefined;
	if (!scene || !isMulticamScene(scene)) throw new Error(`angles: ${label} is no multicam clip`);
	if (sceneId !== rootSceneId) throw new Error(`angles: ${label} is inside another compound clip; set its pieces' angle instead`);

	const angles = angleTracks(scene);
	const names = angles.map(({ name }, index) => `${index + 1} ${name}`).join(", ");
	const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
	if (op.fill !== undefined) {
		if (typeof op.fill !== "boolean") throw new Error("angles: fill must be true (every angle covers the frame) or false (whole inside it)");
		fillAngles(ctx, scene.id, op.fill, result);
		if (op.cuts === undefined && op.to !== undefined) throw new Error("angles: to goes with cuts; fill is for the whole clip");
		if (op.cuts === undefined) return;
	}
	if (!Array.isArray(op.cuts) || op.cuts.length === 0) throw new Error("angles needs cuts:[[time, angle], …], or fill");
	if (op.to !== undefined && !isTime(op.to)) throw new Error("angles: to must be a time in seconds");
	const frame = frameTicksOf(fps);
	const onFrame = (time: number) => Math.round(Math.round((time * TICKS_PER_SECOND) / frame) * frame);
	const cuts = op.cuts.map((entry, index): AngleCut => {
		const [time, number] = Array.isArray(entry) ? entry : [];
		if (!Array.isArray(entry) || entry.length !== 2 || !isTime(time)) throw new Error(`angles: cuts[${index}] must be [time in seconds, angle]`);
		if (typeof number !== "number" || !angles[number - 1]) throw new Error(`angles: cuts[${index}] asks for angle ${number}; there are ${names}`);
		return { time: onFrame(time), number };
	});
	const early = cuts.findIndex(({ time }, index) => index > 0 && time <= cuts[index - 1].time);
	if (early > 0) throw new Error(`angles: cuts must be in order of time, at least a frame apart (cuts[${early}])`);
	const to = op.to === undefined ? Infinity : onFrame(op.to);
	if (to <= cuts.at(-1)!.time) throw new Error("angles: to must be after the last cut");

	const { tracks } = ctx.sceneOf(sceneId);
	/** The clip's pieces on this track, from the first cut to `to`. */
	const piecesIn = (row: TimelineTrack | undefined) => ((row?.elements ?? []) as TimelineElement[])
		.filter((each): each is CompoundElement => each.type === "compound" && each.sceneId === scene.id && each.startTime < to && endOf(each) > cuts[0].time).sort((a, b) => a.startTime - b.startTime);
	const all = piecesIn(track);
	if (all.length === 0) throw new Error(`angles: ${label} does not play between ${seconds(cuts[0].time)} s and ${op.to ?? "the end"}`);
	const end = Math.max(...all.map(endOf));
	const late = cuts.findIndex(({ time }) => time >= end);
	if (late > 0) throw new Error(`angles: ${label} ends at ${seconds(end)} s, before cuts[${late}]`);

	const takes = keep && takeHumanFields(op.take).has("angle");
	const theirs = (piece: CompoundElement) => keep && !!piece.agentId && !takes &&
		[...(piece.humanFields ?? []), ...ctx.changedByPerson({ sceneId, element: piece })].includes("angle");
	const kept = new Set(all.filter(theirs).map(({ id }) => id));
	for (const piece of all) {
		if (!keep || !piece.agentId) assertNotStale({ base, now, sceneId, element: piece, fields: ["start", "duration", "trimStart", "angle"], scenes: ctx.list });
	}
	for (const [index, { time, number }] of cuts.entries()) {
		const until = Math.min(to, cuts[index + 1]?.time ?? to);
		const first = all.find((piece) => endOf(piece) > time && piece.startTime < until);
		const at = first && Math.max(time, first.startTime);
		if (first && at !== undefined && !kept.has(first.id) && !hasPictureAt(scene, first, number, at)) {
			throw new Error(`angles: angle ${number} (${angles[number - 1].name}) was not recorded at ${seconds(at)} s (cuts[${index}]); noPicture says where each has none`);
		}
	}

	const inUse = new Set(ctx.list.flatMap(({ tracks: each }) => orderedTracks(each).flatMap(({ elements }) => elements.flatMap(({ agentId }) => agentId ?? []))));
	const agentIdFor = (agentId: string) => {
		const name = agentId.replace(/~\d+$/, "");
		let n = 2;
		while (inUse.has(`${name}~${n}`)) n++;
		inUse.add(`${name}~${n}`);
		return `${name}~${n}`;
	};
	const { tracks: after, ended } = switchAngles({ tracks, scenes: ctx.list, sceneId: scene.id, trackId: track.id, cuts, to, fps, newId: generateUUID, agentIdFor, keeps: ({ id }) => kept.has(id) });
	const placed = piecesIn(orderedTracks(after).find(({ id }) => id === track.id));
	const locked = all.find((piece) => isLockedElement(track, piece) && !placed.includes(piece));
	if (locked) throw lockedClipError(locked);

	if (kept.size > 0) {
		result.kept = ["angle"];
		result.keptAt = all.filter(({ id }) => kept.has(id)).map((piece) => [seconds(piece.startTime), seconds(endOf(piece))]);
	}
	if (ended.length > 0) result.adjusted = ended.map(({ time, number, back }) => ({ at: seconds(time), angle: number, shows: back }));
	const changed = placed.filter((piece) => !all.includes(piece));
	result.changed = changed.length;
	// What the op takes back from the person is the agent's again, also where it shows the same.
	const taken = takes ? placed.filter((piece) => !isLockedElement(track, piece)) : [];
	for (const { id } of taken) ctx.release(id, ["angle"]);
	const marked = new Set(taken.filter(({ humanFields }) => humanFields?.includes("angle")).map(({ id }) => id));
	if (after === tracks && marked.size === 0) return;
	ctx.editTracks(sceneId, (draft: SceneTracks) => {
		draft.overlay = after.overlay;
		draft.main = after.main;
		for (const row of orderedTracks(draft)) {
			if (row.id === track.id) row.elements = (row.elements as TimelineElement[]).map((each) => (marked.has(each.id) ? withHumanFields(each, (each.humanFields ?? []).filter((field) => field !== "angle")) : each)) as typeof row.elements;
		}
	}, { noRipple: true });
	ctx.touched.push(...changed.map(({ id }) => ({ sceneId, elementId: id })));
}
