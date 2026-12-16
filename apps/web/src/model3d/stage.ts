// The stage a model stands on: its light, the shadow that light casts on a ground under the model, and
// what is drawn behind it (a color, a gradient or a sky whose sun is the light).
import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import type { Model3dState } from "./state";

/** Texels a side of the shadow map, which covers the model and a margin around it. */
const SHADOW_MAP_SIZE = 2048;
/** How far past the model's rest box the shadow map reaches, for limbs an animation moves out of it. */
const SHADOW_MARGIN = 1.25;
/** The sky's exposure: its light is bright, as outdoors, and tone mapped to fit. */
const SKY_EXPOSURE = 0.5;

type Stage = {
	light: THREE.DirectionalLight;
	ground: THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial>;
	sky?: { scene: THREE.Scene; mesh: Sky };
};
let stage: Stage | undefined;

function theStage(): Stage {
	if (stage) return stage;
	const light = new THREE.DirectionalLight(0xffffff, 1);
	light.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
	// A plane facing up, as large as the scene's far reach: it shows nothing but the shadow on it.
	const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 1, depthWrite: false }));
	ground.receiveShadow = true;
	ground.name = "bopcut-ground";
	stage = { light, ground };
	return stage;
}

/** Lets go of the light's shadow map, the ground and the sky (for a closed project or new graphics). */
export function releaseStage(): void {
	if (!stage) return;
	stage.light.dispose();
	stage.ground.geometry.dispose();
	stage.ground.material.dispose();
	stage.sky?.mesh.geometry.dispose();
	stage.sky?.mesh.material.dispose();
	stage = undefined;
}

/** Where the light shines from: toward +y when the params put it at the origin. */
export function lightDirection(state: Model3dState): THREE.Vector3 {
	const direction = new THREE.Vector3(...state.light);
	return direction.lengthSq() > 0 ? direction.normalize() : direction.set(0, 1, 0);
}

/**
 * A model's shape as stored (no animation applied), in the space of the node the params turn: its
 * points (every vertex, or an even share of them past `REST_POINTS`) and their bounds.
 */
export type RestShape = { box: THREE.Box3; points: Float32Array };
const REST_POINTS = 100_000;

/**
 * The shape of everything a model shows, in `node`'s space, as stored. Skinned meshes give their bound
 * pose; instanced and batched meshes, whose copies are not points of their geometry, their box's corners.
 */
export function restShape(root: THREE.Object3D, node: THREE.Object3D): RestShape {
	root.updateMatrixWorld(true);
	const toNode = node.matrixWorld.clone().invert();
	const sources: { object: THREE.Mesh | THREE.Line | THREE.Points; matrix: THREE.Matrix4; count: number }[] = [];
	const values: number[] = [];
	const point = new THREE.Vector3();
	let total = 0;
	root.traverseVisible((object) => {
		if (!(object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points)) return;
		const position = (object.geometry as THREE.BufferGeometry).getAttribute("position");
		if (!position) return;
		const matrix = new THREE.Matrix4().multiplyMatrices(toNode, object.matrixWorld);
		if (object instanceof THREE.InstancedMesh || object instanceof THREE.BatchedMesh) {
			if (!object.boundingBox) object.computeBoundingBox();
			const own = object.boundingBox;
			if (!own || own.isEmpty()) return;
			for (const x of [own.min.x, own.max.x]) for (const y of [own.min.y, own.max.y]) for (const z of [own.min.z, own.max.z]) {
				point.set(x, y, z).applyMatrix4(matrix);
				values.push(point.x, point.y, point.z);
			}
			return;
		}
		sources.push({ object, matrix, count: position.count });
		total += position.count;
	});
	const stride = Math.max(1, Math.ceil(total / REST_POINTS));
	for (const { object, matrix, count } of sources) {
		const position = (object.geometry as THREE.BufferGeometry).getAttribute("position");
		for (let i = 0; i < count; i += stride) {
			if (object instanceof THREE.Mesh) object.getVertexPosition(i, point);
			else point.fromBufferAttribute(position, i);
			point.applyMatrix4(matrix);
			values.push(point.x, point.y, point.z);
		}
	}
	const points = Float32Array.from(values);
	return { box: new THREE.Box3().setFromArray(points), points };
}

/**
 * The box a posed model stands in, in the scene: its rest shape moved with the node, the bottom at its
 * lowest point (not a corner of a turned box). An animation moving limbs does not move it, so the
 * ground stays put under a walk or a jump.
 */
export function standingBox(rest: RestShape, node: THREE.Object3D): THREE.Box3 {
	node.updateWorldMatrix(true, false);
	const box = rest.box.clone().applyMatrix4(node.matrixWorld);
	const m = node.matrixWorld.elements;
	const { points } = rest;
	let lowest = Infinity;
	for (let i = 0; i < points.length; i += 3) {
		const y = m[1] * points[i] + m[5] * points[i + 1] + m[9] * points[i + 2] + m[13];
		if (y < lowest) lowest = y;
	}
	if (lowest < Infinity) box.min.y = lowest;
	return box;
}

/** The light that reaches every side of the model, from no direction. */
export function ambientLight({ ambient }: Model3dState): THREE.AmbientLight {
	return new THREE.AmbientLight(ambient.color, ambient.intensity);
}

/** See-through (blended) materials cast no shadow, as glass or a painted shadow under a model should not. */
function castsShadow(material: THREE.Material | THREE.Material[]): boolean {
	return (Array.isArray(material) ? material : [material]).some((m) => m.visible && (!m.transparent || m.alphaTest > 0));
}

