// The multicam op: recordings of the same moment become one multicam clip, as Create multicam clip in the
// editor does. Their sound is compared before the draft runs (line-up-prep), unless `lineUp` is false.
import { fillAngles, type PictureSizes } from "./angles";
import type { DraftContext, OpOf } from "./context";
import { type LineUpAnswer, linedUpClips, movedBy, type RecordingsAt, refsOf } from "./line-up";
import { createAgentTrack, secs } from "../elements";
import { recordingElements } from "../multicam-media";
import { orderedTracks, resolveMatch } from "../scene-graph";
import { assertNotStale } from "../stale";
import { findTrackByName } from "../track-names";
import { buildMulticam, chooseSound, multicamParts, nextMulticamName } from "@/multicam/create";
import { angleTracks, hasNoPicture } from "@/multicam/angles";
import { type MediaRecording, multicamFromMedia, recordingTracks } from "@/multicam/from-media";
import { isRecordingClip, recordingsIn } from "@/multicam/line-up-clips";
import type { CompoundElement, TimelineElement, TimelineTrack, TScene } from "@/timeline";
import { canPlaceTimeSpansOnTrack } from "@/timeline/placement/overlap";
import { generateUUID } from "@/utils/id";

const FIELDS = new Set(["op", "agent_id", "name", "match", "media", "start", "track", "sound", "names", "lineUp", "fill", "onConflict", "take", "force"]);
type MulticamOp = OpOf<"multicam">;

/** The clips the op names, which become the clip where they are. */
function clipsOf({ rootSceneId, base, now, list, sceneOf, find }: DraftContext, { match, start, track }: MulticamOp): RecordingsAt {
	if (!Array.isArray(match) || match.length < 2) throw new Error("multicam needs match:[...] with two or more clips, or media:[...] with two or more recordings that are not on the timeline");
	if (start !== undefined || track !== undefined) throw new Error("multicam: start and track go with media; clips on the timeline stay where they are");
	const hits = match.map(find);
	const [{ sceneId }] = hits;
	if (hits.some((hit) => hit.sceneId !== sceneId)) throw new Error("multicam: all clips must be in the same scene");
	const other = hits.find(({ element }) => !isRecordingClip(element));
	if (other) throw new Error(`multicam: ${other.element.agentId ?? other.element.name} is no recording; give video clips and sounds from Media`);
	const { tracks } = sceneOf(sceneId);
	// The sound split off a video goes along with it: no clip of them may be locked or moved to another track by the person since.
	for (const { clips } of recordingsIn(tracks, refsOf(hits))) {
		for (const { clip } of clips) assertNotStale({ base, now, sceneId, element: find({ id: clip.id, sceneId }).element, fields: ["track"], scenes: list });
	}
	return { sceneId, tracks, refs: refsOf(hits) };
}

/** The recordings of `media`, on tracks of their own. */
function mediaOf({ rootSceneId, mediaFor }: DraftContext, op: MulticamOp): RecordingsAt & { media: MediaRecording[]; sizes: PictureSizes } {
	const { media, match, start, track } = op;
	if (match !== undefined) throw new Error("multicam takes match (clips on the timeline) or media (recordings that are not), not both");
	if (!Array.isArray(media) || media.length < 2 || media.some((each) => typeof each !== "string" && (!each || typeof each !== "object"))) throw new Error("multicam: media is a list of two or more recordings, each a media id or {path, type, name} as an add's asset");
	if (start !== undefined && !(typeof start === "number" && start >= 0 && Number.isFinite(start))) throw new Error("multicam: start must be 0 or more");
	if (track !== undefined && (typeof track?.name !== "string" || !track.name || "compound" in track)) throw new Error("multicam: track needs {name}");
	const sizes = new Map<string, { width?: number; height?: number }>();
	const recordings = recordingElements(op).map((element): MediaRecording => {
		const loaded = mediaFor(element);
		if (!loaded) throw new Error(`multicam: ${element.name} did not load`);
		const { id, type, duration, name = element.name } = loaded;
		if (type !== "video" && type !== "audio") throw new Error(`multicam: ${name} is no recording; give videos and sounds`);
		sizes.set(id, loaded);
		return { id, type, name, duration };
	});
	const twice = recordings.find(({ id }, index) => recordings.findIndex((each) => each.id === id) !== index);
	if (twice) throw new Error(`multicam: ${twice.name} is in media twice`);
	return { sceneId: rootSceneId, media: recordings, sizes, byMedia: true, ...recordingTracks(recordings, generateUUID) };
}

