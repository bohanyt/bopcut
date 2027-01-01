// Draws a frame without a graphics card: on a 2D canvas, which the processor fills. It only takes plain frames, whose
// layers are pictures, colours and texts that are placed, turned, scaled and see-through. Where there is no card,
// WebGPU is a program that works through every pixel many times over, and most frames of most films are plain.
//
//   const plain = new Plain(1920, 1080);
//   if (plain.can(frame)) plain.draw(frame); // the frame `Drawer.draw` takes; `plain.canvas` has the picture

import { colorInto } from "../gpu/color.js";
import { isMoved } from "../gpu/drawer.js";
import { EFFECTS } from "../gpu/effects.js";
import { gradientCanvas } from "../gpu/gradient.js";

/** Compound clips inside each other, at most, as in the drawer. */
const DEEPEST = 8;
/** What an effect asks about its tables: none of them rests by itself here. */
const TABLES = { curves: () => true, lut: () => true };
const WHOLE = [0, 0, 1, 1];

/** Whether WebGPU is a program here, and no card: everything it draws costs the processor. */
export function isProgram(device) {
	const { isFallbackAdapter, vendor, architecture, description } = device?.adapterInfo ?? {};
	return !!isFallbackAdapter || /swiftshader|llvmpipe|lavapipe|basic render/i.test(`${vendor} ${architecture} ${description}`);
}

const isGradient = (back) => typeof back === "string" && back.includes("gradient(");
const sizeOf = (image) => [image.displayWidth ?? image.videoWidth ?? image.naturalWidth ?? image.width, image.displayHeight ?? image.videoHeight ?? image.naturalHeight ?? image.height];

export class Plain {
	#ink;
	#color = [0, 0, 0, 0];
	#env = { width: 0, height: 0, unit: 1, short: 0, scale: 1, seconds: 0, open: false, part: WHOLE, tables: TABLES };
	/** The gradients that were drawn last, a few: a background stays for a whole film. */
	#backs = new Map();
	/** Pixels of the canvas for one of the whole frame. */
	#k = 1;

	/** With `isClear` nothing lies behind the layers. */
	constructor(width, height, isClear = false) {
		this.isClear = isClear;
		this.canvas = new OffscreenCanvas(width, height);
		this.#ink = this.canvas.getContext("2d", { alpha: isClear, willReadFrequently: true });
	}

