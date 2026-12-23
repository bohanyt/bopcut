// What the editor offers for 3D scenes: which clips can be put in one, and where a camera, a light or a
// ground added by hand starts (pure).
import { resolveGraphicParamsAtTime } from "@/animation";
import { isController } from "@/attach/controller";
import { carried, elementsById, type Follow, followOf, ownPoseAt } from "@/attach/follow";
import type { ParamValue, ParamValues } from "@/params";
import { CAMERA_3D_ID, CAMERA_3D_PARAMS } from "@/space3d/camera";
import { GROUND_3D_ID, isEverywhere, LIGHT_3D_ID } from "@/space3d/lights";
import { isSceneClip } from "@/space3d/scene-roles";
import { calculateTotalDuration, type ElementRef, type GraphicElement, type TimelineElement, type TScene } from "@/timeline";
import { isCompoundElement, sceneHasVisualContent } from "@/timeline/compound";
import { isTransitionPart } from "@/timeline/transition-link";
import { type MediaTime, ZERO_MEDIA_TIME } from "@/wasm";

export const is3dScene = (scene: TScene | null | undefined): boolean => scene?.space === "3d";

/**
 * Whether these clips of the open scene can be put in a 3D scene: at least one of them shows a picture.
 * Not inside a 3D scene, where they stand in one already, nor a 3D scene on its own.
 */
export function canPutIn3dScene({ scenes, open, elements }: { scenes: TScene[]; open: TScene | null; elements: readonly TimelineElement[] }): boolean {
	if (!open || is3dScene(open)) return false;
	const shown = elements.filter((element) => {
		if (element.type === "audio" || element.type === "effect" || isTransitionPart(element) || isSceneClip(element) || isController(element)) return false;
		return !isCompoundElement(element) || sceneHasVisualContent({ scenes, sceneId: element.sceneId });
	});
	const [only] = shown;
	return shown.length > 1 || (!!only && !(isCompoundElement(only) && is3dScene(scenes.find(({ id }) => id === only.sceneId))));
}

/** "3D scene 2": one above the highest number a scene of that name has. */
export function next3dSceneName(scenes: readonly TScene[], base: string): string {
	const numbers = scenes.map(({ name }) => (name.startsWith(`${base} `) ? Number(name.slice(base.length + 1)) : 0));
	return `${base} ${Math.max(0, ...numbers.filter(Number.isInteger)) + 1}`;
}

/** The cameras, lights or grounds of a scene, from the top track down. */
export function sceneClipsOf(scene: Pick<TScene, "tracks">, definitionId: string): (ElementRef & { element: GraphicElement; shown: boolean })[] {
	return scene.tracks.overlay.flatMap((track) => track.type !== "graphic" ? [] : track.elements.flatMap((element) =>
		element.type === "graphic" && element.definitionId === definitionId
			? [{ trackId: track.id, elementId: element.id, element, shown: !track.hidden && !element.hidden }] : []));
}

const LOOKS_AT = ["transform.positionX", "transform.positionY", "transform.positionZ"] as const;
const rounded = (value: ParamValue) => (typeof value === "number" ? Math.round(value * 100) / 100 : value);

/** What the scene is seen with at a moment, as the settings of a camera that stays there; none without a camera. */
export function viewAt(scene: Pick<TScene, "tracks">, time: number): ParamValues {
	const camera = sceneClipsOf(scene, CAMERA_3D_ID)
		.find(({ element, shown }) => shown && time >= element.startTime && time < element.startTime + element.duration)?.element;
	return camera ? cameraViewAt(camera, followOf(camera, () => elementsById(scene.tracks)), time) : {};
}

/** One camera's view at a moment, carried by what it is attached to: that moves the point it looks at and rolls it. */
export function cameraViewAt(camera: GraphicElement, follow: Follow | undefined, time: number): ParamValues {
	const { params, animations } = camera;
	const localTime = time - camera.startTime;
	const seen = resolveGraphicParamsAtTime({ params, definitions: CAMERA_3D_PARAMS, animations, localTime });
	const { x, y, z, rotate: turn } = carried({ ...ownPoseAt(camera, localTime), rotateX: 0, rotateY: 0 }, follow, time, true);
	for (const [i, key] of LOOKS_AT.entries()) seen[key] = [x, y, z][i];
	// The clip's own turn rolls the picture too.
	if (turn) seen.cameraRoll = Number(seen.cameraRoll ?? 0) + turn;
	return Object.fromEntries([...CAMERA_3D_PARAMS.map(({ key }) => key), ...LOOKS_AT].flatMap((key) => (key in seen ? [[key, rounded(seen[key])]] : [])));
}

/**
 * Where a camera, light or ground added by hand starts, and the settings that keep the picture as it is
 * until the person changes them. A light, a ground and the first camera are there for the whole scene. One
 * more camera is a cut to another angle: it starts at the playhead, with the view there.
 */
export function newSceneClip(scene: TScene, definitionId: string, playhead: MediaTime): { startTime: MediaTime; params: ParamValues } {
	if (definitionId === CAMERA_3D_ID && sceneClipsOf(scene, CAMERA_3D_ID).length > 0) {
		const startTime = playhead < calculateTotalDuration({ tracks: scene.tracks }) ? playhead : ZERO_MEDIA_TIME;
		return { startTime, params: viewAt(scene, startTime) };
	}
	// Until a scene has a light of its own, the starting one casts a shadow once there is a ground: the
	// first light goes on doing so.
	const firstLight = definitionId === LIGHT_3D_ID && sceneClipsOf(scene, LIGHT_3D_ID).every(({ element }) => isEverywhere(element.params.lightKind));
	return { startTime: ZERO_MEDIA_TIME, params: firstLight && sceneClipsOf(scene, GROUND_3D_ID).length > 0 ? { lightShadow: true } : {} };
}
