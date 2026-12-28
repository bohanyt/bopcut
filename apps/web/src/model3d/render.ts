import * as THREE from "three";
import { clone as cloneWithBones } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { ParamValues } from "@/params";
import { model3dState, type Model3dState } from "./state";
import { holdParts } from "./hold-solver";
import { checkModelData } from "./check-file";
import { parseModel, releaseDecoders } from "./formats";
import { modelFormat } from "@/media/media-utils";
import { wholeMediaFile, type MediaFile } from "@/media/media-file";
import {
	ModelGraphicsError, isModelContextLost, modelGraphicsGeneration, onModelGraphicsRetry, setModelContextLost,
} from "./graphics";
import { fitLamps } from "./file-lights";
import { applyShading, ownMaterials, releaseShading } from "./flat-light";
import { releaseCards } from "./space-cards";
import { releaseSpaceLights } from "./space-lights";
import { releaseSurroundings } from "./surroundings";
import { releaseMirror } from "./mirror";
import { drawAverage, releaseAverage } from "./average";
import { releaseCameraLook } from "./camera-look";
import { drawOutlines } from "./outline";
import { softenEdges } from "./soft-edge";
import { applyTextureSampling } from "./pixel-textures";
import { animationClock, animationTimeAt } from "./animation-time";
import { releaseLetterShapes } from "@/text3d/shapes";
import { isTextModel, releaseTextModels, setLetters, textModel } from "./text-model";
import type { Transform } from "@/rendering";
import { addStageLight, ambientLight, drawSky, fillBackground, releaseStage, restShape, standingBox, type RestShape } from "./stage";

/**
 * A loaded model, ready for either placement. The file's scene (`root`) moves between the two: under
 * `fit` (centred on its bounding box and scaled to 2 units) or under `asFile` (as stored).
 */
export type PreparedModel = {
	root: THREE.Object3D;
	fit: THREE.Group;
	fitInner: THREE.Group;
	asFile: THREE.Group;
	/** As stored, the params turn and scale this node around its own origin: the scene's single top node, else the scene. */
	fileNode: { node: THREE.Object3D; quaternion: THREE.Quaternion; scale: THREE.Vector3 };
	/** What the model shows as stored, in that node's space: the ground goes under its lowest point. */
	rest: RestShape;
	/** Plays the file's own animations; null when it has none. */
	mixer: THREE.AnimationMixer | null;
	/** Those animations, in the file's order, each set to its own time on every pose (see animation-time). */
	animations: ModelAnimation[];
	/** The animations the last pose played; the others hold the nodes as stored. */
	playing: Set<ModelAnimation>;
	/** Seconds until the longest of them ends (0 without any). */
	animationEnd: number;
	/** Every named node and its pose as stored, for parts moved on their own (see parts). */
	parts: Map<string, { node: THREE.Object3D; position: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3; visible: boolean }>;
	/** Nodes the last pose moved as parts, put back as stored before the next one. */
	moved: Set<string>;
	/** Copies for the other clips that show this model in one 3D scene (see `modelCopy`). */
	copies: PreparedModel[];
};
type ModelAnimation = { name: string; duration: number; action: THREE.AnimationAction };
type CachedModel = {
	file: MediaFile; promise: Promise<PreparedModel>; model?: PreparedModel;
	/** A clip showed it: kept for its next frame. Else it is let go when nothing has it open any more (see openModel). */
	kept: boolean;
	open: number;
};
const models = new Map<string, CachedModel>();
let renderer: THREE.WebGLRenderer | undefined;

/**
 * The last pictures drawn, by everything that shapes them (`frameKey`), oldest first. A model that does
 * not change from frame to frame (no keyframes, its animation held or over) is drawn once, and the
 * same canvas handed back lets the compositor keep its texture instead of uploading a new one.
 */
const frames = new Map<string, { model: PreparedModel; canvas: OffscreenCanvas }>();
/** Pictures kept: a few clips at once, each a 1024-pixel square (4 MB) or a canvas-sized one. */
const FRAME_LIMIT = 6;

