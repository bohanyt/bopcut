// Draws a 3D model at a moment into a canvas, or a whole space, with three.js. `source.js` loads this file when a film
// shows the first of them.

import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { Average } from "./average.js";
import { cameraOf } from "./camera.js";
import { newText } from "./letters/model.js";
import { dispose, fitLamps, pose, prepare } from "./model.js";
import { Outline } from "./outline.js";
import { parse } from "./parse.js";
import { applyShading } from "./shading.js";
import { softened } from "./soft-edge.js";
import { SpaceDrawing } from "./space.js";
import { Stage, standingBox } from "./stage.js";
import { sampleTextures } from "./textures.js";
import { areReady, compiled, glance, sendTexture } from "./unseen.js";

/** Texts whose letters are kept. */
const TEXTS = 48;

/** One graphics context, and the models that were read for it. */
export class Painter {
	#gl;
	#stage = new Stage();
	#outline = new Outline();
	#space = null;
	#average = null;
	#models = new Set();
	/** Texts in 3D by their names, the ones asked for last at the end. */
	#texts = new Map();
	#room = null;
	#onLost;
	/** What is drawn now is not shown: the canvas may stay as large as it is. */
	#keepsSize = false;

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
		const { root, animations, isNode } = await parse(bytes, this.#gl);
		const model = prepare(root, animations, isNode);
		this.#models.add(model);
		return model;
	}

