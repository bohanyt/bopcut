// The camera of three.js from ours, for who draws and for who asks where something is in the picture.
import * as THREE from "three";

/** A camera `distance` from what it looks at, turned around it and raised above it, then rolled. */
export function cameraOf({ orbit, elevation, roll, distance, fov, target }, aspect) {
	const camera = new THREE.PerspectiveCamera(fov, aspect, 0.01, 1000);
	camera.position.setFromSphericalCoords(distance, Math.PI / 2 - elevation, orbit).add(new THREE.Vector3(...target));
	camera.lookAt(...target);
	camera.rotateZ(roll);
	camera.updateMatrixWorld();
	return camera;
}