export function frameKey({ id, model, state, width, height, time, pixelScale }: {
	id: string; model: PreparedModel; state: Model3dState; width: number; height: number; time: number; pixelScale: number;
}): string {
	return JSON.stringify([id, width, height, pixelScale, animationMoment(model, state, time), state], (_key, value: unknown) => (value instanceof Map ? [...value] : value));
}

/**
 * Where the animation a clip shows is at `time`. Held still, or played once and past its end, it is the
 * same moment whatever the time.
 */
export function animationMoment(model: PreparedModel, state: Model3dState, time: number): number {
	if (!model.mixer) return 0;
	const clock = animationClock(state, time);
	const end = Math.max(0, ...shownAnimations(model, state.animationName).map((animation) => animation.duration));
	return state.loop === "once" ? Math.min(Math.max(0, clock), end) : clock;
}

/** The animations a clip plays: the one named, or all of them (also when none has that name). */
export function shownAnimations(model: PreparedModel, name: string): ModelAnimation[] {
	const named = name ? model.animations.filter((animation) => animation.name === name) : [];
	return named.length ? named.slice(0, 1) : model.animations;
}

/**
 * Sets every shown animation to where it is at `seconds` into the clip's source. Each is put at its own
 * time and drawn without stepping the mixer, so a pose depends on the time alone, never on the poses
 * drawn before it (stepping past a held end would leave the animation stuck there).
 */
function setAnimations(model: PreparedModel, state: Model3dState, seconds: number): void {
	if (!model.mixer) return;
	const shown = new Set(shownAnimations(model, state.animationName));
	// A stopped animation gives the nodes it moved back as stored. Also those that go on start anew: the mixer
	// writes a value only when it differs from the one it wrote last, and the nodes were put back since.
	for (const animation of model.playing) animation.action.stop();
	model.playing.clear();
	const clock = animationClock(state, seconds);
	for (const animation of shown) {
		animation.action.play();
		model.playing.add(animation);
		animation.action.time = animationTimeAt(clock, animation.duration, state.loop);
	}
	model.mixer.update(0);
}

// The graphics state lives in graphics.ts, which the editor loads without three.js.
export { ModelGraphicsError, fileRenderSize, modelGraphics, retryModelGraphics } from "./graphics";
const setContextLost = setModelContextLost;

function disposeModel({ root: model, copies }: PreparedModel): void {
	// A copy has its own nodes, bones and flat- or toon-light materials; the rest it shares with the model.
	for (const { root } of copies) {
		for (const material of releaseShading(root)) material.dispose();
		root.traverse((object) => { if (object instanceof THREE.SkinnedMesh) object.skeleton.dispose(); });
	}
	const geometries = new Set<THREE.BufferGeometry>();
	// The model's own materials go back on its meshes first; the flat-light copies are disposed with them.
	const materials = new Set<THREE.Material>(releaseShading(model));
	const skeletons = new Set<THREE.Skeleton>();
	const textures = new Set<THREE.Texture>();
	const images = new Set<ImageBitmap>();
	model.traverse((object) => {
		if (object instanceof THREE.SkinnedMesh) skeletons.add(object.skeleton);
		if (!(object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points)) return;
		geometries.add(object.geometry);
		for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
			materials.add(material);
		}
	});
	for (const geometry of geometries) geometry.dispose();
	for (const skeleton of skeletons) skeleton.dispose();
	for (const material of materials) {
		for (const value of Object.values(material)) {
			if (value instanceof THREE.Texture) textures.add(value);
		}
		material.dispose();
	}
	for (const texture of textures) {
		if (typeof ImageBitmap !== "undefined" && texture.image instanceof ImageBitmap) images.add(texture.image);
		texture.dispose();
	}
	for (const image of images) image.close();
}

/**
 * Lets go of every model parsed so far (its geometry, materials and textures) and the pictures drawn of
 * them, on Retry or a restored context. A model is parsed again from its file when it is next drawn.
 */
function retireModels(): void {
	frames.clear();
	for (const entry of models.values()) retireModel(entry);
	models.clear();
}

