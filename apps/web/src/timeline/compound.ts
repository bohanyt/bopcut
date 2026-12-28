import { withoutPresetSide } from "@/animation/presets";
import { elementsById } from "@/attach/follow";
import { followAttached, hasPlace, letGo, withClips } from "@/attach/links";
import type { FrameRate } from "opencut-wasm";
import { DEFAULT_FPS } from "@/fps/defaults";
import type {
	AudioTrack,
	Bookmark,
	CompoundElement,
	ElementRef,
	OverlayTrack,
	SceneTracks,
	TScene,
	TimelineElement,
	TimelineTrack,
	VideoTrack,
} from "@/timeline";
import { calculateTotalDuration } from "@/timeline";
import { buildDefaultScene } from "@/timeline/scenes";
import { buildEmptyTrack } from "@/timeline/placement/track-factory";
import { canPlaceTimeSpansOnTrack } from "@/timeline/placement/overlap";
import { canElementHaveAudio, isRetimableElement } from "@/timeline/element-utils";
import { angleOf, isMulticamScene, tracksHeard } from "@/multicam/angles";
import { contentOfPiece } from "@/multicam/flatten";
import { canTrackHaveAudio, isTrackSilent } from "@/timeline/track-capabilities";
import { keepAudioFadeTiming, withCompoundVolume } from "@/timeline/audio-state";
import { heardCompounds } from "@/timeline/compound-sound";
import { followTransitionSources, isTransitionPart, partsCarriedWith, transitionLinksIn, transitionPartsOf } from "@/timeline/transition-link";
import { type HeardTrack, sameTrackEffects, trackAudioFx, trackBuses, trackHasEffects } from "@/media/track-sound";
import { cloneAnimations, splitAnimationsAtTime } from "@/animation";
import { isLeafChannelData } from "@/animation/channel-data";
import { channelActs, getNormalizedScalarValueAtTime, isScalarChannel, normalizeScalarChannel } from "@/animation/interpolation";
import { limitsOf } from "@/animation/limits";
import { mapKeyValues } from "@/animation/map-key-values";
import { bakeRule } from "@/animation/rule-edits";
import type { ElementAnimations, ScalarAnimationChannel } from "@/animation/types";
import { getSourceSpanAtClipTime } from "@/retime";
import {
	buildDefaultParamValues,
	getBuiltInElementParams,
} from "@/params/registry";
import { isSceneClip } from "@/space3d/scene-roles";
import { generateUUID } from "@/utils/id";
import { animationsOfCopy, followProperties, letPropertiesGo } from "@/timeline/property-follow";
import { linksBetweenCopies, partsHeardWithTheirClip } from "@/timeline/transition-link";
import { type MediaTime, roundFrameTime, roundMediaTime, TICKS_PER_SECOND, ZERO_MEDIA_TIME } from "@/wasm";
import { getBrowserTranslator } from "@/i18n/browser";
import { ID_NAMES } from "@/i18n/id-names";
import { createTranslator } from "@/i18n/translate";
import { EDITOR_STYLES } from "@/editor/editor-style";

// Compound clips: an element that references a nested scene (kind: "compound").
// All rules (track type, cycles, create/ungroup, audio flattening) live here so the
// timeline UI and the agent path share them.

export class CompoundCycleError extends Error {
	constructor(sceneId: string) {
		super(
			`Compound clip cycle: scene ${sceneId} would contain itself (directly or through nested compound clips)`,
		);
		this.name = "CompoundCycleError";
	}
}

export const DEFAULT_COMPOUND_NAME = "Compound clip";
// Every language's and editor style's name: numbering continues whichever named the last one. The
// Indonesian name is read directly, as the Indonesian texts load only for a page in Indonesian.
const COMPOUND_NAME_TRANSLATIONS = [
	ID_NAMES["properties.compound"],
	...(["en", "id"] as const).flatMap((locale) => EDITOR_STYLES.map((style) => createTranslator(locale, style)("properties.compound"))),
];

/** "Compound clip N" with N one above the highest number already used by a compound scene. */
export function getNextCompoundName({ scenes }: { scenes: TScene[] }): string {
	// Named in the UI language and editor style; numbering continues across all their names.
	const base = getBrowserTranslator()("properties.compound");
	const highest = Math.max(0, ...scenes.filter(isCompoundScene).map(({ name }) => compoundNumber(name) ?? 0));
	return `${base} ${highest + 1}`;
}

/** N of "Compound clip N" in any language and editor style; undefined for another name. */
function compoundNumber(name: string): number | undefined {
	const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const names = [DEFAULT_COMPOUND_NAME, ...COMPOUND_NAME_TRANSLATIONS].map(escape);
	const match = new RegExp(`^(?:${names.join("|")}) (\\d+)$`).exec(name);
	return match ? Number(match[1]) : undefined;
}

/** Whether a compound clip has the name it was given when it was made, not one a person chose. */
export const isAutoCompoundName = (name: string): boolean => name === DEFAULT_COMPOUND_NAME || compoundNumber(name) !== undefined;

export function isCompoundScene(scene: TScene): boolean {
	return scene.kind === "compound";
}

/** Scenes the user created (compound content hidden). */
export function getUserScenes({ scenes }: { scenes: TScene[] }): TScene[] {
	return scenes.filter((scene) => !isCompoundScene(scene));
}

export function isCompoundElement(
	element: TimelineElement,
): element is CompoundElement {
	return element.type === "compound";
}

function getOrderedTracks(tracks: SceneTracks): TimelineTrack[] {
	return [...tracks.overlay, tracks.main, ...tracks.audio];
}

function findScene(scenes: TScene[], sceneId: string): TScene | undefined {
	return scenes.find((scene) => scene.id === sceneId);
}

export function getCompoundSceneDuration({
	scenes,
	sceneId,
}: {
	scenes: TScene[];
	sceneId: string;
}): MediaTime {
	const scene = findScene(scenes, sceneId);
	return scene ? calculateTotalDuration({ tracks: scene.tracks }) : ZERO_MEDIA_TIME;
}

function getReferencedSceneIds(tracks: SceneTracks): string[] {
	const ids: string[] = [];
	for (const track of getOrderedTracks(tracks)) {
		for (const element of track.elements) {
			if (isCompoundElement(element)) ids.push(element.sceneId);
		}
	}
	return ids;
}

/**
 * Reachability over the compound graph of `scenes`. Each scene's references are read at most
 * once per checker, and a search from several sources shares one visited set, so validating
 * many references to the same large scene stays cheap.
 */
function createReachability(scenes: TScene[]) {
	const byId = new Map(scenes.map((scene) => [scene.id, scene]));
	const references = new Map<string, string[]>();
	const referencesOf = (sceneId: string): string[] => {
		let ids = references.get(sceneId);
		if (!ids) {
			const scene = byId.get(sceneId);
			ids = scene ? [...new Set(getReferencedSceneIds(scene.tracks))] : [];
			references.set(sceneId, ids);
		}
		return ids;
	};
	return (sources: Iterable<string>, targetSceneId: string): boolean => {
		const visited = new Set<string>();
		const pending = [...new Set(sources)];
		while (pending.length > 0) {
			const sceneId = pending.pop() as string;
			if (sceneId === targetSceneId) return true;
			if (visited.has(sceneId)) continue;
			visited.add(sceneId);
			pending.push(...referencesOf(sceneId));
		}
		return false;
	};
}

/** True when `fromSceneId` is `targetSceneId` or contains it through compound clips. */
export function sceneReachesScene({
	scenes,
	fromSceneId,
	targetSceneId,
}: {
	scenes: TScene[];
	fromSceneId: string;
	targetSceneId: string;
}): boolean {
	return createReachability(scenes)([fromSceneId], targetSceneId);
}

/** Throws CompoundCycleError if placing a compound of `sceneId` inside `hostSceneId` creates a loop. */
export function assertNoCompoundCycle({
	scenes,
	hostSceneId,
	sceneId,
}: {
	scenes: TScene[];
	hostSceneId: string;
	sceneId: string;
}): void {
	if (sceneReachesScene({ scenes, fromSceneId: sceneId, targetSceneId: hostSceneId })) {
		throw new CompoundCycleError(hostSceneId);
	}
}

