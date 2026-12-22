// Ready-made motions on a clip of the timeline: what the clip does already, and the words of the voice it speaks. Used
// by the `motion` op and by the `motions` of an element that is added, in a draft, a compound or a bundle.
import { getElementKeyframes, removeElementKeyframe } from "@/animation";
import { resolveAnimationPathValueAtTime } from "@/animation/resolve";
import type { AnimationPath } from "@/animation/types";
import type { SourceWord } from "@/media/words";
import { clipSpeed } from "@/retime/curve";
import { type TScene, type TimelineElement, updateElementInSceneTracks } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { easeAgentKeyframe, upsertAgentKeyframe } from "./compound-content";
import type { AgentKeyframe } from "./elements";
import { type AgentMotion, type MotionClip, type PendingMotions, type SpokenWord, motionKeyframes } from "./motions";
import { type ElementHit, type SceneInstance, getSceneInstances, orderedTracks, resolveMatch } from "./scene-graph";

const seconds = (ticks: number) => ticks / TICKS_PER_SECOND;

/** A number from 0 to 1 that stays the same for the same name. */
function seedOf(name: string): number {
	let hash = 0;
	for (const letter of name) hash = (hash * 31 + letter.charCodeAt(0)) % 997;
	return hash / 996;
}

export function motionClip(element: TimelineElement): MotionClip {
	const params = element.params as Record<string, unknown>;
	const keys = getElementKeyframes({ animations: element.animations });
	return {
		duration: seconds(element.duration),
		valueAt: (path, time) => {
			const own = params[path];
			return resolveAnimationPathValueAtTime({
				animations: element.animations, propertyPath: path as AnimationPath, localTime: time * TICKS_PER_SECOND, fallbackValue: typeof own === "number" ? own : 0,
			});
		},
		keyTimes: (path) => keys.filter((key) => key.propertyPath === path).map((key) => seconds(key.time)),
		seed: seedOf(element.agentId ?? element.name),
	};
}

/** Without the keys that lie between the first and the last one given, path by path: the new keys take over that stretch. */
export function clearKeyWindows<T extends TimelineElement>(element: T, keyframes: readonly { propertyPath: string; time: number }[]): T {
	const windows = new Map<string, [number, number]>();
	for (const { propertyPath, time } of keyframes) {
		const [from, to] = windows.get(propertyPath) ?? [time, time];
		windows.set(propertyPath, [Math.min(from, time), Math.max(to, time)]);
	}
	// Times of keys are whole ticks: half a tick of room on both sides finds those at the ends.
	const gone = getElementKeyframes({ animations: element.animations }).filter(({ propertyPath, time }) => {
		const window = windows.get(propertyPath);
		return window && time >= window[0] * TICKS_PER_SECOND - 0.5 && time <= window[1] * TICKS_PER_SECOND + 0.5;
	});
	if (!gone.length) return element;
	const animations = gone.reduce((left, { propertyPath, id }) => removeElementKeyframe({ animations: left, propertyPath, keyframeId: id }), element.animations);
	return { ...element, animations };
}

/** Seconds of the voice's timeline as seconds of the character's, or null where the scene the character is in does not play. */
type Place = (time: number) => number | null;

/** Down through the compound clips of `chain` (outermost first), from the root's time to that of the scene inside. */
const into = ({ chain }: SceneInstance): Place => (time) => {
	for (const clip of chain) {
		const inside = time - seconds(clip.startTime);
		if (inside < -1e-6 || inside > seconds(clip.duration) + 1e-6) return null;
		time = inside + seconds(clip.trimStart);
	}
	return time;
};
const outOf = ({ chain }: SceneInstance): Place => (time) => {
	for (const clip of [...chain].reverse()) {
		const played = time - seconds(clip.trimStart);
		if (played < -1e-6 || played > seconds(clip.duration) + 1e-6) return null;
		time = played + seconds(clip.startTime);
	}
	return time;
};

/**
 * The words a motion's voice speaks, in seconds of the character's clip; none for a motion without a voice. The voice may
 * play on another timeline than the character, such as beside the 3D scene it stands in.
 */
