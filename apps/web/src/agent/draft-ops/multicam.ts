// The multicam op: recordings of the same moment become one multicam clip, as Create multicam clip in the
// editor does. Their sound is compared before the draft runs (line-up-prep), unless `lineUp` is false.
import type { DraftContext, OpOf } from "./context";
import { type LineUpAnswer, linedUpClips, movedBy } from "./line-up";
import { type ElementHit, resolveMatch } from "../scene-graph";
import { assertNotStale } from "../stale";
import { buildMulticam, chooseSound, multicamParts, nextMulticamName } from "@/multicam/create";
import { angleTracks, hasNoPicture } from "@/multicam/angles";
import { isRecordingClip, recordingsIn } from "@/multicam/line-up-clips";
import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import { generateUUID } from "@/utils/id";

const FIELDS = new Set(["op", "agent_id", "name", "match", "sound", "names", "lineUp", "onConflict", "take", "force"]);
const refsOf = (hits: readonly ElementHit[]) => hits.map(({ track, element }) => ({ trackId: track.id, elementId: element.id }));

export function multicamOp(ctx: DraftContext, op: OpOf<"multicam">, result: any): void {
	const { rootSceneId, base, now, touched, address, find } = ctx;
	for (const key of Object.keys(op)) if (!FIELDS.has(key)) throw new Error(`multicam: unknown field ${key}`);
	if (!Array.isArray(op.match) || op.match.length < 2) throw new Error("multicam needs match:[...] with two or more clips");
	if (op.lineUp !== undefined && typeof op.lineUp !== "boolean") throw new Error("multicam: lineUp must be true or false");
	if (op.name !== undefined && (typeof op.name !== "string" || !op.name.trim())) throw new Error("multicam: name must be text that is not empty");
	if (op.names !== undefined && (!Array.isArray(op.names) || op.names.some((name) => typeof name !== "string" || !name.trim()))) throw new Error("multicam: names is a list of texts, one per angle");
	if (op.sound !== undefined && !Array.isArray(op.sound)) throw new Error("multicam: sound is a list of the clips that are heard, by agentId or id");
	const hits = op.match.map(find);
	const [{ sceneId }] = hits;
	if (hits.some((hit) => hit.sceneId !== sceneId)) throw new Error("multicam: all clips must be in the same scene");
	const other = hits.find(({ element }) => !isRecordingClip(element));
	if (other) throw new Error(`multicam: ${other.element.agentId ?? other.element.name} is no recording; give video clips and sounds from Media`);
	// The sound split off a video goes along with it: no clip of them may be locked or moved to another track by the person since.
	for (const { clips } of recordingsIn(ctx.sceneOf(sceneId).tracks, refsOf(hits))) {
		for (const { clip } of clips) assertNotStale({ base, now, sceneId, element: find({ id: clip.id, sceneId }).element, fields: ["track"], scenes: ctx.list });
	}

	const answer = ctx.lineUpOf?.(op);
	let tracks: SceneTracks = ctx.sceneOf(sceneId).tracks;
	let rows: LineUpAnswer[] | undefined;
	if (op.lineUp !== false) {
		let found: ReturnType<typeof linedUpClips>;
		try {
			found = linedUpClips(ctx, op, hits);
		} catch (error) {
			throw new Error(`${error instanceof Error ? error.message : String(error)}. With lineUp:false they keep their places`);
		}
		// Recordings in the wrong place would cut to another moment: whoever asks decides.
		const unsure = found.clips.filter(({ why }) => why && why !== "kept");
		if (unsure.length > 0) throw new Error(`multicam: not lined up by their sound: ${unsure.map(({ agentId, id, why }) => `${agentId ?? id} (${why})`).join(", ")}. Put them in place, then send lineUp:false`);
		movedBy(ctx, op, sceneId, found.lined);
		tracks = found.lined.tracks;
		rows = found.clips;
	}

	const parts = multicamParts(tracks, refsOf(hits));
	if (parts.angles.length + parts.sounds.length < 2) throw new Error("multicam: these clips are one recording; give two or more");
	if ((op.names?.length ?? 0) > parts.angles.length) throw new Error(`multicam: ${op.names!.length} names for ${parts.angles.length} angles (${parts.angles.map(({ name }) => name).join(", ")})`);
	const inside = new Map([...parts.angles, ...parts.sounds].flatMap(({ mediaId, clips }) => clips.map(({ id }) => [id, mediaId] as const)));
	const asked = op.sound?.map((match) => {
		const heard = resolveMatch(ctx.list, rootSceneId, typeof match === "string" ? { agentId: match, id: match } : match);
		const mediaId = "hit" in heard ? inside.get(heard.hit.element.id) : undefined;
		if (!mediaId) throw new Error(`multicam: sound ${typeof match === "string" ? match : JSON.stringify(match)} is none of these recordings`);
		return mediaId;
	});
	const ranges = new Map(typeof answer === "object" ? answer.flatMap(({ id, range }) => (range === undefined ? [] : [[id, range] as const])) : []);
	const built = buildMulticam({
		scenes: ctx.list.map((scene) => (scene.id === sceneId ? { ...scene, tracks } : scene)), hostSceneId: sceneId, refs: refsOf(hits), fps: ctx.fps,
		name: op.name?.trim() || nextMulticamName(ctx.list), names: op.names, sound: asked ?? chooseSound(parts, { hasSound: ctx.hasSound, ranges }), newId: generateUUID,
	});
	const tagged = <TTrack extends TimelineTrack>(track: TTrack): TTrack => (op.agent_id && track.id === built.compound.trackId
		? { ...track, elements: track.elements.map((element) => (element.id === built.compound.elementId ? { ...element, agentId: op.agent_id } : element)) } as TTrack : track);
	ctx.list = built.scenes.map((scene) => (scene.id === sceneId
		? { ...scene, tracks: { ...scene.tracks, overlay: scene.tracks.overlay.map(tagged), main: tagged(scene.tracks.main) }, updatedAt: new Date() } : scene));
	result.agentId = op.agent_id;
	result.sceneId = built.sceneId;
	if (rows) result.lineUp = rows;
	result.angles = built.angles;
	result.sound = built.sound;
	touched.push({ sceneId, elementId: built.compound.elementId });
	address(result, "compound", sceneId, built.compound.elementId);
}

/** The angle `number` of a multicam clip that a `set` op asks for, as its piece stores it. `timing`: of the piece after the op. */
export function askedAngle(ctx: DraftContext, element: TimelineElement, number: unknown, timing: Pick<TimelineElement, "duration" | "trimStart">): string {
	const label = element.agentId ?? element.name;
	const scene = element.type === "compound" ? ctx.sceneOf(element.sceneId) : undefined;
	const angles = scene ? angleTracks(scene) : [];
	if (!scene || element.type !== "compound" || angles.length === 0) throw new Error(`set: angle is for pieces of a multicam clip (${label})`);
	const angle = Number.isInteger(number) ? angles[(number as number) - 1] : undefined;
	const names = angles.map(({ name }, index) => `${index + 1} ${name}`).join(", ");
	if (!angle) throw new Error(`set: angle is a number from 1 to ${angles.length}: ${names} (${label})`);
	if (hasNoPicture(scene, { ...timing, angle: angle.id })) throw new Error(`set: angle ${number} (${angle.name}) was not recorded here, so it has no picture (${label})`);
	return angle.id;
}