/** Visual = anything other than audio (effect layers included); nested compounds recurse. */
export function sceneHasVisualContent({
	scenes,
	sceneId,
	visiting = new Set<string>(),
	cache,
}: {
	scenes: TScene[];
	sceneId: string;
	visiting?: Set<string>;
	/** Results per scene id, shared by callers that check many clips against the same scenes. */
	cache?: Map<string, boolean>;
}): boolean {
	const cached = cache?.get(sceneId);
	if (cached !== undefined) return cached;
	const scene = findScene(scenes, sceneId);
	if (!scene || visiting.has(sceneId)) return false;
	visiting.add(sceneId);
	const result = getOrderedTracks(scene.tracks).some((track) =>
		track.elements.some((element) => {
			if (isCompoundElement(element)) {
				return sceneHasVisualContent({
					scenes,
					sceneId: element.sceneId,
					visiting,
					cache,
				});
			}
			return element.type !== "audio";
		}),
	);
	cache?.set(sceneId, result);
	return result;
}

/** Track placement rule: any visual content → video track; audio only → audio track. */
export function getCompoundTrackType({
	scenes,
	sceneId,
}: {
	scenes: TScene[];
	sceneId: string;
}): "video" | "audio" {
	return sceneHasVisualContent({ scenes, sceneId }) ? "video" : "audio";
}

/**
 * Content-change policy: a compound on a video track may hold anything (an audio-only one keeps
 * playing its audio there), so its existing placement never becomes invalid. A compound on an
 * audio track must be audio-only; when its content gains visuals it is moved to a video track
 * (relocateVisualCompounds). New clips are placed by getCompoundTrackType.
 */
export function canCompoundGoOnTrack({
	scenes,
	sceneId,
	trackType,
}: {
	scenes: TScene[];
	sceneId: string;
	trackType: TimelineTrack["type"];
}): boolean {
	if (trackType === "video") return true;
	return trackType === "audio" && !sceneHasVisualContent({ scenes, sceneId });
}

/**
 * Cuts an element down to the timeline range [rangeStart, rangeEnd) the same way a split does
 * (trims, retime source spans and keyframes follow). Returns null when nothing is left.
 */
export function clipElementToRange<T extends TimelineElement>({
	element,
	rangeStart,
	rangeEnd,
}: {
	element: T;
	rangeStart: MediaTime;
	rangeEnd: MediaTime;
}): T | null {
	const elementEnd = element.startTime + element.duration;
	const start = Math.max(element.startTime, rangeStart);
	const end = Math.min(elementEnd, rangeEnd);
	if (end <= start) return null;
	if (start === element.startTime && end === elementEnd) return element;

	const retime = isRetimableElement(element) ? element.retime : undefined;
	const sourceSpan = (clipTime: number) =>
		roundMediaTime({ time: getSourceSpanAtClipTime({ clipTime, trimStart: element.trimStart, retime }) });
	const totalSourceSpan = sourceSpan(element.duration);
	const cutLeft = (start - element.startTime) as MediaTime;
	const keptDuration = (end - start) as MediaTime;
	const leftSourceSpan = sourceSpan(cutLeft);
	const keptSourceSpan = sourceSpan(cutLeft + keptDuration) - leftSourceSpan;

	let animations: ElementAnimations | undefined = element.animations;
	if (cutLeft > 0) {
		animations = splitAnimationsAtTime({
			animations,
			splitTime: cutLeft,
			shouldIncludeSplitBoundary: true,
		}).rightAnimations;
	}
	if (end < elementEnd) {
		animations = splitAnimationsAtTime({
			animations,
			splitTime: keptDuration,
			shouldIncludeSplitBoundary: true,
		}).leftAnimations;
	}

	// A cut-off start or end takes its animation preset with it (like a split).
	let params = element.params;
	if (cutLeft > 0) params = withoutPresetSide(params, "in");
	if (end < elementEnd) params = withoutPresetSide(params, "out");
	return {
		...element,
		params,
		startTime: start as MediaTime,
		duration: keptDuration,
		trimStart: (element.trimStart + leftSourceSpan) as MediaTime,
		trimEnd: (element.trimEnd +
			(totalSourceSpan - leftSourceSpan - keptSourceSpan)) as MediaTime,
		animations,
	};
}

/**
 * A piece of a clip without the sound fade of the side that was cut off: the sound goes on there, as after a
 * split. The mixer keeps the fades (clipElementToRange), as it plays them at their own moments.
 */
export function withoutCutFades<T extends TimelineElement>(piece: T, whole: TimelineElement): T {
	const cut = [
		...(piece.startTime > whole.startTime ? ["fadeIn"] : []),
		...(piece.startTime + piece.duration < whole.startTime + whole.duration ? ["fadeOut"] : []),
	].filter((key) => Number(piece.params[key]) > 0);
	return cut.length ? { ...piece, params: { ...piece.params, ...Object.fromEntries(cut.map((key) => [key, 0])) } } : piece;
}

function shiftElement<T extends TimelineElement>(element: T, offset: number): T {
	return { ...element, startTime: (element.startTime + offset) as MediaTime };
}


function removeEmptiedTracks<T extends TimelineTrack>(
	before: T[],
	after: T[],
): T[] {
	return after.filter(
		(track, index) =>
			track.elements.length > 0 || before[index].elements.length === 0,
	);
}

function isTrackHidden(track: TimelineTrack): boolean {
	return "hidden" in track && track.hidden === true;
}

/**
 * A host track the compound can sit on without changing how its content looks or sounds.
 * The selected elements' own track flags travel with their nested tracks, so only a
 * plain (unmuted, visible, no sound effects) track is safe to reuse.
 */
function isNeutralTrack(track: TimelineTrack): boolean {
	return !(canTrackHaveAudio(track) && track.muted) && !isTrackHidden(track) && !trackHasEffects(track);
}

/** The track without its mute, hide and sound effects. */
function neutral<T extends TimelineTrack>(track: T): T {
	const { audioFx: _, ...rest } = track as T & { audioFx?: unknown };
	return { ...rest, ...("muted" in track && { muted: false }), ...("hidden" in track && { hidden: false }) } as T;
}

function isTrackMuted(track: TimelineTrack): boolean {
	return canTrackHaveAudio(track) && track.muted;
}

/** Same mute and hide state and sound effects, so moving elements between the two tracks changes nothing. */
function haveSameTrackState(a: TimelineTrack, b: TimelineTrack): boolean {
	return isTrackMuted(a) === isTrackMuted(b) && isTrackHidden(a) === isTrackHidden(b) && sameTrackEffects(a, b);
}

function findTrackIn(tracks: SceneTracks, trackId: string): TimelineTrack | undefined {
	return getOrderedTracks(tracks).find((track) => track.id === trackId);
}

// --- create ---

function countSurvivingTracks(before: TimelineTrack[], after: TimelineTrack[]): number {
	return before.filter((track) => after.some((next) => next.id === track.id)).length;
}

/** Finds where one compound can sit without crossing an overlapping visible layer. */
function getCompoundLayerBounds({
	tracks,
	scenes,
	isSelected,
}: {
	tracks: SceneTracks;
	scenes: TScene[];
	isSelected: (track: TimelineTrack, element: TimelineElement) => boolean;
}): { first: number; last: number } {
	const cache = new Map<string, boolean>();
	const visible = (element: TimelineElement) =>
		element.duration > 0 &&
		!("hidden" in element && element.hidden) &&
		element.type !== "audio" &&
		(!isCompoundElement(element) || sceneHasVisualContent({ scenes, sceneId: element.sceneId, cache }));
	const visualTracks = [...tracks.overlay, tracks.main];
	const picked = visualTracks.flatMap((track, index) => {
		if (isTrackHidden(track)) return [];
		return track.elements
			.filter((element) => isSelected(track, element) && visible(element))
			.map((element) => ({ index, start: element.startTime, end: element.startTime + element.duration }));
	});
	// A slot is before the overlay with that index, or at the bottom after all overlays.
	let first = 0;
	let last = tracks.overlay.length;
	for (const [index, track] of tracks.overlay.entries()) {
		if (isTrackHidden(track)) continue;
		for (const element of track.elements) {
			if (isSelected(track, element) || !visible(element)) continue;
			const end = element.startTime + element.duration;
			for (const layer of picked) {
				if (element.startTime >= layer.end || end <= layer.start) continue;
				if (layer.index < index) last = Math.min(last, index);
				if (layer.index > index) first = Math.max(first, index + 1);
			}
		}
	}
	return { first, last };
}

