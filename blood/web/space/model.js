// A model that was read from a file: made ready, posed at a moment, copied for another clip, let go of.

import * as THREE from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { holdParts } from "./hold.js";
import { animationTime, shownOf } from "./settings.js";
import { ownMaterials, releaseShading } from "./shading.js";
import { restShape } from "./stage.js";

const vector = new THREE.Vector3();

/**
 * A model made ready: a holder that brings it to the middle and to 2 units, one that leaves it as it is, its animations
 * and its parts. `isNode` tells the nodes of the file from what the reader adds: a node with several surfaces gets a
 * child for each.
 */
export function prepare(root, clips, isNode, rest = null) {
	const box = new THREE.Box3().setFromObject(root);
	const size = box.getSize(new THREE.Vector3());
	const extent = Math.max(size.x, size.y, size.z);
	if (!(extent > 0 && extent < Infinity)) throw Error("there is nothing in it to see");
	const centred = new THREE.Group();
	centred.position.copy(box.getCenter(new THREE.Vector3())).negate();
	const sized = new THREE.Group().add(centred);
	sized.scale.setScalar(2 / extent);
	const fitted = new THREE.Group().add(sized);
	centred.add(root);
	// The settings turn the one node at the top, so that a file with a turn of its own turns around its own axes.
	const object = root.children.length === 1 ? root.children[0] : root;
	const node = { object, quaternion: object.quaternion.clone(), scale: object.scale.clone() };
	const parts = new Map();
	root.traverse((each) => {
		// three.js keeps where a rigged mesh was when it was first drawn, and would leave it out once its bones moved it.
		if (each.isSkinnedMesh) each.frustumCulled = false;
		if (each !== root && each.name && !parts.has(each.name) && isNode(each))
			parts.set(each.name, { object: each, position: each.position.clone(), quaternion: each.quaternion.clone(), scale: each.scale.clone(), visible: each.visible });
	});
	const mixer = clips.length ? new THREE.AnimationMixer(root) : null;
	const animations = clips.map((clip, i) => ({ name: clip.name || `animation_${i}`, length: clip.duration, action: mixer.clipAction(clip) }));
	return { root, centred, fitted, asFile: new THREE.Group(), node, rest: rest ?? restShape(root, object), clips, copies: [], parts, moved: new Set(), mixer, animations, playing: new Set(), scene: new THREE.Scene() };
}

/** Puts the parts that were moved last, and the one node at the top, back as stored. */
function putBack({ parts, moved, node }) {
	for (const name of moved) {
		const { object, position, quaternion, scale, visible } = parts.get(name);
		object.position.copy(position);
		object.quaternion.copy(quaternion);
		object.scale.copy(scale);
		object.visible = visible;
	}
	moved.clear();
	node.object.quaternion.copy(node.quaternion);
	node.object.scale.copy(node.scale);
}

/**
 * Puts a model as it is at a moment and answers what stands in the scene: first as stored, then the animations of its
 * file, then what the settings change on top. Nothing is left of the moment before.
 */
export function pose(model, settings, clock) {
	const { parts, moved, node } = model;
	// A text has no file: its letters are set anew.
	model.set?.(settings);
	putBack(model);
	animate(model, settings, clock);
	for (const [name, change] of settings.parts) {
		const object = parts.get(name)?.object;
		if (!object) continue;
		object.position.add(vector.set(...change.position));
		object.quaternion.multiply(turnOf(change.rotation));
		object.scale.multiplyScalar(change.scale);
		if (change.isHidden) {
			object.visible = false;
			// The skin on a bone is drawn all the same: it shrinks into the joint. Not to zero, which can't be turned back.
			if (object.isBone) object.scale.setScalar(1e-5);
		}
		moved.add(name);
	}
	if (settings.holds?.length) holdArms(model, settings.holds);
	const turn = turnOf(settings.rotation);
	if (settings.placement === "file") {
		model.asFile.add(model.root);
		node.object.quaternion.multiply(turn);
		node.object.scale.multiplyScalar(settings.scale);
		return model.asFile;
	}
	model.centred.add(model.root);
	model.fitted.quaternion.copy(turn);
	model.fitted.scale.setScalar(settings.scale);
	return model.fitted;
}