	/**
	 * The model of a text in 3D by a name of its own, for `settings` with its `letters`. `turn` is another number for each
	 * frame: those of the same one are kept, however many there are.
	 */
	text(name, turn, { letters }) {
		let text = this.#texts.get(name);
		if (!text) this.#models.add((text = { model: newText(() => this.#room?.texture ?? null), turn }).model);
		this.#texts.delete(name);
		this.#texts.set(name, text);
		text.turn = turn;
		// Made before anything is drawn, not in the middle of it.
		if (letters.metal > 0) this.#room ??= this.#roomToMirror();
		for (const [old, one] of this.#texts) {
			if (this.#texts.size <= TEXTS || one.turn === turn) break;
			this.#texts.delete(old);
			this.release(one.model);
		}
		return text.model;
	}

	/** What the metal of letters mirrors: a plain room with a few lamps. */
	#roomToMirror() {
		const generator = new THREE.PMREMGenerator(this.#gl);
		const scene = new RoomEnvironment();
		const room = generator.fromScene(scene, 0.04);
		scene.dispose();
		generator.dispose();
		return room;
	}

	/** An empty canvas of this size. To set its size, also to the same one, makes it anew: that took longer than what is drawn on it. */
	#sized(width, height) {
		if (this.#keepsSize) return;
		const gl = this.#gl;
		const { domElement: canvas } = gl;
		if (canvas.width !== Math.floor(width) || canvas.height !== Math.floor(height)) return gl.setSize(width, height, false);
		gl.setRenderTarget(null);
		gl.clear();
	}

	/**
	 * Draws `model` as `settings` (see settings.js) say it is when its clip has run to `clock`, into `canvas`, which
	 * gets this many pixels. `sharp`: pixels for one of the frame. `turns`: the `settings` and the `clock` of several
	 * moments, for the mean of them. False when the graphics card is gone. Without a `canvas` it is drawn unseen.
	 */
	draw(model, settings, clock, { width, height, sharp, canvas, turns = null }) {
		const gl = this.#gl;
		if (gl.getContext().isContextLost()) return false;
		this.#sized(width, height);
		if (turns) (this.#average ??= new Average()).draw(gl, width, height, turns.length, (nth) => this.#render(model, turns[nth].settings, turns[nth].clock, width, height, sharp));
		else this.#render(model, settings, clock, width, height, sharp);
		if (!canvas) return !gl.getContext().isContextLost();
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

	/**
	 * Draws a space (see space.js) and answers the canvas it is on, which holds it until the end of the task. `{ canvas,
	 * isWhole }`, or null when the graphics card is gone.
	 */
	space(scene, size, isSoon = false) {
		const gl = this.#gl;
		if (gl.getContext().isContextLost()) return null;
		this.#sized(size.width, size.height);
		const isWhole = this.#spaces.draw(scene, size, isSoon);
		return gl.getContext().isContextLost() ? null : { canvas: gl.domElement, isWhole };
	}

	get #spaces() {
		return (this.#space ??= new SpaceDrawing(this.#gl, { cameraOf, outline: this.#outline }));
	}

	/** Works out the light from all around that a space to come has. */
	light(scene) {
		this.#spaces.light(scene);
	}

	/**
	 * Has `draw`, which draws something unseen, only compile what some of its objects need, beside the page: see `compiled`.
	 * `isIdle`: nothing else is drawn with this painter now, so its canvas may get another size. Answers how many there are.
	 */
	compile(draw, which, isIdle) {
		return this.#unseen(isIdle, () => compiled(this.#gl, draw, which));
	}

	isReady(materials) {
		return areReady(this.#gl, materials);
	}

	/** Answers a function that says whether the card has done all it was asked to so far, without waiting for it. */
	untilDone() {
		const ink = this.#gl.getContext();
		const mark = ink.fenceSync(ink.SYNC_GPU_COMMANDS_COMPLETE, 0);
		ink.flush();
		let isDone = false;
		return () => {
			if (isDone || ink.isContextLost() || ink.getSyncParameter(mark, ink.SYNC_STATUS) !== ink.SIGNALED) return isDone;
			ink.deleteSync(mark);
			return (isDone = true);
		};
	}

	/** Sends the next texture of these models to the card: false when all are there. `sent`: a set of the caller, those it was tried with. */
	send(models, sent) {
		return sendTexture(this.#gl, models, sent);
	}

	/** Draws some objects of something unseen as they are, `size` in pixels, for what is only made by that. Answers how many there are. */
	glance(draw, which, size, isIdle) {
		if (isIdle) this.#sized(...size);
		return this.#unseen(false, () => glance(this.#gl, draw, which));
	}

	get canvas() {
		return this.#gl.domElement;
	}

	#unseen(isIdle, work) {
		this.#keepsSize = !isIdle;
		try {
			return work();
		} finally {
			this.#keepsSize = false;
		}
	}

	/** Sends the picture of one flat clip to the card that stands in the space `scene` soon. */
	sendCard(thing, scene) {
		this.#spaces.sendCard(thing, scene);
	}

	/** How often something was let go of that was made once for a size, a light or a shadow. */
	get dropped() {
		return (this.#space?.dropped ?? 0) + (this.#average?.dropped ?? 0);
	}

	/** Lets go of what only a space to come has used. */
	letGoSoon() {
		this.#space?.letGoSoon();
	}

	/** How many programs, textures and shapes lie on the card. */
	get held() {
		const { programs, memory } = this.#gl.info;
		return { programs: programs?.length ?? 0, textures: memory.textures, shapes: memory.geometries };
	}

	/** Whether what `device` drew on a canvas arrives here when it is taken from there: with some cards it does not. */
	takes(device) {
		const canvas = new OffscreenCanvas(4, 4);
		const context = canvas.getContext("webgpu");
		context.configure({ device, format: "rgba8unorm", alphaMode: "premultiplied" });
		const encoder = device.createCommandEncoder();
		encoder.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), clearValue: { r: 0, g: 1, b: 0, a: 1 }, loadOp: "clear", storeOp: "store" }] }).end();
		device.queue.submit([encoder.finish()]);
		const ink = this.#gl.getContext();
		const [texture, frame, pixel] = [ink.createTexture(), ink.createFramebuffer(), new Uint8Array(4)];
		ink.bindTexture(ink.TEXTURE_2D, texture);
		ink.texImage2D(ink.TEXTURE_2D, 0, ink.RGBA, ink.RGBA, ink.UNSIGNED_BYTE, canvas);
		ink.bindFramebuffer(ink.FRAMEBUFFER, frame);
		ink.framebufferTexture2D(ink.FRAMEBUFFER, ink.COLOR_ATTACHMENT0, ink.TEXTURE_2D, texture, 0);
		ink.readPixels(2, 2, 1, 1, ink.RGBA, ink.UNSIGNED_BYTE, pixel);
		ink.deleteFramebuffer(frame);
		ink.deleteTexture(texture);
		this.#gl.resetState();
		context.unconfigure();
		return pixel[1] > 250;
	}

	/** Lets go of a model. */
	release(model) {
		if (this.#models.delete(model)) dispose(model);
	}

	close() {
		for (const model of this.#models) dispose(model);
		this.#models.clear();
		this.#texts.clear();
		this.#room?.dispose();
		this.#stage.close();
		this.#space?.close();
		this.#average?.close();
		this.#outline.close();
		this.#gl.domElement.removeEventListener("webglcontextlost", this.#isGone);
		this.#gl.dispose();
		this.#gl.forceContextLoss();
	}
}