export function multicamOp(ctx: DraftContext, op: MulticamOp, result: any): void {
	const { rootSceneId, touched, address, fps } = ctx;
	for (const key of Object.keys(op)) if (!FIELDS.has(key)) throw new Error(`multicam: unknown field ${key}`);
	if (op.lineUp !== undefined && typeof op.lineUp !== "boolean") throw new Error("multicam: lineUp must be true or false");
	if (op.fill !== undefined && typeof op.fill !== "boolean") throw new Error("multicam: fill must be true (every angle covers the frame) or false (whole inside it)");
	if (op.name !== undefined && (typeof op.name !== "string" || !op.name.trim())) throw new Error("multicam: name must be text that is not empty");
	if (op.names !== undefined && (!Array.isArray(op.names) || op.names.some((name) => typeof name !== "string" || !name.trim()))) throw new Error("multicam: names is a list of texts, one per angle");
	if (op.sound !== undefined && !Array.isArray(op.sound)) throw new Error("multicam: sound is a list of the recordings that are heard, by agentId or id (by media id with media)");
	const fromMedia = op.media === undefined ? undefined : mediaOf(ctx, op);
	const given = fromMedia ?? clipsOf(ctx, op);
	const { sceneId, refs } = given;

	const answer = ctx.lineUpOf?.(op);
	let { tracks } = given;
	let rows: LineUpAnswer[] | undefined;
	if (op.lineUp !== false) {
		let found: ReturnType<typeof linedUpClips>;
		try {
			found = linedUpClips(ctx, op, given);
		} catch (error) {
			throw new Error(`${error instanceof Error ? error.message : String(error)}. With lineUp:false they ${fromMedia ? "all start together" : "keep their places"}`);
		}
		// Recordings in the wrong place would cut to another moment: whoever asks decides.
		const unsure = found.clips.filter(({ why }) => why && why !== "kept");
		if (unsure.length > 0) {
			throw new Error(`multicam: not lined up by their sound: ${unsure.map(({ agentId, id, media, why }) => `${agentId ?? id ?? media} (${why})`).join(", ")}. ${fromMedia
				? "Add them to the timeline, put them in place, and send them as match with lineUp:false; or send media with lineUp:false when they all started together" : "Put them in place, then send lineUp:false"}`);
		}
		if (!fromMedia) movedBy(ctx, op, sceneId, found.lined);
		tracks = found.lined.tracks;
		rows = found.clips;
	}

	const parts = multicamParts(tracks, refs);
	if (parts.angles.length + parts.sounds.length < 2) throw new Error("multicam: these clips are one recording; give two or more");
	if ((op.names?.length ?? 0) > parts.angles.length) throw new Error(`multicam: ${op.names!.length} names for ${parts.angles.length} angles (${parts.angles.map(({ name }) => name).join(", ")})`);
	const inside = new Map([...parts.angles, ...parts.sounds].flatMap(({ mediaId, clips }) => clips.map(({ id }) => [id, mediaId] as const)));
	const asked = op.sound?.map((match) => {
		let mediaId: string | undefined;
		if (fromMedia) {
			const named = fromMedia.media.filter(({ id, name }) => id === match || name === match);
			if (named.length > 1) throw new Error(`multicam: ${match} is the name of ${named.length} recordings; give the media id (${named.map(({ id }) => id).join(", ")})`);
			mediaId = named[0]?.id;
		} else {
			const heard = resolveMatch(ctx.list, rootSceneId, typeof match === "string" ? { agentId: match, id: match } : match);
			if ("hit" in heard) mediaId = inside.get(heard.hit.element.id);
		}
		if (!mediaId) throw new Error(`multicam: sound ${typeof match === "string" ? match : JSON.stringify(match)} is none of these recordings`);
		return mediaId;
	});
	const ranges = new Map(typeof answer === "object" ? answer.flatMap(({ id, range }) => (range === undefined ? [] : [[id, range] as const])) : []);
	const how = {
		refs, fps, name: op.name?.trim() || nextMulticamName(ctx.list), names: op.names, newId: generateUUID,
		sound: asked ?? chooseSound(parts, { hasSound: ctx.hasSound, ranges }),
	};
	let built: { sceneId: string; elementId: string; angles: string[]; sound: string[] };
	if (fromMedia) {
		const { scene, piece, angles, sound } = multicamFromMedia({ ...how, scenes: ctx.list, tracks });
		ctx.list = [...ctx.list, op.agent_id ? withAgentIds(scene, op.agent_id) : scene];
		built = { sceneId: scene.id, elementId: place(ctx, op, { ...piece, id: generateUUID(), startTime: secs(op.start ?? 0) }), angles, sound };
	} else {
		const { scenes, compound, ...made } = buildMulticam({ ...how, scenes: ctx.list.map((scene) => (scene.id === sceneId ? { ...scene, tracks } : scene)), hostSceneId: sceneId });
		const tagged = <TTrack extends TimelineTrack>(track: TTrack): TTrack => (op.agent_id && track.id === compound.trackId
			? { ...track, elements: track.elements.map((element) => (element.id === compound.elementId ? { ...element, agentId: op.agent_id } : element)) } as TTrack : track);
		ctx.list = scenes.map((scene) => (scene.id === sceneId
			? { ...scene, tracks: { ...scene.tracks, overlay: scene.tracks.overlay.map(tagged), main: tagged(scene.tracks.main) }, updatedAt: new Date() } : scene));
		built = { ...made, elementId: compound.elementId };
	}
	if (op.fill !== undefined) fillAngles(ctx, built.sceneId, op.fill, result, fromMedia?.sizes);
	result.agentId = op.agent_id;
	result.sceneId = built.sceneId;
	if (rows) result.lineUp = rows;
	result.angles = built.angles;
	result.sound = built.sound;
	touched.push({ sceneId, elementId: built.elementId });
	address(result, "compound", sceneId, built.elementId);
}

