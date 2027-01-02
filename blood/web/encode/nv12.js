// Pictures as the bytes an encoder takes (NV12: a byte of brightness for each pixel, two of colour for each four), made on
// the graphics card: what is read back is then 1.5 bytes for a pixel and not 4, and the processor turns nothing round.
// The colours are Rec. 709 in the narrow range of a video, as the browser's own encoder writes those of a canvas.

const SHADER = /* wgsl */ `
@group(0) @binding(0) var image: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> bytes: array<u32>;
override WIDTH: u32;
override HEIGHT: u32;

fn colour(x: u32, y: u32) -> vec3f { return textureLoad(image, vec2u(x, y), 0).rgb; }

fn byteAt(at: u32) -> u32 {
	let pixels = WIDTH * HEIGHT;
	if (at < pixels) {
		return u32(round(16.0 + 219.0 * dot(colour(at % WIDTH, at / WIDTH), vec3f(0.2126, 0.7152, 0.0722))));
	}
	if (at >= pixels + pixels / 2) { return 0; }
	let x = (at - pixels) % WIDTH / 2 * 2;
	let y = (at - pixels) / WIDTH * 2;
	let c = (colour(x, y) + colour(x + 1, y) + colour(x, y + 1) + colour(x + 1, y + 1)) / 4.0;
	let bright = dot(c, vec3f(0.2126, 0.7152, 0.0722));
	let apart = select((c.b - bright) / 1.8556, (c.r - bright) / 1.5748, at % 2 == 1);
	return u32(round(128.0 + 224.0 * apart));
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
	let at = id.x * 4;
	if (id.x >= arrayLength(&bytes)) { return; }
	bytes[id.x] = byteAt(at) | (byteAt(at + 1) << 8) | (byteAt(at + 2) << 16) | (byteAt(at + 3) << 24);
}
`;

export class Nv12 {
	#device;
	#size;
	#texture;
	#made;
	#free;
	#all;
	#pipeline;
	#group;

	/** Pictures of `width` by `height`, both even; `most` of them may wait to be read at once. */
	constructor(device, { width, height, most = 1 }) {
		this.#device = device;
		this.#size = [width, height];
		this.length = (width * height * 3) / 2;
		const size = Math.ceil(this.length / 4) * 4;
		const module = device.createShaderModule({ code: SHADER });
		this.#pipeline = device.createComputePipeline({ layout: "auto", compute: { module, entryPoint: "main", constants: { WIDTH: width, HEIGHT: height } } });
		this.#texture = device.createTexture({ size: [width, height], format: "rgba8unorm", usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
		this.#made = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
		this.#all = Array.from({ length: most }, () => device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
		this.#free = [...this.#all];
		this.#group = device.createBindGroup({ layout: this.#pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: this.#texture.createView() }, { binding: 1, resource: { buffer: this.#made } }] });
	}

	/**
	 * Takes a canvas or a VideoFrame as it is now: it may be drawn on again at once. Answers a promise of
	 * `{ bytes, letGo() }`; the bytes lie in the card's own memory for reading and are gone after `letGo`.
	 */
	async read(image) {
		const [width, height] = this.#size;
		const device = this.#device;
		const buffer = this.#free.pop();
		if (!buffer) throw Error("Too many pictures wait to be read.");
		device.queue.copyExternalImageToTexture({ source: image }, { texture: this.#texture }, [width, height]);
		const encoder = device.createCommandEncoder();
		const pass = encoder.beginComputePass();
		pass.setPipeline(this.#pipeline);
		pass.setBindGroup(0, this.#group);
		pass.dispatchWorkgroups(Math.ceil(this.length / 4 / 256));
		pass.end();
		encoder.copyBufferToBuffer(this.#made, 0, buffer, 0, buffer.size);
		device.queue.submit([encoder.finish()]);
		await buffer.mapAsync(GPUMapMode.READ);
		return {
			bytes: new Uint8Array(buffer.getMappedRange(), 0, this.length),
			letGo: () => {
				buffer.unmap();
				this.#free.push(buffer);
			},
		};
	}

	close() {
		this.#texture.destroy();
		for (const buffer of [this.#made, ...this.#all]) buffer.destroy();
	}
}

const tried = new WeakMap();
/**
 * Whether this card reads canvases right: with some, software ones among them, what is drawn on one is an empty picture
 * somewhere else, without any error. So both kinds of canvas are tried once.
 */
export function readsRight(device) {
	if (!tried.has(device)) tried.set(device, tryOut(device).catch(() => false));
	return tried.get(device);
}

async function tryOut(device) {
	const plain = new OffscreenCanvas(16, 16);
	const ink = plain.getContext("2d");
	ink.fillStyle = "rgb(200 120 60)";
	ink.fillRect(0, 0, 16, 16);
	const drawn = new OffscreenCanvas(16, 16);
	const context = drawn.getContext("webgpu");
	context.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: "opaque" });
	const encoder = device.createCommandEncoder();
	encoder.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), clearValue: { r: 200 / 255, g: 120 / 255, b: 60 / 255, a: 1 }, loadOp: "clear", storeOp: "store" }] }).end();
	device.queue.submit([encoder.finish()]);
	const reader = new Nv12(device, { width: 16, height: 16 });
	try {
		for (const canvas of [drawn, plain]) {
			const { bytes, letGo } = await reader.read(canvas);
			const isRight = [[0, 130], [255, 130], [256, 94], [257, 166]].every(([at, value]) => Math.abs(bytes[at] - value) <= 1);
			letGo();
			if (!isRight) return false;
		}
		return true;
	} finally {
		reader.close();
		context.unconfigure();
	}
}
