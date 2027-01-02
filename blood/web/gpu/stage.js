// What every pass of the drawer stands on: pictures that are made once and used again, the pipelines, the
// numbers of all passes of a frame in one buffer, and the passes themselves. Nothing here knows what a layer is.

import { COLOR, FLOAT, PLAIN } from "./passes.js";
import { CODE, ENTRIES } from "./shaders.js";

/** Bytes of numbers one pass can read: 64 vectors of four. */
const SLOT = 1024;
const FLOATS = SLOT / 4;
/** Passes before the numbers are sent and their room is used again. */
const SLOTS = 256;
const MOST_IDS = 4096;

const FORMATS = ["rgba8unorm", "rgba16float", "bgra8unorm"];

const BLENDS = [
	undefined,
	{ color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }, alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" } },
	{ color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "one", dstFactor: "one" } },
];

/** Whether WebGPU is a program here, and no card: everything it draws costs the processor. */
export function isProgram(device) {
	const { isFallbackAdapter, vendor, architecture, description } = device?.adapterInfo ?? {};
	return !!isFallbackAdapter || /swiftshader|llvmpipe|lavapipe|basic render/i.test(`${vendor} ${architecture} ${description}`);
}

export class Stage {
	constructor(device) {
		this.device = device;
		/** The numbers of the pass that is written next: `set` fills them. */
		this.numbers = new Float32Array(SLOTS * FLOATS);
		this.at = 0;
		/** Counted since `begin`. */
		this.passes = 0;
		this.made = 0;
		this.frame = 0;
		this.slot = 0;
		this.encoder = null;
		this.free = new Map();
		this.all = new Set();
		this.groups = new Map();
		this.pipelines = new Map();
		/** Pipelines that are made beside the page now, and those the card did not take, by their keys. */
		this.coming = new Set();
		this.refused = new Set();
		/** What had to be made by who draws, in words, since somebody emptied the list: for who looks for slow pictures. */
		this.firsts = [];
		this.spareIds = [];
		this.later = [];
		this.nextId = 1;
		this.outside = new WeakMap();
		this.gone = new FinalizationRegistry((id) => this.forget(id));
		this.offsets = new Uint32Array(1);
		this.attachment = { view: null, loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 0 } };
		this.passDescriptor = { colorAttachments: [this.attachment] };
		this.groupEntries = [0, 1, 2, 3].map((binding) => ({ binding, resource: null }));
		this.groupDescriptor = { layout: null, entries: this.groupEntries };