/** The tracks without the transitions into these clips, which then start in their own place. */
function withoutTransitionsInto({ tracks, elements }: { tracks: SceneTracks; elements: readonly ElementRef[] }): SceneTracks {
	const gone = new Set(elements.flatMap(({ elementId }) => transitionPartsOf({ tracks, elementId }).map(({ element }) => element.id)));
	return gone.size === 0 ? tracks : followTransitionSources({ before: tracks, after: withoutElements(tracks, gone) });
}

/** The tracks without the elements with these ids, and without the overlay tracks that leaves empty. */
function withoutElements(tracks: SceneTracks, gone: ReadonlySet<string>): SceneTracks {
	if (gone.size === 0) return tracks;
	const strip = <T extends TimelineTrack>(track: T): T => (track.elements.some(({ id }) => gone.has(id))
		? { ...track, elements: track.elements.filter(({ id }) => !gone.has(id)) } as T : track);
	return { main: strip(tracks.main), overlay: removeEmptiedTracks(tracks.overlay, tracks.overlay.map(strip)), audio: tracks.audio.map(strip) };
}

export function buildCompoundFromElements({
	scenes,
	hostSceneId,
	elements,
	name = getNextCompoundName({ scenes }),
	space,
	transitions = true,
}: {
	scenes: TScene[];
	hostSceneId: string;
	elements: ElementRef[];
	name?: string;
	/** "3d": the elements stand in one 3D scene. */
	space?: TScene["space"];
	/** False leaves the transitions into these clips out: they go. */
	transitions?: boolean;
}): { scenes: TScene[]; compound: ElementRef; sceneId: string } {
	const host = findScene(scenes, hostSceneId);
	if (!host) throw new Error(`Scene not found: ${hostSceneId}`);
	const cut = transitions ? host.tracks : withoutTransitionsInto({ tracks: host.tracks, elements });
	// A transition between two of the clips goes in with them.
	if (transitions) elements = [...elements, ...partsCarriedWith({ tracks: cut, selected: elements })];
	const inside = new Set(elements.map(({ elementId }) => elementId));
	// Clips can only follow one another within a scene: what is parted stays where it is seen.
	const together = (element: TimelineElement, other: string) => inside.has(element.id) === inside.has(other);
	const tracks = letPropertiesGo({ tracks: letGo({ tracks: cut, space: host.space === "3d", staysWith: together }), staysWith: together });

	const selected = new Set(elements.map((ref) => `${ref.trackId}\u0000${ref.elementId}`));
	const isSelected = (track: TimelineTrack, element: TimelineElement) =>
		selected.has(`${track.id}\u0000${element.id}`);
	const picked = getOrderedTracks(tracks).flatMap((track) =>
		track.elements.filter((element) => isSelected(track, element)),
	);
	if (picked.length === 0) {
		throw new Error("No elements to put in a compound clip");
	}
	if (picked.length !== selected.size) {
		throw new Error("Some selected elements were not found in the scene");
	}

	const minStart = Math.min(...picked.map((element) => element.startTime));
	const maxEnd = Math.max(
		...picked.map((element) => element.startTime + element.duration),
	);
	const duration = (maxEnd - minStart) as MediaTime;

	const without = <T extends TimelineTrack>(track: T): T =>
		({
			...track,
			elements: track.elements.filter((element) => !isSelected(track, element)),
		}) as T;
	const hasPicked = (track: TimelineTrack) =>
		track.elements.some((element) => isSelected(track, element));

	// Nested tracks get fresh ids; compoundOrigin remembers which host track each came from.
	const trackSources: Record<string, string> = {};
	const nestedCopy = <T extends TimelineTrack>(track: T, id = generateUUID()): T => {
		trackSources[id] = track.id;
		return {
			...track,
			id,
			elements: track.elements
				.filter((element) => isSelected(track, element))
				.map((element) => shiftElement(element, -minStart)),
		} as T;
	};

	const nestedScene: TScene = {
		...buildDefaultScene({ name, isMain: false }),
		kind: "compound",
		...(space && { space }),
	};
	nestedScene.tracks = {
		overlay: tracks.overlay.filter(hasPicked).map((track) => nestedCopy(track)),
		main: {
			...nestedCopy(tracks.main, nestedScene.tracks.main.id),
			name: nestedScene.tracks.main.name,
		},
		audio: tracks.audio.filter(hasPicked).map((track) => nestedCopy(track)),
	};
	nestedScene.compoundOrigin = {
		hostTrackOrder: getOrderedTracks(tracks).map((track) => track.id),
		trackSources,
	};

	const overlayAfter = tracks.overlay.map(without);
	const audioAfter = tracks.audio.map(without);
	const nextTracks: SceneTracks = {
		overlay: removeEmptiedTracks(tracks.overlay, overlayAfter),
		main: without(tracks.main),
		audio: removeEmptiedTracks(tracks.audio, audioAfter),
	};

	const nextScenes = [...scenes, nestedScene];
	const compound: CompoundElement = {
		id: generateUUID(),
		type: "compound",
		name,
		sceneId: nestedScene.id,
		startTime: minStart as MediaTime,
		duration,
		trimStart: ZERO_MEDIA_TIME,
		trimEnd: ZERO_MEDIA_TIME,
		sourceDuration: duration,
		params: buildDefaultParamValues(getBuiltInElementParams({ type: "compound" })),
	};
	const span = [{ startTime: compound.startTime, duration }];
	// A track also hosts the compound of its own clips with the state it has, when that state changes nothing
	// of what comes in from other tracks. The state then stays on the track instead of going inside.
	const pickedTracks = getOrderedTracks(tracks).filter(hasPicked);
	const keepsState = (track: TimelineTrack): boolean => {
		const others = pickedTracks.filter(({ id }) => id !== track.id);
		return others.length < pickedTracks.length && (others.length === 0 ||
			(!isTrackHidden(track) && !others.some((other) => other.elements.some((element) => isSelected(other, element) && (canElementHaveAudio(element) || isCompoundElement(element))))));
	};
	const canHost = (track: TimelineTrack | undefined): track is TimelineTrack =>
		track !== undefined &&
		(isNeutralTrack(track) || keepsState(track)) &&
		canPlaceTimeSpansOnTrack({ track, timeSpans: span });
	const trackType = getCompoundTrackType({
		scenes: nextScenes,
		sceneId: nestedScene.id,
	});

	let trackId: string;
	if (trackType === "video") {
		const { first, last } = getCompoundLayerBounds({ tracks, scenes, isSelected });
		if (first > last) {
			throw new Error("These clips cannot be grouped without changing the layer order. Include the overlapping clips or select fewer clips.");
		}
		const fromMain = hasPicked(tracks.main);
		const topSourceIndex = tracks.overlay.findIndex(hasPicked);
		const topSource = topSourceIndex >= 0 ? tracks.overlay[topSourceIndex] : null;
		const reusableTop = topSource
			? nextTracks.overlay.find((track) => track.id === topSource.id)
			: undefined;
		if (fromMain && last === tracks.overlay.length && canHost(nextTracks.main)) {
			nextTracks.main = {
				...nextTracks.main,
				elements: [...nextTracks.main.elements, compound],
			};
			trackId = nextTracks.main.id;
		} else if (
			topSourceIndex >= first && topSourceIndex <= last &&
			reusableTop?.type === "video" && canHost(reusableTop)
		) {
			nextTracks.overlay = nextTracks.overlay.map((track) =>
				track.id === reusableTop.id
					? { ...reusableTop, elements: [...reusableTop.elements, compound] }
					: track,
			);
			trackId = reusableTop.id;
		} else {
			const preferred = topSourceIndex >= 0 ? topSourceIndex : tracks.overlay.length;
			const slot = Math.max(first, Math.min(last, preferred));
			const insertIndex = countSurvivingTracks(tracks.overlay.slice(0, slot), nextTracks.overlay);
			const track: VideoTrack = {
				...buildEmptyTrack({ id: generateUUID(), type: "video" }),
				elements: [compound],
			};
			nextTracks.overlay = [
				...nextTracks.overlay.slice(0, insertIndex),
				track,
				...nextTracks.overlay.slice(insertIndex),
			];
			trackId = track.id;
		}
	} else {
		const topSourceIndex = tracks.audio.findIndex(hasPicked);
		const topSource = tracks.audio[topSourceIndex];
		const reusableTop = nextTracks.audio.find((track) => track.id === topSource?.id);
		if (canHost(reusableTop)) {
			nextTracks.audio = nextTracks.audio.map((track) =>
				track.id === reusableTop.id
					? { ...reusableTop, elements: [...reusableTop.elements, compound] }
					: track,
			);
			trackId = reusableTop.id;
		} else {
			const insertIndex = countSurvivingTracks(
				tracks.audio.slice(0, Math.max(0, topSourceIndex)),
				nextTracks.audio,
			);
			const track: AudioTrack = {
				...buildEmptyTrack({ id: generateUUID(), type: "audio" }),
				elements: [compound],
			};
			nextTracks.audio = [
				...nextTracks.audio.slice(0, insertIndex),
				track,
				...nextTracks.audio.slice(insertIndex),
			];
			trackId = track.id;
		}
	}

	// A transition out of a clip that stayed outside now leads into the compound clip.
	const linksOf = transitionLinksIn(tracks);
	const outside = withClips(nextTracks, (element) => {
		if (!isTransitionPart(element)) return element;
		const links = linksOf(element);
		return links.transitionOf !== undefined && inside.has(links.transitionOf) ? { ...element, ...links, transitionOf: compound.id } : element;
	});

	const stateStays = <T extends TimelineTrack>(track: T): T => (trackSources[track.id] === trackId ? neutral(track) : track);
	const content: TScene = { ...nestedScene, tracks: {
		overlay: nestedScene.tracks.overlay.map(stateStays), main: stateStays(nestedScene.tracks.main), audio: nestedScene.tracks.audio.map(stateStays),
	} };

	return {
		scenes: nextScenes.map((scene) =>
			scene.id === hostSceneId
				? { ...scene, tracks: outside, updatedAt: new Date() }
				: scene === nestedScene ? content : scene,
		),
		compound: { trackId, elementId: compound.id },
		sceneId: nestedScene.id,
	};
}