/** Disposes one cached model (once parsed, for one still loading) and drops its pictures. */
function retireModel(entry: CachedModel): void {
	if (entry.model) {
		for (const [key, frame] of frames) if (frame.model === entry.model) frames.delete(key);
		disposeModel(entry.model);
	} else void entry.promise.then(disposeModel, () => {});
}

/**
 * For a project that closes: its models, and the renderer that drew them. The renderer goes too, as its
 * state still points at the last geometry it drew, and its graphics context is given back at once; the
 * next model drawn starts a new one.
 */
export function releaseModels(): void {
	retireModels();
	releaseTextModels();
	releaseLetterShapes();
	releaseStage();
	releaseSpaceLights();
	releaseCards();
	releaseAverage();
	releaseCameraLook();
	releaseSurroundings();
	releaseMirror();
	releaseDecoders();
	const released = renderer;
	renderer = undefined;
	released?.dispose();
	released?.forceContextLoss();
}

onModelGraphicsRetry(() => {
	retireModels();
	releaseTextModels();
	releaseStage();
	releaseSpaceLights();
	releaseCards();
	releaseAverage();
	releaseCameraLook();
	releaseSurroundings();
	releaseMirror();
	renderer?.dispose();
	renderer = undefined;
});

export function checkModelContext(renderer?: THREE.WebGLRenderer) {
	if (renderer?.getContext().isContextLost()) setContextLost(true);
	if (isModelContextLost()) {
		throw new ModelGraphicsError("The 3D model graphics context was lost. Try again after it is restored.");
	}
}

/** Both placements of a model's scene; throws when it has nothing to draw. */
/**
 * `isNode` tells the file's own nodes from the objects the loader adds: a node whose mesh has several
 * primitives becomes a group with a child mesh per primitive (Body_1, Body_2), and those are not parts.
 */
export function prepareModel(root: THREE.Object3D, animations: THREE.AnimationClip[] = [], isNode: (object: THREE.Object3D) => boolean = () => true): PreparedModel {
	const box = new THREE.Box3().setFromObject(root);
	const size = box.getSize(new THREE.Vector3());
	const center = box.getCenter(new THREE.Vector3());
	const extent = Math.max(size.x, size.y, size.z);
	if (!Number.isFinite(extent) || extent <= 0) throw new Error("Model has no visible geometry");
	const fitInner = new THREE.Group();
	fitInner.position.copy(center).negate();
	const normalized = new THREE.Group();
	normalized.add(fitInner);
	normalized.scale.setScalar(2 / extent);
	const fit = new THREE.Group();
	fit.add(normalized);
	fitInner.add(root);
	const node = root.children.length === 1 ? root.children[0] : root;
	const rest = restShape(root, node);
	const mixer = animations.length ? new THREE.AnimationMixer(root) : null;
	const actions: ModelAnimation[] = animations.map((clip, index) => ({ name: clip.name || `animation_${index}`, duration: clip.duration, action: mixer!.clipAction(clip) }));
	const parts: PreparedModel["parts"] = new Map();
	root.traverse((object) => {
		// three.js keeps what a rigged mesh took up the first time it was drawn: moved away from there by its bones, it would be left out.
		if (object instanceof THREE.SkinnedMesh) object.frustumCulled = false;
		if (object !== root && object.name && !parts.has(object.name) && isNode(object)) {
			parts.set(object.name, { node: object, position: object.position.clone(), quaternion: object.quaternion.clone(), scale: object.scale.clone(), visible: object.visible });
		}
	});
	const animationEnd = Math.max(0, ...animations.map((clip) => clip.duration));
	return { root, fit, fitInner, asFile: new THREE.Group(), fileNode: { node, quaternion: node.quaternion.clone(), scale: node.scale.clone() }, rest, mixer, animations: actions, playing: new Set(), animationEnd, parts, moved: new Set(), copies: [] };
}

/** A lamp with a direction. */
export const shinesAt = (object: THREE.Object3D): object is THREE.DirectionalLight | THREE.SpotLight =>
	object instanceof THREE.DirectionalLight || object instanceof THREE.SpotLight;

