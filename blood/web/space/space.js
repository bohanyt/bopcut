// Draws a space: its models and flat cards, hidden by each other where they are behind, as its camera sees them. One
// drawing has what is solid, with its depth; then come the lines of cartoons, and last all that is see-through, from
// far to near.

import * as THREE from "three";
import { Around } from "./around.js";
import { Average } from "./average.js";
import { Cards } from "./cards.js";
import { Ground, Lamps, ballsOf, fadedCaster } from "./lamps.js";
import { Lens } from "./lens.js";
import { copyOf, fitLamps, pose } from "./model.js";
import { lightByPlace, lightWithFiles } from "./own-light.js";
import { atMoment, depthOf, shadingLight, unitsPerPixel } from "./scene.js";
import { applyShading } from "./shading.js";
import { softened } from "./soft-edge.js";
import { casts } from "./stage.js";
import { stand, standModel } from "./stand.js";
import { sampleTextures } from "./textures.js";
import { forReal, isCompiling } from "./unseen.js";
import { Wet, wetUniforms } from "./wet.js";

// What a thing is drawn with: three.js skips an object that shares no layer with the camera.
const SOLID = 0;
const SEE_THROUGH = 1;
const OUTLINED = 2;
const ALONE = 3;
const CASTER = 4;

/** Nothing nearer to the camera than this share of its distance is drawn: depth is finest when it begins far out. */
const NEAR = 0.02;
const FAR = 5000;
/** What was made for a space that shows soon stays for so many drawings of others. */
const EARLY = 600;
/** How large a puddle on a part of a model is, in heights of the canvas. */
const PUDDLE_ON_MODEL = 0.2;
const TONES = { none: THREE.LinearToneMapping, natural: THREE.NeutralToneMapping, film: THREE.ACESFilmicToneMapping };
/** The settings of a model with the light of the space in place of its own, and nothing behind it. */
const inSpace = (settings, light) => ({ ...settings, light: { from: light.from, color: light.color, share: light.strength }, ambient: { parts: light.even } });

const isDrawn = (object) => object.isMesh || object.isLine || object.isPoints;
const isSeeThrough = ({ material }) => [material].flat().every((each) => each.transparent);

export class SpaceDrawing {
	#gl;
	#cameraOf;
	#outline;
	/** Every space is put together in this one, empty in between: in a new one three.js works out each material again. */
	#scene = new THREE.Scene();
	#around = new Around();
	#average = new Average();
	#cards = new Cards();
	#lamps = new Lamps();
	#ground = new Ground();
	#lens = new Lens();
	#wet = new Wet();
	/** What the wet ground is told. */
	#wetGround = wetUniforms();
	#alone = 0;

	/** `cameraOf` makes three.js's camera of ours, `outline` draws the line around a cartoon. */
	constructor(gl, { cameraOf, outline }) {
		this.#gl = gl;
		this.#cameraOf = cameraOf;
		this.#outline = outline;
	}

