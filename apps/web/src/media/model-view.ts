// Looking at a 3D model from Media before it is used (#1892): from where it is seen, and the clip that shows
// it the same way. The component is components/model-view.tsx.
import type { EditorCore } from "@/core";
import type { ClipMediaAsset } from "@/media/types";
import type { ParamValues } from "@/params";
import { DEFAULT_NEW_ELEMENT_DURATION } from "@/timeline/creation";
import { buildElementFromMedia } from "@/timeline/element-utils";

/** Where the model is seen from, as a clip's camera: angles in degrees, and the point it looks at, in the model's units. */
export type ModelSight = { orbit: number; elevation: number; distance: number; target: readonly [number, number, number] };

/** As a new clip shows it: from the front, all of it. */
export const FRONT: ModelSight = { orbit: 0, elevation: 0, distance: 3.5, target: [0, 0, 0] };

const FOV = 45;
/** A clip's light: to the right of the camera, above and in front. */
const LIGHT = { x: 3, z: 5 };
const [NEAREST, FARTHEST] = [1, 12];
const STEEPEST = 89;
/** How far from the model's middle the view can look, so that the model cannot be lost. */
const REACH = 2;

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
/** To `step`, and never -0. */
const rounded = (value: number, step: number) => Math.round(value / step) * step + 0;

/** Turned by a drag (pixels): over the height of the picture is half a turn, and the model goes with the pointer. */
export function turned(sight: ModelSight, across: number, down: number, height: number): ModelSight {
	const degrees = 180 / Math.max(1, height);
	return turnedBy(sight, across * degrees, down * degrees);
}

/** Turned by `right` and `down` degrees, the way a drag there turns it. */
export const turnedBy = (sight: ModelSight, right: number, down = 0): ModelSight =>
	({ ...sight, orbit: sight.orbit - right, elevation: clamp(sight.elevation + down, -STEEPEST, STEEPEST) });

/** Half of what is seen up and down, a unit away. A picture narrower than high sees more, so the model still fits across. */
const halfSeen = (aspect: number) => Math.tan(radians(FOV / 2)) / Math.min(1, Math.max(aspect, 0.1));

/** The picture moved by a drag (pixels of a picture of this size): the model goes with the pointer. */
export function moved(sight: ModelSight, across: number, down: number, { width, height }: { width: number; height: number }): ModelSight {
	const unit = (2 * sight.distance * halfSeen(width / Math.max(1, height))) / Math.max(1, height);
	const [orbit, elevation] = [radians(sight.orbit), radians(sight.elevation)];
	const right = [Math.cos(orbit), 0, -Math.sin(orbit)];
	const up = [-Math.sin(orbit) * Math.sin(elevation), Math.cos(elevation), -Math.cos(orbit) * Math.sin(elevation)];
	const to = sight.target.map((value, axis) => value + (down * up[axis] - across * right[axis]) * unit);
	const back = Math.min(1, REACH / Math.max(Math.hypot(...to), 1e-6));
	return { ...sight, target: [to[0] * back, to[1] * back, to[2] * back] };
}

/** Nearer (below 1) or further away. */
export const zoomed = (sight: ModelSight, times: number): ModelSight => ({ ...sight, distance: clamp(sight.distance * times, NEAREST, FARTHEST) });

/** The light of a clip seen from `orbit`: it goes round with the camera, so the back of a model is lit as its front is. */
function lightAt(orbit: number) {
	const [cos, sin] = [Math.cos(radians(orbit)), Math.sin(radians(orbit))];
	return { lightX: LIGHT.x * cos + LIGHT.z * sin, lightZ: LIGHT.z * cos - LIGHT.x * sin };
}

/** What draws the model as seen in a picture of this shape. */
export function sightParams(sight: ModelSight, aspect: number): ParamValues {
	const [cameraTargetX, cameraTargetY, cameraTargetZ] = sight.target;
	return {
		cameraOrbit: sight.orbit, cameraElevation: sight.elevation, cameraDistance: sight.distance, cameraTargetX, cameraTargetY, cameraTargetZ,
		cameraFov: (Math.atan(halfSeen(aspect)) * 360) / Math.PI, ...lightAt(sight.orbit),
	};
}

/**
 * What the clip gets of the view: the side it is seen from and the animation chosen, only where that is not
 * what a new clip has. How near it is and where it is in the picture stay the clip's own size and place.
 * In a 3D scene, with a camera and lights of its own, the model is turned instead.
 */
export function clipParams({ sight, animation, isAnimated, isIn3dScene }: {
	sight: ModelSight; animation: string; isAnimated: boolean; isIn3dScene: boolean;
}): ParamValues {
	const orbit = rounded(sight.orbit - 360 * Math.round(sight.orbit / 360), 1);
	const elevation = rounded(sight.elevation, 1);
	const params: ParamValues = {};
	if (isIn3dScene) {
		if (orbit) params.rotationY = -orbit;
		if (elevation) params.rotationX = elevation;
	} else {
		if (orbit) {
			const { lightX, lightZ } = lightAt(orbit);
			Object.assign(params, { cameraOrbit: orbit, lightX: Number(lightX.toFixed(1)) + 0, lightZ: Number(lightZ.toFixed(1)) + 0 });
		}
		if (elevation) params.cameraElevation = elevation;
	}
	if (animation) params.modelAnimationName = animation;
	if (isAnimated) params.modelAnimationLoop = "loop";
	return params;
}

/** Puts the model on the timeline at the playhead, placed as the + places it, with these settings. */
export function addModel(editor: EditorCore, asset: ClipMediaAsset, params: ParamValues): void {
	const element = buildElementFromMedia({
		mediaId: asset.id, mediaType: asset.type, name: asset.name, duration: DEFAULT_NEW_ELEMENT_DURATION, startTime: editor.playback.getCurrentTime(),
	});
	editor.timeline.insertElement({ element: { ...element, params: { ...element.params, ...params } }, placement: { mode: "auto" } });
}