		const d = device;
		const both = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
		this.module = d.createShaderModule({ code: CODE });
		this.numbersLayout = d.createBindGroupLayout({
			entries: [
				{ binding: 0, visibility: both, buffer: { type: "uniform", hasDynamicOffset: true, minBindingSize: SLOT } },
				{ binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
				{ binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
			],
		});
		this.picturesLayout = d.createBindGroupLayout({
			entries: [0, 1, 2, 3].map((binding) => ({ binding, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } })),
		});
		this.groupDescriptor.layout = this.picturesLayout;
		this.layout = d.createPipelineLayout({ bindGroupLayouts: [this.numbersLayout, this.picturesLayout] });
		this.buffer = d.createBuffer({ size: SLOTS * SLOT, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
		this.numbersGroup = d.createBindGroup({
			layout: this.numbersLayout,
			entries: [
				{ binding: 0, resource: { buffer: this.buffer, size: SLOT } },
				{ binding: 1, resource: d.createSampler({ magFilter: "linear", minFilter: "linear" }) },
				{ binding: 2, resource: d.createSampler({ magFilter: "nearest", minFilter: "nearest" }) },
			],
		});
		this.blank = this.make(1, 1, COLOR, false);
	}

	/** The reason the shaders did not compile, or nothing. */
	async faults() {
		const info = await this.module.getCompilationInfo();
		const errors = info.messages.filter((m) => m.type === "error");
		return errors.length ? errors.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join("\n") : null;
	}

	id() {
		if (this.spareIds.length) return this.spareIds.pop();
		if (this.nextId >= MOST_IDS) throw new Error("too many pictures at once");
		return this.nextId++;
	}

	/** Drops what was kept for the picture of that number. */
	forget(id) {
		for (const key of this.groups.keys()) {
			let k = key;
			for (let i = 0; i < 4; i++) {
				if (k % MOST_IDS === id) {
					this.groups.delete(key);
					break;
				}
				k = Math.floor(k / MOST_IDS);
			}
		}
		this.spareIds.push(id);
	}

	make(width, height, format, pooled) {
		const texture = this.device.createTexture({
			size: [width, height],
			format: FORMATS[format],
			usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
		});
		this.made++;
		const entry = { texture, view: texture.createView(), width, height, format, id: this.id(), pooled, key: (width * 16384 + height) * 4 + format, stamp: this.frame };
		if (pooled) {
			this.all.add(entry);
			this.firsts.push(`room ${width}x${height}`);
		}
		return entry;
	}

	/** A picture of that size to draw into. What is in it is whatever was there. Give it back with `give`. */
	take(width, height, format = COLOR) {
		const w = Math.max(1, Math.round(width));
		const h = Math.max(1, Math.round(height));
		const list = this.free.get((w * 16384 + h) * 4 + format);
		if (list?.length) {
			const entry = list.pop();
			entry.stamp = this.frame;
			return entry;
		}
		return this.make(w, h, format, true);
	}

	give(entry) {
		if (!entry?.pooled) return;
		let list = this.free.get(entry.key);
		if (!list) this.free.set(entry.key, (list = []));
		list.push(entry);
	}

	/** A picture somebody else made: a texture of the same device with `rgba8unorm` colours. */
	foreign(texture) {
		let entry = this.outside.get(texture);
		if (!entry) {
			entry = { texture, view: texture.createView(), width: texture.width, height: texture.height, format: COLOR, id: this.id(), pooled: false };
			this.outside.set(texture, entry);
			this.gone.register(texture, entry.id);
		}
		return entry;
	}

	destroy(entry) {
		this.all.delete(entry);
		this.forget(entry.id);
		entry.texture.destroy();
	}

	/** Lets go of pictures no frame has used for a while. */
	trim(age = 120) {
		for (const [key, list] of this.free) {
			for (let i = list.length - 1; i >= 0; i--) {
				if (this.frame - list[i].stamp > age) {
					this.destroy(list[i]);
					list.splice(i, 1);
				}
			}
			if (!list.length) this.free.delete(key);
		}
	}

	begin() {
		this.frame++;
		this.passes = 0;
		this.made = 0;
		this.slot = 0;
		this.at = 0;
		this.encoder = this.device.createCommandEncoder();
		if (this.frame % 64 === 0) this.trim();
	}

	/** Sends what was drawn since `begin`. */
	end() {
		this.flush();
		this.encoder = null;
		for (const entry of this.later) this.destroy(entry);
		this.later.length = 0;
	}

	/** A picture that is not needed after this frame: it goes once the frame is sent. */
	dropAfter(entry) {
		this.later.push(entry);
	}

	flush() {
		if (this.slot > 0) this.device.queue.writeBuffer(this.buffer, 0, this.numbers, 0, this.slot * FLOATS);
		this.device.queue.submit([this.encoder.finish()]);
		this.slot = 0;
		this.at = 0;
	}

	/** One vector of the numbers the next pass reads. */
	set(i, x = 0, y = 0, z = 0, w = 0) {
		const n = this.numbers;
		const at = this.at + i * 4;
		n[at] = x;
		n[at + 1] = y;
		n[at + 2] = z;
		n[at + 3] = w;
	}

	pipeline(index, format, blend) {
		const key = (index * 4 + format) * 4 + blend;
		let found = this.pipelines.get(key);
		if (!found) {
			found = this.device.createRenderPipeline(this.described(index, format, blend));
			this.pipelines.set(key, found);
			this.firsts.push(`pipeline ${ENTRIES[index].name}`);
		}
		return found;
	}

	described(index, format, blend) {
		const entry = ENTRIES[index];
		return {
			layout: this.layout,
			vertex: { module: this.module, entryPoint: entry.vertex },
			fragment: { module: this.module, entryPoint: entry.name, targets: [{ format: FORMATS[format], blend: BLENDS[blend] }] },
			primitive: { topology: "triangle-strip" },
		};
	}

	/** Has pipelines made beside the page, by their keys. One that is drawn with before it is there is made at once. */
	ready(keys) {
		for (const key of keys) {
			if (this.pipelines.has(key) || this.coming.has(key) || this.refused.has(key)) continue;
			this.coming.add(key);
			this.device
				.createRenderPipelineAsync(this.described(key >> 4, (key >> 2) & 3, key & 3))
				.then((made) => this.pipelines.has(key) || this.pipelines.set(key, made), () => this.refused.add(key))
				.finally(() => this.coming.delete(key));
		}
	}

	group(a, b, c, d) {
		const blank = this.blank;
		const pa = a ?? blank;
		const pb = b ?? blank;
		const pc = c ?? blank;
		const pd = d ?? blank;
		const key = ((pd.id * MOST_IDS + pc.id) * MOST_IDS + pb.id) * MOST_IDS + pa.id;
		let found = this.groups.get(key);
		if (!found) {
			const e = this.groupEntries;
			e[0].resource = pa.view;
			e[1].resource = pb.view;
			e[2].resource = pc.view;
			e[3].resource = pd.view;
			found = this.device.createBindGroup(this.groupDescriptor);
			this.groups.set(key, found);
		}
		return found;
	}

	/**
	 * Draws into `target` with the shader `index` and the numbers set since the last pass. `a` to `d` are the
	 * pictures it reads. Without `clear` it draws on what is there.
	 */
	pass(index, target, a, b, c, d, blend = PLAIN, clear = true) {
		this.attachment.view = target.view;
		this.attachment.loadOp = clear ? "clear" : "load";
		const pass = this.encoder.beginRenderPass(this.passDescriptor);
		pass.setPipeline(this.pipeline(index, target.format, blend));
		this.offsets[0] = this.slot * SLOT;
		pass.setBindGroup(0, this.numbersGroup, this.offsets, 0, 1);
		pass.setBindGroup(1, this.group(a, b, c, d));
		pass.draw(4);
		pass.end();
		this.passes++;
		this.slot++;
		this.at += FLOATS;
		if (this.slot === SLOTS) {
			this.flush();
			this.encoder = this.device.createCommandEncoder();
		}
	}

	/** The same into a new picture of that size, which it answers. */
	to(index, width, height, a, b, c, d, format = COLOR) {
		const out = this.take(width, height, format);
		this.pass(index, out, a, b, c, d);
		return out;
	}

	/** Fills a picture with one colour, multiplied by its opacity. */
	clear(target, r = 0, g = 0, b = 0, a = 0) {
		const value = this.attachment.clearValue;
		value.r = r;
		value.g = g;
		value.b = b;
		value.a = a;
		this.attachment.view = target.view;
		this.attachment.loadOp = "clear";
		this.encoder.beginRenderPass(this.passDescriptor).end();
		value.r = value.g = value.b = value.a = 0;
	}

	/** Writes the card's clock into a query set: place 0 as a frame begins, place 1 as it ends. */
	mark(set, index) {
		const writes = index === 0 ? { querySet: set, beginningOfPassWriteIndex: 0 } : { querySet: set, endOfPassWriteIndex: 1 };
		this.encoder.beginRenderPass({ colorAttachments: [{ view: this.blank.view, loadOp: "load", storeOp: "store" }], timestampWrites: writes }).end();
	}

	/** A copy of a picture, to read what is under a layer while drawing on it. */
	copyOf(entry) {
		const out = this.take(entry.width, entry.height, entry.format);
		this.encoder.copyTextureToTexture({ texture: entry.texture }, { texture: out.texture }, [entry.width, entry.height]);
		return out;
	}

	/** A picture with these numbers in it, for tables. `data` holds four numbers a pixel. */
	filled(width, height, data, format = FLOAT) {
		const entry = this.make(width, height, format, false);
		this.device.queue.writeTexture({ texture: entry.texture }, data, { bytesPerRow: width * (format === FLOAT ? 8 : 4) }, [width, height]);
		return entry;
	}

	/** What the last picture was read through, for the next one of that size: an export without a card reads each of its pictures. */
	#through = null;
	#isClosed = false;

	/** The pixels of a picture, as it is on the card: multiplied by their opacity. */
	async pixels(entry) {
		const row = Math.ceil((entry.width * 4) / 256) * 256;
		const size = row * entry.height;
		// Two that are read at once have one each.
		let buffer = this.#through;
		this.#through = null;
		if (buffer?.size !== size) {
			buffer?.destroy();
			buffer = this.device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
		}
		const encoder = this.device.createCommandEncoder();
		encoder.copyTextureToBuffer({ texture: entry.texture }, { buffer, bytesPerRow: row }, [entry.width, entry.height]);
		this.device.queue.submit([encoder.finish()]);
		await buffer.mapAsync(GPUMapMode.READ);
		const bytes = new Uint8Array(buffer.getMappedRange());
		const data = new Uint8ClampedArray(entry.width * entry.height * 4);
		for (let y = 0; y < entry.height; y++) data.set(bytes.subarray(y * row, y * row + entry.width * 4), y * entry.width * 4);
		buffer.unmap();
		if (this.#through || this.#isClosed) buffer.destroy();
		else this.#through = buffer;
		return { width: entry.width, height: entry.height, data };
	}

	/** How many pictures the stage holds, and their bytes. */
	held() {
		let bytes = 0;
		for (const e of this.all) bytes += e.width * e.height * (e.format === FLOAT ? 8 : 4);
		return { pictures: this.all.size, bytes };
	}

	close() {
		this.#isClosed = true;
		this.#through?.destroy();
		for (const e of this.all) e.texture.destroy();
		this.all.clear();
		this.free.clear();
		this.groups.clear();
		this.pipelines.clear();
		this.buffer.destroy();
		this.blank.texture.destroy();
	}
}

/** The number of a format a canvas shows. */
export function formatOf(name) {
	const at = FORMATS.indexOf(name);
	if (at < 0) throw new Error(`a target of the format ${name} is not drawn to`);
	return at;
}

export function half(float) {
	// A number as the 16 bits a float texture holds.
	F32[0] = float;
	const x = U32[0];
	const sign = (x >> 16) & 0x8000;
	let exponent = ((x >> 23) & 0xff) - 112;
	let mantissa = (x >> 12) & 0x7ff;
	if (exponent <= 0) {
		if (exponent < -10) return sign;
		mantissa = ((x & 0x7fffff) | 0x800000) >> (1 - exponent);
		return sign | ((mantissa + 0x1000) >> 13);
	}
	if (exponent >= 31) return sign | 0x7c00;
	return (sign | (exponent << 10) | (mantissa >> 1)) + (mantissa & 1);
}
const F32 = new Float32Array(1);
const U32 = new Uint32Array(F32.buffer);
