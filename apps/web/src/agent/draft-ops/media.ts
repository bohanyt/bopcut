// Media ops: replace the file clips show, a file's spoken words, evidence shots, character motions.
import type { DraftContext, OpOf } from "./context";
import { evidenceImage, planEvidence } from "../evidence";
import { motionKeyframes } from "../motions";
import { replacementOf } from "../replace-media-op";
import { getReachableScenes, resolveMatch } from "../scene-graph";
import { parseSourceWords } from "@/media/words";
import type { TimelineElement } from "@/timeline";
import { isMediaClip, replaceMediaInScenes } from "@/timeline/replace-media";
import { clipSpeed } from "@/retime/curve";
import { TICKS_PER_SECOND } from "@/wasm";

const seconds = (ticks: number) => ticks / TICKS_PER_SECOND;

export function replaceMediaOp(ctx: DraftContext, op: OpOf<"replace-media">, result: any): void {
	const { rootSceneId, fps, mediaFor, touched, sceneOf, replace, find, addresses } = ctx;
	const byMedia = op.mediaId !== undefined;
	if (byMedia === (op.match !== undefined)) throw new Error("replace-media needs mediaId (every clip showing that file) or match (one clip), not both");
	const loaded = mediaFor(replacementOf(op));
	if (!loaded) throw new Error("replace-media: the new file did not load");
	let fromId: string;
	let clips: string[] | undefined;
	if (byMedia) {
		if (typeof op.mediaId !== "string") throw new Error("replace-media: mediaId must be a string");
		fromId = op.mediaId;
	} else {
		const hit = find(op.match);
		if (!isMediaClip(hit.element)) throw new Error(`replace-media: ${hit.element.agentId ?? hit.element.name} shows no file of the project`);
		fromId = hit.element.mediaId;
		clips = [hit.element.id];
	}
	if (fromId === loaded.id) throw new Error("replace-media: the clips already show this file");
	const reachable = new Set(getReachableScenes(ctx.list, rootSceneId).map((scene) => scene.id));
	const { scenes: next, outcome } = replaceMediaInScenes({
		scenes: ctx.list.filter((scene) => reachable.has(scene.id)), fromId, clips, fps,
		media: { id: loaded.id, type: loaded.type, duration: loaded.duration, hasAudio: loaded.hasAudio },
	});
	// Every op that finds a clip changes it: with a locked one among them, none changes.
	if (outcome.locked) throw new Error(`locked: ${outcome.locked} ${outcome.locked === 1 ? "clip showing this file is" : "clips showing this file are"} locked in the editor; ask the person to unlock ${outcome.locked === 1 ? "it" : "them"}, or replace the others one by one with match`);
	if (!outcome.replaced.length) throw new Error(`no clip shows media ${fromId}`);
	for (const scene of next) if (scene !== sceneOf(scene.id)) replace(scene);
	const refs = outcome.replaced.map(({ sceneId, elementId }) => ({ sceneId, elementId }));
	touched.push(...refs);
	result.mediaId = loaded.id;
	result.from = fromId;
	addresses(result, "elements", refs);
	// Per element: kept (the same part plays), moved-trim (the trim moved back), shortened (the file is shorter than the clip).
	result.fits = outcome.replaced.map(({ fit }) => fit);
}

export function wordsOp(ctx: DraftContext, op: OpOf<"words">, result: any): void {
	const { draftWords } = ctx;
	if (typeof op.mediaId !== "string") throw new Error("words needs mediaId");
	const words = parseSourceWords(op.words);
	if (!words) throw new Error("words must be a list of {text, start, end} in seconds");
	draftWords.set(op.mediaId, words);
	result.mediaId = op.mediaId;
	result.words = words.length;
}

/** Whether `track` names an audio track: a whole number from 0, the first. */
export function isAudioTrackIndex(track: unknown): track is number {
	return typeof track === "number" && Number.isSafeInteger(track) && track >= 0;
}

/**
 * The audio track a media file is heard on (the bridge checks the file has it and stores it first). Its
 * words go, as they were heard on another track: later ops of the draft do not cut by them.
 */
export function audioTrackOp(ctx: DraftContext, op: OpOf<"audio-track">, result: any): void {
	if (typeof op.mediaId !== "string") throw new Error("audio-track needs mediaId");
	if (!isAudioTrackIndex(op.track)) throw new Error("track must be a whole number from 0 (the first audio track)");
	ctx.draftWords.set(op.mediaId, null);
	result.mediaId = op.mediaId;
	result.track = op.track;
}

export function evidenceOp(ctx: DraftContext, op: OpOf<"evidence">, result: any): void {
	const { canvas, mediaFor, finish, add } = ctx;
	const image = evidenceImage(op);
	const loaded = mediaFor(image);
	if (!loaded || loaded.type !== "image") throw new Error("evidence needs an image (a screenshot or still)");
	const plan = planEvidence({ op, media: loaded, canvas });
	image.keyframes = plan.keyframes;
	result.agentId = op.agent_id;
	add(op.track ?? { name: "Evidence" }, image, result);
	const highlights: unknown[] = [];
	result.highlights = highlights;
	for (const { track, element } of plan.highlights) {
		const placed: any = {};
		add(track, element, placed);
		finish.push(() => { highlights.push(placed.element); });
	}
}

export function motionOp(ctx: DraftContext, op: OpOf<"motion">, result: any): void {
	const { rootSceneId, find, wordsFor, run } = ctx;
	// The motion's keyframes go on the clip as a set op's would (merged with its other keys).
	const { op: _op, match, voice, ...motion } = op;
	let words: { start: number; end: number }[] | undefined;
	if (voice !== undefined) {
		if (motion.motion !== "talk") throw new Error("motion voice: only talk follows a voice");
		// The voice clip is only read, so a locked one is fine.
		const heard = resolveMatch(ctx.list, rootSceneId, voice);
		if ("error" in heard) throw new Error(`motion voice: ${heard.error}`);
		const character = find(match);
		if (heard.hit.sceneId !== character.sceneId) throw new Error("motion voice: the voice clip must be in the character's scene");
		const clip = heard.hit.element as TimelineElement & { mediaId?: unknown };
		const spoken = wordsFor(clip.mediaId);
		if (!spoken?.length) throw new Error("motion voice: the voice clip's media has no words (send a words op, or get its words first)");
		const speed = clipSpeed(clip, TICKS_PER_SECOND);
		const clipStart = seconds(clip.startTime);
		const clipEnd = clipStart + seconds(clip.duration);
		// Source seconds to the timeline, then relative to the character's clip; words cut off by the voice clip are left out.
		const onTimeline = (source: number) => clipStart + speed.clipAt(source - seconds(clip.trimStart));
		words = spoken
			.map((word) => ({ start: onTimeline(word.start), end: onTimeline(word.end) }))
			.filter((word) => word.start >= clipStart - 1e-6 && word.end <= clipEnd + 1e-6)
			.map((word) => ({ start: word.start - seconds(character.element.startTime), end: word.end - seconds(character.element.startTime) }));
	}
	const keyframes = motionKeyframes({ ...motion, ...(words ? { words } : {}) });
	run({ op: "set", match, keyframes, keyframesMode: "merge" }, result);
	result.motion = op.motion;
	result.keyframes = keyframes.length;
}
