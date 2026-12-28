// Draws a 3D model at a moment into a canvas, with three.js. `models.js` loads this file when a project has a model.

import * as THREE from "three";
import { Outline } from "./outline.js";
import { parse } from "./parse.js";
import { animationTime, shownOf } from "./settings.js";
import { applyShading, releaseShading } from "./shading.js";
import { softened } from "./soft-edge.js";
import { Stage, restShape, standingBox } from "./stage.js";
import { sampleTextures } from "./textures.js";

const vector = new THREE.Vector3();

/** One graphics context, and the models that were read for it. */
export class Painter {
	#gl;
	#stage = new Stage();
	#outline = new Outline();
	#models = new Set();
	#onLost;

	/** `onLost()` is called when the graphics card was lost; nothing of this painter can be used after that. */
	constructor({ onLost } = {}) {
		this.#onLost = onLost;
		const gl = new THREE.WebGLRenderer({ canvas: new OffscreenCanvas(1, 1), alpha: true, antialias: true });
		gl.setPixelRatio(1);
		gl.setClearColor(0x000000, 0);
		// Costs nothing until a light casts a shadow.
		gl.shadowMap.enabled = true;
		gl.shadowMap.type = THREE.PCFShadowMap;
		gl.domElement.addEventListener("webglcontextlost", this.#isGone);
		this.#gl = gl;
	}

	#isGone = () => this.#onLost?.();

	/** A model from the bytes of its file. */
	async read(bytes) {
		const { root, animations, isNode } = await parse(bytes);
		const model = prepare(root, animations, isNode);
		this.#models.add(model);
		return model;
	}

	/**
	 * Draws `model` as `settings` (see settings.js) say it is when its clip has run to `clock`, into `canvas`, which
	 * gets this many pixels. `sharp`: pixels for one of the frame. False when the graphics card is gone.
	 */
	draw(model, settings, clock, { width, height, sharp, canvas }) {
		const gl = this.#gl;
		if (gl.getContext().isContextLost()) return false;
		gl.setSize(width, height, false);
		this.#render(model, settings, clock, width, height, sharp);
		if (canvas.width !== width || canvas.height !== height) [canvas.width, canvas.height] = [width, height];
		const ink = canvas.getContext("2d");
		ink.clearRect(0, 0, width, height);
		const { mode, color, bottom } = settings.background;
		if (mode === "color" || mode === "gradient") {
			ink.fillStyle = color;
			if (mode === "gradient") {
				ink.fillStyle = ink.createLinearGradient(0, 0, 0, height);
				ink.fillStyle.addColorStop(0, color);
				ink.fillStyle.addColorStop(1, bottom);
			}
			ink.fillRect(0, 0, width, height);
		}
		// With something behind it a picture has no edge.
		if (mode === "none") softened(ink, gl.domElement, (settings.softEdge / 2) * sharp);
		else ink.drawImage(gl.domElement, 0, 0);
		return !gl.getContext().isContextLost();
	}

	#render(model, settings, clock, width, height, sharp) {
		const gl = this.#gl;
		const { scene } = model;
		const posed = pose(model, settings, clock);
		applyShading(model.root, settings);
		sampleTextures(model.root, settings.pixelTextures);
		scene.add(posed);
		fitLamps(posed);
		const camera = cameraOf(settings.camera, width / height);
		const ground = this.#stage.light(scene, posed, settings, standingBox(model.rest, model.node.object));
		try {
			const hasSky = settings.background.mode === "sky";
			if (hasSky) this.#stage.drawSky(gl, camera, settings);
			gl.autoClear = !hasSky;
			gl.render(scene, camera);
			if (settings.shading === "toon" && settings.toon.outline > 0) {
				// The line goes around the model, not its ground, and the shadows are there already.
				if (ground) ground.visible = false;
				gl.shadowMap.autoUpdate = false;
				this.#outline.draw(gl, scene, camera, posed, { width: settings.toon.outline * sharp, color: settings.toon.outlineColor, size: [width, height] });
			}
		} finally {
			gl.autoClear = true;
			gl.shadowMap.autoUpdate = true;
			if (ground) ground.visible = true;
			scene.clear();
		}
	}

	/** Lets go of a model. */
	release(model) {
		if (this.#models.delete(model)) dispose(model);
	}

	close() {
		for (const model of this.#models) dispose(model);
		this.#models.clear();
		this.#stage.close();
		this.#outline.close();
		this.#gl.domElement.removeEventListener("webglcontextlost", this.#isGone);
		this.#gl.dispose();
		this.#gl.forceContextLoss();
	}
}

/**
 * A model made ready: a holder that brings it to the middle and to 2 units, one that leaves it as it is, its animations
 * and its parts. `isNode` tells the nodes of the file from what the reader adds: a node with several surfaces gets a
 * child for each.
 */
function prepare(root, clips, isNode) {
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
	const rest = restShape(root, object);
	const parts = new Map();
	root.traverse((each) => {
		// three.js keeps where a rigged mesh was when it was first drawn, and would leave it out once its bones moved it.
		if (each.isSkinnedMesh) each.frustumCulled = false;
		if (each !== root && each.name && !parts.has(each.name) && isNode(each))
			parts.set(each.name, { object: each, position: each.position.clone(), quaternion: each.quaternion.clone(), scale: each.scale.clone(), visible: each.visible });
	});
	const mixer = clips.length ? new THREE.AnimationMixer(root) : null;
	const animations = clips.map((clip, i) => ({ name: clip.name || `animation_${i}`, length: clip.duration, action: mixer.clipAction(clip) }));
	return { root, centred, fitted, asFile: new THREE.Group(), node, rest, parts, moved: new Set(), mixer, animations, playing: new Set(), scene: new THREE.Scene() };
}

/**
 * Puts a model as it is at a moment and answers what stands in the scene: first as stored, then the animations of its
 * file, then what the settings change on top. Nothing is left of the moment before.
 */
function pose(model, settings, clock) {
	const { parts, moved, node } = model;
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
	animate(model, settings, clock);
	for (const [name, change] of settings.parts) {
		const object = parts.get(name)?.object;
		if (!object) continue;
		object.position.add(vector.set(...change.position));
		object.quaternion.multiply(turnOf(change.rotation));
		object.scale.multiplyScalar(change.scale);
		if (change.isHidden) object.visible = false;
		moved.add(name);
	}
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

/** A camera `distance` from what it looks at, turned around it and raised above it, then rolled. */
function cameraOf({ orbit, elevation, roll, distance, fov, target }, aspect) {
	const camera = new THREE.PerspectiveCamera(fov, aspect, 0.01, 1000);
	camera.position.setFromSphericalCoords(distance, Math.PI / 2 - elevation, orbit).add(vector.set(...target));
	camera.lookAt(...target);
	camera.rotateZ(roll);
	camera.updateMatrixWorld();
	return camera;
}

/**
 * Lamps in a file that say `perBlock` light as many blocks around them at any size. Else a building that is seen small
 * would burn out in lamps made for its real size.
 */
function fitLamps(posed) {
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

function dispose({ root }) {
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
