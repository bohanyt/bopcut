// Joins the frame reader to the drawer: what `web/frame/read.js` answers becomes the frame that
// `web/gpu/drawer.js` takes. Every name here is one of `reel/README.md`.
//
// The reader keeps one object for each row of its tables and writes into it again for the next frame. So does
// this: one object for each of the reader's, made the first time it is seen. A frame that has as many rows as
// the frames before it makes nothing new.

/** A stand-in for a source nobody has: see-through. */
const NOTHING = { color: 0 };

/**
 * The settings of a thing as the drawer reads them: `settings.intensity` in place of
 * `settings.get("intensity")`. A value is looked up once a frame.
 */
const AS_FIELDS = {
	get(view, name) {
		if (typeof name !== "string") return undefined;
		if (view.stamp !== view.join.stamp) {
			view.values.clear();
			view.stamp = view.join.stamp;
		}
		let value = view.values.get(name);
		if (value === undefined && !view.values.has(name)) {
			value = view.settings.get(name);
			view.values.set(name, value);
		}
		return value;
	},
	has(view, name) {
		return typeof name === "string" && view.settings.has(name);
	},
	ownKeys(view) {
		return Object.keys(view.settings.all());
	},
	getOwnPropertyDescriptor(view, name) {
		if (typeof name !== "string" || !view.settings.has(name)) return undefined;
		return { value: view.settings.get(name), enumerable: true, configurable: true, writable: false };
	},
};

export class Join {
	/** Goes up with each frame joined: what was looked up for the last one is forgotten. */
	stamp = 0;
	/** How many objects it has made so far. It stays where it is while frames keep their shape. */
	made = 0;
	/** What the last frame named and nobody could give: sources, and frames that are a 3D space. */
	left = { sources: 0, spaces: 0 };
	#sources;
	#isClear;
	#of = new WeakMap();
	/** The frame of the reader whose layers are joined now. */
	#within = null;
	/** What is kept of the picture of the layer that is joined now. */
	#cut = null;

	/**
	 * `sources` says where pictures come from. Each answers a source of the drawer (`{ image, slot, version }`,
	 * `{ texture }`, `{ pixels }`, `{ color }`) or nothing when there is none yet:
	 *   begin()          is told that a frame begins, before anything of it is asked
	 *   layer(layer, frame)  for a layer of the reader: its `source`, `name`, `time`, `settings`, `typed`, `words` … say
	 *                    what; `frame` is the frame of the reader it stands in. Where the frame does not say how large
	 *                    the layer is, as for a text, the source says it: `size`, in pixels of that frame.
	 *                    A source that says a size is drawn at that size in any case. One that has `blur`, a list of
	 *                    sources, is another one in the course of a motion blur: see README.md of `gpu`. With just one
	 *                    in it the layer is in its place all that time, and is drawn once
	 *   picture(picture) for a picture of a blurred background: `kind`, `name`, `time`
	 *   space(frame, layer)  for a frame whose layers stand in one 3D space; `layer` is the compound clip it is, or null
	 *   cutout(layer, settings, source)  for a layer with the effect `cutout`: `{ source, mask }`, its picture and what
	 *                    is kept of it, of one moment; `mask` null when it cannot be read; nothing while they are not there
	 *   hasLetters(layer)  whether the fonts of the masks of a compound clip are here: until then it has no picture
	 *   lut(mediaId)     is told each colour table an effect names
	 */
	/** `isClear`: the frame itself gets no background. One inside it, of a compound clip, keeps its own. */
	constructor(sources = {}, isClear = false) {
		this.#sources = sources;
		this.#isClear = isClear;
	}

	/** The frame for the drawer of a frame the reader answered. It holds until the next call. */
	frame(read) {
		this.stamp++;
		this.left.sources = 0;
		this.left.spaces = 0;
		this.#sources.begin?.();
		const frame = this.#frame(read, null);
		if (this.#isClear) frame.background = null;
		return frame;
	}

	/** One layer of the reader for the drawer, by itself: `within` is the frame it stands in. Nothing without a picture. */
	one(read, within) {
		const outside = this.#within;
		this.#within = within;
		const layer = this.#layer(read, false);
		this.#within = outside;
		return layer;
	}

	#kept(of, make) {
		let out = this.#of.get(of);
		if (!out) {
			out = make(this, of);
			this.#of.set(of, out);
			this.made++;
		}
		return out;
	}

