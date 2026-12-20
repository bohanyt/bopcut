// The clips of a scene after the voice they go with changed (pure): each edge goes where the words put it
// (time-map.ts). Pictures, texts and compounds are cut or lengthened there, sounds keep their pace, and what
// belongs to footage (its keyframes, a clip on a point of it) stays with the footage.
import { mapAnimationTimes } from "@/animation";
import { isMulticamScene } from "@/multicam/angles";
import { clipSpeed, hasSpeedRamp } from "@/retime";
import { calculateTotalDuration, type SceneTracks, type TextElement, type TimelineElement, type TimelineTrack, type TScene } from "@/timeline";
import { isSeparatedAudioOf } from "@/timeline/audio-separation";
import { isCompoundElement } from "@/timeline/compound";
import { isLockedElement, lockedClipError } from "@/timeline/lock";
import { VoiceError } from "./voice-error";
import { isTransitionPart } from "@/timeline/transition-link";
import { stretchedContent, stretchTemplate } from "@/templates/stretch";
import { fittedCaption } from "@/text/caption";
import type { FrameRate } from "opencut-wasm";
import { type MediaTime, mediaTime, roundFrameTicks, TICKS_PER_SECOND } from "@/wasm";
import { type NewCaption, newCaptions, type Voices } from "./captions";
import { keyTimes } from "./key-times";
import type { TimeMap, VoiceMap } from "./time-map";

/** A sound up to this long is an effect: it plays in full where its moment goes. */
const SOUND_EFFECT = 2 * TICKS_PER_SECOND;
/** Left with less than this share of its length, and this much shorter, a clip is told: it may be too short to be seen. */
const MUCH_SHORTER = 0.6, MUCH = 0.3 * TICKS_PER_SECOND;

/** What to look at afterwards, by the clips' ids. */
export interface Retimed {
	moved: number; keys: number;
	/** Cut much shorter than it was. */
	shortened: string[];
	/** Footage that ran out and plays slower, by how fast it plays now against before. */
	slowed: { id: string; speed: number }[];
	/** It ends before the moment it ended at: there is no more of it. */
	ranOut: string[];
	/** A compound shown in several places: what is in it was left as it was. */
	shared: string[];
	/** Captions with the new voice's words, and how many of them say something else than before. */
	captions: number; reworded: number;
	/** Captions of words that are not said any more: gone, by what they showed. */
	captionsGone: string[];
}
export interface RetimeInput {
	scenes: readonly TScene[]; map: VoiceMap; voices: Voices; fps: FrameRate;
	/** Where the old voice's words start, in order (ticks of the scene). */
	starts: readonly number[];
	/** Clips that stay as they are. */
	skip: ReadonlySet<string>;
	/** The clip of the new voice that plays at a moment (ticks of the scene), for the captions linked to the old one. */
	voiceAt: (time: number) => string | undefined;
}

const time = (ticks: number): MediaTime => mediaTime({ ticks: Math.round(ticks) });
const tracksOf = (tracks: SceneTracks): TimelineTrack[] => [...tracks.overlay, tracks.main, ...tracks.audio];
/** The nearest frame to a time, also one below 0. */
export const toFrame = (ticks: number, fps: FrameRate): number => Math.sign(ticks) * roundFrameTicks({ ticks: Math.round(Math.abs(ticks)), fps });
const countKeys = (element: TimelineElement) => Object.values(element.animations ?? {}).reduce((sum, data) =>
	sum + (data && "keys" in data && Array.isArray(data.keys) ? data.keys.length : 0), 0);

