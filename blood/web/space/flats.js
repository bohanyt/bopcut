// The pictures of flat clips on their way from the drawer into a space. The drawer has them as textures of WebGPU, and
// three.js draws with WebGL: a texture is copied to a canvas and taken from there, all on the graphics card. With cards
// where a canvas arrives empty its bytes are read back, which takes a moment: then a picture is there one round later.

/** Pictures that nobody asked for in so many frames are let go of. */
const KEEP = 30;

/** What makes the picture of a layer another one, as a text, and whether a video is in it. */
export function contentOf(layer) {
	let hasVideo = false;
	const settings = (one) => one.settings.all();
	const looks = ({ scaleX, scaleY, effects, masks }) => [scaleX, scaleY, effects.map((each) => [each.kind, each.seconds, settings(each)]), masks.map((each) => [each.kind, each.mode, settings(each)])];
	const inner = (look) => [look.x, look.y, look.z, look.turn, look.turnX, look.turnY, look.opacity, looks(look), settings(look), look.seconds];
	const of = (each, isOutside) => {
		if (each.source === "video") hasVideo = true;
		const { letters } = each;
		const said = [each.source, each.name, each.time, each.width, each.height, each.seconds, each.duration, each.typed, letters && Object.values(letters), each.words.map((word) => Object.values(word)), settings(each)];
		return [...said, isOutside ? looks(each.look) : [each.blend, inner(each.look), each.motion.map(inner)], each.frame && frame(each.frame)];
	};
	const frame = ({ width, height, isSpace, background, items }) => {
		if (background?.pictures.some(({ kind }) => kind === "video")) hasVideo = true;
		return [width, height, isSpace, background, items.map((item) => [item.kind, item.transition, item.share, item.numbers, item.effect && [item.effect.kind, item.effect.seconds, settings(item.effect)], ...[item.layer, item.from, item.to].map((each) => each && of(each, false))])];
	};
	return { key: JSON.stringify(of(layer, true)), hasVideo };
}

/** Things by a name, several under one name when a frame has it more than once. */
export class Shelf {
	#all = new Map();
	#stamp = 0;
	#letGo;

	constructor(letGo) {
		this.#letGo = letGo;
	}

