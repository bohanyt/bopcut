// What the agent sees: the root timeline (`tracks`, unchanged shape) plus every compound clip's
// content (`compounds`), with relative times, root-time visible intervals, and addresses.
import type { CompoundElement, TScene, TimelineElement, TimelineTrack } from "@/timeline";
import { calculateTotalDuration } from "@/timeline";
import { isCompoundElement, isCompoundScene } from "@/timeline/compound";
import { isSourceAudioEnabled } from "@/timeline/audio-separation";
import { TICKS_PER_SECOND } from "@/wasm";
import type { SourceWord } from "@/media/words";
import type { Effect } from "@/effects/types";
import { maskMode } from "@/masks/modes";
import type { Mask } from "@/masks/types";
import { cutWarnings } from "@/timeline/word-cuts";
import type { EditItem } from "./edit-log";
import { speedForAgent } from "./speed";
import { angleOf, isMulticamScene, showsTrack } from "@/multicam/angles";
import { multicamFacts, rowsOf } from "./multicam-facts";
import { getSceneInstances, orderedTracks, type SceneInstance, toRootInterval } from "./scene-graph";
import { madeAnimations } from "@/animation/follow";
import { hasKeyframesForPath } from "@/animation/keyframe-query";
import { calledIn } from "./follow";
import { readParams } from "./held-field";
import { rulesOf } from "./rules";
import { templateFacts } from "@/templates/fields";
import { trackAudioFx, trackHasEffects } from "@/media/track-sound";

/** Ticks → seconds (3 decimals); other values pass through. */
export const s = (ticks: unknown) => (typeof ticks === "number" ? Math.round((ticks / TICKS_PER_SECOND) * 1000) / 1000 : ticks);
const sec = (ticks: number) => s(ticks) as number;

export function animationSeconds(value: any): any {
	if (Array.isArray(value)) return value.map(animationSeconds);
	if (!value || typeof value !== "object") return value;
	// Where a cut or a trim left a rule (`shift`) is no change of it.
	return Object.fromEntries(Object.entries(value).flatMap(([key, entry]) => (key === "shift" ? [] : [[key, key === "time" || key === "dt" ? s(entry) : animationSeconds(entry)]])));
}

const offsetOf = (chain: CompoundElement[]) => chain.reduce((sum, clip) => sum + clip.startTime - clip.trimStart, 0);