// --- ungroup ---

/** True while some compound clip still points at the scene (it must not be deleted then). */
export function isCompoundSceneReferenced({
	scenes,
	sceneId,
}: {
	scenes: TScene[];
	sceneId: string;
}): boolean {
	return scenes.some((scene) => getReferencedSceneIds(scene.tracks).includes(sceneId));
}

function readVolumeDb(element: TimelineElement): number {
	return typeof element.params.volume === "number" ? element.params.volume : 0;
}

/**
 * Applies a compound's volume (dB, not clamped so nested gains add up exactly) and mute to an
 * audio-bearing element: audio, video (source audio) or a nested compound.
 */
function foldCompoundAudio<T extends TimelineElement>({
	element,
	gainDb,
	muted,
}: {
	element: T;
	gainDb: number;
	muted: boolean;
}): T {
	if (!canElementHaveAudio(element) && !isCompoundElement(element)) return element;
	if (gainDb === 0 && !muted) return element;
	return {
		...element,
		params: {
			...element.params,
			volume: readVolumeDb(element) + gainDb,
			muted: element.params.muted === true || muted,
		},
		animations: shiftVolumeAnimation(element.animations, gainDb),
	};
}

/** Index in `section` next to the nearest original neighbour of `sourceTrackId`, if one survives. */
function findOriginalPosition(
	section: TimelineTrack[],
	order: string[],
	sourceTrackId: string | undefined,
): number | null {
	const index = sourceTrackId ? order.indexOf(sourceTrackId) : -1;
	if (index < 0) return null;
	for (let j = index - 1; j >= 0; j--) {
		const at = section.findIndex((track) => track.id === order[j]);
		if (at >= 0) return at + 1;
	}
	for (let j = index + 1; j < order.length; j++) {
		const at = section.findIndex((track) => track.id === order[j]);
		if (at >= 0) return at;
	}
	return null;
}