/**
 * Adds the clip's light to `scene` and, with shadows on, the ground its shadow falls on: level with the
 * lowest point of `box` (raised by the ground param), the shadow camera fitted around the model. Every
 * mesh under `root` that is not see-through casts the shadow; with `all` it falls on the model too.
 * Answers the ground, if added.
 */
export function addStageLight({ scene, root, state, box }: {
	scene: THREE.Scene; root: THREE.Object3D; state: Model3dState; box: THREE.Box3;
}): THREE.Mesh | null {
	const { light, ground } = theStage();
	light.intensity = state.intensity;
	light.color.set(state.lightColor);
	const shadows = state.shadow.mode !== "off" && !box.isEmpty();
	light.castShadow = shadows;
	root.traverse((object) => {
		if (!(object instanceof THREE.Mesh)) return;
		object.castShadow = shadows && castsShadow(object.material);
		object.receiveShadow = shadows && state.shadow.mode === "all";
	});
	scene.add(light, light.target);
	if (!shadows) {
		// As before shadows: the light at the param's point, shining toward the origin.
		light.position.set(...state.light);
		light.target.position.set(0, 0, 0);
		return null;
	}
	const direction = lightDirection(state);
	const sphere = box.getBoundingSphere(new THREE.Sphere());
	const radius = Math.max(sphere.radius * SHADOW_MARGIN, 1e-4);
	const center = sphere.center;
	const groundY = box.min.y + state.shadow.ground;
	// A directional light lights by its direction alone: placed beside the model, it shines the same way.
	light.position.copy(center).addScaledVector(direction, radius * 2);
	light.target.position.copy(center);
	const camera = light.shadow.camera;
	camera.left = -radius;
	camera.right = radius;
	camera.top = radius;
	camera.bottom = -radius;
	camera.near = radius * 0.01;
	// Deep enough to reach the ground where a low light throws the longest shadow.
	camera.far = radius * 4 + Math.max(0, center.y + radius - groundY) / Math.max(direction.y, 0.05);
	camera.updateProjectionMatrix();
	light.shadow.intensity = state.shadow.opacity;
	light.shadow.radius = state.shadow.softness;
	// A texel is 2 × radius / map size wide; the offsets keep faces from shadowing themselves.
	light.shadow.bias = -0.0005;
	light.shadow.normalBias = (radius * 3) / SHADOW_MAP_SIZE;
	ground.material.color.set(state.shadow.color);
	ground.position.set(center.x, groundY, center.z);
	ground.scale.setScalar(Math.max(radius * 400, 1));
	scene.add(ground);
	return ground;
}

/** Takes the stage's light and ground out of `scene`, which is let go after the render. */
export function removeStage(scene: THREE.Scene): void {
	if (!stage) return;
	scene.remove(stage.light, stage.light.target, stage.ground);
}

/** The sky's settings for the clip: its sun where the light comes from, its haze and clouds. */
export function skyUniforms(state: Model3dState): { sunPosition: THREE.Vector3; turbidity: number; rayleigh: number; mieCoefficient: number; cloudCoverage: number } {
	const { haze, clouds } = state.background;
	return {
		sunPosition: lightDirection(state),
		turbidity: 2 + haze * 8,
		rayleigh: 1 + haze * 1.5,
		mieCoefficient: 0.005 + haze * 0.01,
		cloudCoverage: clouds,
	};
}

/**
 * Draws the sky behind everything (clearing the picture first): a sky dome around the camera, tone
 * mapped on its own so the model's colors stay as they are. Draw the model after it without clearing.
 */
export function drawSky(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, state: Model3dState): void {
	const current = theStage();
	if (!current.sky) {
		const mesh = new Sky();
		const scene = new THREE.Scene();
		scene.add(mesh);
		current.sky = { scene, mesh };
	}
	const { mesh, scene } = current.sky;
	const uniforms = mesh.material.uniforms;
	const values = skyUniforms(state);
	uniforms.sunPosition.value.copy(values.sunPosition);
	uniforms.turbidity.value = values.turbidity;
	uniforms.rayleigh.value = values.rayleigh;
	uniforms.mieCoefficient.value = values.mieCoefficient;
	uniforms.cloudCoverage.value = values.cloudCoverage;
	uniforms.time.value = 0;
	// Centred on the camera and inside its far plane: the dome's corners are √3 × half its size away.
	mesh.position.copy(camera.position);
	mesh.scale.setScalar((camera.far * 0.9 * 2) / Math.sqrt(3));
	const toneMapping = renderer.toneMapping;
	const exposure = renderer.toneMappingExposure;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = SKY_EXPOSURE;
	try {
		renderer.render(scene, camera);
	} finally {
		renderer.toneMapping = toneMapping;
		renderer.toneMappingExposure = exposure;
	}
}

/** Fills a 2D picture with the clip's color or gradient, to draw the model over. */
export function fillBackground(ctx: OffscreenCanvasRenderingContext2D, state: Model3dState, width: number, height: number): void {
	const { mode, color, bottom } = state.background;
	if (mode === "color") {
		ctx.fillStyle = color;
	} else if (mode === "gradient") {
		const gradient = ctx.createLinearGradient(0, 0, 0, height);
		gradient.addColorStop(0, color);
		gradient.addColorStop(1, bottom);
		ctx.fillStyle = gradient;
	} else return;
	ctx.fillRect(0, 0, width, height);
}
