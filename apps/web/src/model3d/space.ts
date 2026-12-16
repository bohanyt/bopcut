// Draws a 3D scene (space3d/): its models and flat cards in one space, hidden by each other where they are
// behind, as its camera sees them. One render draws what is solid, with depth; then come the outlines of
// toon models, and last everything see-through, from far to near.
import * as THREE from "three";
import { type SceneCamera, viewDepth } from "@/space3d/camera";
import { fittedModelScale, unitsPerPixel } from "@/space3d/units";
import { animationMoment, checkModelContext, isModelLoaded, modelCopy, modelRenderer, orbitCamera, poseModel, type PreparedModel } from "./render";
import { model3dState, type Model3dState } from "./state";
import { applyShading } from "./flat-light";
import { drawOutlines } from "./outline";
import { softenEdges } from "./soft-edge";
import { applyTextureSampling } from "./pixel-textures";
import { ambientLight } from "./stage";
import { ModelGraphicsError } from "./graphics";
import { beginCards, cardDepth, endCards, spaceCard, type SpaceBlend, type SpaceCard3d, type SpacePicture } from "./space-cards";

export type { SpaceBlend, SpacePicture } from "./space-cards";

/** Where an object is: canvas pixels from the middle of the canvas (y down, z toward the viewer), and degrees. */
export type SpacePlace = { x: number; y: number; z: number; rotate: number; rotateX: number; rotateY: number; faceCamera: boolean };
type Placed = { place: SpacePlace; opacity: number; blend: SpaceBlend };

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
export function spaceKey({ objects, camera, canvas, width, height }: SpaceScene): string {
	return JSON.stringify([width, height, canvas.width, canvas.height, camera, objects.map((object) => {
		const { place, opacity, blend } = object;
		return object.kind === "card"
			? [place, opacity, blend, object.picture.id, object.picture.version, object.rect]
			: [place, opacity, blend, idOf(object.model), object.state, object.scale, animationMoment(object.model, object.state, object.seconds), object.finish?.key];
	})], (_key, value: unknown) => (value instanceof Map ? [...value] : value));
}

/** The light of a scene without lights of its own: the one a 3D clip starts with. */
const START_LIGHT = model3dState({});

/** A clip's 3D settings with the scene's light in place of its own, and nothing drawn behind it. */
function inScene(state: Model3dState): Model3dState {
	const { light, lightColor, intensity, ambient, shadow, background } = START_LIGHT;
	return { ...state, light, lightColor, intensity, ambient, shadow, background };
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

const isDrawn = (object: THREE.Object3D): object is THREE.Mesh | THREE.Line | THREE.Points =>
	object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points;

/** Drawn only among the see-through things: every material of it is. */
const isSeeThrough = ({ material }: { material: THREE.Material | THREE.Material[] }): boolean =>
	(Array.isArray(material) ? material : [material]).every((m) => m.transparent);

type Standing = { root: THREE.Object3D; state: Model3dState; depth: number; order: number; meshes: (THREE.Mesh | THREE.Line | THREE.Points)[] };

/** Draws the scene into `into`, which must be `width` by `height`. */
export function drawSpace3d({ objects, camera: look, canvas, width, height }: SpaceScene, into: OffscreenCanvas): void {
	const context = into.getContext("2d");
	if (!context) throw new Error("Could not create a 3D scene canvas");
	const gl = modelRenderer();
	checkModelContext(gl);
	const unit = unitsPerPixel(canvas.height);
	const pixelScale = width / Math.max(1, canvas.width);
	const { target } = look;
	const camera = orbitCamera({ ...look, target: [target.x * unit, -target.y * unit, target.z * unit] }, canvas.width / Math.max(1, canvas.height));
	camera.near = Math.min(1, Math.max(0.01, look.distance * NEAR_PART));
	camera.far = FAR;
	camera.updateProjectionMatrix();

	const scene = new THREE.Scene();
	const sun = new THREE.DirectionalLight(START_LIGHT.lightColor, START_LIGHT.intensity);
	sun.position.set(...START_LIGHT.light);
	for (const light of [ambientLight(START_LIGHT), sun]) {
		light.layers.enableAll();
		scene.add(light);
	}

	const standing: Standing[] = [];
	const undo: (() => void)[] = [];
	/** What is drawn last, far to near. */
	const seeThrough: { depth: number; order: number; objects: THREE.Object3D[] }[] = [];
	const shown = new Map<PreparedModel, number>();
	const anisotropy = Math.min(8, gl.capabilities.getMaxAnisotropy());
	const render = (layer: number) => {
		camera.layers.set(layer);
		gl.render(scene, camera);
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
		scene.add(card.holder);
		seeThrough.push({ depth, order, objects: [card.soft] });
	};

	beginCards();
	gl.setSize(width, height, false);
	gl.autoClear = true;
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
		/** How the models drawn together sample their textures: clips of one model share them. */
		const sampling = new Map<PreparedModel, boolean>();
		for (const [order, object] of objects.entries()) {
			if (object.opacity <= 0) continue;
			const depth = viewDepth(look, object.place, unit);
			if (object.kind === "card") {
				const card = spaceCard({ picture: object.picture, opacity: object.opacity, blend: object.blend, order, anisotropy });
				setPlace(card.holder, object.place, unit, camera);
				const { x, y, width: across, height: down } = object.rect;
				for (const mesh of [card.solid, card.soft]) {
					mesh.position.set(x * unit, -y * unit, 0);
					mesh.scale.set(across * unit, down * unit, 1);
				}
				addCard(card, depth, order);
				continue;
			}
			const nth = shown.get(object.model) ?? 0;
			shown.set(object.model, nth + 1);
			const model = modelCopy(object.model, nth);
			const state = inScene(object.state);
			const posed = poseModel(model, state, object.seconds);
			applyShading(model.root, state);
			const holder = new THREE.Group();
			setPlace(holder, { ...object.place, rotateX: 0, rotateY: 0, faceCamera: false }, unit, camera);
			const size = state.placement === "fit" ? fittedModelScale(canvas) : 1;
			const { x, y } = object.scale;
			holder.scale.set(x * size, y * size, Math.sqrt(Math.abs(x * y)) * size);
			holder.add(posed);
			scene.add(holder);
			const meshes: Standing["meshes"] = [];
			posed.traverse((part) => { if (isDrawn(part)) meshes.push(part); });
			const placed: Standing = { root: posed, state, depth, order, meshes };
			undo.push(() => {
				holder.remove(posed);
				for (const mesh of meshes) {
					mesh.layers.set(0);
					mesh.renderOrder = 0;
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
		}

		// Far to near; things as far as each other (cards in one plane) in the order of their tracks.
		const step = unit / 2;
		seeThrough.sort((a, b) => Math.round(b.depth / step) - Math.round(a.depth / step) || a.order - b.order);
		for (const [rank, { objects: parts }] of seeThrough.entries()) for (const part of parts) part.renderOrder = rank;

		for (const { root, state } of standing) applyTextureSampling(root, state.pixelTextures);
		render(SOLID);
		gl.autoClear = false;
		for (const model of standing) outline(model);
		if (seeThrough.length) render(SEE_THROUGH);
		checkModelContext(gl);
		context.clearRect(0, 0, width, height);
		context.drawImage(gl.domElement, 0, 0);
		checkModelContext(gl);
	} finally {
		gl.setRenderTarget(null);
		gl.autoClear = true;
		for (const restore of undo) restore();
		// The cards are kept for the next render; this scene is not.
		scene.clear();
		sun.dispose();
		endCards();
	}
}