export function ungroupCompoundElement({
	scenes,
	hostSceneId,
	ref,
	fps = DEFAULT_FPS,
	flat,
}: {
	scenes: TScene[];
	hostSceneId: string;
	ref: ElementRef;
	fps?: FrameRate;
	/** Lays the clips of a 3D scene flat where they were seen (see outOf3dScene). */
	flat?: (scene: TScene) => TScene;
}): { scenes: TScene[]; elements: ElementRef[] } {
	const host = findScene(scenes, hostSceneId);
	if (!host) throw new Error(`Scene not found: ${hostSceneId}`);
	const tracks = host.tracks;
	const sourceTrack = findTrackIn(tracks, ref.trackId);
	const compound = sourceTrack?.elements.find((element) => element.id === ref.elementId);
	if (!sourceTrack || !compound || !isCompoundElement(compound)) {
		throw new Error("Compound clip not found");
	}
	const content = findScene(scenes, compound.sceneId);
	if (!content) throw new Error(`Compound scene not found: ${compound.sceneId}`);
	// Of a multicam clip comes out what this piece shows and lets hear.
	const opened = content.space === "3d" && flat ? flat(content) : contentOfPiece({ scene: content, piece: compound, hostTrackId: sourceTrack.id });

	const rangeStart = compound.trimStart;
	const rangeEnd = (compound.trimStart + compound.duration) as MediaTime;
	// A 3D scene's camera, lights and ground do nothing outside it.
	const comesOut = (element: TimelineElement) => !isSceneClip(element) && clipElementToRange({ element, rangeStart, rangeEnd }) !== null;
	const staying = new Set(getOrderedTracks(opened.tracks).flatMap((track) => (track.elements as TimelineElement[]).filter(comesOut).map(({ id }) => id)));
	const comesAlong = (_: TimelineElement, other: string) => staying.has(other);
	const nested = { ...opened, tracks: letPropertiesGo({ tracks: letGo({ tracks: opened.tracks, staysWith: comesAlong }), staysWith: comesAlong }) };
	const offset = compound.startTime - compound.trimStart;
	// Volume keys on the compound are baked into each clip's volume keys; otherwise one gain is added.
	const volumeKeys = compoundVolumeKeys(withVolumeRuleAsKeys(compound));
	const gainDb = volumeKeys ? 0 : readVolumeDb(compound);
	const muted = compound.params.muted === true;
	// What is hidden comes out hidden, its sound silent. A track with a state of its own gives it to the tracks beside it.
	const hidden = compound.hidden === true;
	const asOnItsTrack = <T extends TimelineTrack>(track: T): T => {
		const silent = isTrackMuted(sourceTrack) || isTrackHidden(sourceTrack);
		return {
			...track,
			...("hidden" in track && isTrackHidden(sourceTrack) && { hidden: true }),
			...(canTrackHaveAudio(track) && (track.type === "audio" ? silent : isTrackMuted(sourceTrack)) && { muted: true }),
			...(canTrackHaveAudio(track) && !trackHasEffects(track) && trackHasEffects(sourceTrack) && { audioFx: trackAudioFx(sourceTrack) }),
		} as T;
	};

	// Drop the compound; its track goes too if that leaves it empty (never the main track).
	const dropCompound = <T extends TimelineTrack>(track: T): T =>
		(track.id === sourceTrack.id
			? { ...track, elements: track.elements.filter((element) => element.id !== compound.id) }
			: track) as T;
	const keep = (track: TimelineTrack) =>
		track.id !== sourceTrack.id || track.elements.length > 0;
	const overlayKept = tracks.overlay.map(dropCompound);
	const audioKept = tracks.audio.map(dropCompound);
	const nextTracks: SceneTracks = {
		overlay: overlayKept.filter(keep),
		main: dropCompound(tracks.main),
		audio: audioKept.filter(keep),
	};
	// Where the compound's own track was: the fallback for tracks without a surviving neighbour.
	const sourceOverlayIndex = tracks.overlay.findIndex((track) => track.id === sourceTrack.id);
	const sourceAudioIndex = tracks.audio.findIndex((track) => track.id === sourceTrack.id);
	let overlayFallback =
		sourceOverlayIndex >= 0
			? overlayKept.slice(0, sourceOverlayIndex).filter(keep).length
			: nextTracks.overlay.length;
	let audioFallback =
		sourceAudioIndex >= 0 ? audioKept.slice(0, sourceAudioIndex).filter(keep).length : 0;

	const remainingScenes = scenes.map((scene) =>
		scene.id === hostSceneId ? { ...scene, tracks: nextTracks } : scene,
	);
	const keepNested = isCompoundSceneReferenced({ scenes: remainingScenes, sceneId: nested.id });
	const order = nested.compoundOrigin?.hostTrackOrder ?? [];
	const trackSources = nested.compoundOrigin?.trackSources ?? {};

	const usedElementIds = new Set(
		getOrderedTracks(nextTracks).flatMap((track) => track.elements.map((e) => e.id)),
	);
	const usedTrackIds = new Set(getOrderedTracks(nextTracks).map((track) => track.id));
	const restored: ElementRef[] = [];
	const restoredIds = new Map<string, string>();

	const prepareElements = (track: TimelineTrack): TimelineElement[] =>
		track.elements.flatMap((element) => {
			if (!staying.has(element.id)) return [];
			const clipped = clipElementToRange({ element, rangeStart, rangeEnd });
			if (!clipped) return [];
			// Shared content (or an id clash) gets fresh ids so no scene ends up with duplicates.
			const id = keepNested || usedElementIds.has(element.id) ? generateUUID() : element.id;
			usedElementIds.add(id);
			restoredIds.set(element.id, id);
			const shifted = shiftElement(withoutCutFades(clipped, element), offset);
			const folded = foldCompoundAudio({
				element: { ...shifted, id, ...(hidden && shifted.type !== "audio" && { hidden: true }) } as TimelineElement,
				gainDb, muted: muted || (hidden && shifted.type === "audio"),
			});
			return [volumeKeys ? bakeCompoundVolume(folded, { ...volumeKeys, offsetTicks: shifted.startTime - compound.startTime }) : folded];
		});
	const mergeInto = (target: TimelineTrack, elements: TimelineElement[]) => {
		const merged = { ...target, elements: [...target.elements, ...elements] } as TimelineTrack;
		if (merged.id === nextTracks.main.id) nextTracks.main = merged as VideoTrack;
		else if (merged.type === "audio")
			nextTracks.audio = nextTracks.audio.map((track) => (track.id === merged.id ? merged : track)) as AudioTrack[];
		else
			nextTracks.overlay = nextTracks.overlay.map((track) => (track.id === merged.id ? merged : track)) as OverlayTrack[];
		for (const element of elements) restored.push({ trackId: merged.id, elementId: element.id });
	};

	for (const inner of getOrderedTracks(nested.tracks)) {
		const elements = prepareElements(inner);
		const nestedTrack = asOnItsTrack(inner);
		if (elements.length === 0) continue;
		const isNestedMain = nestedTrack.id === nested.tracks.main.id;
		const sourceTrackId =
			trackSources[nestedTrack.id] ?? (isNestedMain ? nextTracks.main.id : undefined);
		const timeSpans = elements.map((element) => ({
			startTime: element.startTime,
			duration: element.duration,
		}));

		// Back onto the original track when it still exists, has room, and is muted/hidden the
		// same way as the nested track; otherwise a separate track right next to it keeps the state. The
		// track the compound is on already does to its clips what it does to the compound.
		const survivor = sourceTrackId ? findTrackIn(nextTracks, sourceTrackId) : undefined;
		if (
			survivor &&
			survivor.type === nestedTrack.type &&
			(haveSameTrackState(survivor, nestedTrack) || (survivor.id === sourceTrack.id && isNeutralTrack(inner))) &&
			canPlaceTimeSpansOnTrack({ track: survivor, timeSpans })
		) {
			mergeInto(survivor, elements);
			continue;
		}

		const id =
			sourceTrackId && !usedTrackIds.has(sourceTrackId) ? sourceTrackId : generateUUID();
		usedTrackIds.add(id);
		const track = (
			isNestedMain
				? {
						...buildEmptyTrack({ id, type: "video" }),
						muted: isTrackMuted(nestedTrack),
						hidden: isTrackHidden(nestedTrack),
						...("audioFx" in nestedTrack && nestedTrack.audioFx && { audioFx: nestedTrack.audioFx }),
						elements,
					}
				: { ...nestedTrack, id, elements }
		) as TimelineTrack;
		for (const element of elements) restored.push({ trackId: id, elementId: element.id });
		const section: TimelineTrack[] = track.type === "audio" ? nextTracks.audio : nextTracks.overlay;
		const survivorIndex = survivor ? section.findIndex((t) => t.id === survivor.id) : -1;
		const besideSurvivor =
			survivorIndex >= 0
				? survivorIndex + 1
				: survivor?.id === nextTracks.main.id && track.type !== "audio"
					? nextTracks.overlay.length
					: null;
		const at =
			besideSurvivor ??
			findOriginalPosition(section, order, sourceTrackId) ??
			(track.type === "audio" ? audioFallback++ : overlayFallback++);
		section.splice(at, 0, track);
	}

	// What follows a clip of the compound follows it here, and what the compound clip itself followed, its
	// clips do now. What followed the compound clip stays where it is seen.
	const came = new Set(restored.map(({ elementId }) => elementId));
	// Captions and transitions name the clips by the ids they have here; the name of one that did not come goes.
	const there = elementsById(nextTracks);
	const named = (id: string | undefined) => (id === undefined ? undefined : restoredIds.get(id) ?? (there.has(id) ? id : undefined));
	// A transition into the compound clip leads into what plays there now.
	const main = new Set(nested.tracks.main.elements.map(({ id }) => restoredIds.get(id)));
	const clips = [...came].flatMap((id) => there.get(id) ?? []).filter((clip) => hasPlace(clip) && !isTransitionPart(clip))
		.sort((a, b) => Number(main.has(b.id)) - Number(main.has(a.id)));
	const playsAt = (time: number) => clips.find(({ startTime }) => Math.abs(startTime - time) <= 1)
		?? clips.find(({ startTime, duration }) => startTime <= time && time < startTime + duration);
	const linksOf = transitionLinksIn(tracks);
	const leadNowhere = new Set<string>();
	const links = withClips(nextTracks, (element) => {
		if (!came.has(element.id)) {
			const { transitionOf, transitionFrom } = linksOf(element);
			if (transitionOf !== compound.id && transitionFrom !== compound.id) return element;
			// A flash or dip starts before the cut, so what counts is the start of the compound clip.
			const into = transitionOf === compound.id ? playsAt(compound.startTime)?.id : transitionOf;
			if (into === undefined) leadNowhere.add(element.id);
			const next = { ...element, transitionOf: into };
			// A transition out of the compound clip goes on showing its content, which none of its clips does alone.
			if (transitionFrom === compound.id) delete next.transitionFrom;
			return next;
		}
		const animations = animationsOfCopy(element.animations, (id) => restoredIds.get(id));
		const names = { captionOf: named(element.captionOf), transitionOf: named(element.transitionOf), transitionFrom: named(element.transitionFrom) };
		const renamed = (Object.keys(names) as (keyof typeof names)[]).filter((key) => names[key] !== element[key]);
		if (animations === element.animations && renamed.length === 0) return element;
		const next = { ...element, animations };
		for (const key of renamed) {
			if (names[key] === undefined) delete next[key];
			else next[key] = names[key];
		}
		return next;
	});
	const linked = followProperties({ before: tracks, after: followAttached({ before: tracks, space: host.space === "3d", after: withClips(withoutElements(links, leadNowhere), (element) => {
		if (!came.has(element.id) || !hasPlace(element)) return element;
		const { attachedTo } = element;
		if (attachedTo) return { ...element, attachedTo: { ...attachedTo, to: attachedTo.to.map((id) => restoredIds.get(id) ?? id) } };
		return compound.attachedTo ? { ...element, attachedTo: compound.attachedTo } : element;
	}) }) });

	const bookmarks = [...host.bookmarks];
	const remainingNotes: Bookmark[] = [];
	if (nested.bookmarks.length) {
		const siblings = keepNested ? remainingScenes.flatMap((scene) =>
			getOrderedTracks(scene.tracks).flatMap((track) => track.elements.filter(
				(element) => isCompoundElement(element) && element.sceneId === nested.id,
			)),
		) : [];
		const occupied = new Set(bookmarks.map((note) => note.time));
		const ids = new Set(bookmarks.map((note) => note.id));
		const frame = TICKS_PER_SECOND * fps.denominator / fps.numerator;
		const mapTime = (time: number) => roundFrameTime({
			time: roundMediaTime({ time: Math.max(rangeStart, Math.min(rangeEnd, time)) + offset }),
			fps,
		});
		for (const bookmark of nested.bookmarks) {
			// Keep a shared note in the source while another instance still shows its start.
			if (keepNested && (bookmark.time < rangeStart || bookmark.time >= rangeEnd || siblings.some(
				(clip) => bookmark.time >= clip.trimStart && bookmark.time < clip.trimStart + clip.duration,
			))) {
				remainingNotes.push(bookmark);
				continue;
			}
			const { id, duration, elementIds, ...note } = bookmark;
			const mapped = mapTime(bookmark.time);
			let time = mapped;
			while (occupied.has(time)) time = roundFrameTime({ time: roundMediaTime({ time: time + frame }), fps });
			occupied.add(time);
			const noteId = id && ids.has(id) ? generateUUID() : id;
			ids.add(noteId);
			const span = duration === undefined ? 0 : mapTime(bookmark.time + duration) - mapped;
			bookmarks.push({
				...note,
				time,
				...(noteId ? { id: noteId } : {}),
				...(span > 0 ? { duration: roundMediaTime({ time: span }) } : {}),
				...(elementIds ? { elementIds: elementIds.flatMap((id) => restoredIds.get(id) ?? []) } : {}),
			});
		}
		bookmarks.sort((a, b) => a.time - b.time);
	}
	const nextScenes = scenes
		.filter((scene) => keepNested || scene.id !== nested.id)
		.map((scene) => {
			if (scene.id === hostSceneId) return { ...scene, tracks: linked, bookmarks, updatedAt: new Date() };
			if (scene.id === nested.id && remainingNotes.length !== nested.bookmarks.length) {
				return { ...scene, bookmarks: remainingNotes, updatedAt: new Date() };
			}
			return scene;
		});
	return { scenes: nextScenes, elements: restored };
}

