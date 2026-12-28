// Draws a 3D scene (space3d/): its models and flat cards in one space, hidden by each other where they are
// behind, as its camera sees them. One render draws what is solid, with depth; then come the outlines of
// toon models, and last everything see-through, from far to near.
import * as THREE from "three";
import { type SceneCamera, viewDepth } from "@/space3d/camera";
import { type SceneGround, type SceneLights, type ShadingLight, shadingLight } from "@/space3d/lights";
import { fittedModelScale, unitsPerPixel } from "@/space3d/units";
import { animationMoment, checkModelContext, isModelLoaded, modelCopy, modelRenderer, orbitCamera, poseModel, type PreparedModel } from "./render";
import { model3dState, type Model3dState } from "./state";
import { applyShading } from "./flat-light";
import { drawAverage } from "./average";
import { lightByPlace } from "./baked-light";
import { type FileLamp, fitLamps, lightWithFiles } from "./file-lights";
import { drawOutlines } from "./outline";
import { softenEdges } from "./soft-edge";
import { applyTextureSampling } from "./pixel-textures";
import { ModelGraphicsError } from "./graphics";
import { drawCameraLook } from "./camera-look";
import { photoBehind, photoMap, surroundingsMap } from "./surroundings";
import { canBeWet, mirrorCamera, mirrorTarget, MOST_MIRRORS, noMirror, setWet, wetCopy, type WetUniforms } from "./mirror";
import { mirrorsFor } from "./wet";
import { addSpaceLights, castsShadow, drawShadows, type Extent, fadedCaster, meshExtents, spaceGround } from "./space-lights";
import { beginCards, cardDepth, cardsAsLight, endCards, spaceCard, type SpaceBlend, type SpaceCard3d, type SpacePicture } from "./space-cards";

export type { SpaceBlend, SpacePicture } from "./space-cards";

/** Where an object is: canvas pixels from the middle of the canvas (y down, z toward the viewer), and degrees. */
export type SpacePlace = { x: number; y: number; z: number; rotate: number; rotateX: number; rotateY: number; faceCamera: boolean };
type Placed = {
	place: SpacePlace; opacity: number; blend: SpaceBlend;
	/** Whether it casts a shadow, and whether shadows fall on it. */
	casts: boolean; receives: boolean;
};

/** A picture, video, text or shape: `rect` is where its picture is about its own middle, in canvas pixels. */
export type SpaceCardObject = Placed & {
	kind: "card";
	picture: SpacePicture;
	rect: { x: number; y: number; width: number; height: number };
};
export type SpaceModelObject = Placed & {
	kind: "model";
	id: string;
	model: PreparedModel;
	state: Model3dState;
	/** Seconds into the clip's source, for the file's own animation. */
	seconds: number;
	scale: { x: number; y: number };
	/** Puts the clip's effects and masks on the picture of the model alone; unset without any. */
	finish?: { key: string; draw: (picture: OffscreenCanvas) => SpacePicture };
};
/** From the bottom track up. */
export type SpaceObject = SpaceCardObject | SpaceModelObject;

export type SpaceScene = {
	objects: SpaceObject[];
	camera: SceneCamera;
	lights: SceneLights;
	ground: SceneGround | null;
	/** The canvas, in its own pixels. */
	canvas: { width: number; height: number };
	/** The picture to draw, in rendered pixels. */
	width: number;
	height: number;
};

// What a mesh is drawn with, so one render draws only those: three.js skips an object that shares no layer
// with the camera.
const SOLID = 0;
const SEE_THROUGH = 1;
const OUTLINED = 2;
const ALONE = 3;
const CASTER = 4;

/** Nothing nearer to the camera than this part of its distance is drawn: the depth is finest with it far out. */
const NEAR_PART = 0.02;
const FAR = 5000;

const ids = new WeakMap<PreparedModel, number>();
let nextId = 0;
let alone = 0;

function idOf(model: PreparedModel): number {
	let id = ids.get(model);
	if (id === undefined) ids.set(model, (id = ++nextId));
	return id;
}

