// Text in 3D as a model: no file behind it, but letters that are set from the clip's text each time it is
// posed. Each word and each letter is a part of its own (`word_1`, `letter_1`, counted in reading order), so
// a letter's keyframes stay with its place when the words change.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { letterOutlines } from "@/text3d/shapes";
import { releaseShading } from "./flat-light";
import { letterGeometry } from "./letters";
import { modelRenderer, type PreparedModel } from "./render";
import type { Letters3d } from "./state";

/** Letters no longer shown are kept up to this many shapes: typed and random ones come back. */
const SHAPES_KEPT = 150;
/** Text clips whose letters are kept. */
const MODELS_KEPT = 48;

type Letter = { at: THREE.Group; mesh: THREE.Mesh };
type Shape = { geometry: THREE.BufferGeometry | null; em: number; /** Each point's depth from the middle in a letter one font size thick, and how far its edge is cut in. */ z: Float32Array; cut: number; depth: number; picture?: THREE.MeshStandardMaterial };
type Made = {
	/** What the settings turn, in canvas pixels (y up). */
	node: THREE.Group;
	words: THREE.Group[];
	letters: Letter[];
	shapes: Map<string, Shape>;
	front: THREE.MeshStandardMaterial;
	side: THREE.MeshStandardMaterial;
};
const made = new WeakMap<PreparedModel, Made>();
const models = new Map<string, PreparedModel>();

/** The model of a text clip, by the clip's id. Its letters are set as it is posed. */
export function textModel(id: string): PreparedModel {
	const known = models.get(id);
	if (known) {
		models.delete(id);
		models.set(id, known);
		return known;
	}
	const root = new THREE.Group();
	const node = new THREE.Group();
	root.add(node);
	const model: PreparedModel = {
		root, fit: new THREE.Group(), fitInner: new THREE.Group(), asFile: new THREE.Group(),
		fileNode: { node, quaternion: new THREE.Quaternion(), scale: new THREE.Vector3(1, 1, 1) },
		rest: { box: new THREE.Box3(), points: new Float32Array() },
		mixer: null, animations: [], playing: new Set(), animationEnd: 0, parts: new Map(), moved: new Set(), copies: [],
	};
	made.set(model, {
		node, words: [], letters: [], shapes: new Map(),
		front: new THREE.MeshStandardMaterial(), side: new THREE.MeshStandardMaterial(),
	});
	models.set(id, model);
	for (const [old, one] of models) {
		if (models.size <= MODELS_KEPT) break;
		models.delete(old);
		release(one);
	}
	return model;
}

export const isTextModel = (model: PreparedModel): boolean => made.has(model);

/** Frees what the graphics card holds of a text's letters; drawn again, they are sent to it again. */
function release(model: PreparedModel): void {
	const own = made.get(model);
	if (!own) return;
	for (const material of releaseShading(model.root)) material.dispose();
	for (const shape of own.shapes.values()) freeShape(shape);
	own.shapes.clear();
	own.front.dispose();
	own.side.dispose();
}
function freeShape({ geometry, picture }: Shape): void {
	geometry?.dispose();
	picture?.map?.dispose();
	picture?.dispose();
}

/** Lets go of every text's letters, for a closed project or new graphics. */
export function releaseTextModels(): void {
	for (const model of models.values()) release(model);
	models.clear();
	surroundings?.dispose();
	surroundings = undefined;
}

/** What metal mirrors: a plain room with a few lamps. */
let surroundings: THREE.WebGLRenderTarget | undefined;
function room(): THREE.Texture {
	if (surroundings) return surroundings.texture;
	const generator = new THREE.PMREMGenerator(modelRenderer());
	const scene = new RoomEnvironment();
	surroundings = generator.fromScene(scene, 0.04);
	scene.dispose();
	generator.dispose();
	return surroundings.texture;
}

function shapeOf(own: Made, name: string, { edge, round }: Letters3d): Shape {
	const key = `${edge}|${round}|${name}`;
	const known = own.shapes.get(key);
	if (known) {
		own.shapes.delete(key);
		own.shapes.set(key, known);
		return known;
	}
	const letter = letterOutlines(name);
	let shape: Shape = { geometry: null, em: 1, z: new Float32Array(), cut: 0, depth: 0 };
	if (letter) {
		const { outlines, em, picture } = letter;
		// Built one font size thick and set to the clip's thickness after, so that can be animated.
		const geometry = letterGeometry(outlines, { depth: em, edge: edge * em, round });
		const position = geometry.getAttribute("position");
		const z = Float32Array.from({ length: position.count }, (_, i) => position.getZ(i));
		const cut = z.reduce((most, depth) => Math.max(most, em / 2 - Math.abs(depth)), 0);
		shape = { geometry, em, z, cut, depth: em };
		if (picture) {
			const { canvas, x, y } = picture;
			const uv = new Float32Array(position.count * 2);
			for (let i = 0; i < position.count; i++) {
				uv[i * 2] = (position.getX(i) - x) / canvas.width;
				uv[i * 2 + 1] = 1 - (-position.getY(i) - y) / canvas.height;
			}
			geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
			const map = new THREE.CanvasTexture(canvas);
			map.colorSpace = THREE.SRGBColorSpace;
			map.anisotropy = 4;
			shape.picture = new THREE.MeshStandardMaterial({ map });
		}
	}
	own.shapes.set(key, shape);
	return shape;
}

