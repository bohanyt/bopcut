// Where a thing of a space stands, as three.js has it: x right, y up, z towards the viewer, in units.

import * as THREE from "three";
import { fittedScale } from "./scene.js";

const DEGREES = Math.PI / 180;
const FRONT = new THREE.Vector3(0, 0, 1);

/** Stands an object at its place: turned around z first, then x, then y. `camera` is only needed for one that faces it. */
export function stand(object, { x, y, z, turn, turnX, turnY, facesCamera }, unit, camera) {
	object.position.set(x * unit, -y * unit, z * unit);
	if (facesCamera) object.quaternion.copy(camera.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(FRONT, -turn * DEGREES));
	else object.rotation.set(-turnX * DEGREES, turnY * DEGREES, -turn * DEGREES, "YXZ");
}

/** What brings the places of a model's file into the scene. Its holder's matrices are up to date. */
export function fileMatrix({ node: { object, quaternion, scale } }) {
	return object.matrixWorld.clone().multiply(new THREE.Matrix4().compose(object.position, quaternion, scale).invert());
}

/** A posed model as it stands in a space, in a holder of its own. */
export function standModel(posed, place, { placement }, canvas, unit) {
	const holder = new THREE.Group().add(posed);
	stand(holder, { ...place, facesCamera: false }, unit);
	const size = placement === "fit" ? fittedScale(canvas) : 1;
	holder.scale.set(place.scaleX * size, place.scaleY * size, Math.sqrt(Math.abs(place.scaleX * place.scaleY)) * size);
	return holder;
}
