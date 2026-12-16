// Looking around in the open 3D scene without changing its camera: on, off, at the selected clip, and
// giving the camera the view found this way.
import { toast } from "sonner";
import type { EditorCore } from "@/core";
import { getBrowserTranslator } from "@/i18n/browser";
import { CAMERA_3D_ID } from "@/space3d/camera";
import { cameraShape, framed, nearestTurn, viewValues } from "@/space3d/free-view";
import { cameraOf, type SceneObject } from "@/space3d/scene-objects";
import { along, type Sight, type Vec } from "@/space3d/sight";
import { calculateTotalDuration } from "@/timeline";
import { lockedRefs } from "@/timeline/lock";
import { toastLockedClips } from "@/timeline/locked-toast";
import { is3dScene, sceneClipsOf } from "@/timeline/scene3d";
import { addTo3dScene } from "@/timeline/scene3d-actions";
import { type MediaTime, ZERO_MEDIA_TIME } from "@/wasm";
import { aimOf, handlePoint } from "./controllers/scene3d-controller";
import { endFreeView, useFreeView } from "./free-view-store";
import { readScene3d } from "./scene3d-reader";
import { buildTransformGesturePatch, captureGestureTarget } from "./transform-gesture";

/** Starts where the camera is, so the picture stays until the person looks around. */
export function startFreeView(editor: EditorCore): void {
	const scene = readScene3d(editor);
	if (scene && !scene.isFree) useFreeView.getState().lookFrom({ sceneId: scene.sceneId, camera: scene.camera });
}

export function toggleFreeView(editor: EditorCore): void {
	if (!endFreeView()) startFreeView(editor);
}

/** The free view is of one 3D scene: it ends when that is not the open one any more. */
export function endFreeViewElsewhere(editor: EditorCore): void {
	const open = editor.scenes.getActiveSceneOrNull();
	const { view } = useFreeView.getState();
	if (view && !(is3dScene(open) && open?.id === view.sceneId)) endFreeView();
}

/** The points that must be in the picture to see a clip and its handles. */
function pointsOf(object: SceneObject, canvas: Sight["canvas"], time: number): Vec[] {
	if (object.corners.length > 0) return [...object.corners];
	// A light and the ground have no size: some of the space around them.
	const room = canvas.height / 4;
	const around = (at: Vec) => [[room, 0, 0], [0, room, 0], [0, 0, room]].flatMap((way) => [along(at, way, 1), along(at, way, -1)]);
	if (object.kind === "camera") {
		const { eye, corners } = cameraShape({ camera: cameraOf(object, time), canvas });
		return [...around(eye), ...corners];
	}
	const aim = aimOf(object, time);
	return [...around(handlePoint(object, canvas, time, null)), ...(aim ? [aim] : [])];
}

/** Looks at the selected clips from as near as they fit, or at everything with a picture when nothing is selected. */
export function frameInFreeView(editor: EditorCore): void {
	const scene = readScene3d(editor);
	if (!scene) return;
	const { objects, sight, time, sceneId } = scene;
	const selected = editor.selection.getSelectedElements();
	const chosen = objects.filter(({ elementId }) => selected.some((ref) => ref.elementId === elementId));
	const points = (chosen.length ? chosen : objects.filter(({ corners }) => corners.length > 0)).flatMap((object) => pointsOf(object, sight.canvas, time));
	useFreeView.getState().lookFrom({ sceneId, camera: framed(sight, points) });
}

/**
 * Gives the camera the free view, as settings or as keyframes at the playhead where it has some, and goes
 * back to it: the picture stays. Without a camera at this moment one is added, for as long as there is none.
 */
export function giveCameraFreeView(editor: EditorCore): void {
	const scene = readScene3d(editor);
	if (!scene?.isFree) return;
	const { sceneId, sight: { camera: view }, time, tracks } = scene;
	const t = getBrowserTranslator();
	const cameras = sceneClipsOf({ tracks }, CAMERA_3D_ID).filter(({ shown }) => shown);
	const looking = cameras.find(({ element }) => time >= element.startTime && time < element.startTime + element.duration);
	if (looking) {
		const ref = { trackId: looking.trackId, elementId: looking.elementId };
		if (lockedRefs(tracks, [ref]).length) {
			toastLockedClips(1);
			return;
		}
		const object = scene.objects.find(({ elementId }) => elementId === ref.elementId);
		const rotate = object?.place.rotate ?? 0;
		const before = viewValues(cameraOf(object ?? looking, time), rotate);
		const values = viewValues(view, rotate);
		for (const turn of ["params.cameraOrbit", "params.cameraRoll"]) values[turn] = nearestTurn(values[turn], before[turn]);
		const target = captureGestureTarget({ element: looking.element, timelineTime: time, values: before, tracks, space: true });
		editor.timeline.previewElements({ updates: [{ ...ref, updates: buildTransformGesturePatch({ target, values }) }], replace: true });
		editor.timeline.commitPreview();
	} else {
		const end = calculateTotalDuration({ tracks });
		const startTime = Math.max(ZERO_MEDIA_TIME, ...cameras.map(({ element }) => element.startTime + element.duration).filter((at) => at <= time)) as MediaTime;
		const endTime = Math.min(end, ...cameras.map(({ element }) => element.startTime).filter((at) => at > time)) as MediaTime;
		const params = Object.fromEntries(Object.entries(viewValues(view)).map(([path, value]) => [path.replace("params.", ""), value]));
		addTo3dScene(editor, { sceneId, definitionId: CAMERA_3D_ID, as: { startTime, endTime, params } });
	}
	endFreeView();
	toast.success(t(looking ? "scene3d.viewGiven" : "scene3d.viewGivenNew"), { id: "scene3d-view" });
}