// --- consistency (applied by the scenes manager on every change) ---

/**
 * Keeps every compound clip's sourceDuration equal to its nested scene's duration. A clip's
 * timeline span (startTime, duration, trimStart) never changes implicitly: growth becomes
 * trimEnd (the clip can then be extended); after shrinking, trimEnd is 0 and the clip shows
 * an empty tail until it is shortened. Pure and deterministic, so undo stays consistent.
 */
export function syncCompoundDurations(scenes: TScene[]): TScene[] {
	if (!scenes.some(isCompoundScene)) return scenes;
	// Spans are never touched here, so every scene duration can be read up front.
	const durations = new Map(
		scenes.map((scene) => [scene.id, calculateTotalDuration({ tracks: scene.tracks })]),
	);
	let changed = false;
	const next = scenes.map((scene) => {
		let sceneChanged = false;
		const syncTrack = <T extends TimelineTrack>(track: T): T => {
			let trackChanged = false;
			const elements = track.elements.map((element) => {
				if (!isCompoundElement(element)) return element;
				const sourceDuration = durations.get(element.sceneId);
				if (sourceDuration === undefined) return element;
				const trimEnd = Math.max(
					0,
					sourceDuration - element.trimStart - element.duration,
				) as MediaTime;
				if (element.sourceDuration === sourceDuration && element.trimEnd === trimEnd) {
					return element;
				}
				trackChanged = true;
				return { ...element, sourceDuration, trimEnd };
			});
			if (!trackChanged) return track;
			sceneChanged = true;
			return { ...track, elements } as T;
		};
		const tracks: SceneTracks = {
			overlay: scene.tracks.overlay.map(syncTrack),
			main: syncTrack(scene.tracks.main),
			audio: scene.tracks.audio.map(syncTrack),
		};
		if (!sceneChanged) return scene;
		changed = true;
		return { ...scene, tracks };
	});
	return changed ? next : scenes;
}

/**
 * Moves compound clips whose content gained visuals off audio tracks onto a video track with the
 * same mute state (an existing one with room, else a new one just above the main track), in every
 * scene that references them. Deterministic, so redo produces the same tracks. Emptied audio
 * tracks are removed.
 */
export function relocateVisualCompounds(scenes: TScene[]): TScene[] {
	if (!scenes.some(isCompoundScene)) return scenes;
	const visualCache = new Map<string, boolean>();
	let changed = false;
	const next = scenes.map((scene) => {
		const moving: { element: CompoundElement; from: AudioTrack }[] = [];
		for (const track of scene.tracks.audio) {
			for (const element of track.elements) {
				if (
					isCompoundElement(element) &&
					sceneHasVisualContent({ scenes, sceneId: element.sceneId, cache: visualCache })
				) {
					moving.push({ element, from: track });
				}
			}
		}
		if (moving.length === 0) return scene;
		changed = true;

		const movingIds = new Set(moving.map(({ element }) => element.id));
		const audioAfter = scene.tracks.audio.map((track) => ({
			...track,
			elements: track.elements.filter((element) => !movingIds.has(element.id)),
		}));
		let overlay = [...scene.tracks.overlay];
		const usedIds = new Set(getOrderedTracks(scene.tracks).map((track) => track.id));
		for (const { element, from } of moving) {
			const timeSpans = [{ startTime: element.startTime, duration: element.duration }];
			const target = overlay.find(
				(track): track is VideoTrack =>
					track.type === "video" &&
					track.muted === from.muted &&
					!track.hidden &&
					sameTrackEffects(track, from) &&
					canPlaceTimeSpansOnTrack({ track, timeSpans }),
			);
			if (target) {
				overlay = overlay.map((track) =>
					track === target ? { ...target, elements: [...target.elements, element] } : track,
				);
				continue;
			}
			let id = `${element.id}-video`;
			for (let n = 2; usedIds.has(id); n++) id = `${element.id}-video-${n}`;
			usedIds.add(id);
			overlay = [
				...overlay,
				{ ...buildEmptyTrack({ id, type: "video" }), muted: from.muted, ...(from.audioFx && { audioFx: from.audioFx }), elements: [element] },
			];
		}
		return {
			...scene,
			tracks: {
				overlay,
				main: scene.tracks.main,
				audio: removeEmptiedTracks(scene.tracks.audio, audioAfter),
			},
		};
	});
	return changed ? next : scenes;
}

/** Throws CompoundCycleError if giving scene `sceneId` these `tracks` would make it contain itself. */
export function assertTracksAcyclic({
	scenes,
	sceneId,
	tracks,
}: {
	scenes: TScene[];
	sceneId: string;
	tracks: SceneTracks;
}): void {
	const referenced = getReferencedSceneIds(tracks);
	if (referenced.length === 0) return;
	const nextScenes = scenes.map((scene) => (scene.id === sceneId ? { ...scene, tracks } : scene));
	if (createReachability(nextScenes)(referenced, sceneId)) {
		throw new CompoundCycleError(sceneId);
	}
}

// --- audio ---

/** The volume keys (and rule) of a compound clip (normalized), with its volume as the fallback; null without. */
function compoundVolumeKeys(compound: TimelineElement): { base: number; channel: ScalarAnimationChannel } | null {
	const data = compound.animations?.volume;
	if (!data || !isLeafChannelData(data) || !isScalarChannel(data) || !channelActs(data)) return null;
	return { base: readVolumeDb(compound), channel: normalizeScalarChannel({ channel: data }) };
}

/** The clip with what a rule does to its volume as keys, where the keys themselves are needed. */
const withVolumeRuleAsKeys = <T extends TimelineElement>(element: T): T =>
	({ ...element, animations: bakeRule({ animations: element.animations, propertyPath: "volume", value: readVolumeDb(element), duration: element.duration }) });

/** Samples per second where a baked volume curve follows a bent or held segment. */
const BAKE_SAMPLES_PER_SECOND = 30;

/**
 * An ungrouped clip's own volume plus the compound's volume keys (`offsetTicks` maps the clip's
 * time to the compound's), as linear volume keys of the clip: at every key of either curve, and
 * 30 times a second along a bent segment, with the value just before a held segment jumps.
 */