/** Everything that shapes a scene's picture: equal keys draw equal pictures. */
export function spaceKey({ objects, camera, lights, ground, canvas, width, height }: SpaceScene): string {
	return JSON.stringify([width, height, canvas.width, canvas.height, camera, lights, ground, objects.map((object) => {
		const { place, opacity, blend, casts, receives } = object;
		const shared = [place, opacity, blend, casts, receives];
		return object.kind === "card"
			? [shared, object.picture.id, object.picture.version, object.rect]
			: [shared, idOf(object.model), object.state, object.scale, animationMoment(object.model, object.state, object.seconds), object.finish?.key];
	})], (_key, value: unknown) => (value instanceof Map ? [...value] : value));
}

const START = model3dState({});

const TONE_MAPPING = { none: THREE.LinearToneMapping, natural: THREE.NeutralToneMapping, film: THREE.ACESFilmicToneMapping } as const;

/** A clip's 3D settings with the scene's light in place of its own (for flat and toon shading), and nothing drawn behind it. */
function inScene(state: Model3dState, light: ShadingLight): Model3dState {
	return { ...state, light: light.direction, lightColor: light.color, shadow: START.shadow, background: START.background };
}

const DEGREES = Math.PI / 180;

/** Puts an object where it is in the scene, turned as CSS turns an element. */
function setPlace(object: THREE.Object3D, place: SpacePlace, unit: number, camera: THREE.Camera): void {
	object.position.set(place.x * unit, -place.y * unit, place.z * unit);
	if (place.faceCamera) {
		object.quaternion.copy(camera.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -place.rotate * DEGREES));
	} else {
		object.rotation.set(-place.rotateX * DEGREES, place.rotateY * DEGREES, -place.rotate * DEGREES, "YXZ");
	}
}

/** The camera a scene is seen with, on a canvas of this size. */
export function sceneCamera(look: SceneCamera, canvas: SpaceScene["canvas"]): THREE.PerspectiveCamera {
	const unit = unitsPerPixel(canvas.height);
	const { x, y, z } = look.target;
	return orbitCamera({ ...look, target: [x * unit, -y * unit, z * unit] }, canvas.width / Math.max(1, canvas.height));
}

/** A posed model where its clip is in the scene, as large as that makes it. */
export function standModel(posed: THREE.Object3D, { state, place, scale: { x, y } }: Pick<SpaceModelObject, "state" | "place" | "scale">, canvas: SpaceScene["canvas"], camera: THREE.Camera): THREE.Group {
	const holder = new THREE.Group();
	setPlace(holder, place, unitsPerPixel(canvas.height), camera);
	const size = state.placement === "fit" ? fittedModelScale(canvas) : 1;
	holder.scale.set(x * size, y * size, Math.sqrt(Math.abs(x * y)) * size);
	holder.add(posed);
	return holder;
}

const isDrawn = (object: THREE.Object3D): object is THREE.Mesh | THREE.Line | THREE.Points =>
	object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points;

/** Drawn only among the see-through things: every material of it is. */
const isSeeThrough = ({ material }: { material: THREE.Material | THREE.Material[] }): boolean =>
	(Array.isArray(material) ? material : [material]).every((m) => m.transparent);

type Standing = { root: THREE.Object3D; state: Model3dState; depth: number; order: number; meshes: (THREE.Mesh | THREE.Line | THREE.Points)[] };

/**
 * Draws the scene into `into`, as large as the scene is. `moments` has it once, or at each moment of a frame
 * with motion blur: then their average is drawn.
 */
export function drawSpace3d(moments: readonly SpaceScene[], into: OffscreenCanvas): void {
	const context = into.getContext("2d");
	if (!context) throw new Error("Could not create a 3D scene canvas");
	const { width, height } = moments[0];
	const gl = modelRenderer();
	checkModelContext(gl);
	gl.setSize(width, height, false);
	beginCards();
	try {
		drawAverage({ gl, width, height, count: moments.length, draw: (index) => renderSpace(gl, moments[index]) });
		checkModelContext(gl);
		context.clearRect(0, 0, width, height);
		context.drawImage(gl.domElement, 0, 0);
		checkModelContext(gl);
	} finally {
		// The cards, the shadow maps and the ground are kept for the next render.
		endCards();
	}
}