/**
 * The model for the `nth` clip that shows it in one 3D scene: itself for the first, else a copy with nodes
 * and bones of its own, so each clip has its pose. Copies share the model's shapes, textures and own
 * materials, and are kept with it.
 */
export function modelCopy(model: PreparedModel, nth: number): PreparedModel {
	while (model.copies.length < nth) {
		// Copied as stored in the file, not as the last clip posed it.
		for (const animation of model.playing) animation.action.stop();
		model.playing.clear();
		putPartsBack(model);
		const { node, quaternion, scale } = model.fileNode;
		node.quaternion.copy(quaternion);
		node.scale.copy(scale);
		ownMaterials(model.root);
		const root = cloneWithBones(model.root);
		const originals: THREE.Object3D[] = [];
		model.root.traverse((object) => { originals.push(object); });
		const parts = new Set([...model.parts.values()].map((part) => part.node));
		const isPart = new Set<THREE.Object3D>();
		const copies: THREE.Object3D[] = [];
		root.traverse((object) => { copies.push(object); });
		for (const [index, object] of copies.entries()) {
			const original = originals[index];
			if (parts.has(original)) isPart.add(object);
			// An animation names a node without a name by its id.
			if (!object.name) object.uuid = original.uuid;
			// three.js gives a copied lamp a target of its own, out of the model: it would not turn with it.
			if (shinesAt(object) && shinesAt(original)) object.target = copies[originals.indexOf(original.target)] ?? object.target;
		}
		model.copies.push(prepareModel(root, model.animations.map((animation) => animation.action.getClip()), (object) => isPart.has(object)));
	}
	return nth === 0 ? model : model.copies[nth - 1];
}

/** The names of a model's own animations, in the file's order, each once. */
export async function modelAnimationNames(id: string, file: MediaFile): Promise<string[]> {
	return [...new Set((await loadModel(id, file)).animations.map((animation) => animation.name))];
}

/** The names of a model's parts (its named nodes), in the file's order. */
export async function modelPartNames(id: string, file: MediaFile): Promise<string[]> {
	return [...(await loadModel(id, file)).parts.keys()];
}

/** The parts that show something, themselves or below them: a bone of a rigged model has no shape to hide. */
export async function modelDrawnParts(id: string, file: MediaFile): Promise<Set<string>> {
	const drawn = new Set<string>();
	for (const [name, { node }] of (await loadModel(id, file)).parts) {
		node.traverse((object) => {
			if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points || object instanceof THREE.Sprite || object instanceof THREE.Light) drawn.add(name);
		});
	}
	return drawn;
}

/** A model already loaded for this file (for picking parts in the preview), or undefined. */
export function cachedModel(id: string, file: MediaFile): PreparedModel | undefined {
	const entry = models.get(id);
	return entry?.file === file ? entry.model : undefined;
}

/**
 * The camera a model is drawn with, for a picture of this shape (width / height): `distance` from the
 * point it looks at, turned around it and raised above it, then rolled (a positive roll turns the picture
 * clockwise). The lights stay where they are in the scene, so every angle of it is lit alike.
 */
export function modelCamera({ camera, distance, fov }: Model3dState, aspect: number): THREE.PerspectiveCamera {
	return orbitCamera({ ...camera, distance, fov }, aspect);
}

/** That camera, from its own numbers: angles in radians, except `fov` (degrees, top to bottom). */
export function orbitCamera({ orbit, elevation, roll, target, distance, fov }: Model3dState["camera"] & { distance: number; fov: number }, aspect: number): THREE.PerspectiveCamera {
	const camera = new THREE.PerspectiveCamera(fov, aspect, 0.01, 1000);
	const across = Math.cos(elevation) * distance;
	camera.position.set(target[0] + Math.sin(orbit) * across, target[1] + Math.sin(elevation) * distance, target[2] + Math.cos(orbit) * across);
	camera.lookAt(...target);
	if (roll) camera.rotateZ(roll);
	camera.updateMatrixWorld();
	return camera;
}

