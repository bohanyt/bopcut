// The length of a template: its start and end keep theirs when the clip is made longer or shorter, the middle
// stretches. Worked out when the clip changes, never while it is drawn (pure).
import { mapAnimationTimes } from "@/animation";
import { MIN_PRESET_SECONDS, PRESET_PARAM, readPresetSettings } from "@/animation/presets";
import { calculateTotalDuration } from "@/timeline";
import { followersUpToDate } from "@/timeline/property-follow";
import type { CompoundElement, SceneTracks, TimelineElement, TScene } from "@/timeline";
import { type MediaTime, roundMediaTime, ZERO_MEDIA_TIME } from "@/wasm";
import { clipList, mapClips } from "./tracks";

/** The least of the clip that stays for the middle: below it the start and the end get shorter together. */
export const MIN_MIDDLE = 0.1;

/** The shortest clip that keeps its whole start and end, in seconds, to a tenth. */
export const shortestWhole = ({ in: start, out: end }: { in: number; out: number }) => Math.ceil(((start + end) / (1 - MIN_MIDDLE)) * 10) / 10;

/** The start and the end of a clip this long. */
export function templateEdges({ in: start, out: end }: { in: number; out: number }, duration: number): { in: number; out: number } {
	const room = duration * (1 - MIN_MIDDLE);
	const share = start + end > room ? room / (start + end) : 1;
	return { in: start * share, out: end * share };
}

/** Everything in it can last as long as wanted: no video, sound or compound clip, which have a length of their own. */
const stretches = ({ tracks }: TScene): boolean =>
	clipList(tracks).every(({ type }) => type !== "video" && type !== "audio" && type !== "compound");

function moment(from: number, to: number, before: { in: number; out: number }, after: { in: number; out: number }) {
	const [lastIn, firstOut] = [before.in, from - before.out];
	const [newIn, newOut] = [after.in, to - after.out];
	return (time: number): number => {
		if (time <= lastIn) return lastIn > 0 && time > 0 ? time * (newIn / lastIn) : time;
		if (time >= firstOut) return time < from && before.out > 0 ? to - (from - time) * (after.out / before.out) : time - from + to;
		return newIn + ((time - lastIn) * (newOut - newIn)) / (firstOut - lastIn);
	};
}

/** The preset lengths of a clip whose start or end is in a part that changed its length. */
function presetLengths(element: TimelineElement, share: { in: number; out: number }): TimelineElement["params"] {
	const { in: start, out: end } = readPresetSettings(element.params);
	if ((!start || share.in === 1) && (!end || share.out === 1)) return element.params;
	const scaled = (seconds: number, by: number) => Math.max(MIN_PRESET_SECONDS, Math.round(seconds * by * 1e6) / 1e6);
	return {
		...element.params,
		...(start && share.in !== 1 && { [PRESET_PARAM.inDuration]: scaled(start.seconds, share.in) }),
		...(end && share.out !== 1 && { [PRESET_PARAM.outDuration]: scaled(end.seconds, share.out) }),
	};
}

/** The content that stretched content was made from, with the start and end it was made with. */
const madeFrom = new WeakMap<SceneTracks, { tracks: SceneTracks; in: number; out: number }>();

/**
 * The content of a template at another length, or with a start and an end of another length (`edges`). A very short
 * one has lost what it was (times are whole, a preset has a least length), so content that was stretched before and
 * not changed since is stretched from what it was made from: back at its length, it is that again.
 */
export function stretchTemplate(scene: TScene, duration: MediaTime, edges?: { in: MediaTime; out: MediaTime }): TScene {
	const { template } = scene;
	if (!template) return scene;
	const source = edges ? undefined : madeFrom.get(scene.tracks);
	if (source && source.in === template.in && source.out === template.out) scene = { ...scene, tracks: source.tracks };
	const from = calculateTotalDuration({ tracks: scene.tracks });
	const wanted = { ...template, ...edges };
	if (from <= 0 || duration <= 0) return scene;
	const before = templateEdges(template, from), after = templateEdges(wanted, duration);
	const next = edges ? { ...scene, template: wanted } : scene;
	if (from === duration && before.in === after.in && before.out === after.out) return next;
	const at = moment(from, duration, before, after);
	const share = { in: before.in > 0 ? after.in / before.in : 1, out: before.out > 0 ? after.out / before.out : 1 };
	const change = <E extends TimelineElement>(element: E): E => {
		const end = element.startTime + element.duration;
		const startTime = roundMediaTime({ time: at(element.startTime) });
		return {
			...element,
			startTime,
			duration: Math.max(1, roundMediaTime({ time: at(end) }) - startTime) as MediaTime,
			params: presetLengths(element, {
				in: element.startTime < before.in || element.startTime === 0 ? share.in : 1,
				out: end > from - before.out || end === from ? share.out : 1,
			}),
			...(element.animations && { animations: mapAnimationTimes({ animations: element.animations, map: (time) => at(element.startTime + time) - startTime }) }),
		};
	};
	const tracks = followersUpToDate(mapClips(scene.tracks, change));
	if (!edges) madeFrom.set(tracks, { tracks: scene.tracks, in: template.in, out: template.out });
	return { ...next, tracks };
}

const clipsOf = (scenes: readonly TScene[], sceneId: string): CompoundElement[] =>
	scenes.flatMap(({ tracks }) => clipList(tracks).filter((element): element is CompoundElement => element.type === "compound" && element.sceneId === sceneId));

/** The clip shows all of its template, and no other clip does: it was not cut. */
export const isWholeTemplate = (scenes: readonly TScene[], element: TimelineElement): boolean =>
	element.type === "compound" && element.trimStart === 0 && element.trimEnd === 0 &&
	scenes.some(({ id, template }) => id === element.sceneId && template) && clipsOf(scenes, element.sceneId).length === 1;

/**
 * The content of a template clip that stretches when an edge of it is moved. A template that was cut is an
 * ordinary compound clip there, as a cut keeps the picture.
 */
export function stretchedContent(scenes: readonly TScene[], element: TimelineElement): TScene | null {
	if (element.type !== "compound" || !isWholeTemplate(scenes, element)) return null;
	const scene = scenes.find(({ id }) => id === element.sceneId);
	return scene && stretches(scene) ? scene : null;
}

/**
 * Stretches the content of every whole template whose clip is longer or shorter in `after` than in `before`.
 * One whose content changed as well (an Undo, another tab) is left: that content is made for its clip.
 */
export function settleTemplates(before: readonly TScene[], after: TScene[]): TScene[] {
	if (before === after || !after.some(({ template }) => template)) return after;
	const was = new Map(before.map((scene) => [scene.id, scene]));
	const stretched = new Map<string, TScene>();
	for (const scene of after) {
		if (!scene.template || was.get(scene.id)?.tracks !== scene.tracks) continue;
		const [clip] = clipsOf(after, scene.id);
		const [old] = clipsOf(before, scene.id);
		if (!clip || !old || clip.id !== old.id || clip.duration === old.duration || !stretchedContent(after, clip)) continue;
		if (calculateTotalDuration({ tracks: scene.tracks }) !== clip.duration) stretched.set(scene.id, stretchTemplate(scene, clip.duration));
	}
	return stretched.size ? after.map((scene) => stretched.get(scene.id) ?? scene) : after;
}

/** `ZERO_MEDIA_TIME` trims and the new length as its source: what moving an edge of a whole template changes besides its span. */
export const wholeTemplatePatch = (duration: MediaTime) => ({ trimStart: ZERO_MEDIA_TIME, trimEnd: ZERO_MEDIA_TIME, sourceDuration: duration });