/** Sets how thick a letter is, in the pixels its outline has: what is between front and back grows, its edges stay. */
function setDepth(shape: Shape, depth: number): void {
	const { geometry, em, z, cut } = shape;
	if (!geometry || shape.depth === depth) return;
	shape.depth = depth;
	const position = geometry.getAttribute("position") as THREE.BufferAttribute;
	const half = depth / 2;
	// Thinner than its two edges, they get flatter.
	const flat = cut > half ? half / cut : 1;
	for (let i = 0; i < z.length; i++) position.setZ(i, Math.sign(z[i]) * (half - (em / 2 - Math.abs(z[i])) * flat));
	position.needsUpdate = true;
	geometry.computeBoundingBox();
	geometry.computeBoundingSphere();
}

/** Puts a text's letters where `state` has them, in their shape and look. What parts were moved by before is undone. */
export function setLetters(model: PreparedModel, state: Letters3d): void {
	const own = made.get(model);
	if (!own) return;
	const { node, front, side } = own;
	model.root.scale.setScalar(state.unit);
	front.color.set(state.front);
	side.color.set(state.side);
	for (const material of [front, side]) {
		material.roughness = 1 - 0.85 * state.shine;
		material.metalness = state.metal;
		const mirrored = state.metal > 0 ? room() : null;
		// The first time, the material is a different program.
		if ((material.envMap === null) !== (mirrored === null)) material.needsUpdate = true;
		material.envMap = mirrored;
		material.envMapIntensity = state.metal;
	}

	model.parts.clear();
	model.moved.clear();
	const place = (name: string, group: THREE.Group, into: THREE.Object3D, x: number, y: number, size: number) => {
		if (group.parent !== into) into.add(group);
		group.name = name;
		group.position.set(x, y, 0);
		group.quaternion.identity();
		group.scale.setScalar(size);
		group.visible = size > 0;
		model.parts.set(name, { node: group, position: group.position.clone(), quaternion: group.quaternion.clone(), scale: group.scale.clone(), visible: group.visible });
	};
	const words = state.words.map((word, i) => {
		const group = (own.words[i] ??= new THREE.Group());
		place(`word_${i + 1}`, group, node, word.x, -(word.y + word.drop), word.grow);
		return group;
	});
	for (const spare of own.words.slice(words.length)) spare.removeFromParent();

	const box = new THREE.Box3();
	const points: number[] = [];
	for (const [i, letter] of state.letters.entries()) {
		const { at, mesh } = (own.letters[i] ??= newLetter(own));
		const shape = shapeOf(own, letter.shape, state);
		const word = state.words[letter.word];
		place(`letter_${i + 1}`, at, words[letter.word], letter.middle - word.x, word.y - letter.y - letter.drop, letter.grow);
		mesh.visible = !!shape.geometry;
		if (!shape.geometry) continue;
		mesh.geometry = shape.geometry;
		const scale = state.size / shape.em;
		setDepth(shape, state.depth / scale);
		mesh.position.set(letter.x - letter.middle, 0, 0);
		mesh.scale.set(scale * (letter.narrow ?? 1), scale, scale);
		const face = shape.picture ?? front;
		if (shape.picture) shape.picture.roughness = front.roughness;
		setMaterials(model, mesh, face, side);
		// What it stands on is level with its lowest letter, whether that is there yet or not.
		const own3d = shape.geometry.boundingBox ?? (shape.geometry.computeBoundingBox(), shape.geometry.boundingBox!);
		for (const x of [own3d.min.x, own3d.max.x]) for (const y of [own3d.min.y, own3d.max.y]) for (const z of [own3d.min.z, own3d.max.z]) {
			const point = new THREE.Vector3(letter.x + x * scale * (letter.narrow ?? 1), y * scale - letter.y, z * scale);
			box.expandByPoint(point);
			points.push(point.x, point.y, point.z);
		}
	}
	for (const { at } of own.letters.slice(state.letters.length)) at.removeFromParent();
	model.rest = { box, points: Float32Array.from(points) };

	for (const [key, shape] of own.shapes) {
		if (own.shapes.size <= Math.max(SHAPES_KEPT, state.letters.length)) break;
		own.shapes.delete(key);
		freeShape(shape);
	}
}

function newLetter({ front, side }: Made): Letter {
	const at = new THREE.Group();
	const mesh = new THREE.Mesh<THREE.BufferGeometry, THREE.Material[]>(new THREE.BufferGeometry(), [front, side]);
	at.add(mesh);
	return { at, mesh };
}

const faces = new WeakMap<THREE.Mesh, THREE.Material>();
/** A letter's own materials; the copies flat and toon light made of others are let go. */
function setMaterials(model: PreparedModel, mesh: THREE.Mesh, face: THREE.Material, side: THREE.Material): void {
	if (faces.get(mesh) === face) return;
	if (faces.has(mesh)) for (const material of releaseShading(model.root)) material.dispose();
	faces.set(mesh, face);
	mesh.material = [face, side];
}