/** Parts the last pose moved, back as stored. */
function putPartsBack(model: PreparedModel): void {
	for (const name of model.moved) {
		const part = model.parts.get(name);
		if (!part) continue;
		part.node.position.copy(part.position);
		part.node.quaternion.copy(part.quaternion);
		part.node.scale.copy(part.scale);
		part.node.visible = part.visible;
	}
	model.moved.clear();
}

/**
 * Puts the model in the placement and pose of `state` at `time` (seconds into the clip's source: its trim
 * start plus its local time, see animation-time), and answers the
 * object to add to the scene. The stored pose first, then the file's own animation at that time, then the
 * params on top: an animated object can still be turned and scaled.
 */
export function poseModel(model: PreparedModel, state: Model3dState, time = 0): THREE.Object3D {
	const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(...state.rotation));
	if (state.letters) setLetters(model, state.letters);
	// Parts the last pose moved go back as stored; the file's animation then sets the nodes it animates.
	putPartsBack(model);
	const { node, quaternion, scale } = model.fileNode;
	node.quaternion.copy(quaternion);
	node.scale.copy(scale);
	setAnimations(model, state, time);
	// Parts move on top of the animation: an offset in the parent's space, a turn about the node's own axes, a scale.
	for (const [name, offset] of state.parts) {
		const part = model.parts.get(name);
		if (!part) continue;
		part.node.position.add(new THREE.Vector3(...offset.position));
		part.node.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(...offset.rotation)));
		part.node.scale.multiplyScalar(offset.scale);
		if (offset.hidden) part.node.visible = false;
		model.moved.add(name);
	}
	if (state.holds) holdParts(model, state.holds);
	if (state.placement === "file") {
		model.asFile.add(model.root);
		node.quaternion.multiply(turn);
		node.scale.multiplyScalar(state.scale);
		return model.asFile;
	}
	model.fitInner.add(model.root);
	model.fit.quaternion.copy(turn);
	model.fit.scale.setScalar(state.scale);
	return model.fit;
}

async function loadModel(id: string, file: MediaFile, keep = true): Promise<PreparedModel> {
	const cached = models.get(id);
	if (cached?.file === file) {
		cached.kept ||= keep;
		return cached.promise;
	}
	// Another file under the same id (removed and brought back by Undo, or relinked): the old model goes.
	if (cached) retireModel(cached);
	const promise = (async () => {
		// A model is parsed whole.
		const data = await (await wholeMediaFile(file)).arrayBuffer();
		// External resources cannot be read from a single file, and declared geometry is bounded first.
		const extensions = checkModelData(data, file.name);
		// A file without a model's extension (from elsewhere) is read as a GLB, as before other formats.
		// KTX2 textures need the renderer: not started again for a model let go while it loaded (a project that closed).
		const current = () => {
			if (models.get(id) !== entry) throw new ModelGraphicsError("The 3D model changed during rendering. Try again.");
			return modelRenderer();
		};
		const { scene, animations, isNode } = await parseModel(data, modelFormat(file.name) ?? "glb", { extensions, renderer: current });
		return prepareModel(scene, animations, isNode);
	})();
	const entry: CachedModel = { file, promise, kept: keep, open: 0 };
	models.set(id, entry);
	void promise.then(
		(model) => { entry.model = model; },
		() => { if (models.get(id) === entry) models.delete(id); },
	);
	return promise;
}

/** How high the ground of a 3D clip on its own is, in the model's units: level with the model's lowest point, raised by the ground setting. */
export function groundHeight(model: PreparedModel, params: ParamValues): number {
	const state = model3dState(params);
	poseModel(model, state);
	return standingBox(model.rest, model.fileNode.node).min.y + state.shadow.ground;
}

/** A model read from its file, for a 3D scene to draw (model3d/space). */
export async function preparedModel(id: string, file: MediaFile): Promise<PreparedModel> {
	checkModelContext(renderer);
	return loadModel(id, file);
}

/** Whether a model read earlier still is the one of its file: its project is open and its graphics are there. */
export function isModelLoaded(model: PreparedModel): boolean {
	// Text has no file that could go, and its letters are set each time it is drawn.
	if (isTextModel(model)) return true;
	for (const entry of models.values()) if (entry.model === model) return true;
	return false;
}

