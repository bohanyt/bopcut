// What the person is offered to attach clips to, and a new controller for them (pure).
import type { MediaAsset } from "@/media/types";
import { getElementBounds } from "@/preview/element-bounds";
import { canPlaceTimeSpansOnTrack } from "@/timeline/placement/overlap";
import type { ElementRef, GraphicElement, OverlayTrack, SceneTracks, TimelineElement } from "@/timeline";
import { isTransitionPart } from "@/timeline/transition-link";
import { scene3dTrack } from "@/space3d/scene-clips";
import type { MediaTime } from "@/wasm";
import { CONTROLLER_ID, isController } from "./controller";
import { elementsById, holdersAbove, poseAt } from "./follow";
import { hasPlace, reattached } from "./links";

type Placed = ElementRef & { element: TimelineElement; hidden: boolean };
/** A clip's kinds that can be attached, and attached to: not a sound or an effect, nor the end of the clip before a crossfade. */
export const canAttach = (element: TimelineElement): boolean => hasPlace(element) && !isTransitionPart(element);

/** Of these clips, those that can be attached. */
export const withoutUnattachable = (refs: readonly ElementRef[], tracks: SceneTracks): ElementRef[] =>
	refs.filter(({ elementId }) => { const clip = elementsById(tracks).get(elementId); return !!clip && canAttach(clip); });

const shows = ({ startTime, duration }: TimelineElement, time: number): boolean => time >= startTime && time < startTime + duration;

/** Every clip with a picture, from the top track down. */
const clipsOf = (tracks: SceneTracks): Placed[] => [...tracks.overlay, tracks.main].flatMap((track) =>
	(track.elements as TimelineElement[]).map((element) => ({
		trackId: track.id, elementId: element.id, element, hidden: !!("hidden" in track && track.hidden) || !!("hidden" in element && element.hidden),
	})));

/** The moment attaching counts from: the playhead while one of the clips is shown there, else the start of the first one. */
export function attachMoment({ tracks, ids, playhead }: { tracks: SceneTracks; ids: readonly string[]; playhead: MediaTime }): MediaTime {
	const clips = ids.flatMap((id) => elementsById(tracks).get(id) ?? []);
	if (clips.length === 0 || clips.some((clip) => shows(clip, playhead))) return playhead;
	return clips.reduce((first, clip) => (clip.startTime < first.startTime ? clip : first)).startTime;
}

/** What a clip is called where it is one of several: a text by its first line. */
export function clipLabel(element: TimelineElement): string {
	const line = element.type === "text" ? String(element.params.content ?? "").split("\n").find((each) => each.trim()) : undefined;
	return line?.trim() || element.name;
}

/** The clip an attached one goes with at a moment; of one that was split, the piece shown then. Undefined when not attached. */
export function followedClip(element: TimelineElement, tracks: SceneTracks, time: number): TimelineElement | undefined {
	const clips = elementsById(tracks);
	const pieces = (element.attachedTo?.to ?? []).flatMap((id) => clips.get(id) ?? []).sort((one, other) => one.startTime - other.startTime);
	return pieces.findLast(({ startTime }) => startTime <= time) ?? pieces[0];
}

/** The clips attached to this one itself, not those attached to them in turn. */
export const followersOf = (id: string, tracks: SceneTracks): ElementRef[] =>
	clipsOf(tracks).filter(({ element }) => element.attachedTo?.to.includes(id) && !isTransitionPart(element)).map(({ trackId, elementId }) => ({ trackId, elementId }));

const MAX_TARGETS = 8;

/**
 * The clips to choose from for attaching `ids`, at a moment: the one they are attached to already (also when it
 * is not shown then), the controllers, then what is shown, from the top. `current`: the clip all of them follow.
 */
export function attachTargets({ tracks, ids, time }: { tracks: SceneTracks; ids: readonly string[]; time: number }): { targets: TimelineElement[]; current?: string } {
	const clips = elementsById(tracks);
	const chosen = new Set(ids);
	const followed = new Set(ids.map((id) => { const clip = clips.get(id); return clip && followedClip(clip, tracks, time)?.id; }));
	const current = followed.size === 1 ? [...followed][0] : undefined;
	const free = clipsOf(tracks).filter(({ element, hidden }) =>
		!hidden && canAttach(element) && !chosen.has(element.id) && element.id !== current && ![...holdersAbove(element.id, clips)].some((id) => chosen.has(id)))
		.map(({ element }) => element);
	const controllers = free.filter(isController);
	const here = (element: TimelineElement) => shows(element, time);
	const holder = current === undefined ? undefined : clips.get(current);
	const targets = [...(holder ? [holder] : []), ...controllers.filter(here), ...controllers.filter((element) => !here(element)), ...free.filter((element) => !isController(element) && here(element))];
	return { targets: targets.slice(0, MAX_TARGETS), ...(holder && { current }) };
}

/** A name no clip has yet: "Controller", then "Controller 2". */
function freeName(name: string, tracks: SceneTracks): string {
	const taken = new Set([...elementsById(tracks).values()].map((element) => element.name));
	for (let i = 1; ; i++) {
		const next = i === 1 ? name : `${name} ${i}`;
		if (!taken.has(next)) return next;
	}
}

/**
 * The tracks with a new controller that these clips are attached to: as long as they are, and in the middle of
 * what of them is shown at `time`. Null when none of them can be attached.
 */