/** The arms are put back with the parts that were moved. */
function holdArms(model, holds) {
	const { parts, moved } = model;
	const stood = new Map([...parts].map(([name, { object }]) => [name, object.quaternion.clone()]));
	holdParts(model, holds);
	for (const [name, was] of stood) if (!was.equals(parts.get(name).object.quaternion)) moved.add(name);
}

const turnOf = (angles) => new THREE.Quaternion().setFromEuler(new THREE.Euler(...angles));

/**
 * Sets each animation that shows to its second. They are never stepped from the moment before: that would make a
 * picture depend on the ones drawn earlier, and leaves an animation stuck once it was over.
 */
function animate({ mixer, animations, playing }, settings, clock) {
	if (!mixer) return;
	// One that is stopped puts what it moved back. Those that go on are stopped too: the mixer writes only what
	// differs from what it wrote last, and the parts were put back since.
	for (const { action } of playing) action.stop();
	playing.clear();
	for (const animation of shownOf(animations, settings.animationName)) {
		animation.action.play();
		animation.action.time = animationTime(clock, animation.length, settings.loop);
		playing.add(animation);
	}
	mixer.update(0);
}

/**
 * Lamps in a file that say `perBlock` light as many blocks around them at any size. Else a building that is seen small
 * would burn out in lamps made for its real size.
 */
export function fitLamps(posed) {
	posed.traverse((lamp) => {
		if (!lamp.isPointLight || !lamp.userData.perBlock) return;
		const own = (lamp.userData.own ??= { intensity: lamp.intensity, distance: lamp.distance });
		lamp.updateWorldMatrix(true, false);
		lamp.getWorldScale(vector);
		const scale = Math.cbrt(Math.abs(vector.x * vector.y * vector.z));
		lamp.intensity = own.intensity * scale * scale;
		lamp.distance = own.distance * scale;
	});
}

/**
 * The model for the `nth` clip that shows it in one space: itself for the first, else a copy with nodes and bones of its
 * own. Copies share its shapes, textures and materials, and go with it.
 */
export function copyOf(model, nth) {
	while (model.copies.length < nth) {
		// Copied as stored, not as it was posed last.
		for (const { action } of model.playing) action.stop();
		model.playing.clear();
		putBack(model);
		ownMaterials(model.root);
		const root = clone(model.root);
		const [originals, copies] = [model.root, root].map((from) => {
			const all = [];
			from.traverse((object) => all.push(object));
			return all;
		});
		const own = new Set([...model.parts.values()].map(({ object }) => object));
		const isPart = new Set();
		for (const [i, object] of copies.entries()) {
			const original = originals[i];
			if (own.has(original)) isPart.add(object);
			// An animation finds a node without a name by its id.
			if (!object.name) object.uuid = original.uuid;
			// three.js gives a copied lamp a target of its own, out of the model: it would not turn with it.
			if (original.target?.isObject3D) object.target = copies[originals.indexOf(original.target)] ?? object.target;
		}
		model.copies.push(prepare(root, model.clips, (object) => isPart.has(object), model.rest));
	}
	return nth === 0 ? model : model.copies[nth - 1];
}

export function dispose({ root, copies, letGo }) {
	if (letGo) return letGo();
	for (const { root: copy } of copies) {
		for (const material of releaseShading(copy)) material.dispose();
		copy.traverse((object) => object.isSkinnedMesh && object.skeleton.dispose());
	}
	const [materials, textures, others] = [new Set(releaseShading(root)), new Set(), new Set()];
	root.traverse((object) => {
		if (object.isSkinnedMesh) others.add(object.skeleton);
		if (!object.isMesh && !object.isLine && !object.isPoints) return;
		others.add(object.geometry);
		for (const material of [object.material].flat()) materials.add(material);
	});
	for (const material of materials) {
		for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
		material.dispose();
	}
	for (const texture of textures) {
		texture.image?.close?.();
		texture.dispose();
	}
	for (const other of others) other.dispose();
}