	/**
	 * Draws into the renderer's own canvas, `width` by `height`. `scene` is that of `sceneOf`; each of its things is
	 * drawn with `what`, which the caller adds: a `model` with its `settings` and `clock` (`turns` has both for each moment of a motion blur), or a `picture` for a card with
	 * the `size` it has on the canvas at a scale of 1 (`card` is the name of that card where it is not its own). `finish(thing, moment, canvas)` answers the picture of a model
	 * with its effects and masks, or null while it is on its way. False when one was. `isSoon`: it is drawn unseen, and of a
	 * motion blur one moment is enough.
	 */
	draw(scene, { width, height, canvas }, isSoon = false) {
		let isWhole = true;
		this.#cards.begin(isSoon ? EARLY : 0, !isCompiling(this.#gl));
		this.#lamps.longer = isSoon ? EARLY : 0;
		let isFirst = true;
		try {
			this.#average.draw(this.#gl, width, height, scene.moments, (moment) => {
				if (isSoon && !isFirst) return;
				isFirst = false;
				if (!this.#draw(scene, moment, width, height, canvas)) isWhole = false;
			});
		} finally {
			this.#cards.end();
		}
		return isWhole;
	}

	/** Works out the light from all around that a space has, which is kept; or, while the renderer only compiles, what that needs. */
	light({ lights: { around } }) {
		if (!(around?.strength > 0)) return;
		if (isCompiling(this.#gl)) this.#around.compile(this.#gl, this.#scene, around);
		else this.#around.light(this.#gl, this.#scene, around);
		this.#scene.environment = null;
		this.#scene.environmentRotation.set(0, 0, 0);
	}

	/** Sends the picture of a flat clip to the card that stands in this space soon. */
	sendCard(thing, { lights: { lights } }) {
		const isShaded = thing.receives && lights.some(({ shadow }) => shadow);
		this.#cards.begin(EARLY);
		const { uniforms } = this.#cards.card(thing.name, thing.picture, { opacity: 1, blend: thing.blend, order: 0, isShaded, anisotropy: this.#anisotropy });
		this.#gl.initTexture(uniforms.picture.value);
	}

	get #anisotropy() {
		return Math.min(8, this.#gl.capabilities.getMaxAnisotropy());
	}

	/** How often something was let go of that a space drawn before would need again. */
	get dropped() {
		return this.#lamps.dropped + this.#lens.dropped + this.#average.dropped + this.#around.dropped;
	}

	letGoSoon() {
		this.#cards.letGoSoon();
		this.#lamps.letGoSoon();
	}

	#draw(space, moment, width, height, canvas) {
		const [gl, scene, cards] = [this.#gl, this.#scene, this.#cards];
		const unit = unitsPerPixel(canvas.height);
		const sharp = width / canvas.width;
		const seen = atMoment(space.cameras, moment, space.moments);
		const { target } = seen;
		const camera = this.#cameraOf({ ...seen, target: [target.x * unit, -target.y * unit, target.z * unit] }, canvas.width / canvas.height);
		camera.near = Math.min(1, Math.max(0.01, seen.distance * NEAR));
		camera.far = FAR;
		camera.updateProjectionMatrix();

		const { lights, ground } = space;
		const hasShadows = lights.lights.some(({ shadow }) => shadow);
		const undo = [];
		/** What is drawn last, far to near. */
		const last = [];
		const standing = [];
		const alone = [];
		/** The cards that cover the view. */
		const screens = [];
		const casting = [];
		const taking = [];
		const lamps = [];
		let isWhole = true;
		const render = (layer, through = camera) => {
			through.layers.set(layer);
			gl.render(scene, through);
		};
		const line = ({ root, settings, meshes }) => {
			if (settings.shading !== "toon" || !(settings.toon.outline > 0)) return;
			for (const mesh of meshes) mesh.layers.enable(OUTLINED);
			camera.layers.set(OUTLINED);
			this.#outline.draw(gl, scene, camera, root, { width: settings.toon.outline * sharp, color: settings.toon.outlineColor, size: [width, height] });
			for (const mesh of meshes) mesh.layers.disable(OUTLINED);
		};
		const addCard = (card, depth, order) => {
			card.solid.layers.set(SOLID);
			card.soft.layers.set(SEE_THROUGH);
			card.caster.layers.set(CASTER);
			scene.add(card.holder);
			last.push({ depth, order, objects: [card.soft] });
		};

		const { toneMapping, toneMappingExposure } = gl;
		gl.autoClear = true;
		gl.shadowMap.autoUpdate = false;
		let behind = null;
		if (lights.around?.strength > 0) {
			forReal(gl, () => this.#around.light(gl, scene, lights.around));
			if (lights.around.photo?.isShown) {
				behind = this.#around.behind(lights.around, camera);
				behind.layers.set(SOLID);
				scene.add(behind);
			}
		}
		if (seen.tone) {
			// Only of what the lights shine on: cards, flat faces and cartoons keep their colours, as their materials say.
			gl.toneMapping = TONES[seen.tone.kind];
			gl.toneMappingExposure = 2 ** seen.tone.exposure;
		}
		try {
			// A model that several clips show has a copy for each, made before any is posed.
			const clips = new Map();
			for (const { model } of space.things) if (model) clips.set(model, (clips.get(model) ?? 0) + 1);
			for (const [model, count] of clips) copyOf(model, count - 1);
			clips.clear();

			let fading = 0;
			/** How the models that are drawn together read their textures: the clips of one model share them. */
			const reads = new Map();
			for (const [order, thing] of space.things.entries()) {
				const place = atMoment(thing.places, moment, space.moments);
				const { opacity } = place;
				if (!(opacity > 0)) continue;
				const depth = depthOf(seen, place, unit);
				const throws = hasShadows && thing.blend === "normal" && thing.casts;
				const takes = hasShadows && thing.receives;
				if (thing.picture) {
					const card = cards.card(thing.card ?? thing.name, thing.picture, { opacity, blend: thing.blend, order, isShaded: takes, anisotropy: this.#anisotropy });
					stand(card.holder, place, unit, camera);
					const now = thing.drawnAt;
					// Its picture has the scale of the frame's own moment in it; within a motion blur it can be another one.
					const [across, down] = [thing.size[0] * (place.scaleX / (now.scaleX || 1)), thing.size[1] * (place.scaleY / (now.scaleY || 1))];
					const [flipX, flipY] = [now.scaleX < 0 ? -1 : 1, now.scaleY < 0 ? -1 : 1];
					for (const mesh of [card.solid, card.soft, card.caster]) mesh.scale.set(across * unit * flipX, down * unit * flipY, 1);
					addCard(card, depth, order);
					card.caster.visible = throws;
					if (throws) casting.push(card.caster);
					if (takes) taking.push(card.soft);
					continue;
				}
				if (!thing.model) continue;
				const nth = clips.get(thing.model) ?? 0;
				clips.set(thing.model, nth + 1);
				const model = copyOf(thing.model, nth);
				const turn = thing.turns ? atMoment(thing.turns, moment, space.moments) : thing;
				const settings = inSpace(turn.settings, shadingLight(lights, place, canvas.height));
				const posed = pose(model, settings, turn.clock);
				applyShading(model.root, settings);
				const holder = standModel(posed, place, settings, canvas, unit);
				scene.add(holder);
				fitLamps(posed);
				const meshes = [];
				posed.traverse((part) => {
					if (isDrawn(part)) meshes.push(part);
					else if (part.isLight) lamps.push({ light: part, clip: order, node: model.node });
				});
				const nthFading = throws && opacity < 1 ? fading++ : -1;
				for (const mesh of meshes) {
					mesh.receiveShadow = takes;
					mesh.castShadow = throws && mesh.isMesh && casts(mesh.material);
					if (mesh.castShadow) casting.push(mesh);
					else if (takes) taking.push(mesh);
					if (mesh.castShadow && nthFading >= 0) mesh.customDepthMaterial = mesh.customDistanceMaterial = fadedCaster([mesh.material].flat()[0], nthFading, opacity);
				}
				undo.push(() => {
					holder.remove(posed);
					for (const mesh of meshes) {
						mesh.layers.set(0);
						mesh.renderOrder = 0;
						mesh.customDepthMaterial = mesh.customDistanceMaterial = undefined;
					}
				});
				const one = { thing, model, root: posed, settings, depth, order, meshes, place, opacity };
				const readsOtherwise = (reads.get(thing.model) ?? settings.pixelTextures) !== settings.pixelTextures;
				if (thing.hasFinish || opacity < 1 || thing.blend !== "normal" || settings.softEdge > 0 || readsOtherwise) {
					// Drawn by itself, and its picture put in as deep as it is.
					for (const mesh of meshes) mesh.layers.disableAll();
					alone.push(one);
					continue;
				}
				reads.set(thing.model, settings.pixelTextures);
				standing.push(one);
				const soft = meshes.filter(isSeeThrough);
				for (const mesh of meshes) mesh.layers.set(soft.includes(mesh) ? SEE_THROUGH : SOLID);
				if (soft.length) last.push({ depth, order, objects: soft });
			}

			const floor = ground?.opacity > 0 ? this.#ground.stand(ground, unit) : null;
			if (floor?.solid) floor.solid.layers.set(SOLID);
			if (floor) {
				floor.soft.layers.set(SEE_THROUGH);
				// The first of what is see-through, whatever was there before it.
				floor.soft.renderOrder = 0;
				scene.add(...[floor.solid, floor.soft].filter(Boolean));
			}
			scene.updateMatrixWorld(true);
			const placeLight = lightByPlace([...standing, ...alone].map(({ meshes }) => meshes), ballsOf);
			if (placeLight) {
				undo.push(placeLight);
				// The lamps of the building are in that light.
				for (const { light } of lamps)
					if (light.userData.perBlock) {
						light.visible = false;
						undo.push(() => (light.visible = true));
					}
			}
			undo.push(lightWithFiles(lamps));
			const within = (meshes) => meshes.map(ballsOf).filter((balls) => balls.length);
			const casters = within(casting);
			// Of a space to come only a part may be here: what takes a shadow is compiled as with all of it.
			if (!casters.length && space.hasCaster) casters.push([{ center: new THREE.Vector3(), radius: 1 }]);
			const isShadowed = this.#lamps.light(scene, lights, { casters, takers: within(taking), floor: floor ? -ground.at.y * unit : null, unit });
			if (isShadowed) {
				for (const mesh of casting) mesh.layers.enable(CASTER);
				this.#lamps.drawShadows(gl, scene, CASTER);
				for (const mesh of casting) mesh.layers.disable(CASTER);
			}

			for (const one of alone) if (!this.#drawAlone(one, { moment, sharp, width, height, unit, camera, render, line, addCard, screens })) isWhole = false;

			// Things as far away as each other, such as cards in one plane, in the order of their tracks.
			const step = unit / 2;
			last.sort((a, b) => Math.round(b.depth / step) - Math.round(a.depth / step) || a.order - b.order);
			for (const [rank, { objects }] of last.entries()) for (const object of objects) object.renderOrder = rank + 1;

			for (const { root, settings } of standing) sampleTextures(root, settings.pixelTextures);
			const surfaces = this.#wetIn(space, floor, standing, canvas, unit);
			if (surfaces.length) {
				this.#wet.mirror(gl, camera, surfaces, { width, height }, (through, own) => {
					// Not in the mirror: what it lies on, and the pictures of models that were drawn by themselves, which are as the camera sees them.
					const hidden = [...own.flatMap(({ meshes }) => meshes), ...screens].filter((object) => object.visible);
					for (const object of hidden) object.visible = false;
					behind?.position.copy(through.position);
					cards.areLight = true;
					gl.autoClear = true;
					render(SOLID, through);
					gl.autoClear = false;
					if (last.length) render(SEE_THROUGH, through);
					gl.autoClear = true;
					cards.areLight = false;
					behind?.position.copy(camera.position);
					for (const object of hidden) object.visible = true;
				});
				for (const { wear } of surfaces) undo.push(wear());
			}
			render(SOLID);
			gl.autoClear = false;
			for (const one of standing) line(one);
			if (last.length || floor) render(SEE_THROUGH);
			if (seen.look) this.#lens.draw(gl, seen.look, { camera, focus: seen.distance, width, height, drawDepth: () => this.#cards.forDepth(() => render(SOLID)) });
		} finally {
			gl.setRenderTarget(null);
			Object.assign(gl, { toneMapping, toneMappingExposure, autoClear: true });
			gl.shadowMap.autoUpdate = true;
			scene.environment = null;
			scene.environmentRotation.set(0, 0, 0);
			for (const each of undo) each();
			scene.clear();
		}
		return isWhole;
	}

	/** A model that fades, blends, has a soft edge or has effects: its picture as the camera sees it, put in as deep as it is. */
	#drawAlone({ thing, root, settings, depth, order, meshes, place, opacity }, { moment, sharp, width, height, unit, camera, render, line, addCard, screens }) {
		const [gl, cards] = [this.#gl, this.#cards];
		for (const mesh of meshes) mesh.layers.set(ALONE);
		sampleTextures(root, settings.pixelTextures);
		render(ALONE);
		line({ root, settings, meshes });
		const canvas = new OffscreenCanvas(width, height);
		softened(canvas.getContext("2d"), gl.domElement, (settings.softEdge / 2) * sharp);
		const picture = thing.hasFinish ? thing.finish(moment, canvas) : { take: () => canvas, version: `alone ${++this.#alone}` };
		if (picture) {
			const card = cards.card(thing.name, picture, { opacity, blend: thing.blend, order, isScreen: true });
			gl.setRenderTarget(cards.depthOf(card, width, height));
			render(ALONE);
			gl.setRenderTarget(null);
			const middle = new THREE.Vector3(place.x * unit, -place.y * unit, place.z * unit).project(camera);
			card.uniforms.restDepth.value = Math.min(1, Math.max(0, middle.z * 0.5 + 0.5));
			addCard(card, depth, order);
			screens.push(card.holder);
		}
		for (const mesh of meshes) mesh.layers.disableAll();
		return Boolean(picture);
	}

	/**
	 * What is wet: the ground first, then parts of models, each at the height of its top. `wear()` has it drawn wet, once
	 * the mirror pictures are there, and answers how it is dry again.
	 */
	#wetIn({ ground }, floor, standing, canvas, unit) {
		const surfaces = [];
		if (floor && ground.wet) {
			const { amount, puddles, puddleSize, picture = null } = ground.wet;
			const { at, size } = ground;
			const uniforms = this.#wetGround;
			surfaces.push({
				height: -at.y * unit,
				amount,
				puddles,
				puddleSize: puddleSize * unit,
				mask: picture,
				area: [at.x * unit, at.z * unit, 1 / (2 * size * unit)],
				uniforms,
				meshes: [floor.solid, floor.soft].filter(Boolean),
				wear: () => {
					this.#ground.wear(uniforms);
					return () => this.#ground.wear(null);
				},
			});
		}
		for (const { model, settings, meshes } of standing)
			for (const [name, { amount, puddles }] of settings.wetParts) {
				const part = model.parts.get(name)?.object;
				if (!part) continue;
				const own = new Set();
				part.traverse((each) => own.add(each));
				const box = new THREE.Box3();
				const twins = [];
				for (const mesh of meshes) {
					if (!own.has(mesh) || ![mesh.material].flat().some(Wet.canBe)) continue;
					box.expandByObject(mesh);
					const before = mesh.material;
					const made = [before].flat().map((material) => (Wet.canBe(material) ? this.#wet.twin(material, part) : { material, uniforms: null }));
					twins.push({ mesh, before, after: Array.isArray(before) ? made.map((one) => one.material) : made[0].material, uniforms: made.map((one) => one.uniforms).filter(Boolean) });
				}
				if (box.isEmpty()) continue;
				// They are all told the same.
				const [first, ...others] = twins.flatMap(({ uniforms }) => uniforms);
				surfaces.push({
					height: box.max.y,
					amount,
					puddles,
					puddleSize: PUDDLE_ON_MODEL * canvas.height * unit,
					mask: null,
					uniforms: first,
					meshes: twins.map(({ mesh }) => mesh),
					wear: () => {
						for (const other of others) for (const key in first) other[key].value = first[key].value;
						for (const { mesh, after } of twins) mesh.material = after;
						return () => {
							for (const { mesh, before } of twins) mesh.material = before;
						};
					},
				});
			}
		return surfaces;
	}

	close() {
		for (const each of [this.#wet, this.#around, this.#average, this.#cards, this.#lamps, this.#ground, this.#lens]) each.close();
	}
}