/** The one renderer that draws every model, started with the first model drawn (or read with KTX2 textures). */
export function modelRenderer(): THREE.WebGLRenderer {
	if (renderer) return renderer;
	let started: THREE.WebGLRenderer;
	try {
		started = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
	} catch (error) {
		setContextLost(true);
		throw new ModelGraphicsError("The 3D model graphics context could not start. Retry 3D graphics.", { cause: error });
	}
	started.setPixelRatio(1);
	started.setClearColor(0x000000, 0);
	// Only a light that casts a shadow (shadows on) makes materials draw one.
	started.shadowMap.enabled = true;
	started.shadowMap.type = THREE.PCFShadowMap;
	// Three.js registers its own loss and restoration handlers during construction.
	// Its restoration handler rebuilds GL resources before this listener runs.
	started.domElement.addEventListener("webglcontextlost", () => {
		if (renderer === started) setContextLost(true);
	});
	started.domElement.addEventListener("webglcontextrestored", () => {
		if (renderer !== started) return;
		retireModels();
		releaseTextModels();
		setContextLost(false);
	});
	renderer = started;
	return started;
}

export async function renderModel3d({ id, file, params, width, height, time = 0, moments, pixelScale = 1, signal }: {
	id: string; file: MediaFile; params: ParamValues; width: number; height: number;
	/** Seconds into the clip's source (its trim start plus its local time), for the file's own animation. */
	time?: number;
	/** With motion blur: what the clip is at while the frame is open, to average, in place of `params` and `time` (its background stays theirs). */
	moments?: readonly { params: ParamValues; time: number }[];
	/** Rendered pixels per canvas pixel, for widths given in canvas pixels (the soft edge). */
	pixelScale?: number;
	signal?: AbortSignal;
}): Promise<OffscreenCanvas> {
	signal?.throwIfAborted();
	checkModelContext(renderer);
	const startedIn = modelGraphicsGeneration();
	const model = await loadModel(id, file);
	signal?.throwIfAborted();
	if (modelGraphicsGeneration() !== startedIn) throw new ModelGraphicsError("3D graphics changed during rendering. Try again.");
	// Another file took this id, or the project closed, while it loaded: the model is let go, not drawn.
	if (models.get(id)?.model !== model) throw new ModelGraphicsError("The 3D model changed during rendering. Try again.");
	const now = { state: model3dState(params), time };
	const poses = moments?.map(({ params, time }) => ({ state: model3dState(params), time }));
	const key = [now, ...(poses ?? [])].map((pose) => frameKey({ id, model, ...pose, width, height, pixelScale })).join("");
	const drawn = frames.get(key);
	if (drawn?.model === model) {
		frames.delete(key);
		frames.set(key, drawn);
		return drawn.canvas;
	}
	const picture = drawAlone(model, now, { width, height, pixelScale, poses });
	// A model released while this render loaded it is not kept: its picture would outlive it.
	if (models.get(id)?.model === model) {
		frames.delete(key);
		frames.set(key, { model, canvas: picture });
		while (frames.size > FRAME_LIMIT) frames.delete(frames.keys().next().value as string);
	}
	return picture;
}

/** A model open outside any clip: drawn on request, and let go on `close` unless a clip shows it. */
export type OpenModel = {
	/** Its own animations, each name once, in the file's order. */
	animations: { name: string; seconds: number }[];
	/** Draws it over the whole of a canvas, in place of what is there. */
	draw: (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, moment: { params: ParamValues; time?: number }) => void;
	close: () => void;
};