/** `wordsOf`: spoken words of a media file, so clips whose cuts fall inside a word say so (`cutWarnings`). */
export function buildSceneSnapshot({ scenes, rootSceneId, mediaName, wordsOf }: { scenes: TScene[]; rootSceneId: string; mediaName: Map<string, string>; wordsOf?: (mediaId: string) => SourceWord[] | undefined }) {
	const byScene = getSceneInstances(scenes, rootSceneId);
	const sceneOf = new Map(scenes.map((scene) => [scene.id, scene]));
	/** The track of each clip of a multicam scene. */
	const trackOf = new Map(scenes.filter(isMulticamScene).map((scene) => [scene.id, new Map(orderedTracks(scene.tracks).flatMap(({ id, elements }) => (elements as TimelineElement[]).map((inside) => [inside.id, id] as const)))]));
	/** Whether an instance of the element's scene draws it: a piece of a multicam clip draws only the angle it shows. */
	const draws = ({ chain }: SceneInstance, e: TimelineElement) => chain.every((clip, k) => {
		const trackId = trackOf.get(clip.sceneId)?.get((chain[k + 1] ?? e).id);
		return !trackId || showsTrack(sceneOf.get(clip.sceneId)!, clip, trackId);
	});
	/** Pieces of a multicam clip that touch are one entry, so a long one with many cuts stays short to read. */
	const touches = ({ chain }: SceneInstance, before: { end: number } | undefined, start: number): before is { end: number } =>
		!!before && before.end === start && chain.some(({ angle }) => angle);
	const shownIn = (own: SceneInstance[], e: TimelineElement) => {
		const out: { start: number; end: number; path: string[] }[] = [];
		for (const instance of own) {
			const interval = toRootInterval(e.startTime, e.startTime + e.duration, instance.chain);
			if (!interval || !draws(instance, e)) continue;
			const last = out.at(-1);
			if (touches(instance, last, interval[0])) last.end = interval[1];
			else out.push({ start: interval[0], end: interval[1], path: instance.path });
		}
		return out.map(({ start, end, path }) => ({ start: sec(start), end: sec(end), path }));
	};
	const placesOf = (instances: SceneInstance[]) => {
		const out: { path: string[]; compoundId: string; agentId: string | null; offset: number; start: number; end: number; shown: boolean }[] = [];
		for (const instance of instances) {
			const clip = instance.chain[instance.chain.length - 1];
			const interval = toRootInterval(clip.startTime, clip.startTime + clip.duration, instance.chain.slice(0, -1));
			const offset = offsetOf(instance.chain);
			const last = out.at(-1);
			if (interval && last?.shown && last.offset === offset && touches(instance, last, interval[0])) last.end = interval[1];
			else out.push({ path: instance.path, compoundId: clip.id, agentId: clip.agentId ?? null, offset, start: interval?.[0] ?? 0, end: interval?.[1] ?? 0, shown: !!interval });
		}
		return out.map(({ path, compoundId, agentId, offset, start, end, shown }) => ({ path, compoundId, agentId, offset: sec(offset), visible: shown ? [{ start: sec(start), end: sec(end) }] : [] }));
	};
	const element = (e: TimelineElement, sceneId: string) => {
		const { instances: own = [], truncated = false } = byScene.get(sceneId) ?? {};
		const x = e as any;
		return {
			id: e.id, agentId: e.agentId ?? null, type: e.type, name: e.name, media: x.mediaId ? mediaName.get(x.mediaId) ?? null : null, mediaId: x.mediaId ?? null,
			start: sec(e.startTime), duration: sec(e.duration), end: sec(e.startTime + e.duration), trimStart: sec(e.trimStart), trimEnd: sec(e.trimEnd),
			effectType: x.effectType ?? null, graphic: x.definitionId ? { definitionId: x.definitionId } : null, icon: x.definitionId === "icon" ? { name: e.params.iconName, color: e.params.color } : null, groupId: e.groupId ?? null, params: readParams(e.params), hasKeyframes: Object.keys(e.animations ?? {}).some((propertyPath) => hasKeyframesForPath({ animations: madeAnimations(e.animations), propertyPath })),
			...rulesOf(e, calledIn(sceneOf.get(sceneId)!.tracks)),
			sceneId, path: own[0]?.path ?? null,
			...(e.agentId && e.humanFields?.length ? { humanFields: e.humanFields } : {}),
			...(e.locked ? { locked: true } : {}),
			// A transition part: the id of the clip it leads into (it follows that clip), and for a crossfade
			// or slide the clip before the cut whose footage it goes on showing.
			...(e.transitionOf ? { transitionOf: e.transitionOf } : {}),
			...(e.transitionFrom ? { transitionFrom: e.transitionFrom } : {}),
			...(e.captionOf ? { captionOf: e.captionOf } : {}),
			// What it follows: that clip's id (several once it was split), and where that was when they were attached.
			...(e.attachedTo ? { attachedTo: e.attachedTo } : {}),
			...(e.type === "text" && e.caption ? { caption: { text: e.params.content, ...e.caption } } : {}),
			// Whether a video clip plays its file's own sound (false once separated, or added without `sourceAudio: true`).
			...(e.type === "video" ? { sourceAudio: isSourceAudioEnabled({ element: e }) } : {}),
			// A clip's speed (`duration` is what plays on the timeline: it plays `duration × speed` of its source), or the points of its speed ramp.
			...speedForAgent(x.retime),
			...(Array.isArray(x.masks) && x.masks.length ? { masks: x.masks.map((mask: Mask, index: number, { length }: Mask[]) => {
				const mode = maskMode(mask, index);
				// What each does only says something when there are more, or the one does not just show its shape.
				return { id: mask.id, type: mask.type, ...(length > 1 || mode !== "add" ? { mode } : {}), params: mask.params };
			}) } : {}),
			// The clip's own effects, the first applied first. One turned off says so.
			...(Array.isArray(x.effects) && x.effects.length ? { effects: x.effects.map(({ id, type, params, enabled }: Effect) => ({ id, type, params, ...(enabled ? {} : { enabled }) })) } : {}),
			...cutWarningsOf(e),
			// Where it shows in the root timeline, once per path to its scene; [] = trimmed out by an enclosing clip.
			visible: shownIn(own, e),
			// Only the first MAX_INSTANCES_PER_SCENE paths of a shared scene are listed.
			...(truncated ? { truncated: true } : {}),
			...(isCompoundElement(e) ? { compound: { sceneId: e.sceneId, kind: "compound", ...angleShown(e), volume: typeof e.params.volume === "number" ? e.params.volume : 0, muted: e.params.muted === true, sourceDuration: sec(e.sourceDuration ?? 0) } } : {}),
		};
	};
	/** The angle (by number) a piece of a multicam clip shows. */
	function angleShown(e: CompoundElement) {
		const scene = sceneOf.get(e.sceneId);
		const shown = scene && angleOf(scene, e);
		return shown ? { angle: shown.number } : {};
	}
	function cutWarningsOf(e: TimelineElement) {
		const mediaId = (e as { mediaId?: unknown }).mediaId;
		if ((e.type !== "video" && e.type !== "audio") || typeof mediaId !== "string") return {};
		const words = wordsOf?.(mediaId);
		const warnings = words ? cutWarnings(e, words) : [];
		return warnings.length ? { cutWarnings: warnings } : {};
	}
	const lane = (track: TimelineTrack, group: string, index: number, sceneId: string) => ({
		group, index, id: track.id, name: track.name, type: track.type, hidden: "hidden" in track ? track.hidden ?? false : false, muted: "muted" in track ? track.muted ?? false : false,
		...(track.locked ? { locked: true } : {}),
		// The sound effects of the whole track, as op track-sound takes them.
		...(trackHasEffects(track) ? { audioFx: trackAudioFx(track) } : {}),
		elements: track.elements.map((e: TimelineElement) => element(e, sceneId)),
	});
	const lanes = (scene: TScene) => [
		...scene.tracks.overlay.map((track, i) => lane(track, "overlay", i, scene.id)),
		lane(scene.tracks.main, "main", 0, scene.id),
		...scene.tracks.audio.map((track, i) => lane(track, "audio", i, scene.id)),
	];
	const root = scenes.find((scene) => scene.id === rootSceneId);
	const compounds = [...byScene.entries()].filter(([sceneId]) => sceneId !== rootSceneId).flatMap(([sceneId, { instances, truncated }]) => {
		const scene = scenes.find((s) => s.id === sceneId);
		if (!scene || !instances[0]) return [];
		const multicam = multicamFacts(scene, instances);
		// No one list says what two tracks show: get_angles has one for each.
		if (multicam && root && rowsOf(root, instances).length > 1) delete multicam.cuts;
		return [{
			sceneId, name: scene.name, kind: scene.kind ?? null, ...(scene.space && { space: scene.space }), duration: sec(calculateTotalDuration({ tracks: scene.tracks })), path: instances[0].path, truncated,
			// Each clip that shows this content: root time = nested time + offset, inside `visible`.
			instances: placesOf(instances),
			// A multicam clip: its angles and sounds by name, and which angle shows from when.
			...(multicam && { multicam }),
			// A template: which design, and what is filled in, as `fields` of a set op takes it.
			...(scene.template && { template: templateFacts(scene) }),
			tracks: lanes(scene),
		}];
	});
	return { sceneId: rootSceneId, tracks: root ? lanes(root) : [], compounds };
}

