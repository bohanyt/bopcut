// One big texture with everything we draw ourselves: each text and each small picture goes in once
// and is then only copied to the screen by the graphics card.
export const LAYER_W = 4096;
export const LAYER_H = 512;
/** Eight layers are 64 MB. When they are full, the atlas starts again with what is on the screen. */
const MOST_LAYERS = 8;
const FORMAT = "rgba8unorm";

export class Atlas {
	#device;
	#places = new Map();
	#shelves = [];
	#layer = 0;
	#bottom = 0;

	constructor(device) {
		this.#device = device;
		this.texture = this.#make(1);
	}

	/** Where the pixels of `key` are, or undefined when they have to be placed first. */
	get(key) {
		return this.#places.get(key);
	}

	/** Forgets everything. */
	clear() {
		this.#places.clear();
		this.#shelves = [];
		this.#layer = 0;
		this.#bottom = 0;
	}

	/** Makes room for `key`: `{ x, y, layer, w, h }`, or null when the atlas is full. */
	place(key, w, h) {
		const shelf = this.#shelf(w, h);
		if (!shelf) return null;
		const place = { x: shelf.used, y: shelf.y, layer: shelf.layer, w, h };
		shelf.used += w + 1;
		this.#places.set(key, place);
		return place;
	}

	/** Fills a place with bytes: premultiplied RGBA. */
	write(place, bytes) {
		this.#device.queue.writeTexture(
			this.#target(place),
			bytes,
			{ bytesPerRow: place.w * 4 },
			[place.w, place.h],
		);
	}

	/** Fills a place with a canvas or bitmap of its size. */
	copy(place, source) {
		this.#device.queue.copyExternalImageToTexture(
			{ source },
			{ ...this.#target(place), premultipliedAlpha: true },
			[place.w, place.h],
		);
	}

	#target({ x, y, layer }) {
		return { texture: this.texture, origin: [x, y, layer] };
	}

	#shelf(w, h) {
		if (w > LAYER_W || h > LAYER_H) return null;
		const fits = this.#shelves.find(
			(s) => h <= s.h && s.h <= h * 1.25 && s.used + w <= LAYER_W,
		);
		if (fits) return fits;
		if (this.#bottom + h > LAYER_H) {
			if (this.#layer + 1 === MOST_LAYERS) return null;
			this.#layer++;
			this.#bottom = 0;
			if (this.#layer === this.texture.depthOrArrayLayers) this.#grow();
		}
		const shelf = { layer: this.#layer, y: this.#bottom, h, used: 0 };
		this.#bottom += h + 1;
		this.#shelves.push(shelf);
		return shelf;
	}

	#make(layers) {
		return this.#device.createTexture({
			size: [LAYER_W, LAYER_H, layers],
			format: FORMAT,
			usage:
				GPUTextureUsage.TEXTURE_BINDING |
				GPUTextureUsage.COPY_DST |
				GPUTextureUsage.COPY_SRC |
				GPUTextureUsage.RENDER_ATTACHMENT,
		});
	}

	#grow() {
		const old = this.texture;
		const layers = old.depthOrArrayLayers;
		this.texture = this.#make(layers * 2);
		const commands = this.#device.createCommandEncoder();
		commands.copyTextureToTexture({ texture: old }, { texture: this.texture }, [
			LAYER_W,
			LAYER_H,
			layers,
		]);
		this.#device.queue.submit([commands.finish()]);
		old.destroy();
	}
}