	#frame(read, within) {
		const f = this.#kept(read, newFrame);
		f.width = read.width;
		f.height = read.height;
		f.items.length = 0;
		if (read.isSpace) {
			// Who draws the space hands its picture over; it fills the canvas.
			const source = this.#sources.space?.(read, within) ?? null;
			f.background = this.#background(read, f);
			if (!source) {
				this.left.spaces++;
				return f;
			}
			f.whole.source = source;
			f.whole.size[0] = read.width;
			f.whole.size[1] = read.height;
			f.items.push(f.only);
			// What works on the whole picture comes after it.
			for (const item of read.items) if (item.kind === "adjust") f.items.push(this.#item(item));
			return f;
		}
		f.background = this.#background(read, f);
		const outside = this.#within;
		for (const item of read.items) {
			// A compound clip among the items joins its own frame; after it this one goes on.
			this.#within = read;
			const out = this.#item(item);
			if (out) f.items.push(out);
		}
		this.#within = outside;
		return f;
	}

	#background(read, f) {
		const back = read.background;
		if (!back) return null;
		if (back.kind === "color") return back.color;
		if (back.kind === "css") return back.css;
		f.blurred.intensity = back.intensity;
		f.blurred.pictures.length = 0;
		for (const picture of back.pictures) {
			const source = this.#sources.picture?.(picture) ?? null;
			if (source) f.blurred.pictures.push(source);
			else this.left.sources++;
		}
		return f.blurred;
	}

	#item(read) {
		const item = this.#kept(read, newItem);
		item.layer = item.adjust = item.transition = null;
		if (read.kind === "layer") {
			item.layer = this.#layer(read.layer, false);
			return item.layer ? item : null;
		}
		if (read.kind === "adjust") {
			item.adjust = this.#effect(read.effect);
			return item;
		}
		const t = item.mix;
		t.kind = read.transition;
		t.share = read.share;
		t.numbers = read.numbers;
		t.from = this.#layer(read.from, true);
		t.to = this.#layer(read.to, true);
		item.transition = t;
		return item;
	}

	/** A layer, or nothing when it has no picture. `always`: a see-through one in its place. */
	#layer(read, always) {
		const layer = this.#kept(read, newLayer);
		let source = null;
		let mask = null;
		if (read.source === "scene" && read.frame && !read.frame.isSpace) {
			layer.inner.frame = this.#frame(read.frame, read);
			source = layer.inner;
		} else if (read.source === "scene" && read.frame) {
			source = this.#sources.space?.(read.frame, read) ?? null;
			if (!source) this.left.spaces++;
		} else {
			source = this.#sources.layer?.(read, this.#within) ?? null;
			const cut = this.#sources.cutout && read.look.effects.find((effect) => effect.kind === "cutout");
			if (cut) {
				const pair = this.#sources.cutout(read, cut.settings, source);
				source = pair?.source ?? null;
				mask = pair?.mask ?? null;
			}
			if (!source) this.left.sources++;
		}
		if (source && read.source === "scene" && this.#sources.hasLetters?.(read) === false) {
			source = null;
			this.left.sources++;
		}
		if (!source && !always) return null;
		layer.source = source ?? NOTHING;
		const shape = read.source === "image" && source?.image ? read.settings?.get("box.shape", null) : null;
		const isBoxed = shape > 0 && read.width > 0 && read.height > 0;
		if (isBoxed) layer.source = this.#boxed(layer, source, read);
		// A source that says its size is drawn at that size: a text, or a shape whose line reaches out of its box.
		if (source?.size && !isBoxed) layer.size = source.size;
		else if (read.width === null || read.height === null) layer.size = undefined;
		else {
			layer.box[0] = read.width;
			layer.box[1] = read.height;
			layer.size = layer.box;
		}
		layer.blend = read.blend ?? "normal";
		layer.kind = read.source === "text" ? "text" : undefined;
		// The look now, and after it those of a motion blur, which the drawer averages in its place.
		this.#cut = mask;
		layer.looks.length = 0;
		layer.looks.push(this.#look(read.look));
		// A picture that is blurred already, and stands still, is drawn once.
		if (source?.blur?.length !== 1) for (const look of read.motion) layer.looks.push(this.#look(look));
		return layer;
	}

	/** An image that stands in a box of another shape, in its middle: cut off at the edges, or whole. */
	#boxed(layer, source, read) {
		const { image } = source;
		const own = (image.displayWidth ?? image.naturalWidth ?? image.width) / (image.displayHeight ?? image.naturalHeight ?? image.height);
		const shape = read.width / read.height;
		const boxed = (layer.boxed ??= { image: null, slot: null, version: 0, crop: [0, 0, 1, 1] });
		boxed.image = image;
		boxed.slot = source.slot ?? image;
		boxed.version = source.version;
		if (read.settings.get("box.fit", "cover") !== "contain") {
			const [w, h] = own > shape ? [shape / own, 1] : [1, own / shape];
			const crop = boxed.crop;
			[crop[0], crop[1], crop[2], crop[3]] = [(1 - w) / 2, (1 - h) / 2, w, h];
			return boxed;
		}
		// Whole, with nothing around it, but its effects and masks work on the box: so it is a frame of its own.
		const inside = (layer.around ??= { frame: { width: 0, height: 0, background: null, items: [{ layer: { source, size: [0, 0], blend: "normal", kind: undefined, looks: [newLook()] }, adjust: null, transition: null }] } });
		const { frame } = inside;
		[frame.width, frame.height] = [read.width, read.height];
		const whole = frame.items[0].layer;
		whole.source = source;
		// Shares of the image as shares of the box around it.
		const [w, h] = own > shape ? [1, own / shape] : [shape / own, 1];
		inside.part = [(1 - w) / 2, (1 - h) / 2, w, h];
		[whole.size[0], whole.size[1]] = own > shape ? [read.width, read.width / own] : [read.height * own, read.height];
		return inside;
	}

	#look(read) {
		const look = this.#kept(read, newLook);
		look.x = read.x;
		look.y = read.y;
		look.turn = read.turn;
		look.scaleX = read.scaleX;
		look.scaleY = read.scaleY;
		look.opacity = read.opacity;
		look.effects.length = 0;
		for (const effect of read.effects) look.effects.push(this.#effect(effect));
		look.masks.length = 0;
		for (const mask of read.masks) look.masks.push(this.#mask(mask));
		return look;
	}

	#effect(read) {
		const effect = this.#kept(read, newEffect);
		effect.kind = read.kind;
		effect.seconds = read.seconds ?? 0;
		effect.source = read.kind === "cutout" ? this.#cut : null;
		if (read.kind === "erase" && effect.settings.fill === "behind") {
			const plate = this.#sources.plate?.(effect.settings.plate);
			if (plate === null) this.left.sources++;
			effect.source = plate || null;
		}
		if (read.kind === "lut" && this.#sources.lut) {
			const id = effect.settings.mediaId;
			if (id) this.#sources.lut(id);
		}
		return effect;
	}

	#mask(read) {
		const mask = this.#kept(read, newMask);
		mask.kind = read.kind;
		mask.mode = read.mode;
		return mask;
	}
}

const fields = (join, settings) => new Proxy({ join, settings, stamp: -1, values: new Map() }, AS_FIELDS);

function newFrame() {
	const whole = { source: null, size: [0, 0], blend: "normal", kind: undefined, looks: [{ x: 0, y: 0, turn: 0, scaleX: 1, scaleY: 1, opacity: 1, effects: [], masks: [] }] };
	return { width: 0, height: 0, background: null, items: [], blurred: { pictures: [], intensity: 0 }, whole, only: { layer: whole, adjust: null, transition: null } };
}
const newItem = () => ({ layer: null, adjust: null, transition: null, mix: { kind: "", numbers: null, share: 0, from: null, to: null } });
const newLayer = () => ({ source: null, size: undefined, blend: "normal", kind: undefined, looks: [], box: [0, 0], inner: { frame: null } });
const newLook = () => ({ x: 0, y: 0, turn: 0, scaleX: 1, scaleY: 1, opacity: 1, effects: [], masks: [] });
const newEffect = (join, read) => ({ kind: "", settings: fields(join, read.settings), seconds: 0, source: null });
const newMask = (join, read) => ({ kind: "", mode: "add", settings: fields(join, read.settings) });