/** The recordings with an address of their own, as clips from the timeline have: `<agent_id>-angle-1` in the order of the angles, `<agent_id>-sound-1`. */
function withAgentIds(scene: TScene, agentId: string): TScene {
	const angles = angleTracks(scene).map(({ id }) => id);
	const named = <TTrack extends TimelineTrack>(track: TTrack, name: string): TTrack => ({ ...track, elements: track.elements.map((element) => ({ ...element, agentId: `${agentId}-${name}` })) }) as TTrack;
	const { overlay, audio } = scene.tracks;
	return { ...scene, tracks: {
		...scene.tracks, overlay: overlay.map((track) => named(track, `angle-${angles.indexOf(track.id) + 1}`)), audio: audio.map((track, index) => named(track, `sound-${index + 1}`)),
	} };
}

/** Puts the clip on the track the op names (default Main), as `add` would. */
function place({ rootSceneId, editTracks }: DraftContext, op: MulticamOp, piece: CompoundElement): string {
	const { name, index = 0 } = op.track ?? { name: "Main" };
	editTracks(rootSceneId, (tracks) => {
		let track = findTrackByName(orderedTracks(tracks), name, "video");
		if (track?.locked) throw new Error(`locked: track ${track.name} is locked in the editor; ask the person to unlock it`);
		if (!track) {
			track = createAgentTrack("video", name, { muted: false }) as TimelineTrack;
			tracks.overlay.splice(Math.max(0, Math.min(index, tracks.overlay.length)), 0, track as (typeof tracks.overlay)[number]);
		}
		if (!canPlaceTimeSpansOnTrack({ track, timeSpans: [piece] })) throw new Error(`multicam: the clip would overlap another clip on ${track.name}; give another start or track`);
		(track.elements as TimelineElement[]).push({ ...piece, ...(op.agent_id && { agentId: op.agent_id }) });
	});
	return piece.id;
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
