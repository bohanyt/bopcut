// The replace-voice op: the voice read again takes the old one's place, and everything timed to the old words
// goes to the same words of the new ones (see revoice/replace-voice).
import type { DraftContext, OpOf } from "./context";
import { recordingElements } from "../multicam-media";
import { type AgentMatch, orderedTracks, resolveMatch } from "../scene-graph";
import type { AgentAsset } from "../elements";
import { asRecorded, recordingOf } from "@/revoice/lay-voice";
import { replaceVoice } from "@/revoice/replace-voice";
import type { SourceWord } from "@/media/words";
import type { TimelineElement } from "@/timeline";

/**
 * `match`: the clips of the old voice, or the captions that show its words when there is none. The new voice is
 * `media` (recordings in the order they are said, by media id or as an add's `asset`: laid out where the old voice
 * was, with its pauses between them) or `to` (clips that are on the timeline already, where they play; with `trim`,
 * takes as recorded are laid out as `media` is). `keep`:
 * clips that stay where they are. A take without words that is named after lines of the script has theirs.
 */
export type ReplaceVoiceOp = {
	op: "replace-voice"; match: AgentMatch | string | (AgentMatch | string)[];
	media?: (string | AgentAsset)[]; to?: AgentMatch | string | (AgentMatch | string)[]; trim?: boolean; keep?: (AgentMatch | string)[];
};

const FIELDS: Record<keyof ReplaceVoiceOp, true> = { op: true, match: true, media: true, to: true, trim: true, keep: true };
const COMMON = new Set(["onConflict", "take", "force"]);