/** The scenes with what is in `sceneId` (and in the compounds only it shows) where `map` puts it. Throws for a locked clip that would have to change. */
export function retimeScene(input: RetimeInput, sceneId: string): { scenes: TScene[]; told: Retimed } {
	const told: Retimed = { moved: 0, keys: 0, shortened: [], slowed: [], ranOut: [], shared: [], captions: 0, reworded: 0, captionsGone: [] };
	const { fps, skip, voices } = input;
	const frame = (ticks: number) => toFrame(ticks, fps);
	const oneFrame = Math.round((TICKS_PER_SECOND * fps.denominator) / fps.numerator);
	const uses = new Map<string, number>();
	for (const scene of input.scenes) for (const track of tracksOf(scene.tracks)) for (const element of track.elements) {
		if (isCompoundElement(element)) uses.set(element.sceneId, (uses.get(element.sceneId) ?? 0) + 1);
	}
	const scenes = new Map(input.scenes.map((scene) => [scene.id, scene]));

	/** `before` and `after`: from a moment of this scene to the same one of the scene with the voice, as it was and as it is now. */
	const inScene = (id: string, map: VoiceMap, starts: readonly number[], before: number, after: number): void => {
		const scene = scenes.get(id)!;
		const went = (at: number, side: "before" | "after") => at + frame(map.exact.at(at, side) - at);
		const clips = tracksOf(scene.tracks).flatMap((track): TimelineElement[] => track.elements);
		const byId = new Map(clips.map((clip) => [clip.id, clip]));
		const done = new Map<string, TimelineElement>();
		const total = calculateTotalDuration({ tracks: scene.tracks }) as number;
		const captions = newCaptions({ voices, offset: before, frame, captions: clips.flatMap((clip) => (clip.type === "text" && clip.caption?.words.length && !skip.has(clip.id) ? [clip] : [])) });

		const footageKeys = (element: TimelineElement, from: number, to: number, rate: number, start: number) =>
			mapAnimationTimes({ animations: element.animations, map: (at) => to + (element.startTime + at - from) * rate - start });

		const track = <T extends TimelineTrack>(of: T): T => {
			const elements = [...of.elements].sort((a, b) => a.startTime - b.startTime) as TimelineElement[];
			let free = -Infinity;
			const next = elements.flatMap((element, i): TimelineElement | [] => {
				if (skip.has(element.id) || isTransitionPart(element)) return element;
				const caption = captions.get(element.id);
				if (caption !== undefined) {
					const changed = caption && recaptioned(element as TextElement, caption);
					if (changed !== element && isLockedElement(of, element)) throw new VoiceError("locked", lockedClipError(element).message, element.name);
					if (!changed) told.captionsGone.push(String(element.params.content ?? ""));
					return changed ?? [];
				}
				const was = { start: element.startTime as number, duration: element.duration as number };
				const end = was.start + was.duration, after = elements[i + 1];
				// Two clips on a cut stay on it, wherever a pause opens there.
				const touching = after !== undefined && Math.abs(after.startTime - end) <= oneFrame / 2 && !skip.has(after.id);
				let start = went(was.start, "after");
				let until = touching ? went(after.startTime, "after") + end - after.startTime : went(end, "before");
				// A sound effect, or a sound that plays to the end of its file, plays in full.
				const sound = element.type === "audio" && (was.duration <= SOUND_EFFECT || element.trimEnd < oneFrame);
				if (sound) until = start + was.duration;
				// Where the new voice leaves no room, no clip gets lost or over the one before it.
				const late = Math.max(0, free - start);
				start += late;
				until = Math.max(sound ? until + late : until, start + oneFrame);
				free = until;
				if (sound && Math.abs(end - total) < TICKS_PER_SECOND / 10 && until < went(end, "before") - TICKS_PER_SECOND / 10) told.ranOut.push(element.id);
				const changed = retimed(element, was, { start, duration: until - start }, sound);
				if (changed !== element && isLockedElement(of, element)) throw new VoiceError("locked", lockedClipError(element).message, element.name);
				done.set(element.id, changed);
				return changed;
			});
			return next.length === elements.length && next.every((element, i) => element === elements[i]) ? of : { ...of, elements: next } as T;
		};

		const recaptioned = (element: TextElement, { start, end, words, reworded }: NewCaption): TextElement => {
			told.captions++;
			if (reworded) told.reworded++;
			const was = { start: element.startTime as number, duration: element.duration as number }, now = { start: start - after, duration: end - start };
			const content = reworded ? words.map(({ text }) => text).join(" ") : String(element.params.content ?? "");
			const voice = element.captionOf === undefined ? undefined : input.voiceAt(start + (words[0]?.start ?? 0) * TICKS_PER_SECOND);
			return {
				...element, startTime: time(now.start), duration: time(now.duration), trimStart: time(0), trimEnd: time(0),
				params: { ...element.params, content },
				caption: { ...element.caption!, ...fittedCaption({ text: content, duration: now.duration / TICKS_PER_SECOND, words }) },
				...(voice && { captionOf: voice }),
				...(element.animations && { animations: mapAnimationTimes({ animations: element.animations, map: keyTimes({ animations: element.animations, map, starts, was, now }) }) }),
			};
		};

		const retimed = (element: TimelineElement, was: { start: number; duration: number }, now: { start: number; duration: number }, sound: boolean): TimelineElement => {
			const inner = isCompoundElement(element) ? scenes.get(element.sceneId) : undefined;
			const same = now.start === was.start && now.duration === was.duration;
			// A ready-made design gets longer or shorter in its middle.
			const design = now.duration !== was.duration && stretchedContent([...scenes.values()], element);
			if (design) scenes.set(design.id, stretchTemplate(design, time(now.duration)));
			if (inner && !isMulticamScene(inner) && !inner.template) {
				if ((uses.get(inner.id) ?? 0) > 1) { if (!same) told.shared.push(element.id); }
				else {
					const offset = was.start - element.trimStart, moved = now.start - element.trimStart;
					const inside = (of: TimeMap): TimeMap => ({ at: (at, side) => of.at(at + offset, side) - moved });
					inScene(inner.id, { exact: inside(map.exact), even: inside(map.even) }, starts.map((at) => at - offset), before + offset, after + moved);
				}
			}
			const placed = { ...element, startTime: time(now.start), duration: time(now.duration) } as TimelineElement;
			let rate = 1;
			// Only what plays something has an end to run into.
			const plays = element.type === "video" || element.type === "audio" || isCompoundElement(element);
			if (plays && !sound) {
				const content = inner && scenes.get(inner.id);
				const source = content ? calculateTotalDuration({ tracks: content.tracks }) as number
					: element.sourceDuration !== undefined ? element.sourceDuration as number : element.trimStart + clipSpeed(element).sourceAt(was.duration) + element.trimEnd;
				const left = Math.max(0, source - element.trimStart);
				let need = clipSpeed(element).sourceAt(now.duration);
				// What already showed an empty end goes on doing so.
				if (need > left + 2 && now.duration > was.duration && clipSpeed(element).sourceAt(was.duration) <= left + 2) {
					if (element.type === "video" && !hasSpeedRamp(element.retime) && left > 0) {
						rate = need / left;
						Object.assign(placed, { retime: { ...element.retime, rate: (element.retime?.rate ?? 1) / rate } });
						told.slowed.push({ id: element.id, speed: Math.round(100 / rate) / 100 });
					} else if (!isCompoundElement(element)) {
						placed.duration = time(Math.max(oneFrame, clipSpeed(element).clipAt(left)));
						told.ranOut.push(element.id);
					}
					need = left;
				}
				if (content) Object.assign(placed, { sourceDuration: time(source) });
				placed.trimEnd = time(Math.max(0, left - need));
			}
			if (placed.duration < was.duration * MUCH_SHORTER && was.duration - placed.duration > MUCH) told.shortened.push(element.id);

			const held = element.attachedTo?.offset !== undefined ? byId.get(element.attachedTo.to[0]) : undefined;
			if (element.animations && !sound) {
				if (element.type === "video" || isMulticamScene(inner)) placed.animations = footageKeys(element, was.start, now.start, rate, now.start);
				// On a point of a video: its way is the thing's in the footage, and goes where that clip goes.
				else if (held) placed.animations = footageKeys(element, held.startTime, went(held.startTime, "after"), 1, now.start);
				else {
					const at = keyTimes({ animations: element.animations, map, starts, was, now: { start: now.start, duration: placed.duration } });
					placed.animations = mapAnimationTimes({ animations: element.animations, map: at });
				}
			}
			const sameKeys = !element.animations || JSON.stringify(placed.animations) === JSON.stringify(element.animations);
			if (same && sameKeys && placed.trimEnd === element.trimEnd && placed.duration === element.duration) return element;
			told.moved++;
			if (!sameKeys) told.keys += countKeys(element);
			return placed;
		};

		const tracks: SceneTracks = { overlay: scene.tracks.overlay.map(track), main: track(scene.tracks.main), audio: scene.tracks.audio.map(track) };
		// A video's own sound on a track of its own goes as the video does.
		const videos = clips.flatMap((clip) => (clip.type === "video" ? [clip] : []));
		const withVideo = tracks.audio.map((of) => ({ ...of, elements: of.elements.map((sound) => {
			const own = byId.get(sound.id);
			const video = own && !skip.has(own.id) && videos.find((clip) => isSeparatedAudioOf({ audio: own, video: clip }) && clip.startTime === own.startTime && clip.duration === own.duration);
			const now = video && done.get(video.id);
			return now && now !== video && now.type === "video" ? { ...own, startTime: now.startTime, duration: now.duration, trimStart: now.trimStart, trimEnd: now.trimEnd, ...(now.retime && { retime: now.retime }) } as typeof sound : sound;
		}) }));
		const bookmarks = scene.bookmarks.map((note) => {
			const at = went(note.time, "after"), end = note.duration === undefined ? undefined : went(note.time + note.duration, "before");
			if (at === note.time && (end === undefined || end === note.time + note.duration!)) return note;
			return { ...note, time: time(at), ...(end !== undefined && { duration: time(Math.max(0, end - at)) }) };
		});
		scenes.set(id, { ...scene, tracks: { ...tracks, audio: withVideo }, bookmarks });
	};
	inScene(sceneId, input.map, input.starts, 0, 0);
	return { scenes: input.scenes.map((scene) => scenes.get(scene.id)!), told };
}