	/** A frame begins: what was used in the last one can be written again. */
	begin() {
		this.#stamp++;
		for (const [name, list] of this.#all) {
			const kept = list.filter((entry) => {
				if (this.#stamp - entry.stamp <= KEEP) return true;
				this.#letGo(entry);
				return false;
			});
			if (kept.length === 0) this.#all.delete(name);
			else if (kept.length !== list.length) this.#all.set(name, kept);
		}
	}

	/** The entry of this name that has `key` already, else one that is free in this frame, else a new one. It stays `longer` frames more than others. */
	take(name, key, make, longer = 0) {
		if (!this.#all.has(name)) this.#all.set(name, []);
		const list = this.#all.get(name);
		let entry = list.find((each) => each.key === key) ?? list.find((each) => each.stamp !== this.#stamp);
		if (!entry) list.push((entry = make()));
		entry.stamp = this.#stamp + longer;
		return entry;
	}

	/** Lets go of what was taken for later and not since. */
	letGoSoon() {
		for (const [name, list] of this.#all) {
			const kept = list.filter((entry) => entry.stamp <= this.#stamp);
			for (const entry of list) if (!kept.includes(entry)) this.#letGo(entry);
			if (kept.length) this.#all.set(name, kept);
			else this.#all.delete(name);
		}
	}

	clear() {
		for (const entry of [...this.#all.values()].flat()) this.#letGo(entry);
		this.#all.clear();
	}
}

/** Whether two lists of points are the same. */
function areEqual(one, other) {
	const [a, b] = [one, other].map(({ buffer }) => new Uint32Array(buffer));
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

let made = 0;

export class Flats {
	#given;
	#device = null;
	#isRead = false;
	#shelf = new Shelf((entry) => {
		entry.isGone = true;
		entry.keep?.texture.destroy();
		entry.context?.unconfigure();
	});
	#waits = new Set();

	constructor(given) {
		this.#given = given;
	}

	/** `isRead`: canvases of this device arrive empty, so bytes are read back. */
	use(device, isRead) {
		this.#shelf.clear();
		this.#device = device;
		this.#isRead = isRead;
	}

	begin() {
		this.#shelf.begin();
	}

	get waiting() {
		return this.#waits.size > 0;
	}

	get waits() {
		return [...this.#waits];
	}

	/**
	 * The picture of `layer` in `frame`: `{ take, version, size, used }`, `size` in pixels of the frame, or null while it
	 * is on its way. `key` says what makes it another one; `isLive`: it can be another one with the same key. `used()`
	 * says that it was drawn: with `exact` a live one that is asked for after that is drawn anew. For a space that shows soon
	 * `flat` draws it in place of the player, and it stays `longer` frames.
	 */
	picture(name, layer, frame, scale, key, isLive, flat = this.#given.flat, longer = 0) {
		const { exact } = this.#given;
		// A picture or a text by itself is the same one whatever frames of videos come: in a scene with a video that is each time.
		const came = this.#given.arrived(!isLive && layer.source !== "scene");
		const entry = this.#shelf.take(name, key, () => ({ id: ++made, key: null, stamp: 0, arrived: -1, keep: null, context: null, bytes: null, read: null, isStale: false, isUsed: false, isSet: false, picture: { take: () => this.#image(entry), version: "", size: [0, 0], used: () => (entry.isUsed = true) }, versions: 0, isGone: false }), longer);
		const isSame = entry.key === key && entry.arrived === came;
		const isFresh = isSame && !(isLive && (!exact || entry.isUsed));
		if (isFresh && (!this.#isRead || entry.bytes)) return entry.picture;
		if (isFresh && entry.read) return null;
		const drawn = flat(layer, frame, scale, entry.keep);
		if (!drawn) {
			entry.key = null;
			return null;
		}
		entry.keep = drawn;
		entry.key = key;
		entry.arrived = came;
		entry.isUsed = false;
		if (!this.#isRead) {
			this.#renew(entry, drawn.width, drawn.height);
			return entry.picture;
		}
		if (exact) {
			entry.bytes = null;
			this.#readBack(entry);
			return null;
		}
		// The preview shows the last one until the next has come, and asks once more when that is another one.
		if (entry.read) entry.isStale = true;
		else this.#readBack(entry);
		return entry.bytes ? entry.picture : null;
	}

	#renew(entry, width, height) {
		entry.picture.version = `${entry.id} ${++entry.versions}`;
		entry.picture.size = [width, height];
	}

	/** The image of an entry, for WebGL to take at once: a canvas is empty again after this task. */
	#image(entry) {
		if (this.#isRead) return entry.bytes;
		const { texture } = entry.keep;
		entry.context ??= new OffscreenCanvas(1, 1).getContext("webgpu");
		const { canvas } = entry.context;
		if (canvas.width !== texture.width || canvas.height !== texture.height || !entry.isSet) {
			[canvas.width, canvas.height] = [texture.width, texture.height];
			entry.context.configure({ device: this.#device, format: "rgba8unorm", alphaMode: "premultiplied", usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
			entry.isSet = true;
		}
		const encoder = this.#device.createCommandEncoder();
		encoder.copyTextureToTexture({ texture }, { texture: entry.context.getCurrentTexture() }, [texture.width, texture.height]);
		this.#device.queue.submit([encoder.finish()]);
		return canvas;
	}

	#readBack(entry) {
		const { exact, changed } = this.#given;
		const device = this.#device;
		const { texture, width: across, height: down } = entry.keep;
		const { width, height } = texture;
		const row = Math.ceil((width * 4) / 256) * 256;
		const buffer = device.createBuffer({ size: row * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
		const encoder = device.createCommandEncoder();
		encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: row }, [width, height]);
		device.queue.submit([encoder.finish()]);
		const read = {};
		entry.read = read;
		const wait = (async () => {
			try {
				await buffer.mapAsync(GPUMapMode.READ);
				if (entry.read !== read || entry.isGone) return;
				const from = new Uint8Array(buffer.getMappedRange());
				const data = new Uint8Array(width * height * 4);
				for (let y = 0; y < height; y++) data.set(from.subarray(y * row, y * row + width * 4), y * width * 4);
				const { bytes } = entry;
				const isSame = bytes && bytes.width === width && bytes.height === height && areEqual(bytes.data, data);
				if (!isSame) {
					entry.bytes = { data, width, height };
					this.#renew(entry, across, down);
				}
				const { isStale } = entry;
				if (isStale) [entry.isStale, entry.key] = [false, null];
				if (!exact && (!isSame || isStale)) changed();
			} catch {
				// The card was lost: all begins anew with the next one.
			} finally {
				if (entry.read === read) entry.read = null;
				buffer.destroy();
			}
		})().finally(() => this.#waits.delete(wait));
		this.#waits.add(wait);
	}

	letGoSoon() {
		this.#shelf.letGoSoon();
	}

	close() {
		this.#shelf.clear();
	}
}