export function withNewController({ tracks, ids, time, space, canvas, mediaAssets, name }: {
	tracks: SceneTracks; ids: readonly string[]; time: MediaTime; space: boolean; canvas: { width: number; height: number };
	mediaAssets: readonly MediaAsset[]; name: string;
}): { tracks: SceneTracks; controller: ElementRef } | null {
	const chosen = new Set(ids);
	const clips = clipsOf(tracks).map(({ element }) => element).filter((element) => chosen.has(element.id) && canAttach(element));
	if (clips.length === 0) return null;
	const there = clips.some((clip) => shows(clip, time)) ? clips.filter((clip) => shows(clip, time)) : clips;
	const start = Math.min(...clips.map(({ startTime }) => startTime)) as MediaTime;
	const end = Math.max(...clips.map(({ startTime, duration }) => startTime + duration));

	const [x, y, z] = (space ? middleInSpace : middleOnCanvas)({ clips: there, tracks, time, canvas, mediaAssets }).map(Math.round);
	const params = { "transform.positionX": x, "transform.positionY": y, ...(z && { "transform.positionZ": z }) };
	const track = scene3dTrack({ definitionId: CONTROLLER_ID, name: freeName(name, tracks), params }, (end - start) as MediaTime, start);
	const [controller] = track.elements;

	// On the top track where it fits there; else on one of its own over the others.
	const [top] = tracks.overlay;
	const fits = top?.type === "graphic" && !top.hidden && canPlaceTimeSpansOnTrack({ track: top, timeSpans: [{ startTime: start, duration: controller.duration }] });
	const overlay: OverlayTrack[] = fits
		? [{ ...top, elements: [...top.elements, controller as GraphicElement].sort((one, other) => one.startTime - other.startTime) }, ...tracks.overlay.slice(1)]
		: [track, ...tracks.overlay];
	return {
		tracks: reattached({ tracks: { ...tracks, overlay }, ids: clips.map(({ id }) => id), to: controller.id, time, space }),
		controller: { trackId: fits ? top.id : track.id, elementId: controller.id },
	};
}

type Around = { clips: readonly TimelineElement[]; tracks: SceneTracks; time: number; canvas: { width: number; height: number }; mediaAssets: readonly MediaAsset[] };

/** The middle of the box around the clips on a flat canvas, from the canvas's own middle. */
function middleOnCanvas({ clips, tracks, time, canvas, mediaAssets }: Around): number[] {
	const sides = clips.flatMap((element) => {
		const bounds = getElementBounds({
			element, canvasSize: canvas, tracks, includeCompound: true,
			localTime: Math.max(0, Math.min(time - element.startTime, element.duration)),
			mediaAsset: element.type === "video" || element.type === "image" ? mediaAssets.find(({ id }) => id === element.mediaId) : undefined,
		});
		if (!bounds) return [];
		const [sin, cos] = [Math.sin, Math.cos].map((of) => Math.abs(of((bounds.rotation * Math.PI) / 180)));
		const [width, height] = [Math.abs(bounds.width), Math.abs(bounds.height)];
		const [across, down] = [(width * cos + height * sin) / 2, (width * sin + height * cos) / 2];
		return [{ left: bounds.cx - across, right: bounds.cx + across, top: bounds.cy - down, bottom: bounds.cy + down }];
	});
	if (sides.length === 0) return middleInSpace({ clips, tracks, time, canvas, mediaAssets }).slice(0, 2);
	return [
		(Math.min(...sides.map(({ left }) => left)) + Math.max(...sides.map(({ right }) => right)) - canvas.width) / 2,
		(Math.min(...sides.map(({ top }) => top)) + Math.max(...sides.map(({ bottom }) => bottom)) - canvas.height) / 2,
	];
}

/** The middle of where the clips stand in a 3D scene. */
function middleInSpace({ clips, tracks, time }: Around): number[] {
	const poses = clips.map((clip) => poseAt(clip, tracks, time, true));
	return (["x", "y", "z"] as const).map((key) => poses.reduce((sum, pose) => sum + pose[key], 0) / poses.length);
}

const controllers = new WeakMap<SceneTracks, readonly Placed[]>();
/** The controllers of a scene that are not hidden; kept for as long as its tracks stay the same. */
function controllersOf(tracks: SceneTracks): readonly Placed[] {
	let found = controllers.get(tracks);
	if (!found) controllers.set(tracks, (found = clipsOf(tracks).filter(({ element, hidden }) => !hidden && isController(element))));
	return found;
}

/**
 * The controllers marked in the preview at a moment: the selected ones, those that carry a selected clip, and all
 * of them while a clip to attach to is picked. The others would only be in the way.
 */
export function markedControllers({ tracks, selected, time, all = false }: { tracks: SceneTracks; selected: readonly string[]; time: number; all?: boolean }): ElementRef[] {
	const here = controllersOf(tracks).filter(({ element }) => shows(element, time));
	if (here.length === 0 || all) return here.map(({ trackId, elementId }) => ({ trackId, elementId }));
	const clips = elementsById(tracks);
	const near = new Set(selected.flatMap((id) => [id, ...holdersAbove(id, clips)]));
	return here.filter(({ elementId }) => near.has(elementId)).map(({ trackId, elementId }) => ({ trackId, elementId }));
}
