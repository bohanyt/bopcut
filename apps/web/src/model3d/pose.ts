// Posing a model's parts in the preview: find the part under the pointer, and turn a drag into new
// values of that part's rotation channels (`part.<node>.rotationX/Y/Z`). The model is posed exactly as
// the renderer draws it (same placement, animation time, params and camera, also in a 3D scene), so what
// is picked and turned is what is on screen.
import * as THREE from "three";
import type { SceneCamera } from "@/space3d/camera";
import type { Hold } from "./hold";
import { armParts, isBelow, outOfReach, partsAbove } from "./hold-solver";
import { type PreparedModel, modelCamera, poseModel } from "./render";
import { sceneCamera, type SpaceModelObject, type SpaceScene, standModel } from "./space";
import type { Model3dState } from "./state";

/** A point on the model's picture: -1..1 across and up, as the camera sees it. */
export type Ndc = { x: number; y: number };

/** Where a model stands in a 3D scene, and what it is seen with there: the picture is then the whole scene's. */
export type Stand = Pick<SpaceModelObject, "place" | "scale"> & { canvas: SpaceScene["canvas"]; camera: SceneCamera };

/** A model at a moment, as it is seen: by its own camera on a picture of this `aspect`, or in a 3D scene. */
type Seen = { model: PreparedModel; state: Model3dState; time: number; aspect: number; stand?: Stand };

function posed(model: PreparedModel, state: Model3dState, time: number): THREE.Object3D {
	const object = poseModel(model, state, time);
	object.updateMatrixWorld(true);
	return object;
}

/** Poses a model where it is seen, and gives what `find` finds there. */
function seen<T>({ model, state, time, aspect, stand }: Seen, find: (object: THREE.Object3D, camera: THREE.PerspectiveCamera) => T): T {
	if (!stand) return find(posed(model, state, time), modelCamera(state, aspect));
	const camera = sceneCamera(stand.camera, stand.canvas);
	const object = poseModel(model, state, time);
	const holder = standModel(object, { state, place: stand.place, scale: stand.scale }, stand.canvas, camera);
	holder.updateMatrixWorld(true);
	try {
		return find(object, camera);
	} finally {
		holder.remove(object);
	}
}

/** Whether an object is drawn: neither it nor what it is in is hidden. */
export const isShown = (object: THREE.Object3D | null): boolean => !object || (object.visible && isShown(object.parent));