/** Reads a model for something other than a clip, as its picture in Media. It stays in memory only while it is open. */
export async function openModel({ id, file, signal }: { id: string; file: MediaFile; signal?: AbortSignal }): Promise<OpenModel> {
	signal?.throwIfAborted();
	checkModelContext(renderer);
	const loading = loadModel(id, file, false);
	const entry = models.get(id);
	if (entry) entry.open++;
	let isOpen = true;
	const close = () => {
		if (!isOpen) return;
		isOpen = false;
		if (!entry || --entry.open > 0 || entry.kept || models.get(id) !== entry) return;
		models.delete(id);
		retireModel(entry);
	};
	try {
		const model = await loading;
		signal?.throwIfAborted();
		return {
			animations: model.animations.filter(({ name }, index, all) => all.findIndex((other) => other.name === name) === index)
				.map(({ name, duration }) => ({ name, seconds: duration })),
			draw: (ctx, { params, time = 0 }) => {
				checkModelContext(renderer);
				if (!isOpen || models.get(id)?.model !== model) throw new ModelGraphicsError("The 3D model changed during rendering. Try again.");
				const now = { state: model3dState(params), time };
				const { width, height } = ctx.canvas;
				const drawn = drawInRenderer(model, now, { width, height, pixelScale: 1 });
				ctx.clearRect(0, 0, width, height);
				fillBackground(ctx, now.state, width, height);
				ctx.drawImage(drawn, 0, 0);
			},
			close,
		};
	} catch (error) {
		close();
		throw error;
	}
}

/**
 * The picture of text in 3D on its own, the size of the canvas: its letters stand where the flat text is drawn,
 * and the picture of them is moved, turned and scaled as that is, so it keeps its place and is never cut off.
 */
export function renderText3d({ id, state, transform, moments, canvas, width, height }: {
	id: string; state: Model3dState; transform: Transform;
	/** With motion blur: the text while the frame is open, to average. */
	moments?: readonly { state: Model3dState; transform: Transform }[];
	/** The canvas in its own pixels, and the picture to draw in rendered pixels. */
	canvas: { width: number; height: number }; width: number; height: number;
}): OffscreenCanvas {
	checkModelContext(renderer);
	const [across, down] = [canvas.width / 2, canvas.height / 2];
	// A mirrored picture is drawn the right way round and mirrored after: a mirrored view would show the letters inside out.
	const isMirrored = ({ scaleX, scaleY }: Transform) => scaleX * scaleY < 0;
	const mirrored = isMirrored(transform);
	const side = mirrored ? -1 : 1;
	// On the picture, from -1 to 1 each way and y up: the text is scaled, then turned, then moved, as the flat one is.
	const poseOf = ({ state, transform: { position, scaleX, scaleY, rotate } }: { state: Model3dState; transform: Transform }): Pose => {
		const [cos, sin] = [Math.cos((rotate * Math.PI) / 180), Math.sin((rotate * Math.PI) / 180)];
		return {
			state, time: 0,
			moved: new THREE.Matrix4().set(
				side * scaleX * cos, (side * scaleY * sin * down) / across, 0, (side * position.x) / across,
				(-scaleX * sin * across) / down, scaleY * cos, 0, -position.y / down,
				0, 0, 1, 0,
				0, 0, 0, 1,
			),
		};
	};
	const picture = drawAlone(textModel(id), poseOf({ state, transform }), {
		width, height, pixelScale: width / Math.max(1, canvas.width),
		poses: moments?.filter((moment) => isMirrored(moment.transform) === mirrored).map(poseOf),
	});
	if (!mirrored) return picture;
	const turned = new OffscreenCanvas(width, height);
	const ctx = turned.getContext("2d");
	if (!ctx) throw new Error("Could not create model canvas");
	ctx.translate(width, 0);
	ctx.scale(-1, 1);
	ctx.drawImage(picture, 0, 0);
	return turned;
}

/** A model at a moment. */
type Pose = {
	state: Model3dState; time: number;
	/** Moves the picture of the model (not its background): put after the camera's own projection. */
	moved?: THREE.Matrix4;
};

/**
 * Draws one model on its own: in its light, with its ground, background, outline and soft edge. `poses`: the
 * average of those is drawn in place of `now`, over the background of `now`.
 */