/** Asks the graphics card for the shaders of one of the scene's models: for a whole scene at once that takes long. */
export function compileSpaceModel(gl: THREE.WebGLRenderer, scene: SpaceScene, nth: number): void {
	renderSpace(gl, scene, (drawn, camera, models) => { if (models[nth]) gl.compile(models[nth], camera, drawn); });
}

/** Has the graphics card put the shaders of a scene together, without drawing it; done once they are there. */
export async function compileSpace(gl: THREE.WebGLRenderer, scene: SpaceScene): Promise<void> {
	let waiting: Promise<unknown> | undefined;
	renderSpace(gl, scene, (drawn, camera) => { waiting = gl.compileAsync(drawn, camera); });
	await waiting;
}

/** Draws a scene of models for nobody to see: what its first picture waits for is there after it. */
export function drawSpaceOnce(gl: THREE.WebGLRenderer, scene: SpaceScene): void {
	gl.setSize(scene.width, scene.height, false);
	renderSpace(gl, scene);
}

/** Every 3D scene is put together in this one, empty in between: in a new one three.js works out every material again (see render.ts). */
const scene = new THREE.Scene();

/** Draws the scene into the renderer's own canvas, which is as large as it; with `compile` only gives it that to do. */
function renderSpace(gl: THREE.WebGLRenderer, { objects, camera: look, lights, ground, canvas, width, height }: SpaceScene, compile?: (scene: THREE.Scene, camera: THREE.Camera, models: readonly THREE.Object3D[]) => void): void {
	const unit = unitsPerPixel(canvas.height);
	const pixelScale = width / Math.max(1, canvas.width);
	const { target } = look;
	const camera = sceneCamera(look, canvas);
	camera.near = Math.min(1, Math.max(0.01, look.distance * NEAR_PART));
	camera.far = FAR;
	camera.updateProjectionMatrix();

	const shadows = lights.lights.some(({ shadow }) => shadow);
	const standing: Standing[] = [];
	const undo: (() => void)[] = [];
	/** What is drawn last, far to near. */
	const seeThrough: { depth: number; order: number; objects: THREE.Object3D[] }[] = [];
	const shown = new Map<PreparedModel, number>();
	const anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
	const render = (layer: number, eye: THREE.Camera = camera) => {
		eye.layers.set(layer);
		gl.render(scene, eye);
	};
	const outline = ({ root, state, meshes }: Pick<Standing, "root" | "state" | "meshes">) => {
		if (state.shading !== "toon") return;
		for (const mesh of meshes) mesh.layers.enable(OUTLINED);
		camera.layers.set(OUTLINED);
		drawOutlines({ renderer: gl, scene, camera, root, width: state.toon.outline * pixelScale, color: state.toon.outlineColor, size: [width, height] });
		for (const mesh of meshes) mesh.layers.disable(OUTLINED);
	};
	const addCard = (card: SpaceCard3d, depth: number, order: number) => {
		card.solid.layers.set(SOLID);
		card.soft.layers.set(SEE_THROUGH);
		card.caster.layers.set(CASTER);
		scene.add(card.holder);
		seeThrough.push({ depth, order, objects: [card.soft] });
	};

	const { surroundings } = lights;
	const photo = surroundings?.photo, pixels = photo?.picture.pixels;
	/** The photo around the scene, where it is seen behind it. */
	let behind: THREE.Mesh | undefined;
	if (surroundings && surroundings.strength > 0 && photo && pixels) {
		// A photo of a real place: at strength 1 it lights as it was taken, turned as its clip says.
		scene.environment = photoMap(gl, pixels);
		scene.environmentIntensity = surroundings.strength;
		scene.environmentRotation.set(0, photo.turn * DEGREES, 0);
		if (photo.shown) {
			behind = photoBehind(pixels, photo.turn * DEGREES, surroundings.strength);
			behind.layers.set(SOLID);
			behind.position.copy(camera.position);
			behind.scale.setScalar(FAR * 0.9);
			scene.add(behind);
		}
	} else if (surroundings && surroundings.strength > 0) {
		scene.environment = surroundingsMap(gl, surroundings);
		// An ambient light of this strength lights as much.
		scene.environmentIntensity = surroundings.strength / Math.PI;
	}
	gl.autoClear = true;
	gl.shadowMap.autoUpdate = false;
	const { toneMapping, toneMappingExposure } = gl;
	if (look.tone) {
		// Only what the lights shine on: flat cards, flat and toon models keep their colors (their materials say so).
		gl.toneMapping = TONE_MAPPING[look.tone.kind];
		gl.toneMappingExposure = 2 ** look.tone.exposure;
	}
	try {
		// One model shown by several clips: each gets a copy with a pose of its own. Made before any is posed.
		const clips = new Map<PreparedModel, number>();
		for (const object of objects) {
			if (object.kind !== "model" || object.opacity <= 0) continue;
			if (!isModelLoaded(object.model)) throw new ModelGraphicsError("The 3D model changed during rendering. Try again.");
			clips.set(object.model, (clips.get(object.model) ?? 0) + 1);
		}
		for (const [model, count] of clips) modelCopy(model, count - 1);

		const pictured: { object: SpaceModelObject; standing: Standing }[] = [];
		/** The pictures of models drawn on their own: they are as the camera sees them, so no mirror shows them. */
		const flat: THREE.Object3D[] = [];
		/** What casts a shadow: the meshes of models, and the cards. */
		const casting: THREE.Object3D[] = [];
		const taking: THREE.Object3D[] = [];
		const lamps: FileLamp[] = [];
		/** Each model once, for `compile`: without those with lamps, which light the whole scene. */
		const apart: THREE.Object3D[] = [];
		let fading = 0;
		/** How the models drawn together sample their textures: clips of one model share them. */
		const sampling = new Map<PreparedModel, boolean>();
		for (const [order, object] of objects.entries()) {
			if (object.opacity <= 0) continue;
			const depth = viewDepth(look, object.place, unit);
			if (object.kind === "card") {
				const card = spaceCard({ picture: object.picture, opacity: object.opacity, blend: object.blend, order, anisotropy, shaded: shadows && object.receives });
				setPlace(card.holder, object.place, unit, camera);
				const { x, y, width: across, height: down } = object.rect;
				for (const mesh of [card.solid, card.soft, card.caster]) {
					mesh.position.set(x * unit, -y * unit, 0);
					mesh.scale.set(across * unit, down * unit, 1);
				}
				addCard(card, depth, order);
				card.caster.visible = shadows && object.casts && object.blend === "normal";
				if (card.caster.visible) casting.push(card.caster);
				if (shadows && object.receives) taking.push(card.soft);
				continue;
			}
			const nth = shown.get(object.model) ?? 0;
			shown.set(object.model, nth + 1);
			const model = modelCopy(object.model, nth);
			const light = shadingLight(lights, object.place, canvas.height);
			const state = inScene(object.state, light);
			const posed = poseModel(model, state, object.seconds);
			applyShading(model.root, state, light);
			const holder = standModel(posed, { ...object, state }, canvas, camera);
			scene.add(holder);
			fitLamps(posed);
			const meshes: Standing["meshes"] = [];
			posed.traverse((part) => {
				if (isDrawn(part)) meshes.push(part);
				else if (part instanceof THREE.Light) lamps.push({ light: part, clip: order, model });
			});
			if (nth === 0 && lamps.at(-1)?.model !== model) apart.push(posed);
			const casts = shadows && object.casts && object.blend === "normal";
			const nthFading = casts && object.opacity < 1 ? fading++ : -1;
			for (const mesh of meshes) {
				mesh.receiveShadow = shadows && object.receives;
				mesh.castShadow = casts && mesh instanceof THREE.Mesh && castsShadow(mesh.material);
				if (mesh.castShadow) casting.push(mesh);
				else if (mesh.receiveShadow) taking.push(mesh);
				if (mesh.castShadow && nthFading >= 0) {
					const own: THREE.Material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
					mesh.customDepthMaterial = mesh.customDistanceMaterial = fadedCaster(own, nthFading, object.opacity);
				}
			}
			const placed: Standing = { root: posed, state, depth, order, meshes };
			undo.push(() => {
				holder.remove(posed);
				for (const mesh of meshes) {
					mesh.layers.set(0);
					mesh.renderOrder = 0;
					mesh.customDepthMaterial = mesh.customDistanceMaterial = undefined;
				}
			});
			// Faded, softened, blended or with effects, or with other textures than the model's clip before:
			// drawn on its own, and its picture put in as deep as it is.
			const otherTextures = (sampling.get(object.model) ?? state.pixelTextures) !== state.pixelTextures;
			if (object.finish || object.opacity < 1 || object.blend !== "normal" || state.softEdge > 0 || otherTextures) {
				for (const mesh of meshes) mesh.layers.disableAll();
				pictured.push({ object, standing: placed });
				continue;
			}
			sampling.set(object.model, state.pixelTextures);
			standing.push(placed);
			const last = meshes.filter(isSeeThrough);
			for (const mesh of meshes) mesh.layers.set(SOLID);
			for (const mesh of last) mesh.layers.set(SEE_THROUGH);
			if (last.length) seeThrough.push({ depth, order, objects: last });
		}

		const floor: ReturnType<typeof spaceGround> = ground && ground.opacity > 0 ? spaceGround(ground, unit) : {};
		for (const [layer, mesh] of [[SOLID, floor.solid], [SEE_THROUGH, floor.soft]] as const) {
			if (!mesh) continue;
			mesh.layers.set(layer);
			scene.add(mesh);
		}
		scene.updateMatrixWorld(true);
		const lit = lightByPlace([...standing, ...pictured.map(({ standing: model }) => model)].map(({ meshes }) => ({
			meshes, parts: () => meshes.flatMap(meshExtents),
		})));
		// The lamps of the building are in its own light.
		if (lit) undo.push(lit);
		if (lit) for (const { light } of lamps) if (light.userData.perBlock) { light.visible = false; undo.push(() => { light.visible = true; }); }
		undo.push(lightWithFiles(lamps));
		/** What is wet: the ground, and the parts of models a clip made so. Each mirrors the scene at its own height. */
		const wet: { height: number; uniforms: WetUniforms[]; meshes: THREE.Object3D[] }[] = [];
		if (floor.wet && ground) wet.push({ height: -ground.at.y * unit, uniforms: floor.wet, meshes: [floor.solid, floor.soft].filter((mesh) => mesh !== undefined) });
		for (const { root, state, meshes } of standing) {
			for (const [name, { wet: amount = 0, puddles = 0 }] of state.parts) {
				if (amount <= 0) continue;
				const surface = { height: -Infinity, uniforms: [] as WetUniforms[], meshes: [] as THREE.Object3D[] };
				root.getObjectByName(name)?.traverse((mesh) => {
					if (!(mesh instanceof THREE.Mesh) || !meshes.includes(mesh)) return;
					const own: THREE.Material | THREE.Material[] = mesh.material;
					const twin = (material: THREE.Material) => {
						if (!canBeWet(material)) return material;
						const copy = wetCopy(material);
						// A puddle on a model is about a fifth of a canvas height across.
						setWet(copy.uniforms, { amount, puddles, puddleSize: canvas.height * 0.2 * unit });
						surface.uniforms.push(copy.uniforms);
						return copy.material;
					};
					mesh.material = Array.isArray(own) ? own.map(twin) : twin(own);
					// Before what else changed the materials is undone.
					undo.unshift(() => { mesh.material = own; });
					surface.meshes.push(mesh);
					for (const { center } of meshExtents(mesh)) surface.height = Math.max(surface.height, center.y);
				});
				if (surface.uniforms.length) wet.push(surface);
			}
		}
		const extents = (meshes: THREE.Object3D[]): Extent[][] => meshes.map(meshExtents).filter((parts) => parts.length > 0);
		const groundY = ground && (floor.solid ?? floor.soft) ? -ground.at.y * unit : null;
		const shadowed = addSpaceLights({ scene, lights, casters: extents(casting), takers: extents(taking), groundY, unit });
		if (compile) {
			for (const { root, state } of standing) applyTextureSampling(root, state.pixelTextures);
			camera.layers.set(SOLID);
			compile(scene, camera, apart);
			return;
		}
		if (shadowed) {
			for (const mesh of casting) mesh.layers.enable(CASTER);
			drawShadows(gl, scene, CASTER);
			for (const mesh of casting) mesh.layers.disable(CASTER);
		}

		for (const { object, standing: model } of pictured) {
			for (const mesh of model.meshes) mesh.layers.set(ALONE);
			applyTextureSampling(model.root, model.state.pixelTextures);
			render(ALONE);
			outline(model);
			const drawn = new OffscreenCanvas(width, height);
			const ctx = drawn.getContext("2d");
			if (!ctx) throw new Error("Could not create model canvas");
			ctx.drawImage(gl.domElement, 0, 0);
			const soft = softenEdges(drawn, (model.state.softEdge / 2) * pixelScale);
			const picture = object.finish?.draw(soft) ?? { id: object.id, version: `alone:${++alone}`, canvas: soft };
			const card = spaceCard({ picture, opacity: object.opacity, blend: object.blend, order: model.order, screen: true });
			gl.setRenderTarget(cardDepth(card, width, height));
			render(ALONE);
			gl.setRenderTarget(null);
			for (const mesh of model.meshes) mesh.layers.disableAll();
			const middle = new THREE.Vector3(object.place.x * unit, -object.place.y * unit, object.place.z * unit).project(camera);
			card.uniforms.restDepth.value = Math.min(1, Math.max(0, middle.z * 0.5 + 0.5));
			addCard(card, model.depth, model.order);
			flat.push(card.holder);
		}

		// Far to near; things as far as each other (cards in one plane) in the order of their tracks.
		const step = unit / 2;
		seeThrough.sort((a, b) => Math.round(b.depth / step) - Math.round(a.depth / step) || a.order - b.order);
		for (const [rank, { objects: parts }] of seeThrough.entries()) for (const part of parts) part.renderOrder = rank + 1;

		for (const { root, state } of standing) applyTextureSampling(root, state.pixelTextures);
		if (wet.length) {
			// The scene as each wet floor mirrors it: everything but the floor itself, seen from under it.
			const mirrors = mirrorsFor(wet.map((surface) => surface.height), MOST_MIRRORS, unit);
			const pictures = mirrors.heights.map((level, nth) => {
				const into = new THREE.Matrix4();
				const eye = mirrorCamera(camera, level, into);
				if (!eye) return null;
				const target = mirrorTarget(width, height, nth);
				const hidden = [...wet.filter((_, index) => mirrors.of[index] === nth).flatMap((surface) => surface.meshes), ...flat].filter((mesh) => mesh.visible);
				for (const mesh of hidden) mesh.visible = false;
				behind?.position.copy(eye.position);
				// The mirror picture holds light, as the floor that shows it is lit by it.
				cardsAsLight(true);
				gl.setRenderTarget(target);
				render(SOLID, eye);
				gl.autoClear = false;
				if (seeThrough.length) render(SEE_THROUGH, eye);
				gl.setRenderTarget(null);
				gl.autoClear = true;
				cardsAsLight(false);
				behind?.position.copy(camera.position);
				for (const mesh of hidden) mesh.visible = true;
				return { target, into };
			});
			for (const [index, { uniforms }] of wet.entries()) {
				const picture = pictures[mirrors.of[index]];
				for (const told of uniforms) {
					told.wetMirror.value = picture?.target.texture ?? noMirror();
					if (picture) told.wetMatrix.value.copy(picture.into);
					if (picture) told.wetSize.value.set(picture.target.width, picture.target.height);
					told.wetWorld.value.copy(camera.matrixWorld);
				}
			}
		}
		render(SOLID);
		gl.autoClear = false;
		for (const model of standing) outline(model);
		if (seeThrough.length || floor.soft) render(SEE_THROUGH);
		if (look.look) drawCameraLook({ gl, look: look.look, camera, focus: look.distance, width, height, drawDepth: () => render(SOLID) });
	} finally {
		gl.setRenderTarget(null);
		Object.assign(gl, { toneMapping, toneMappingExposure });
		scene.environment = null;
		scene.environmentRotation.set(0, 0, 0);
		if (behind) scene.remove(behind);
		cardsAsLight(false);
		gl.autoClear = true;
		gl.shadowMap.autoUpdate = true;
		for (const restore of undo) restore();
		scene.clear();
	}
}
