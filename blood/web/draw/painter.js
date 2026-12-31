// Puts texts, pictures and finished levels of shapes on a canvas, with the atlas as their source.
import { Atlas, LAYER_H, LAYER_W } from "./atlas.js";
import { PICTURE } from "./frame.js";
import { pictures } from "./pictures.js";
import { lettersNow } from "../letters/letters.js";
import { rasterText } from "./text.js";

/** Numbers per item, see `Item` in painter.wgsl. */
const FLOATS = 18;
const UNCUT = [-1e5, -1e5, 1e5, 1e5];
const SQUARE = [0, 0, 0, 0];

export async function createPainter(device, format) {
	const source = await fetch(new URL("painter.wgsl", import.meta.url));
	const module = device.createShaderModule({ code: await source.text() });
	const over = {
		operation: "add",
		srcFactor: "one",
		dstFactor: "one-minus-src-alpha",
	};
	const pipeline = (name, buffers) =>
		device.createRenderPipelineAsync({
			layout: "auto",
			vertex: { module, entryPoint: `${name}_vs`, buffers },
			fragment: {
				module,
				entryPoint: `${name}_fs`,
				targets: [{ format, blend: { color: over, alpha: over } }],
			},
		});
	const attributes = [0, 1, 2, 3, 4].map((shaderLocation) => ({
		shaderLocation,
		offset: shaderLocation * 16,
		format: shaderLocation < 4 ? "float32x4" : "float32x2",
	}));
	const items = await pipeline("item", [
		{ arrayStride: FLOATS * 4, stepMode: "instance", attributes },
	]);
	const shapes = await pipeline("shapes");
	return new Painter(device, items, shapes);
}

class Painter {
	/** Pictures of the last frame that nobody gave pixels, or that did not fit. */
	missing = 0;
	#device;
	#items;
	#shapes;
	#atlas;
	#screen;
	#sampler;
	#group = null;
	#groupTexture = null;
	#buffer = null;
	#numbers = new Float32Array(0);

