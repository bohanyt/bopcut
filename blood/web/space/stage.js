// What a model on its own stands on: its light, the even light around it, the ground its shadow falls on, and a sky
// whose sun is that light.

import * as THREE from "three";
import { Sky } from "three/addons/objects/Sky.js";

/** Pixels of the shadow's picture, each way. It covers the model and a margin for limbs that move out of its box. */
const SHADOW = 2048;
const MARGIN = 1.25;
/** Points of a model that are looked at to find where it stands. */
const POINTS = 100_000;
/** The sky is as bright as outdoors; this brings it into the picture. */
const EXPOSURE = 0.5;

export class Stage {
	#light = new THREE.DirectionalLight();
	#even = new THREE.AmbientLight();
	#ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 1, depthWrite: false }));
	#sky = null;

	constructor() {
		this.#light.shadow.mapSize.set(SHADOW, SHADOW);
		this.#ground.receiveShadow = true;
	}

	/**
	 * Lights `posed` in `scene`. `box` is where it stands. With a shadow there is a ground at its lowest point, raised by
	 * the setting: an answer, or null.
	 */
	light(scene, posed, settings, box) {
		const [light, even, ground, shadow] = [this.#light, this.#even, this.#ground, settings.shadow];
		even.color.set(settings.ambient.color);
		even.intensity = settings.ambient.intensity;
		light.color.set(settings.light.color);
		light.intensity = settings.light.intensity;
		light.castShadow = shadow.mode !== "off" && !box.isEmpty();
		posed.traverse((object) => {
			if (!object.isMesh) return;
			object.castShadow = light.castShadow && casts(object.material);
			object.receiveShadow = light.castShadow && shadow.mode === "all";
		});
		scene.add(even, light, light.target);
		if (!light.castShadow) {
			light.position.set(...settings.light.from);
			light.target.position.set(0, 0, 0);
			return null;
		}
		const way = wayOf(settings.light);
		const { center, radius: own } = box.getBoundingSphere(new THREE.Sphere());
		const radius = Math.max(own * MARGIN, 1e-4);
		const floor = box.min.y + shadow.ground;
		// Such a light shines the same way from anywhere: beside the model its shadow is sharpest.
		light.position.copy(center).addScaledVector(way, radius * 2);
		light.target.position.copy(center);
		const { camera } = light.shadow;
		Object.assign(camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: radius * 0.01 });
		// As far as the ground where a low light throws the shadow.
		camera.far = radius * 4 + Math.max(0, center.y + radius - floor) / Math.max(way.y, 0.05);
		camera.updateProjectionMatrix();
		Object.assign(light.shadow, { intensity: shadow.opacity, radius: shadow.softness, bias: -0.0005, normalBias: (radius * 3) / SHADOW });
		ground.material.color.set(shadow.color);
		ground.position.set(center.x, floor, center.z);
		ground.scale.setScalar(Math.max(radius * 400, 1));
		scene.add(ground);
		return ground;
	}

	/** Draws the sky over everything. What comes on it is drawn after, without clearing. */
	drawSky(gl, camera, settings) {
		const sky = (this.#sky ??= new Sky());
		const { haze, clouds } = settings.background;
		const { uniforms } = sky.material;
		uniforms.sunPosition.value.copy(wayOf(settings.light));
		uniforms.turbidity.value = 2 + haze * 8;
		uniforms.rayleigh.value = 1 + haze * 1.5;
		uniforms.mieCoefficient.value = 0.005 + haze * 0.01;
		uniforms.cloudCoverage.value = clouds;
		uniforms.time.value = 0;
		// Around the camera, its corners just within sight.
		sky.position.copy(camera.position);
		sky.scale.setScalar((camera.far * 1.8) / Math.sqrt(3));
		gl.toneMapping = THREE.ACESFilmicToneMapping;
		gl.toneMappingExposure = EXPOSURE;
		try {
			gl.render(sky, camera);
		} finally {
			gl.toneMapping = THREE.NoToneMapping;
			gl.toneMappingExposure = 1;
		}
	}

	close() {
		this.#light.dispose();
		for (const mesh of [this.#ground, this.#sky]) {
			mesh?.geometry.dispose();
			mesh?.material.dispose();
		}
	}
}

/** Toward the light; straight up when it is said to be in the middle. */
export function wayOf({ from }) {
	const way = new THREE.Vector3(...from);
	return way.lengthSq() > 0 ? way.normalize() : way.set(0, 1, 0);
}

/** Whether something throws a shadow: not when all of it can be seen through. */
export const casts = (material) => [material].flat().some((one) => one.visible && (!one.transparent || one.alphaTest > 0));

/**
 * The shape of a model as stored, seen from `node`: its box and some of its points. Where it stands is worked out from
 * this and not from its pose, so that the ground stays where it is under someone who walks or jumps.
 */
export function restShape(root, node) {
	root.updateMatrixWorld(true);
	const inNode = node.matrixWorld.clone().invert();
	const [meshes, points, point] = [[], [], new THREE.Vector3()];
	let total = 0;
	root.traverseVisible((object) => {
		const position = (object.isMesh || object.isLine || object.isPoints) && object.geometry.getAttribute("position");
		if (!position) return;
		const matrix = new THREE.Matrix4().multiplyMatrices(inNode, object.matrixWorld);
		if (object.isInstancedMesh || object.isBatchedMesh) {
			// Its copies are not among the points of its shape: the corners of what they take up.
			if (!object.boundingBox) object.computeBoundingBox();
			const { min, max } = object.boundingBox;
			if (!object.boundingBox.isEmpty()) for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) points.push(...point.set(x, y, z).applyMatrix4(matrix));
			return;
		}
		meshes.push({ object, position, matrix });
		total += position.count;
	});
	const step = Math.max(1, Math.ceil(total / POINTS));
	for (const { object, position, matrix } of meshes)
		for (let i = 0; i < position.count; i += step) {
			if (object.isMesh) object.getVertexPosition(i, point);
			else point.fromBufferAttribute(position, i);
			points.push(...point.applyMatrix4(matrix));
		}
	return { box: new THREE.Box3().setFromArray(points), points: Float32Array.from(points) };
}

/** The box a model stands in, with its lowest point for a bottom, also when it is turned. */
export function standingBox({ box, points }, node) {
	node.updateWorldMatrix(true, false);
	const stands = box.clone().applyMatrix4(node.matrixWorld);
	const m = node.matrixWorld.elements;
	let lowest = Infinity;
	for (let i = 0; i < points.length; i += 3) lowest = Math.min(lowest, m[1] * points[i] + m[5] * points[i + 1] + m[9] * points[i + 2] + m[13]);
	if (lowest < Infinity) stands.min.y = lowest;
	return stands;
}