	/** Whether the frame is plain, all the way into its compound clips. */
	can(frame, depth = 0) {
		if (depth > DEEPEST) return false;
		if (frame.background?.pictures) return false;
		const { width, height } = this.canvas;
		for (const { layer, adjust, transition } of frame.items) {
			if (transition) return false;
			if (adjust) {
				if (!this.#rests(adjust, width, height)) return false;
				continue;
			}
			const { source, looks, blend } = layer;
			if (looks.length !== 1 || (blend ?? "normal") !== "normal") return false;
			const [look] = looks;
			if (!(look.opacity > 0)) continue;
			if (look.masks.length || !look.effects.every((effect) => this.#rests(effect, width, height))) return false;
			if (source.blur || source.straight || source.part) return false;
			if (source.frame) {
				// Its layers go straight onto the canvas: as one picture they can't be see-through together, or cut off when turned.
				if (look.opacity < 1 || !this.can(source.frame, depth + 1)) return false;
			} else if (!source.image && source.color === undefined) return false;
		}
		return true;
	}

	/** Whether an effect changes nothing now, by the rules of the drawer. */
	#rests({ kind, settings, seconds, source }, width, height) {
		if (kind === "cutout") return !source;
		if (kind === "steady") return !isMoved(settings);
		const env = this.#env;
		[env.width, env.height, env.short, env.unit, env.seconds] = [width, height, Math.min(width, height), Math.min(width, height) / 1080, seconds];
		const effect = EFFECTS[kind];
		return !effect || effect.rest(settings, env);
	}

	/** Draws a frame that `can` has taken, and answers the canvas. */
	draw(frame) {
		const ink = this.#ink;
		const { width, height } = this.canvas;
		ink.setTransform(1, 0, 0, 1, 0, 0);
		ink.globalAlpha = 1;
		// A film without a background stands on black.
		if (this.isClear) ink.clearRect(0, 0, width, height);
		else {
			ink.fillStyle = "#000";
			ink.fillRect(0, 0, width, height);
		}
		this.#k = width / frame.width;
		ink.save();
		ink.scale(width / frame.width, height / frame.height);
		ink.translate(frame.width / 2, frame.height / 2);
		this.#frame(frame, this.#k);
		ink.restore();
		return this.canvas;
	}

	/** The middle of the frame is where the canvas counts from, in pixels of the frame, each `k` of the canvas. */
	#frame({ width, height, background: back, items }, k) {
		const ink = this.#ink;
		if (isGradient(back)) {
			const drawn = this.#gradient(back, Math.max(1, Math.round(width * this.#k)), Math.max(1, Math.round(height * this.#k)));
			if (drawn) ink.drawImage(drawn, -width / 2, -height / 2, width, height);
		} else if (back !== null && back !== undefined) this.#fill(back, 0x000000ff, width, height);
		for (const { layer } of items) if (layer && layer.looks[0].opacity > 0) this.#layer(layer, k);
	}

	#gradient(css, width, height) {
		const key = `${css}|${width}|${height}`;
		if (!this.#backs.has(key)) {
			if (this.#backs.size >= 4) this.#backs.delete(this.#backs.keys().next().value);
			this.#backs.set(key, gradientCanvas(css, width, height));
		}
		return this.#backs.get(key);
	}

	#fill(color, usual, width, height) {
		const [r, g, b, a] = colorInto(this.#color, color, usual);
		if (!(a > 0)) return;
		this.#ink.fillStyle = `rgb(${r * 255} ${g * 255} ${b * 255} / ${a})`;
		this.#ink.fillRect(-width / 2, -height / 2, width, height);
	}

	#layer({ source, size, looks: [look] }, k) {
		const ink = this.#ink;
		const { frame, image, crop = WHOLE } = source;
		const [wide, high] = frame ? [frame.width, frame.height] : image ? sizeOf(image) : [0, 0];
		// Without a size it has as many pixels on the canvas as it has itself; a colour fills the frame.
		const [w, h] = size ?? (frame ? [wide, high] : image ? [(wide * crop[2]) / k, (high * crop[3]) / k] : [this.canvas.width / k, this.canvas.height / k]);
		if (!(w > 0 && h > 0) || !look.scaleX || !look.scaleY) return;
		ink.save();
		ink.translate(look.x, look.y);
		ink.rotate((look.turn * Math.PI) / 180);
		ink.scale(look.scaleX, look.scaleY);
		ink.globalAlpha *= Math.min(1, look.opacity);
		if (frame) {
			ink.scale(w / wide, h / high);
			ink.beginPath();
			ink.rect(-wide / 2, -high / 2, wide, high);
			ink.clip();
			this.#frame(frame, k * Math.max(Math.abs(look.scaleX * w) / wide, Math.abs(look.scaleY * h) / high));
		} else if (image) {
			const [sw, sh] = [wide * crop[2], high * crop[3]];
			// Made smaller each pixel is the mean of what it covers, as the drawer has it.
			const isSmaller = Math.min((w * Math.abs(look.scaleX) * k) / sw, (h * Math.abs(look.scaleY) * k) / sh) < 0.99;
			ink.imageSmoothingEnabled = true;
			ink.imageSmoothingQuality = isSmaller ? "high" : "low";
			ink.drawImage(image, wide * crop[0], high * crop[1], sw, sh, -w / 2, -h / 2, w, h);
		} else this.#fill(source.color, 0xffffffff, w, h);
		ink.restore();
	}
}