export function voiceWords({ motion, voice }: AgentMotion, character: Pick<ElementHit, "sceneId" | "element">, { scenes, rootSceneId, wordsFor }: Voices): SpokenWord[] | undefined {
	if (voice === undefined) return undefined;
	if (motion !== "talk") throw new Error("motion voice: only talk follows a voice");
	// The voice clip is only read, so a locked one is fine.
	const heard = resolveMatch(scenes, rootSceneId, typeof voice === "string" ? { agentId: voice } : voice);
	if ("error" in heard) throw new Error(`motion voice: ${heard.error}`);
	const clip = heard.hit.element as TimelineElement & { mediaId?: unknown };
	if (clip.type !== "audio" && clip.type !== "video") throw new Error("motion voice: the voice must be an audio or video clip");
	const spoken = wordsFor(clip.mediaId);
	if (!spoken?.length) throw new Error("motion voice: the voice clip's media has no words (send a words op, or get its words first)");
	const speed = clipSpeed(clip, TICKS_PER_SECOND);
	const clipStart = seconds(clip.startTime);
	const clipEnd = clipStart + seconds(clip.duration);
	// Source seconds to the timeline of the voice; words cut off by the voice clip are left out.
	const played = spoken
		.map((word) => ({ start: clipStart + speed.clipAt(word.start - seconds(clip.trimStart)), end: clipStart + speed.clipAt(word.end - seconds(clip.trimStart)) }))
		.filter((word) => word.start >= clipStart - 1e-6 && word.end <= clipEnd + 1e-6);
	const from = seconds(character.element.startTime);
	const placed = (place: Place) => played.flatMap((word) => {
		const start = place(word.start), end = place(word.end);
		return start === null || end === null ? [] : [{ start: start - from, end: end - from }];
	});
	if (heard.hit.sceneId === character.sceneId) return placed((time) => time);
	const instances = getSceneInstances(scenes, rootSceneId);
	const length = seconds(character.element.duration);
	// A scene can play in more than one place: the first where the character is there for a word.
	for (const outer of instances.get(heard.hit.sceneId)?.instances ?? []) {
		for (const inner of instances.get(character.sceneId)?.instances ?? []) {
			const words = placed((time) => {
				const root = outOf(outer)(time);
				return root === null ? null : into(inner)(root);
			}).filter((word) => word.end > 0 && word.start < length);
			if (words.length) return words;
		}
	}
	throw new Error("motion voice: the voice does not play while the character is there");
}

/** The keyframes of a motion on this clip, and how they go in (`idle` fills up, the others take over their stretch). */
export function clipMotion(element: TimelineElement, motion: AgentMotion, words?: SpokenWord[]): { keyframes: AgentKeyframe[]; keyframesMode: "merge" | "window" } {
	const { voice: _, ...given } = motion;
	return { keyframes: motionKeyframes({ ...given, ...(words && { words }) }, motionClip(element)), keyframesMode: motion.motion === "idle" ? "merge" : "window" };
}

type Voices = { scenes: TScene[]; rootSceneId: string; wordsFor: (mediaId: unknown) => SourceWord[] | undefined };

/** The clip with these motions on it, one after another. */
export function moveClip(start: TimelineElement, { motions, label }: Pick<PendingMotions, "motions" | "label">, sceneId: string, voices: Voices): TimelineElement {
	try {
		return motions.reduce((element, motion) => {
			const { keyframes, keyframesMode } = clipMotion(element, motion, voiceWords(motion, { sceneId, element }, voices));
			const keys = keyframes.map(({ path, ...key }) => ({ ...key, propertyPath: path }));
			const cleared = keyframesMode === "window" ? clearKeyWindows(element, keys) : element;
			const keyed = keys.reduce((clip, key) => upsertAgentKeyframe(clip, key, { strict: true }), cleared);
			return keys.reduce((clip, key) => easeAgentKeyframe(clip, key), keyed);
		}, start);
	} catch (error) {
		throw new Error(`${error instanceof Error ? error.message : String(error)} (${label})`);
	}
}

/** Puts the motions of added elements on them, once every clip and its keyframes are in. */
export function applyPendingMotions({ scenes, motions, defaultSceneId, rootSceneId = defaultSceneId, wordsFor }: {
	scenes: TScene[]; motions: readonly PendingMotions[]; defaultSceneId: string;
} & Omit<Voices, "scenes" | "rootSceneId"> & { rootSceneId?: string }): TScene[] {
	return motions.reduce((list, pending) => list.map((scene) => {
		if (scene.id !== (pending.sceneId || defaultSceneId)) return scene;
		const track = orderedTracks(scene.tracks).find(({ elements }) => (elements as TimelineElement[]).some(({ id }) => id === pending.elementId));
		if (!track) return scene;
		return { ...scene, tracks: updateElementInSceneTracks({ tracks: scene.tracks, trackId: track.id, elementId: pending.elementId, update: (element) => moveClip(element, pending, scene.id, { scenes: list, rootSceneId, wordsFor }) }) };
	}), scenes);
}