function bakeCompoundVolume<T extends TimelineElement>(
	element: T,
	{ base, channel, offsetTicks }: { base: number; channel: ScalarAnimationChannel; offsetTicks: number },
): T {
	if (!canElementHaveAudio(element) && !isCompoundElement(element)) return element;
	const own = withVolumeRuleAsKeys(element).animations?.volume;
	const ownChannel = own && isLeafChannelData(own) && isScalarChannel(own) && own.keys.length > 0
		? normalizeScalarChannel({ channel: own })
		: undefined;
	const ownBase = readVolumeDb(element);
	const dbAt = (ticks: number) =>
		(ownChannel ? getNormalizedScalarValueAtTime({ channel: ownChannel, time: ticks, fallbackValue: ownBase }) : ownBase) +
		getNormalizedScalarValueAtTime({ channel, time: Math.max(0, ticks + offsetTicks), fallbackValue: base, limits: limitsOf("volume") });
	const end = element.duration;
	const times = new Set<number>([0, end]);
	const step = TICKS_PER_SECOND / BAKE_SAMPLES_PER_SECOND;
	const addCurve = (keys: readonly ScalarAnimationChannel["keys"][number][], shift: number) => {
		keys.forEach((key, index) => {
			const at = key.time - shift;
			if (at >= 0 && at <= end) times.add(at);
			const next = keys[index + 1];
			if (!next || key.segmentToNext === "linear") return;
			const from = Math.max(0, at);
			const to = Math.min(end, next.time - shift);
			if (key.segmentToNext === "step") {
				if (to - 1 >= from) times.add(to - 1);
				return;
			}
			for (let t = from + step; t < to; t += step) times.add(Math.round(t));
		});
	};
	if (ownChannel) addCurve(ownChannel.keys, 0);
	addCurve(channel.keys, offsetTicks);
	const keys = [...times].sort((a, b) => a - b).map((time) => ({
		id: generateUUID(),
		time: time as MediaTime,
		value: dbAt(time),
		segmentToNext: "linear" as const,
		tangentMode: "auto" as const,
	}));
	return {
		...element,
		params: { ...element.params, volume: keys[0]?.value ?? ownBase },
		animations: { ...element.animations, volume: { keys } },
	};
}

function shiftVolumeAnimation(
	animations: ElementAnimations | undefined,
	gainDb: number,
): ElementAnimations | undefined {
	return gainDb === 0 ? animations : mapKeyValues({ animations, propertyPath: "volume", map: (value) => value + gainDb });
}

/**
 * Returns `tracks` plus virtual tracks holding the audio of every compound clip (recursively):
 * nested audio/video elements cut to the compound's trim window, moved to parent time, with the
 * compound's volume added (dB, unclamped so nested gains add up; the final gain is clamped once
 * when converted to linear) and its mute applied. Pieces of one compound clip that go on from each
 * other are opened as one (heardCompounds). Only the audio mixers read these tracks.
 */
export function expandCompoundAudioTracks({
	tracks: sceneTracks,
	scenes,
	stack = [],
}: {
	tracks: SceneTracks;
	scenes: TScene[];
	stack?: string[];
}): SceneTracks {
	const tracks = partsHeardWithTheirClip(sceneTracks);
	const extraOverlay: (VideoTrack & HeardTrack)[] = [];
	const extraAudio: (AudioTrack & HeardTrack)[] = [];

	for (const track of getOrderedTracks(tracks)) {
		if (isTrackSilent(track)) continue;
		for (const compound of heardCompounds(track.elements)) {
			const nested = findScene(scenes, compound.sceneId);
			if (!nested) continue;
			if (stack.includes(nested.id)) {
				console.warn(new CompoundCycleError(nested.id).message);
				continue;
			}
			const nestedTracks = expandCompoundAudioTracks({
				tracks: tracksHeard(nested),
				scenes,
				stack: [...stack, nested.id],
			});
			// Volume keys on the compound ride along with each clip as a curve; otherwise one gain is added.
			const volumeKeys = compoundVolumeKeys(compound);
			const gainDb = volumeKeys ? 0 : readVolumeDb(compound);
			const offset = compound.startTime - compound.trimStart;
			const rangeEnd = (compound.trimStart + compound.duration) as MediaTime;

			for (const nestedTrack of getOrderedTracks(nestedTracks) as HeardTrack[]) {
				if (!canTrackHaveAudio(nestedTrack) || isTrackSilent(nestedTrack)) continue;
				// Its sound goes on through the effects of the track the compound clip is on.
				const outerBuses = [...(nestedTrack.outerBuses ?? []).map((bus) => ({ ...bus, id: `${compound.id}/${bus.id}` })), ...trackBuses(track)];
				const heard = outerBuses.length > 0 && { outerBuses };
				const elements = nestedTrack.elements.flatMap((element) => {
					if (!canElementHaveAudio(element)) return [];
					const clipped = clipElementToRange({
						element,
						rangeStart: compound.trimStart,
						rangeEnd,
					});
					if (!clipped) return [];
					const audible = keepAudioFadeTiming({ original: element, clipped });
					const shifted = shiftElement(audible, offset);
					const folded = foldCompoundAudio({ element: shifted, gainDb, muted: false });
					return [
						{
							// The compound's keys count from its own start.
							...(volumeKeys ? withCompoundVolume(folded, { ...volumeKeys, offsetTicks: shifted.startTime - compound.startTime }) : folded),
							// Unique per compound instance: one nested scene can be used by several clips.
							id: `${compound.id}/${element.id}`,
						},
					];
				});
				if (elements.length === 0) continue;
				const id = `${compound.id}/${nestedTrack.id}`;
				if (nestedTrack.type === "audio") {
					extraAudio.push({ ...nestedTrack, ...heard, id, elements: elements as AudioTrack["elements"] });
				} else {
					extraOverlay.push({ ...nestedTrack, ...heard, id, elements: elements as VideoTrack["elements"] });
				}
			}
		}
	}

	if (extraOverlay.length === 0 && extraAudio.length === 0) return tracks;
	return {
		overlay: [...tracks.overlay, ...extraOverlay],
		main: tracks.main,
		audio: [...tracks.audio, ...extraAudio],
	};
}

// --- blurred background ---

/**
 * Main-track media in parent time, looking through compound clips into their nested main
 * tracks (cut to each clip's trim window), so the blurred background keeps working after the
 * main-track video is grouped. Hidden elements and hidden nested main tracks are skipped. A piece of
 * a multicam clip gives the angle it shows.
 */
export function expandCompoundMainTrackMedia({
	elements,
	scenes,
	stack = [],
}: {
	elements: TimelineElement[];
	scenes: TScene[];
	stack?: string[];
}): TimelineElement[] {
	return elements.flatMap((element) => {
		if ("hidden" in element && element.hidden) return [];
		if (!isCompoundElement(element)) return [element];
		const nested = findScene(scenes, element.sceneId);
		const backdrop = nested && (angleOf(nested, element)?.track ?? nested.tracks.main);
		if (!nested || !backdrop || backdrop.hidden || stack.includes(nested.id)) return [];
		const offset = element.startTime - element.trimStart;
		const rangeEnd = (element.trimStart + element.duration) as MediaTime;
		return expandCompoundMainTrackMedia({
			elements: backdrop.elements,
			scenes,
			stack: [...stack, nested.id],
		}).flatMap((inner) => {
			const clipped = clipElementToRange({
				element: inner,
				rangeStart: element.trimStart,
				rangeEnd,
			});
			return clipped ? [shiftElement(clipped, offset)] : [];
		});
	});
}

// --- rename, copy ---

/** Renames a compound's nested scene and every compound clip that shows it (they share one name). */
export function renameCompoundScene({
	scenes,
	sceneId,
	name,
}: {
	scenes: TScene[];
	sceneId: string;
	name: string;
}): TScene[] {
	const target = findScene(scenes, sceneId);
	if (!target || !isCompoundScene(target)) {
		throw new Error(`Compound scene not found: ${sceneId}`);
	}
	const renameTrack = <T extends TimelineTrack>(track: T): T =>
		track.elements.some((element) => isCompoundElement(element) && element.sceneId === sceneId)
			? ({
					...track,
					elements: track.elements.map((element) =>
						isCompoundElement(element) && element.sceneId === sceneId
							? { ...element, name }
							: element,
					),
				} as T)
			: track;
	return scenes.map((scene) => {
		const tracks: SceneTracks = {
			overlay: scene.tracks.overlay.map(renameTrack),
			main: renameTrack(scene.tracks.main),
			audio: scene.tracks.audio.map(renameTrack),
		};
		const changed = getOrderedTracks(tracks).some(
			(track, index) => track !== getOrderedTracks(scene.tracks)[index],
		);
		if (scene.id !== sceneId && !changed) return scene;
		return {
			...scene,
			...(scene.id === sceneId ? { name } : {}),
			tracks: changed ? tracks : scene.tracks,
			updatedAt: new Date(),
		};
	});
}

