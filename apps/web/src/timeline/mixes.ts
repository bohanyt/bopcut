// Mixes: the user scenes of a project, each one cut of the same media (a 16:9 main cut, a 9:16
// Short, an alternate hook). The main Mix uses the project's canvas; another Mix may have its own.
import type { TCanvasSize } from "@/project/types";
import type { SceneTracks, TScene, TimelineElement, TimelineTrack } from "@/timeline/types";
import { getRootScene } from "@/agent/scene-graph";
import { cloneAnimations } from "@/animation";
import { deepCopyCompoundElements, getUserScenes, isCompoundElement } from "@/timeline/compound";
import { buildDefaultScene } from "@/timeline/scenes";
import { animationsOfCopy } from "@/timeline/property-follow";
import { linksBetweenCopies } from "@/timeline/transition-link";
import { generateUUID } from "@/utils/id";

/** The frame a Mix renders in: its own canvas, or the project's (always the project's for the main Mix). */
export function mixCanvas(mix: TScene | null | undefined, projectCanvas: TCanvasSize): TCanvasSize {
	return mix && !mix.isMain && mix.canvasSize ? mix.canvasSize : projectCanvas;
}

/** The Mix a scene belongs to: the scene itself, or for a compound clip's content the user scene holding it (the main one first). */
export function mixOf(scenes: TScene[], sceneId: string | null | undefined): TScene | null {
	return getRootScene(scenes, sceneId ?? null);
}

/** The frame a scene renders in: its Mix's canvas. */
export function sceneCanvas({ scenes, sceneId, projectCanvas }: { scenes: TScene[]; sceneId: string | null | undefined; projectCanvas: TCanvasSize }): TCanvasSize {
	return mixCanvas(mixOf(scenes, sceneId), projectCanvas);
}

/** The name of another clip of the same recording: "Clip 2" in a project with one scene, then the next free number. */
export function nextClipName(name: (number: number) => string, scenes: TScene[]): string {
	const taken = new Set(scenes.map((scene) => scene.name));
	let number = getUserScenes({ scenes }).length + 1;
	while (taken.has(name(number))) number += 1;
	return name(number);
}

/** Largest side of a Mix's own frame, in pixels. */
export const MAX_MIX_SIDE = 8192;

/** Why a frame cannot be a Mix's own (whole pixels, 2 to MAX_MIX_SIDE a side), or null. */
export function mixCanvasError(size: { width?: unknown; height?: unknown }): string | null {
	const ok = (side: unknown) => Number.isSafeInteger(side) && (side as number) >= 2 && (side as number) <= MAX_MIX_SIDE;
	return ok(size.width) && ok(size.height) ? null : `width and height must be whole pixels from 2 to ${MAX_MIX_SIDE}`;
}

/**
 * A new Mix copied from `source`: the same clips on tracks of their own, with new track, clip and
 * keyframe ids. Clips keep their agentId (one names one clip within each Mix's timeline) and the
 * person's marks. Compound clips get their own copies of their content, so editing one Mix never
 * changes another. Notes are not copied. `empty` makes a Mix with only an empty main track.
 */
export function copyMix({ scenes, source, name, canvasSize, empty = false }: {
	scenes: TScene[]; source: TScene; name: string; canvasSize?: TCanvasSize; empty?: boolean;
}): { mix: TScene; nested: TScene[] } {
	const base = buildDefaultScene({ name, isMain: false });
	const frame = canvasSize ? { canvasSize: { width: canvasSize.width, height: canvasSize.height } } : {};
	if (empty) return { mix: { ...base, ...frame }, nested: [] };

	const all: TimelineElement[] = [...source.tracks.overlay, source.tracks.main, ...source.tracks.audio]
		.flatMap((track): TimelineElement[] => track.elements);
	const compounds = all.filter(isCompoundElement);
	const copied = deepCopyCompoundElements({ elements: compounds, sourceScenes: scenes });
	const contentOf = new Map(compounds.map((element, index) => [element.id, copied.elements[index]]));
	const trackIds = new Map<string, string>();
	const copyIds = new Map(all.map(({ id }) => [id, generateUUID()]));
	const linksOf = linksBetweenCopies(source.tracks);
	const copyElement = <E extends TimelineElement>(element: E): E => {
		// A transition part, a caption and an attached clip belong to this Mix's copies.
		const copy = {
			...element,
			...linksOf({ element, copyOf: (id) => copyIds.get(id) }),
			id: copyIds.get(element.id)!,
			animations: animationsOfCopy(cloneAnimations({ animations: element.animations, shouldRegenerateKeyframeIds: true }), (id) => copyIds.get(id)),
		};
		const content = contentOf.get(element.id);
		return isCompoundElement(copy) && content ? { ...copy, sceneId: content.sceneId, ...(content.angle && { angle: content.angle }) } : copy;
	};
	const copyTrack = <K extends TimelineTrack>(track: K): K => {
		const id = generateUUID();
		trackIds.set(track.id, id);
		return { ...track, id, elements: track.elements.map(copyElement) } as K;
	};
	const tracks: SceneTracks = {
		overlay: source.tracks.overlay.map(copyTrack),
		main: copyTrack(source.tracks.main),
		audio: source.tracks.audio.map(copyTrack),
	};
	// A compound's content remembers the host tracks it came from (for Ungroup): now the new Mix's.
	const host = (trackId: string) => trackIds.get(trackId) ?? trackId;
	const nested = copied.scenes.map((scene) => scene.compoundOrigin ? {
		...scene,
		compoundOrigin: {
			hostTrackOrder: scene.compoundOrigin.hostTrackOrder.map(host),
			trackSources: Object.fromEntries(Object.entries(scene.compoundOrigin.trackSources).map(([nestedId, hostId]) => [nestedId, host(hostId)])),
		},
	} : scene);
	return { mix: { ...base, ...frame, tracks }, nested };
}