	constructor(device, items, shapes) {
		this.#device = device;
		this.#items = items;
		this.#shapes = shapes;
		this.#atlas = new Atlas(device);
		this.#sampler = device.createSampler({
			magFilter: "linear",
			minFilter: "linear",
		});
		this.#screen = device.createBuffer({
			size: 16,
			usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
		});
	}

	/** Gets every item of a frame into the atlas. Call it once per frame, before `paint`. */
	prepare(items, width, height, scale) {
		this.#device.queue.writeBuffer(
			this.#screen,
			0,
			new Float32Array([width, height, LAYER_W, LAYER_H]),
		);
		if (this.#place(items, scale)) return;
		// Full: start again with only this frame. What does not even fit then is left out.
		this.#atlas.clear();
		this.#place(items, scale);
	}

	#place(items, scale) {
		let all = true;
		this.missing = 0;
		for (const item of items) {
			item.place =
				item.kind === PICTURE ? this.#picture(item) : this.#text(item, scale);
			if (item.place) continue;
			if (item.kind !== PICTURE || pictures.get(item.id)) all = false;
			this.missing++;
		}
		return all;
	}

	#picture({ id }) {
		const source = pictures.get(id);
		if (!source) return null;
		const known = this.#atlas.get(source);
		if (known) return known;
		const place = this.#atlas.place(source, source.width, source.height);
		if (place && source.bytes) this.#atlas.write(place, source.bytes());
		else if (place) this.#atlas.copy(place, source);
		return place;
	}

	#text({ run }, scale) {
		const w = Math.min(Math.ceil(run.w * scale) + 1, LAYER_W);
		const h = Math.ceil(run.h * scale) + 1;
		const { text, face, size, scaleY, align, ink } = run;
		const key = `${lettersNow()}|${face}|${size}|${scaleY}|${align}|${ink}|${scale}|${w}|${h}|${text}`;
		const known = this.#atlas.get(key);
		if (known) return known;
		const place = this.#atlas.place(key, w, h);
		if (place) this.#atlas.write(place, rasterText(run, scale, w, h));
		return place;
	}

	/** Draws items over what is on `view`. `below` is a texture with shapes that go under them. */
	paint(view, below, items, scale) {
		const count = this.#fill(items, scale);
		if (!below && !count) return;
		const commands = this.#device.createCommandEncoder();
		const pass = commands.beginRenderPass({
			colorAttachments: [{ view, loadOp: "load", storeOp: "store" }],
		});
		if (below) {
			pass.setPipeline(this.#shapes);
			pass.setBindGroup(0, this.#groupOf(below));
			pass.draw(3);
		}
		if (count) {
			pass.setPipeline(this.#items);
			pass.setBindGroup(0, this.#atlasGroup());
			pass.setVertexBuffer(0, this.#buffer);
			pass.draw(6, count);
		}
		pass.end();
		this.#device.queue.submit([commands.finish()]);
	}

	#groupOf(texture) {
		return this.#device.createBindGroup({
			layout: this.#shapes.getBindGroupLayout(0),
			entries: [{ binding: 3, resource: texture.createView() }],
		});
	}

	#atlasGroup() {
		const { texture } = this.#atlas;
		if (this.#groupTexture !== texture) {
			this.#groupTexture = texture;
			this.#group = this.#device.createBindGroup({
				layout: this.#items.getBindGroupLayout(0),
				entries: [
					{ binding: 0, resource: { buffer: this.#screen } },
					{
						binding: 1,
						resource: texture.createView({ dimension: "2d-array" }),
					},
					{ binding: 2, resource: this.#sampler },
				],
			});
		}
		return this.#group;
	}

	/** Writes the items to the buffer, and answers how many there are. */
	#fill(items, scale) {
		const shown = items.filter((item) => item.place);
		if (!shown.length) return 0;
		const needed = shown.length * FLOATS;
		if (this.#numbers.length < needed) {
			this.#numbers = new Float32Array(needed * 2);
			this.#buffer?.destroy();
			this.#buffer = this.#device.createBuffer({
				size: this.#numbers.byteLength,
				usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
			});
		}
		shown.forEach((item, i) => {
			const [box, source] =
				item.kind === PICTURE ? pictureBox(item, scale) : textBox(item, scale);
			const { rect, radii } =
				item.kind === PICTURE
					? item.clip
					: { rect: item.run.bounds, radii: item.run.radii };
			const [x, y, w, h] = rect;
			const uncut = !x && !y && !w && !h;
			const clip = uncut ? UNCUT : [x, y, x + w, y + h].map((v) => v * scale);
			const at = i * FLOATS;
			this.#numbers.set(box, at);
			this.#numbers.set(source, at + 4);
			this.#numbers.set(clip, at + 8);
			this.#numbers.set(roundness(radii, w, h, scale), at + 12);
			this.#numbers[at + 16] = item.place.layer;
			this.#numbers[at + 17] = item.alpha ?? 1;
		});
		this.#device.queue.writeBuffer(this.#buffer, 0, this.#numbers, 0, needed);
		return shown.length;
	}
}

function roundness(radii, w, h, scale) {
	if (!radii) return SQUARE;
	const most = Math.min(w, h) / 2;
	return Array.from(radii, (radius) => Math.min(radius, most) * scale);
}

function pictureBox(
	{ rect: [x, y, w, h], uv: [u0, v0, u1, v1], place },
	scale,
) {
	// One that has the size of its place is on whole pixels, and stays sharp.
	const isSharp = Math.abs(w * scale - place.w) < 1 && Math.abs(h * scale - place.h) < 1;
	const [left, top] = [Math.round(x * scale), Math.round(y * scale)];
	return [
		isSharp ? [left, top, left + place.w, top + place.h] : [x, y, x + w, y + h].map((v) => v * scale),
		[
			place.x + u0 * place.w,
			place.y + v0 * place.h,
			place.x + u1 * place.w,
			place.y + v1 * place.h,
		],
	];
}

/** On whole pixels, as text is sharp only there. The middle of the line decides the height. */
function textBox({ run, place }, scale) {
	const left = Math.round(run.x * scale);
	const top =
		Math.round((run.y + run.h / 2) * scale) - Math.round((run.h / 2) * scale);
	return [
		[left, top, left + place.w, top + place.h],
		[place.x, place.y, place.x + place.w, place.y + place.h],
	];
}