/** The nested scenes that `elements` reach through compound clips, at any depth. */
export function collectCompoundScenes({
	scenes,
	elements,
}: {
	scenes: TScene[];
	elements: TimelineElement[];
}): TScene[] {
	const byId = new Map(scenes.map((scene) => [scene.id, scene]));
	const found = new Map<string, TScene>();
	const pending = elements.filter(isCompoundElement).map((element) => element.sceneId);
	while (pending.length > 0) {
		const sceneId = pending.pop() as string;
		const scene = byId.get(sceneId);
		if (!scene || found.has(sceneId)) continue;
		found.set(sceneId, scene);
		pending.push(...getReferencedSceneIds(scene.tracks));
	}
	return [...found.values()];
}

/** Elements made by the agent carry its id for them (an untyped field the agent bridge adds). */
type WithAgentId = { agentId?: unknown };

/**
 * Copy identity policy: duplicates and pastes never inherit the agent's id, so an agentId always
 * names one element (the agent addresses copies by element id). A copied transition part or caption
 * is a plain clip: it does not follow the original's clip. What it belongs to among the copies, and what
 * it is attached to, is for the caller (linksBetweenCopies).
 */
function withoutAgentId<E extends TimelineElement>(element: E): E {
	if (!("agentId" in element) && element.transitionOf === undefined && element.transitionFrom === undefined && element.captionOf === undefined && element.attachedTo === undefined) return element;
	const copy: E & WithAgentId = { ...element };
	delete copy.agentId;
	delete copy.transitionOf;
	delete copy.transitionFrom;
	delete copy.captionOf;
	delete copy.attachedTo;
	delete (copy as WithAgentId & { humanFields?: string[] }).humanFields;
	return copy;
}

/**
 * Duplicate/paste policy: each copied compound clip gets its own deep copy of its nested scene
 * (recursively, with fresh scene, track, element, and keyframe ids), so editing the copy never
 * changes the original. Inside the copied graph every reference follows the copy: notes point at
 * the copied elements, and a copied inner scene's origin points at its copied parent's tracks
 * (a top-level copied scene keeps its outside host references). Clips copied together that
 * shared a scene keep sharing its one copy. A top-level copied scene takes its clip's name.
 * Copies never keep an agentId (top-level elements included). Ids of `elements` themselves are
 * left to the caller. `sourceScenes` must hold every reached scene.
 *
 * `into`: the timeline the copies go to. A copied piece of a multicam clip that is on it stays a piece of that
 * clip, as the parts of a split do: a moment shown again follows a later repair of a camera. On another timeline
 * (a vertical Mix, with crops of its own) it gets its own copy, as any compound clip.
 */
export function deepCopyCompoundElements<T extends TimelineElement>({
	elements,
	sourceScenes,
	into,
}: {
	elements: T[];
	sourceScenes: TScene[];
	into?: { tracks: SceneTracks; scenes: TScene[] };
}): { elements: T[]; scenes: TScene[] } {
	const there = new Set(into && getReferencedSceneIds(into.tracks));
	const staysPiece = ({ sceneId, angle }: CompoundElement): boolean => {
		const content = there.has(sceneId) ? into?.scenes.find(({ id }) => id === sceneId) : undefined;
		return isMulticamScene(content) && (angle === undefined || content!.multicam!.angles.includes(angle));
	};
	const byId = new Map(sourceScenes.map((scene) => [scene.id, scene]));
	const copies = new Map<string, TScene>();
	// Old -> new track ids of every copied scene; origins are remapped once the graph is copied.
	const trackIds = new Map<string, string>();

	/** A copied clip showing the copy of its scene, and of a multicam clip the copy of its angle. */
	const withContent = <E extends CompoundElement>(clip: E, { id }: TScene): E =>
		({ ...clip, sceneId: id, ...(clip.angle && { angle: trackIds.get(clip.angle) ?? clip.angle }) });

	const copyScene = (sourceId: string): TScene => {
		const existing = copies.get(sourceId);
		if (existing) return existing;
		const source = byId.get(sourceId);
		if (!source) throw new Error(`Compound scene not found: ${sourceId}`);
		const elementIds = new Map<string, string>();
		const copyElement = <E extends TimelineElement>(element: E): E => {
			const copy = withoutAgentId({
				...element,
				id: generateUUID(),
				animations: cloneAnimations({
					animations: element.animations,
					shouldRegenerateKeyframeIds: true,
				}),
			});
			elementIds.set(element.id, copy.id);
			return isCompoundElement(copy) ? withContent(copy, copyScene(copy.sceneId)) : copy;
		};
		const copyTrack = <K extends TimelineTrack>(track: K): K => {
			const id = generateUUID();
			trackIds.set(track.id, id);
			return { ...track, id, elements: track.elements.map(copyElement) } as K;
		};
		const now = new Date();
		const copied: SceneTracks = {
			overlay: source.tracks.overlay.map(copyTrack),
			main: copyTrack(source.tracks.main),
			audio: source.tracks.audio.map(copyTrack),
		};
		// Transition parts and captions inside belong to the copies of their clips, as at the top level.
		const linksOf = linksBetweenCopies(source.tracks);
		const relink = <K extends TimelineTrack>(sourceTrack: K, track: K): K =>
			({
				...track,
				elements: track.elements.map((element, index) => ({
					...element,
					...linksOf({ element: sourceTrack.elements[index], copyOf: (id) => elementIds.get(id) }),
					...(element.animations && { animations: animationsOfCopy(element.animations, (id) => elementIds.get(id)) }),
				})),
			}) as K;
		const tracks: SceneTracks = {
			overlay: copied.overlay.map((track, index) => relink(source.tracks.overlay[index], track)),
			main: relink(source.tracks.main, copied.main),
			audio: copied.audio.map((track, index) => relink(source.tracks.audio[index], track)),
		};
		const copy: TScene = {
			...source,
			id: generateUUID(),
			isMain: false,
			tracks,
			...(source.multicam && { multicam: { angles: source.multicam.angles.map((id) => trackIds.get(id) ?? id) } }),
			...(source.template && { template: {
				...source.template,
				fields: source.template.fields.map((field) => ({ ...field, set: field.set.map((target) => ({ ...target, element: elementIds.get(target.element) ?? target.element })) })),
			} }),
			bookmarks: source.bookmarks.map((bookmark) => ({
				...bookmark,
				...(bookmark.elementIds
					? {
							elementIds: bookmark.elementIds.map(
								(elementId) => elementIds.get(elementId) ?? elementId,
							),
						}
					: {}),
			})),
			createdAt: now,
			updatedAt: now,
		};
		copies.set(sourceId, copy);
		return copy;
	};

	const copiedElements = elements.map((element) => {
		const copy = withoutAgentId(element);
		if (!isCompoundElement(copy) || staysPiece(copy)) return copy;
		const scene = copyScene(copy.sceneId);
		copies.set(copy.sceneId, { ...scene, name: copy.name });
		return withContent(copy, scene);
	});

	const remapTrack = (trackId: string) => trackIds.get(trackId) ?? trackId;
	const scenes = [...copies.entries()].map(([sourceId, copy]) => {
		const origin = byId.get(sourceId)?.compoundOrigin;
		if (!origin) return copy;
		return {
			...copy,
			compoundOrigin: {
				hostTrackOrder: origin.hostTrackOrder.map(remapTrack),
				trackSources: Object.fromEntries(
					Object.entries(origin.trackSources).map(([nestedId, hostId]) => [
						remapTrack(nestedId),
						remapTrack(hostId),
					]),
				),
			},
		};
	});
	return { elements: copiedElements, scenes };
}