export function replaceVoiceOp(ctx: DraftContext, op: OpOf<"replace-voice">, result: any): void {
	const { rootSceneId, fps, wordsFor, mediaFor, sceneOf, touched } = ctx;
	const unknown = Object.keys(op).filter((key) => !(key in FIELDS) && !COMMON.has(key));
	if (unknown.length) throw new Error(`replace-voice: unknown field${unknown.length > 1 ? "s" : ""} ${unknown.join(", ")}; it takes match, media or to, trim and keep`);
	if ((op.media === undefined) === (op.to === undefined)) throw new Error("replace-voice needs media (the new recordings) or to (clips of the new voice that are on the timeline), not both");
	// Only the old voice is changed itself: the others may be locked.
	const find = (match: unknown, field: string) => {
		if (field === "match") return ctx.find(match);
		const found = resolveMatch(ctx.list, rootSceneId, match);
		if ("error" in found) throw new Error(`replace-voice: ${field}: ${found.error}`);
		return found.hit;
	};
	const clips = (given: unknown, field: string): TimelineElement[] => {
		const list = Array.isArray(given) ? given : [given];
		if (!list.length || list.some((each) => !each)) throw new Error(`replace-voice: ${field} names clips by agentId or id`);
		// A clip named twice is one clip.
		return [...new Set(list.map((each) => {
			const { element, sceneId } = find(typeof each === "string" ? { agentId: each, id: each } : each, field);
			if (sceneId !== rootSceneId) throw new Error(`replace-voice: ${element.agentId ?? element.name} is inside a compound clip; the voice must be on the timeline itself (what follows it can be inside one)`);
			return element;
		}))];
	};
	const old = clips(op.match, "match"), placed = op.to === undefined ? [] : clips(op.to, "to"), keep = op.keep === undefined || (Array.isArray(op.keep) && !op.keep.length) ? [] : clips(op.keep, "keep");
	for (const element of old) {
		if (element.type === "audio" || (element.type === "text" && element.caption)) continue;
		throw new Error(`replace-voice: ${element.agentId ?? element.name} is ${element.type === "video" ? "a video, whose picture was recorded with its sound; match the voice as a sound clip of its own" : "neither a sound clip nor a caption"}`);
	}
	if (placed.some((element) => old.includes(element))) throw new Error("replace-voice: match and to name the same clip");

	// The recordings of the new voice whose words are the script's.
	const guessed = new Set<string>();
	const fromScript = (id: string) => (wordsFor(id)?.length ? undefined : ctx.scriptWordsOf?.(id));
	const wordsOf = (id: string): readonly SourceWord[] | undefined => fromScript(id) ?? wordsFor(id);
	const heard = (id: string) => {
		if (fromScript(id)) guessed.add(id);
		return wordsOf(id);
	};
	if (op.trim && op.to === undefined) throw new Error("replace-voice: trim goes with to; the recordings of media are always laid out without the silence around them");
	if (op.trim && placed.some((element) => keep.includes(element))) throw new Error("replace-voice: keep and to name the same clip, which trim lays out again; leave trim out, or take it out of keep");
	const takes = op.trim ? [...placed].sort((a, b) => a.startTime - b.startTime).map((clip) => {
		if (!asRecorded(clip, sceneOf(rootSceneId).tracks, fps)) throw new Error(`replace-voice: ${clip.agentId ?? clip.name} is cut, sped up, keyframed or locked, so it stays as it is; leave trim out`);
		if (!wordsOf(clip.mediaId)?.length) throw new Error(`replace-voice: ${clip.agentId ?? clip.name} has no words with their times; get its words first, or give them with a words op`);
		return recordingOf(clip, wordsOf);
	}) : undefined;
	const recordings = op.media === undefined ? takes : recordingElements(op).map((element) => {
		const loaded = mediaFor(element), words = loaded && (loaded.words ?? heard(loaded.id));
		if (!loaded || (loaded.type !== "audio" && loaded.type !== "video") || !loaded.duration) throw new Error(`replace-voice: ${element.name} is not a recording of this project`);
		if (!words?.length) throw new Error(`replace-voice: ${loaded.name ?? element.name} has no words with their times; get its words first, or give them with a words op`);
		return { mediaId: loaded.id, duration: loaded.duration, words };
	});
	if (recordings && !recordings.length) throw new Error("replace-voice: media lists the new recordings");
	for (const clip of placed) if ("mediaId" in clip && clip.mediaId) heard(clip.mediaId);
	const guesses = guessed.size;
	const names = new Map(orderedTracks(sceneOf(rootSceneId).tracks).flatMap((track) => track.elements.map((element) => [element.id, element.agentId ?? element.id] as const)));

	const before = ctx.list;
	const { scenes, told } = replaceVoice({
		scenes: before, sceneId: rootSceneId, fps, wordsOf, guessed: guesses > 0, recordings,
		old: old.map(({ id }) => id), placed: takes ? [] : placed.map(({ id }) => id), keep: keep.map(({ id }) => id),
	});
	for (const scene of scenes) if (!before.includes(scene)) ctx.replace(scene);
	touched.push(...told.voice.map((elementId) => ({ sceneId: rootSceneId, elementId })));
	for (const { tracks } of scenes) for (const track of orderedTracks(tracks)) for (const element of track.elements) names.set(element.id, element.agentId ?? element.id);
	const named = (ids: readonly string[]) => ids.map((id) => names.get(id) ?? id);
	result.voice = named(told.voice);
	result.seconds = told.seconds;
	result.moved = told.moved;
	// Only what there is to say: an answer without these has nothing to look at.
	if (told.keys) result.keyframes = told.keys;
	if (told.captions) result.captions = told.captions;
	if (told.reworded) result.captionsReworded = told.reworded;
	if (told.captionsGone.length) result.captionsGone = told.captionsGone;
	if (guesses) result.guessedWords = guesses;
	if (told.changed.length) result.changed = told.changed;
	if (told.moreChanged) result.moreChanged = told.moreChanged;
	if (told.shortened.length) result.shortened = named(told.shortened);
	if (told.slowed.length) result.slowed = told.slowed.map(({ id, speed }) => ({ clip: names.get(id) ?? id, speed }));
	if (told.ranOut.length) result.ranOut = named(told.ranOut);
	if (told.shared.length) result.shared = named(told.shared);
}