function drawAlone(model: PreparedModel, now: Pose, size: { width: number; height: number; pixelScale: number; poses?: readonly Pose[] }): OffscreenCanvas {
	const { width, height, pixelScale } = size;
	const drawn = drawInRenderer(model, now, size);
	const canvas = new OffscreenCanvas(width, height);
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Could not create model canvas");
	fillBackground(ctx, now.state, width, height);
	ctx.drawImage(drawn, 0, 0);
	checkModelContext(renderer);
	// Behind a background the picture has no edge to soften.
	return now.state.background.mode === "none" ? softenEdges(canvas, (now.state.softEdge / 2) * pixelScale) : canvas;
}

/** The same without its background, in the renderer's own canvas: it holds only until the next model is drawn. */
function drawInRenderer(model: PreparedModel, now: Pose, { width, height, pixelScale, poses }: { width: number; height: number; pixelScale: number; poses?: readonly Pose[] }): HTMLCanvasElement {
	const gl = modelRenderer();
	checkModelContext(gl);
	gl.setSize(width, height, false);
	const drawn = poses?.length ? poses : [now];
	drawAverage({ gl, width, height, count: drawn.length, draw: (index) => drawPose(gl, model, drawn[index], { width, height, pixelScale }) });
	checkModelContext(gl);
	return gl.domElement;
}

/** The picture a clip on its own shows first, to get ready before it does (see ready.ts). */
export type ModelPicture = { model: PreparedModel; state: Model3dState; time: number; width: number; height: number; pixelScale: number };

/** Has the graphics card put the shaders of a model on its own together, without drawing it; done once they are there. */
export async function compileModel(gl: THREE.WebGLRenderer, { model, ...now }: ModelPicture): Promise<void> {
	let waiting: Promise<unknown> | undefined;
	drawPose(gl, model, now, now, (scene, camera) => { waiting = gl.compileAsync(scene, camera); });
	await waiting;
}

/** Draws a model on its own for nobody to see: what its first picture waits for is there after it. */
export function drawModelOnce({ model, ...now }: ModelPicture): void {
	drawInRenderer(model, now, now);
}

/**
 * The scene each model is drawn in on its own, empty in between. three.js takes the lights of another scene for
 * other lights, and works out every material again for them: with a new scene, that was in each frame.
 */
const scenes = new WeakMap<PreparedModel, THREE.Scene>();

/** Draws a model into the renderer's own canvas, `width` by `height`; with `compile` only gives it that to do. */
function drawPose(gl: THREE.WebGLRenderer, model: PreparedModel, { state, time, moved }: Pose, { width, height, pixelScale }: { width: number; height: number; pixelScale: number }, compile?: (scene: THREE.Scene, camera: THREE.Camera) => void): void {
	const scene = scenes.get(model) ?? new THREE.Scene();
	scenes.set(model, scene);
	const posed = poseModel(model, state, time);
	applyShading(model.root, state);
	applyTextureSampling(model.root, state.pixelTextures);
	scene.add(posed);
	fitLamps(posed);
	const camera = modelCamera(state, width / height);
	scene.add(ambientLight(state));
	const ground = addStageLight({ scene, root: posed, state, box: standingBox(model.rest, model.fileNode.node) });
	const background = state.background.mode;
	try {
		if (compile) return compile(scene, camera);
		if (background === "sky") drawSky(gl, camera, state);
		if (moved) {
			camera.projectionMatrix.premultiply(moved);
			camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
		}
		// Over the sky, without clearing it.
		gl.autoClear = background !== "sky";
		gl.render(scene, camera);
		gl.autoClear = true;
		if (state.shading === "toon") {
			// The outline goes round the model alone: the ground is not drawn again, nor its shadow worked out.
			const shadowUpdate = gl.shadowMap.autoUpdate;
			if (ground) ground.visible = false;
			gl.shadowMap.autoUpdate = false;
			try {
				drawOutlines({ renderer: gl, scene, camera, root: posed, width: state.toon.outline * pixelScale, color: state.toon.outlineColor, size: [width, height] });
			} finally {
				gl.shadowMap.autoUpdate = shadowUpdate;
				if (ground) ground.visible = true;
			}
		}
	} finally {
		gl.autoClear = true;
		scene.clear();
	}
}
