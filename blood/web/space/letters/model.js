// Text in 3D as a model: no file behind it, but letters that are set from the clip's text each time it is posed. Each
// word and each letter is a part of its own (`word_1`, `letter_1`, counted in reading order), so a letter's keyframes
// stay with its place when the words change.

import * as THREE from "three";
import { releaseShading } from "../shading.js";
import { outlinesOf } from "./shapes.js";
import { letterGeometry } from "./solid.js";

/** Letters no longer shown are kept up to this many shapes: typed and random ones come back. */
const SHAPES_KEPT = 150;

/** The letters of one text, as a model that `model.js` poses. `room()` answers what metal mirrors. */
export function newText(room) {
	const [root, object, centred] = [new THREE.Group(), new THREE.Group(), new THREE.Group()];
	root.add(object);
	const own = { words: [], letters: [], shapes: new Map(), front: new THREE.MeshStandardMaterial(), side: new THREE.MeshStandardMaterial(), faces: new WeakMap() };
	const model = {
		root,
		centred,
		fitted: new THREE.Group().add(centred),
		asFile: new THREE.Group(),
		node: { object, quaternion: new THREE.Quaternion(), scale: new THREE.Vector3(1, 1, 1) },
		rest: { box: new THREE.Box3(), points: new Float32Array() },
		clips: [],
		copies: [],
		parts: new Map(),
		moved: new Set(),
		mixer: null,
		animations: [],
		playing: new Set(),
		scene: new THREE.Scene(),
		set: (settings) => setLetters(model, own, settings.letters, room),
		letGo: () => {
			for (const material of releaseShading(root)) material.dispose();
			for (const shape of own.shapes.values()) freeShape(shape);
			own.shapes.clear();
			own.front.dispose();
			own.side.dispose();
		},
	};
	return model;
}

function freeShape({ geometry, picture }) {
	geometry?.dispose();
	picture?.map?.dispose();
	picture?.dispose();
}

/** The shape of a letter by its name: `z` is each point's depth from the middle in a letter one font size thick, `cut` how far its edge is cut in. */
function shapeOf({ shapes }, name, { edge, round }) {
	const key = `${edge}|${round}|${name}`;
	const known = shapes.get(key);
	if (known) {
		shapes.delete(key);
		shapes.set(key, known);
		return known;
	}
	const letter = outlinesOf(name);
	let shape = { geometry: null, em: 1, z: new Float32Array(), cut: 0, depth: 0 };
	if (letter) {
		const { outlines, em, picture } = letter;
		// Built one font size thick and set to the clip's thickness after, so that can have keyframes.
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
	shapes.set(key, shape);
	return shape;
}

/** Sets how thick a letter is, in the pixels its outline has: what is between front and back grows, its edges stay. */
function setDepth(shape, depth) {
	const { geometry, em, z, cut } = shape;
	if (!geometry || shape.depth === depth) return;
	shape.depth = depth;
	const position = geometry.getAttribute("position");
	const half = depth / 2;
	// Thinner than its two edges, they get flatter.
	const flat = cut > half ? half / cut : 1;
	for (let i = 0; i < z.length; i++) position.setZ(i, Math.sign(z[i]) * (half - (em / 2 - Math.abs(z[i])) * flat));
	position.needsUpdate = true;
	geometry.computeBoundingBox();
	geometry.computeBoundingSphere();
}

/** Puts the letters where `state` (`lettersOf` in place.js) has them, in their shape and look. What parts were moved by before is undone. */
function setLetters(model, own, state, room) {
	const { front, side } = own;
	model.root.scale.setScalar(state.unit);
	front.color.set(state.front);
	side.color.set(state.side);
	for (const material of [front, side]) {
		material.roughness = 1 - 0.85 * state.shine;
		material.metalness = state.metal;
		const mirrored = state.metal > 0 ? room() : null;
		// With something to mirror the material is a different program.
		if ((material.envMap === null) !== (mirrored === null)) material.needsUpdate = true;
		material.envMap = mirrored;
		material.envMapIntensity = state.metal;
	}

	model.parts.clear();
	model.moved.clear();
	const place = (name, group, into, x, y, size) => {
		if (group.parent !== into) into.add(group);
		group.name = name;
		group.position.set(x, y, 0);
		group.quaternion.identity();
		group.scale.setScalar(size);
		group.visible = size > 0;
		model.parts.set(name, { object: group, position: group.position.clone(), quaternion: group.quaternion.clone(), scale: group.scale.clone(), visible: group.visible });
	};
	const words = state.words.map((word, i) => {
		const group = (own.words[i] ??= new THREE.Group());
		place(`word_${i + 1}`, group, model.node.object, word.x, -(word.y + word.drop), word.grow);
		return group;
	});
	for (const spare of own.words.slice(words.length)) spare.removeFromParent();

	const box = new THREE.Box3();
	const points = [];
	for (const [i, letter] of state.letters.entries()) {
		const { at, mesh } = (own.letters[i] ??= newLetter(own));
		const shape = shapeOf(own, letter.shape, state);
		const word = state.words[letter.word];
		place(`letter_${i + 1}`, at, words[letter.word], letter.middle - word.x, word.y - letter.y - letter.drop, letter.grow);
		if (!shape.geometry) {
			mesh.removeFromParent();
			continue;
		}
		if (mesh.parent !== at) at.add(mesh);
		mesh.geometry = shape.geometry;
		const scale = state.size / shape.em;
		setDepth(shape, state.depth / scale);
		mesh.position.set(letter.x - letter.middle, 0, 0);
		mesh.scale.set(scale * letter.narrow, scale, scale);
		if (shape.picture) shape.picture.roughness = front.roughness;
		setFace(model, own, mesh, shape.picture ?? front);
		// What it stands on is level with its lowest letter, whether that is there yet or not.
		if (!shape.geometry.boundingBox) shape.geometry.computeBoundingBox();
		const { min, max } = shape.geometry.boundingBox;
		for (const x of [min.x, max.x])
			for (const y of [min.y, max.y])
				for (const z of [min.z, max.z]) {
					const point = new THREE.Vector3(letter.x + x * scale * letter.narrow, y * scale - letter.y, z * scale);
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

function newLetter({ front, side }) {
	const at = new THREE.Group();
	const mesh = new THREE.Mesh(new THREE.BufferGeometry(), [front, side]);
	return { at, mesh };
}

/** The front of a letter is the text's own or, of an emoji, its picture. The copies that flat and toon light made of others are let go. */
function setFace(model, { faces, side }, mesh, face) {
	if (faces.get(mesh) === face) return;
	if (faces.has(mesh)) for (const material of releaseShading(model.root)) material.dispose();
	faces.set(mesh, face);
	mesh.material = [face, side];
}