/**
 * Flat list of every element under the root (each scene once) for the human edit log, with the
 * element's root-time span through its first path, so moving it between scenes can be told apart
 * from retiming it.
 */
/** Edit items under every root scene of the project (each scene once): opening another scene is not an edit. */
export function buildAllEditItems({ scenes, mediaName }: { scenes: TScene[]; mediaName: Map<string, string> }): EditItem[] {
	const seen = new Map<string, EditItem>();
	for (const root of scenes.filter((scene) => !isCompoundScene(scene))) {
		for (const item of buildEditItems({ scenes, rootSceneId: root.id, mediaName })) {
			const key = `${item.sceneId}\u0000${item.id}`;
			if (!seen.has(key)) seen.set(key, item);
		}
	}
	return [...seen.values()];
}

export function buildEditItems({ scenes, rootSceneId, mediaName }: { scenes: TScene[]; rootSceneId: string; mediaName: Map<string, string> }): EditItem[] {
	const items: EditItem[] = [];
	for (const [sceneId, { instances }] of getSceneInstances(scenes, rootSceneId, 1)) {
		const scene = scenes.find((s) => s.id === sceneId);
		const first = instances[0];
		if (!scene || !first) continue;
		const offset = offsetOf(first.chain);
		for (const track of [...scene.tracks.overlay, scene.tracks.main, ...scene.tracks.audio]) {
			for (const e of track.elements as TimelineElement[]) {
				const end = e.startTime + e.duration;
				const visible = toRootInterval(e.startTime, end, first.chain);
				items.push({
					id: e.id, agentId: e.agentId ?? null, name: e.name, media: mediaName.get((e as any).mediaId) ?? null, type: e.type, track: track.name, trackId: track.id,
					// Caption words, timings and highlights (by reference: elements are never mutated).
					...((e as { caption?: unknown }).caption !== undefined ? { caption: (e as { caption?: unknown }).caption } : {}),
					sceneId, path: first.path, ...(isCompoundElement(e) ? { contentSceneId: e.sceneId } : {}),
					startTime: sec(e.startTime), duration: sec(e.duration), trimStart: sec(e.trimStart), trimEnd: sec(e.trimEnd),
					rootStart: sec(visible ? visible[0] : e.startTime + offset), rootEnd: sec(visible ? visible[1] : end + offset),
					params: structuredClone(readParams(e.params ?? {})), animations: animationSeconds(madeAnimations(e.animations ?? {})),
					...("effects" in e && e.effects?.length ? { effects: e.effects } : {}),
					...("masks" in e && e.masks?.length ? { masks: e.masks } : {}),
					...(e.attachedTo ? { attachedTo: e.attachedTo.to } : {}),
				});
			}
		}
	}
	return items;
}
