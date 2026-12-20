// Posing a model's parts in the preview: find the part under the pointer, and turn a drag into new
// values of that part's rotation channels (`part.<node>.rotationX/Y/Z`). The model is posed exactly as
// the renderer draws it (same placement, animation time, params and camera), so what is picked and
// turned is what is on screen.
import * as THREE from "three";
import { type PreparedModel, modelCamera, poseModel } from "./render";
import type { Model3dState } from "./state";

/** A point on the model's picture: -1..1 across and up, as the camera sees it. */
export type Ndc = { x: number; y: number };

function posed(model: PreparedModel, state: Model3dState, time: number): THREE.Object3D {
	const object = poseModel(model, state, time);
	object.updateMatrixWorld(true);
	return object;
}

/** Whether an object is drawn: neither it nor what it is in is hidden. */
export const isShown = (object: THREE.Object3D | null): boolean => !object || (object.visible && isShown(object.parent));

/** The part (named node) nearest the camera under a point of the picture, or null. A hidden part is not there. */
export function pickPart({ model, state, time, ndc, aspect }: { model: PreparedModel; state: Model3dState; time: number; ndc: Ndc; aspect: number }): string | null {
	const object = posed(model, state, time);
	const raycaster = new THREE.Raycaster();
	raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), modelCamera(state, aspect));
	for (const hit of raycaster.intersectObject(object, true)) {
		if (!isShown(hit.object)) continue;
		// A rigged mesh: the bone that moves the hit spot most.
		const bone = hit.object instanceof THREE.SkinnedMesh && hit.face ? strongestBone(hit.object, hit.face.a) : null;
		if (bone?.name && model.parts.get(bone.name)?.node === bone) return bone.name;
		// The hit mesh, or its nearest named ancestor that is a part.
		for (let node: THREE.Object3D | null = hit.object; node; node = node.parent) {
			if (node.name && model.parts.get(node.name)?.node === node) return node.name;
		}
	}
	return null;
}

/** The bone with the largest skin weight at a vertex of a rigged mesh. */
function strongestBone(mesh: THREE.SkinnedMesh, vertex: number): THREE.Bone | null {
	const index = mesh.geometry.getAttribute("skinIndex");
	const weight = mesh.geometry.getAttribute("skinWeight");
	if (!index || !weight) return null;
	let best = -1;
	let bestWeight = 0;
	for (let slot = 0; slot < 4; slot++) {
		const w = weight.getComponent(vertex, slot);
		if (w > bestWeight) {
			bestWeight = w;
			best = index.getComponent(vertex, slot);
		}
	}
	return best >= 0 ? mesh.skeleton.bones[best] ?? null : null;
}

/** Where a part's pivot (its origin) is on the picture, or null when it is not a part. */
export function partPivot({ model, state, time, part, aspect }: { model: PreparedModel; state: Model3dState; time: number; part: string; aspect: number }): Ndc | null {
	const entry = model.parts.get(part);
	if (!entry) return null;
	posed(model, state, time);
	const point = entry.node.getWorldPosition(new THREE.Vector3()).project(modelCamera(state, aspect));
	return { x: point.x, y: point.y };
}

/**
 * The part's rotation channels (degrees, about its own axes, as `part.<node>.rotationX/Y/Z`) after
 * turning it by `turn`, a rotation in the camera's space (x right, y up, z toward the camera), about
 * its pivot. Its current channels come from `state`.
 */
export function turnedPartRotation({ model, state, time, part, turn }: { model: PreparedModel; state: Model3dState; time: number; part: string; turn: THREE.Quaternion }): [number, number, number] | null {
	const entry = model.parts.get(part);
	if (!entry) return null;
	posed(model, state, time);
	const current = state.parts.get(part)?.rotation ?? [0, 0, 0];
	const offset = new THREE.Quaternion().setFromEuler(new THREE.Euler(...current));
	// The node's world turn is W = P × animation × offset; turning it by R in the world keeps P × animation,
	// so the new offset is offset × W⁻¹ × R × W.
	const world = entry.node.getWorldQuaternion(new THREE.Quaternion());
	// The turn is in the camera's space; in the scene it is C × turn × C⁻¹ (the camera's own turn C).
	const camera = modelCamera(state, 1).quaternion;
	const sceneTurn = camera.clone().multiply(turn).multiply(camera.clone().invert());
	const next = offset.clone().multiply(world.clone().invert().multiply(sceneTurn).multiply(world));
	const euler = new THREE.Euler().setFromQuaternion(next.normalize(), "XYZ");
	return [euler.x, euler.y, euler.z].map((radians) => Math.round(((radians * 180) / Math.PI) * 100) / 100) as [number, number, number];
}

/** A turn in the picture's plane (toward the camera is +z): `angle` radians counterclockwise on screen. */
export function screenTurn(angle: number): THREE.Quaternion {
	return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), angle);
}

/** A trackball turn: a drag right turns about the screen's up axis, a drag down about its right axis. */
export function trackballTurn(dx: number, dy: number, radiansPerUnit: number): THREE.Quaternion {
	return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dx * radiansPerUnit)
		.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), dy * radiansPerUnit));
}
