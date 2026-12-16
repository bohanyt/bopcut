// What is under the pointer in a 3D scene: a model's box, and where a line meets its surface.
import * as THREE from "three";
import type { ParamValues } from "@/params";
import { unitsPerPixel } from "@/space3d/units";
import { modelCopy, poseModel, type PreparedModel } from "./render";
import { type SpaceModelObject, type SpaceScene, standModel } from "./space";
import { model3dState } from "./state";

/** The corners of the box around a model at rest, turned and scaled by its settings, in its own units (y up). */
export function modelBoxCorners(model: PreparedModel, params: ParamValues): number[][] | undefined {
	const { min, max } = model.rest.box;
	if (model.rest.box.isEmpty()) return undefined;
	// Not in a scene now: its place there is the clip's.
	poseModel(model, model3dState(params));
	const { node } = model.fileNode;
	node.updateWorldMatrix(true, false);
	const point = new THREE.Vector3();
	return [min.x, max.x].flatMap((x) => [min.y, max.y].flatMap((y) => [min.z, max.z].map((z) => point.set(x, y, z).applyMatrix4(node.matrixWorld).toArray())));
}

/** How far next to a line or a point of a model still counts as on it, in canvas pixels. */
const SLIP = 8;

/** How far along a line (canvas pixels, y down; `toward` is one long) it first meets a model in the scene; null when it goes past it. */
export function modelDistance({ model, canvas, ray, seconds, ...where }: {
	model: PreparedModel; canvas: SpaceScene["canvas"]; seconds: number; ray: { from: readonly number[]; toward: readonly number[] };
} & Pick<SpaceModelObject, "state" | "place" | "scale">): number | null {
	const unit = unitsPerPixel(canvas.height);
	const posed = poseModel(modelCopy(model, 0), where.state, seconds);
	const holder = standModel(posed, where, canvas, new THREE.Camera());
	holder.updateMatrixWorld(true);
	const { from, toward } = ray;
	const raycaster = new THREE.Raycaster(new THREE.Vector3(from[0] * unit, -from[1] * unit, from[2] * unit), new THREE.Vector3(toward[0], -toward[1], toward[2]));
	// Lines and points are as thick as a finger's slip: three.js takes the size in the file's units.
	raycaster.params.Line.threshold = raycaster.params.Points.threshold = (SLIP * unit) / (model.fileNode.node.matrixWorld.getMaxScaleOnAxis() || 1);
	// What a rigged mesh takes up is kept from an earlier pose.
	posed.traverse((part) => {
		if (!(part instanceof THREE.SkinnedMesh)) return;
		part.computeBoundingSphere();
		part.computeBoundingBox();
	});
	const isShown = (object: THREE.Object3D | null): boolean => !object || (object.visible && isShown(object.parent));
	const hit = raycaster.intersectObject(holder, true).find(({ object }) => isShown(object));
	holder.remove(posed);
	return hit ? hit.distance / unit : null;
}