/** The part (named node) nearest the camera under a point of the picture, or null. A hidden part is not there. */
export function pickPart({ ndc, ...where }: Seen & { ndc: Ndc }): string | null {
	const { model } = where;
	const hits = seen(where, (object, camera) => {
		const raycaster = new THREE.Raycaster();
		raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera);
		// What a rigged mesh takes up is kept from an earlier pose.
		object.traverse((part) => {
			if (!(part instanceof THREE.SkinnedMesh)) return;
			part.computeBoundingSphere();
			part.computeBoundingBox();
		});
		return raycaster.intersectObject(object, true);
	});
	for (const hit of hits) {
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
export function partPivot({ part, ...where }: Seen & { part: string }): Ndc | null {
	const entry = where.model.parts.get(part);
	if (!entry) return null;
	const { x, y } = seen(where, (_, camera) => new THREE.Vector3().setFromMatrixPosition(entry.node.matrixWorld).project(camera));
	return { x, y };
}

/**
 * The part's rotation channels (degrees, about its own axes, as `part.<node>.rotationX/Y/Z`) after
 * turning it by `turn`, a rotation in the camera's space (x right, y up, z toward the camera), about
 * its pivot. Its current channels come from `state`.
 */
export function turnedPartRotation({ part, turn, ...where }: Omit<Seen, "aspect"> & { part: string; turn: THREE.Quaternion }): [number, number, number] | null {
	const { model, state } = where;
	const entry = model.parts.get(part);
	if (!entry) return null;
	const current = state.parts.get(part)?.rotation ?? [0, 0, 0];
	const offset = new THREE.Quaternion().setFromEuler(new THREE.Euler(...current));
	// The node's world turn is W = P × own, where own = animation × offset; turning it by R in the world keeps P
	// and the animation, so the new offset is offset × own⁻¹ × P⁻¹ × R × P × own.
	const next = seen({ ...where, aspect: 1 }, (_, camera) => {
		// The turn is in the camera's space; in the scene it is C × turn × C⁻¹ (the camera's own turn C).
		const sceneTurn = camera.quaternion.clone().multiply(turn).multiply(camera.quaternion.clone().invert());
		const above = entry.node.parent?.matrixWorld ?? new THREE.Matrix4();
		const around = new THREE.Quaternion();
		above.decompose(new THREE.Vector3(), around, new THREE.Vector3());
		const within = around.clone().invert().multiply(sceneTurn).multiply(around);
		// In a mirrored clip, or a part of a mirrored one (three.js takes the mirror as across x), it turns the other way.
		if (above.determinant() < 0) within.set(within.x, -within.y, -within.z, within.w);
		const own = entry.node.quaternion;
		return offset.clone().multiply(own.clone().invert().multiply(within).multiply(own));
	});
	const euler = new THREE.Euler().setFromQuaternion(next.normalize(), "XYZ");
	return [euler.x, euler.y, euler.z].map((radians) => Math.round(((radians * 180) / Math.PI) * 100) / 100) as [number, number, number];
}

/**
 * What a part can hold as a hand: the parts above it, nearest first, of which two are its arm, and the parts
 * it can hold, which are all but the whole model and those that hang from the arm. Null for a part with no arm.
 */
export function holdChoices(model: PreparedModel, arm: Pick<Hold, "hand" | "forearm" | "upperArm">): { above: string[]; forearm: string; upperArm: string; objects: string[] } | null {
	const names = armParts(model, arm);
	if (!names) return null;
	const upper = model.parts.get(names.upperArm)!.node;
	// A rigged mesh stays where it is while its bones move: there is nothing to hold on to but the bones.
	const objects = [...model.parts].flatMap(([name, { node }]) => (node === model.fileNode.node || isBelow(node, upper) || node instanceof THREE.SkinnedMesh ? [] : [name]));
	return { above: partsAbove(model, arm.hand), ...names, objects };
}

/**
 * Where a hand takes hold of a part, in the part's own space: where the hand is, when that is by the part (it
 * was posed there), or else the nearest spot of the part within the arm's reach. A part with no shape (a bone) is
 * held at its origin.
 */
export function gripPoint({ model, state, time, hold }: { model: PreparedModel; state: Model3dState; time: number; hold: Pick<Hold, "hand" | "forearm" | "upperArm" | "object"> }): [number, number, number] {
	const names = armParts(model, hold);
	const object = model.parts.get(hold.object)?.node;
	if (!names || !object) return [0, 0, 0];
	posed(model, { ...state, holds: state.holds?.filter(({ hand }) => hand !== hold.hand) }, time);
	const place = (name: string) => model.parts.get(name)!.node.getWorldPosition(new THREE.Vector3());
	const hand = place(hold.hand), elbow = place(names.forearm), shoulder = place(names.upperArm);
	const near = nearestSpot({ object, hand, shoulder, reach: (shoulder.distanceTo(elbow) + elbow.distanceTo(hand)) * 0.98, except: model.parts.get(names.upperArm)!.node });
	const spot = near && near.distanceTo(hand) < elbow.distanceTo(hand) * 0.35 ? hand : near ?? object.getWorldPosition(new THREE.Vector3());
	// A part scaled to nothing has no places.
	return object.worldToLocal(spot).toArray().map((value) => (Number.isFinite(value) ? Number(value.toPrecision(6)) : 0)) as [number, number, number];
}

/**
 * The spot nearest to a hand on the meshes of an object that its arm reaches, or the one nearest to the shoulder when
 * it reaches none. Meshes that hang from `except` do not count; null without any.
 */
function nearestSpot({ object, hand, shoulder, reach, except }: { object: THREE.Object3D; hand: THREE.Vector3; shoulder: THREE.Vector3; reach: number; except: THREE.Object3D }): THREE.Vector3 | null {
	let best: THREE.Vector3 | null = null;
	let bestCost = Number.POSITIVE_INFINITY;
	const triangle = new THREE.Triangle();
	const spot = new THREE.Vector3(), inner = new THREE.Vector3();
	object.traverse((mesh) => {
		if (!(mesh instanceof THREE.Mesh) || isBelow(mesh, except)) return;
		const geometry: THREE.BufferGeometry = mesh.geometry;
		const count = geometry.index?.count ?? geometry.getAttribute("position").count;
		const corner = (nth: number, into: THREE.Vector3) => mesh.getVertexPosition(geometry.index ? geometry.index.getX(nth) : nth, into).applyMatrix4(mesh.matrixWorld);
		for (let nth = 0; nth + 2 < count; nth += 3) {
			corner(nth, triangle.a);
			corner(nth + 1, triangle.b);
			corner(nth + 2, triangle.c);
			triangle.closestPointToPoint(hand, spot);
			triangle.closestPointToPoint(shoulder, inner);
			const within = inner.distanceTo(shoulder) <= reach;
			// The triangle's nearest spot to the hand, or on the way there from the one nearest to the shoulder, as far as the arm goes.
			if (!within) spot.copy(inner);
			else for (let step = 0; step < 24 && spot.distanceTo(shoulder) > reach; step++) spot.lerp(inner, 0.1);
			const cost = within ? spot.distanceTo(hand) : reach * 4 + spot.distanceTo(shoulder);
			if (cost < bestCost) {
				best = spot.clone();
				bestCost = cost;
			}
		}
	});
	return best;
}

/** Whether a hand is too far from what it holds at a moment: its arm is straight then, and points at it. */
export function handOutOfReach({ model, state, time, hand }: { model: PreparedModel; state: Model3dState; time: number; hand: string }): boolean {
	const hold = state.holds?.find((one) => one.hand === hand);
	if (!hold) return false;
	posed(model, state, time);
	return outOfReach(model, hold);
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
