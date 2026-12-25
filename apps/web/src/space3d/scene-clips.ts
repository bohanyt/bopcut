// The clips a 3D scene is seen and lit with, as the editor adds them: its camera, its lights and its ground,
// each on a track of its own over the others.
import { letGo } from "@/attach/links";
import { calculateTotalDuration, type GraphicElement, type GraphicTrack, type OverlayTrack, type TScene } from "@/timeline";
import { buildGraphicElement } from "@/timeline/element-utils";
import { buildEmptyTrack } from "@/timeline/placement/track-factory";
import { generateUUID } from "@/utils/id";
import { type MediaTime, ZERO_MEDIA_TIME } from "@/wasm";
import { CAMERA_3D_ID } from "./camera";
import { LIGHT_3D_ID, startPlace } from "./lights";

type Size = { width: number; height: number };
export type Clip3dNames = { camera: string; light: string; ambient: string; ground: string };
/** What an agent's scenes call them; the editor uses the person's language. */
export const SCENE_CLIP_NAMES: Clip3dNames = { camera: "Camera", light: "Light", ambient: "Ambient light", ground: "Ground" };
export type SceneClip = Pick<GraphicElement, "definitionId" | "name" | "params" | "animations">;

/** A track with one such clip on it. */
export function scene3dTrack({ definitionId, name, params, animations }: SceneClip, duration: MediaTime, startTime: MediaTime = ZERO_MEDIA_TIME): GraphicTrack {
	const element: GraphicElement = { ...buildGraphicElement({ definitionId, name, startTime, params }), id: generateUUID(), duration, ...(animations && { animations }) } as GraphicElement;
	return { ...buildEmptyTrack({ id: generateUUID(), type: "graphic", name }), elements: [element] };
}

const on = (scene: TScene, tracks: GraphicTrack[], overlay = scene.tracks.overlay): TScene =>
	({ ...scene, tracks: { ...scene.tracks, overlay: [...tracks, ...overlay] }, updatedAt: new Date() });

/**
 * The scene with a camera, a light or a ground more, from `startTime` to its end (or `endTime`), and that clip. Where its
 * settings say nothing, a light shines as the starting one and the ground is under a model fitted to the frame.
 */
export function addSceneClip(scene: TScene, clip: SceneClip, canvas: Size, startTime: MediaTime = ZERO_MEDIA_TIME, endTime?: MediaTime): { scene: TScene; added: { trackId: string; elementId: string } } {
	const length = calculateTotalDuration({ tracks: scene.tracks });
	const start = startTime < length ? startTime : ZERO_MEDIA_TIME;
	const track = scene3dTrack({ ...clip, params: { ...startPlace(clip.definitionId, canvas), ...clip.params } }, (Math.min(endTime ?? length, length) - start) as MediaTime, start);
	return { scene: on(scene, [track]), added: { trackId: track.id, elementId: track.elements[0].id } };
}

/**
 * The scene with these lights, from its start to its end, in place of the ones it has. A clip attached to one of
 * those goes on as it was seen, with keyframes of its own.
 */
export function withLights(given: TScene, lights: readonly SceneClip[]): TScene {
	const gone = new Set(given.tracks.overlay.flatMap((track) => (track.type === "graphic" ? track.elements.filter((element) => element.type === "graphic" && element.definitionId === LIGHT_3D_ID).map(({ id }) => id) : [])));
	const scene = { ...given, tracks: letGo({ tracks: given.tracks, space: given.space === "3d", staysWith: (_, holder) => !gone.has(holder) }) };
	const length = calculateTotalDuration({ tracks: scene.tracks });
	const overlay = scene.tracks.overlay.flatMap((track): OverlayTrack[] => {
		if (track.type !== "graphic") return [track];
		const elements = track.elements.filter(({ id }) => !gone.has(id));
		return elements.length === track.elements.length ? [track] : elements.length > 0 ? [{ ...track, elements }] : [];
	});
	// Over everything but the cameras, so the scene's tracks stay in the order they are read in.
	const cameras = overlay.findIndex((track) => !track.elements.every((element) => element.type === "graphic" && element.definitionId === CAMERA_3D_ID));
	const at = cameras < 0 ? overlay.length : cameras;
	return on(scene, [], [...overlay.slice(0, at), ...lights.map((light) => scene3dTrack(light, length)), ...overlay.slice(at)]);
}
