// Reads the frames and sounds that `reel` writes. blood/reel/README.md says what every number means.
//
// What `read` answers is made once and filled again: it holds until the next `read` of the same reader.

/** The layout this file knows. The writer has the same number in reel/reel.blood. */
export const FORMAT = 2;

const MAGIC = 0x5245454c;
const WIDTH = [10, 7, 22, 16, 4, 4, 3, 1, 5, 3, 14, 5, 1, 3, 2];
const [
	FRAMES,
	ITEMS,
	LAYERS,
	LOOKS,
	EFFECTS,
	MASKS,
	SETTINGS,
	NUMBERS,
	WORDS,
	PICTURES,
	SOUNDS,
	BUSES,
	NAMES,
	POINTS,
	TEXTS,
] = WIDTH.keys();
const DIRECTORY = 6;
const BYTES = DIRECTORY + 2 * WIDTH.length;

const SOURCES = [
	"image",
	"video",
	"text",
	"sticker",
	"graphic",
	"scene",
	"other",
];
const MODES = ["add", "subtract", "intersect"];

/** The settings of one thing, looked up by name where they are. */
export class Settings {
	#reader;
	#first = 0;
	size = 0;

	constructor(reader) {
		this.#reader = reader;
	}

	/** For the reader. */
	point(first, size) {
		this.#first = first;
		this.size = size;
		return this;
	}

	#row(name) {
		const { cells, start } = this.#reader;
		for (let i = 0; i < this.size; i++) {
			const at = start[SETTINGS] + (this.#first + i) * 3;
			if (this.#reader.text(cells[at]) === name) return at;
		}
		return -1;
	}

	#value(at) {
		const { cells } = this.#reader;
		const [type, value] = [cells[at + 1], cells[at + 2]];
		if (type === 0) return value;
		if (type === 2) return value === 1;
		if (type === 4) return hexOf(value);
		const text = this.#reader.text(value);
		return type === 3 ? JSON.parse(text) : text;
	}

	has(name) {
		return this.#row(name) >= 0;
	}

	/** A number, a text, true or false, or what JSON holds. A colour comes as "#rrggbbaa". */
	get(name, otherwise) {
		const at = this.#row(name);
		return at < 0 ? otherwise : this.#value(at);
	}

	number(name, otherwise = 0) {
		const at = this.#row(name);
		const { cells } = this.#reader;
		return at >= 0 && cells[at + 1] === 0 ? cells[at + 2] : otherwise;
	}

	/** A colour as 0xRRGGBBAA; `rgbaOf` takes it apart. */
	color(name, otherwise = 0) {
		const at = this.#row(name);
		const { cells } = this.#reader;
		return at >= 0 && cells[at + 1] === 4 ? cells[at + 2] : otherwise;
	}

	/** All of them, as a new object. Not for every frame. */
	all() {
		const out = {};
		for (let i = 0; i < this.size; i++) {
			const at = this.#reader.start[SETTINGS] + (this.#first + i) * 3;
			out[this.#reader.text(this.#reader.cells[at])] = this.#value(at);
		}
		return out;
	}
}

/** The times, gains and media times of a sound. */
export class Points {
	#reader;
	#first = 0;
	count = 0;

	constructor(reader) {
		this.#reader = reader;
	}

	/** For the reader. */
	point(first, count) {
		this.#first = first;
		this.count = count;
		return this;
	}

	#cell(i, cell) {
		const { cells, start } = this.#reader;
		return cells[start[POINTS] + (this.#first + i) * 3 + cell];
	}

	time(i) {
		return this.#cell(i, 0);
	}
	gain(i) {
		return this.#cell(i, 1);
	}
	media(i) {
		return this.#cell(i, 2);
	}

	/** How loud it is at a time on the timeline. */
	gainAt(time) {
		return this.#between(time, 1);
	}
	/** Where its media is then, in ticks. */
	mediaAt(time) {
		return this.#between(time, 2);
	}

	#between(time, cell) {
		if (this.count === 0) return 0;
		let [low, high] = [0, this.count - 1];
		if (time <= this.time(low)) return this.#cell(low, cell);
		if (time >= this.time(high)) return this.#cell(high, cell);
		while (high - low > 1) {
			const middle = (low + high) >> 1;
			if (this.time(middle) <= time) low = middle;
			else high = middle;
		}
		const share = (time - this.time(low)) / (this.time(high) - this.time(low));
		const from = this.#cell(low, cell);
		return from + (this.#cell(high, cell) - from) * share;
	}
}

/** One for each buffer that is written again and again. */
export class Reader {
	cells = new Float64Array(0);
	/** The first cell of each table. */
	start = new Array(WIDTH.length).fill(0);
	#bytes = new Uint8Array(0);
	#texts = [];
	#textsSerial = -1;
	#decoder = new TextDecoder();
	#pools = WIDTH.map(() => []);
	#sounds = { serial: 0, sounds: [] };

	/**
	 * Reads a buffer that begins at byte `at` of `memory`, a multiple of 8.
	 * A frame has `items`, a list of sounds has `sounds`.
	 */
	read(memory, at = 0) {
		if (this.cells.buffer !== memory || this.cells.byteOffset !== at) {
			const room = Math.floor((memory.byteLength - at) / 8);
			this.cells = new Float64Array(memory, at, room);
			this.#bytes = new Uint8Array(memory, at);
			this.#textsSerial = -1;
		}
		const { cells } = this;
		if (cells.length < BYTES + 2 || cells[0] !== MAGIC) {
			throw Error("This is not a frame or a list of sounds");
		}
		if (cells[1] !== FORMAT) {
			throw Error(
				`These frames have format ${cells[1]} and this reader knows format ${FORMAT}: take the module and web/frame/read.js of the same version`,
			);
		}
		for (let i = 0; i < WIDTH.length; i++) this.start[i] = cells[DIRECTORY + 2 * i];
		if (cells[5] !== this.#textsSerial) {
			this.#texts.length = 0;
			this.#textsSerial = cells[5];
		}
		if (cells[2] === 1) {
			const frame = this.#frame(0);
			frame.serial = cells[4];
			return frame;
		}
		const all = this.#sounds;
		all.serial = cells[4];
		this.#list(all.sounds, 0, cells[DIRECTORY + 2 * SOUNDS + 1], this.#sound);
		return all;
	}

	/** The text of a row, or null for a cell without one. */
	text(row) {
		if (row !== row) return null;
		let text = this.#texts[row];
		if (text === undefined) {
			const at = this.start[TEXTS] + row * 2;
			const from = this.cells[BYTES] * 8 + this.cells[at];
			text = this.#decoder.decode(
				this.#bytes.subarray(from, from + this.cells[at + 1]),
			);
			this.#texts[row] = text;
		}
		return text;
	}

	/** The object of a row, made the first time. */
	#pooled(table, row, make) {
		const pool = this.#pools[table];
		while (pool.length <= row) pool.push(make(this));
		return pool[row];
	}

	#list(list, first, count, one) {
		list.length = count;
		for (let i = 0; i < count; i++) list[i] = one.call(this, first + i);
		return list;
	}

	#frame(row) {
		const f = this.#pooled(FRAMES, row, newFrame);
		const { cells } = this;
		const at = this.start[FRAMES] + row * WIDTH[FRAMES];
		f.width = cells[at];
		f.height = cells[at + 1];
		f.isSpace = cells[at + 2] === 1;
		const kind = cells[at + 3];
		f.background = kind === 0 ? null : f.back;
		f.back.kind = kind === 3 ? "blur" : kind === 2 ? "css" : "color";
		f.back.color = kind === 1 ? cells[at + 4] : 0;
		f.back.css =
			kind === 1 ? hexOf(cells[at + 4]) : kind === 2 ? this.text(cells[at + 4]) : null;
		f.back.intensity = cells[at + 5];
		this.#list(f.back.pictures, cells[at + 6], cells[at + 7], this.#picture);
		this.#list(f.items, cells[at + 8], cells[at + 9], this.#item);
		return f;
	}

	#picture(row) {
		const p = this.#pooled(PICTURES, row, newPicture);
		const at = this.start[PICTURES] + row * WIDTH[PICTURES];
		p.kind = SOURCES[this.cells[at]];
		p.name = this.text(this.cells[at + 1]);
		p.time = orNull(this.cells[at + 2]);
		return p;
	}

	#item(row) {
		const { cells } = this;
		const at = this.start[ITEMS] + row * WIDTH[ITEMS];
		const item = this.#pooled(ITEMS, row, newItem);
		const kind = cells[at];
		item.kind = kind === 0 ? "layer" : kind === 1 ? "adjust" : "transition";
		item.layer = kind === 0 ? this.#layer(cells[at + 2]) : null;
		item.clip = kind === 1 ? this.text(cells[at + 1]) : null;
		item.effect = kind === 1 ? this.#effect(cells[at + 2]) : null;
		item.transition = kind === 2 ? this.text(cells[at + 1]) : null;
		item.from = kind === 2 ? this.#layer(cells[at + 2]) : null;
		item.to = kind === 2 ? this.#layer(cells[at + 3]) : null;
		item.share = cells[at + 4];
		item.numbers.length = cells[at + 6];
		for (let i = 0; i < cells[at + 6]; i++) {
			item.numbers[i] = cells[this.start[NUMBERS] + cells[at + 5] + i];
		}
		return item;
	}

	#layer(row) {
		const l = this.#pooled(LAYERS, row, newLayer);
		const { cells } = this;
		const at = this.start[LAYERS] + row * WIDTH[LAYERS];
		l.clip = this.text(cells[at]);
		l.source = SOURCES[cells[at + 1]];
		l.name = this.text(cells[at + 2]);
		l.time = orNull(cells[at + 3]);
		l.frame = l.source === "scene" ? this.#frame(cells[at + 4]) : null;
		l.width = orNull(cells[at + 5]);
		l.height = orNull(cells[at + 6]);
		l.blend = this.text(cells[at + 7]);
		l.look = this.#look(cells[at + 8]);
		this.#list(l.motion, cells[at + 8] + 1, cells[at + 9] - 1, this.#look);
		l.settings.point(cells[at + 10], cells[at + 11]);
		l.seconds = orNull(cells[at + 12]);
		l.duration = orNull(cells[at + 13]);
		l.typed = cells[at + 14];
		const letters = this.text(cells[at + 15]);
		l.letters = letters === null ? null : l.lettersNow;
		l.lettersNow.kind = letters;
		l.lettersNow.motion = this.text(cells[at + 16]);
		l.lettersNow.share = cells[at + 17];
		l.lettersNow.step = cells[at + 18];
		l.lettersNow.leaves = cells[at + 19] === 1;
		this.#list(l.words, cells[at + 20], cells[at + 21], this.#word);
		return l;
	}

	#look(row) {
		const look = this.#pooled(LOOKS, row, newLook);
		const { cells } = this;
		const at = this.start[LOOKS] + row * WIDTH[LOOKS];
		look.x = cells[at];
		look.y = cells[at + 1];
		look.z = cells[at + 2];
		look.turn = cells[at + 3];
		look.turnX = cells[at + 4];
		look.turnY = cells[at + 5];
		look.scaleX = cells[at + 6];
		look.scaleY = cells[at + 7];
		look.opacity = cells[at + 8];
		this.#list(look.effects, cells[at + 9], cells[at + 10], this.#effect);
		this.#list(look.masks, cells[at + 11], cells[at + 12], this.#mask);
		look.settings.point(cells[at + 13], cells[at + 14]);
		look.seconds = orNull(cells[at + 15]);
		return look;
	}

	#effect(row) {
		const effect = this.#pooled(EFFECTS, row, newEffect);
		const { cells } = this;
		const at = this.start[EFFECTS] + row * WIDTH[EFFECTS];
		effect.kind = this.text(cells[at]);
		effect.settings.point(cells[at + 1], cells[at + 2]);
		effect.seconds = orNull(cells[at + 3]);
		return effect;
	}

	#mask(row) {
		const mask = this.#pooled(MASKS, row, newMask);
		const { cells } = this;
		const at = this.start[MASKS] + row * WIDTH[MASKS];
		mask.kind = this.text(cells[at]);
		mask.mode = MODES[cells[at + 1]];
		mask.settings.point(cells[at + 2], cells[at + 3]);
		return mask;
	}

	#word(row) {
		const word = this.#pooled(WORDS, row, newWord);
		const at = this.start[WORDS] + row * WIDTH[WORDS];
		word.text = this.text(this.cells[at]);
		word.isKey = this.cells[at + 1] === 1;
		word.isSpoken = this.cells[at + 2] === 1;
		word.shown = this.cells[at + 3];
		word.isCut = this.cells[at + 4] === 1;
		return word;
	}

	#sound(row) {
		const s = this.#pooled(SOUNDS, row, newSound);
		const { cells } = this;
		const at = this.start[SOUNDS] + row * WIDTH[SOUNDS];
		s.clip = this.text(cells[at]);
		s.source = cells[at + 1] === 0 ? "media" : "library";
		s.name = this.text(cells[at + 2]);
		s.start = cells[at + 3];
		s.duration = cells[at + 4];
		s.keepsPitch = cells[at + 5] === 1;
		s.settings.point(cells[at + 6], cells[at + 7]);
		this.#list(s.within, cells[at + 8], cells[at + 9], this.#name);
		this.#list(s.buses, cells[at + 10], cells[at + 11], this.#bus);
		s.points.point(cells[at + 12], cells[at + 13]);
		return s;
	}

	#bus(row) {
		const bus = this.#pooled(BUSES, row, newBus);
		const { cells } = this;
		const at = this.start[BUSES] + row * WIDTH[BUSES];
		bus.track = this.text(cells[at]);
		this.#list(bus.within, cells[at + 1], cells[at + 2], this.#name);
		bus.settings.point(cells[at + 3], cells[at + 4]);
		return bus;
	}

	#name(row) {
		return this.text(this.cells[this.start[NAMES] + row]);
	}
}

const orNull = (x) => (x === x ? x : null);

const newFrame = () => ({
	serial: 0,
	width: 0,
	height: 0,
	isSpace: false,
	background: null,
	back: { kind: "color", color: 0, css: null, intensity: 0, pictures: [] },
	items: [],
});
const newPicture = () => ({ kind: "image", name: "", time: null });
const newItem = () => ({
	kind: "layer",
	layer: null,
	clip: null,
	effect: null,
	transition: null,
	from: null,
	to: null,
	share: 0,
	numbers: [],
});
const newLayer = (reader) => ({
	clip: "",
	source: "image",
	name: null,
	time: null,
	frame: null,
	width: null,
	height: null,
	blend: "normal",
	look: null,
	motion: [],
	settings: new Settings(reader),
	seconds: null,
	duration: null,
	typed: 1,
	letters: null,
	lettersNow: { kind: null, motion: null, share: 0, step: 0, leaves: false },
	words: [],
});
const newLook = (reader) => ({
	x: 0,
	y: 0,
	z: 0,
	turn: 0,
	turnX: 0,
	turnY: 0,
	scaleX: 1,
	scaleY: 1,
	opacity: 1,
	effects: [],
	masks: [],
	settings: new Settings(reader),
	seconds: null,
});
const newEffect = (reader) => ({
	kind: "",
	settings: new Settings(reader),
	seconds: null,
});
const newMask = (reader) => ({
	kind: "",
	mode: "add",
	settings: new Settings(reader),
});
const newWord = () => ({ text: "", isKey: false, isSpoken: false, shown: 1, isCut: false });
const newSound = (reader) => ({
	clip: "",
	source: "media",
	name: "",
	start: 0,
	duration: 0,
	keepsPitch: true,
	settings: new Settings(reader),
	within: [],
	buses: [],
	points: new Points(reader),
});
const newBus = (reader) => ({
	track: "",
	within: [],
	settings: new Settings(reader),
});

/** A colour as "#rrggbbaa". */
export const hexOf = (color) => `#${color.toString(16).padStart(8, "0")}`;

/** Writes red, green, blue and opacity to `out`, each from 0 to 1; the colours times the opacity when `isPremultiplied`. */
export function rgbaOf(color, out, isPremultiplied = false) {
	const alpha = (color % 256) / 255;
	const share = (isPremultiplied ? alpha : 1) / 255;
	out[0] = Math.floor(color / 0x1000000) * share;
	out[1] = (Math.floor(color / 0x10000) % 256) * share;
	out[2] = (Math.floor(color / 0x100) % 256) * share;
	out[3] = alpha;
	return out;
}

/** The memory of a module that an answer is copied to. It grows when an answer doesn't fit. */
export class Room {
	#wasm;
	#cells = 0;
	at = 0;

	constructor(wasm) {
		this.#wasm = wasm;
	}

	/**
	 * `ask` calls an export with the place and the number of cells of the room, and answers what it does.
	 * True when the room holds something new, false when it is what the room had, null when there is no such scene.
	 */
	fill(ask) {
		let size = ask(this.at, this.#cells) >>> 0;
		if (size === 0xffffffff) return null;
		if (size > this.#cells) {
			this.free();
			this.#cells = Math.max(size * 2, 1024);
			this.at = this.#wasm.blood_alloc(this.#cells * 8, 16) >>> 0;
			if (!this.at) throw Error("No room in the memory of the module");
			size = ask(this.at, this.#cells) >>> 0;
		}
		return size > 0;
	}

	free() {
		const { at } = this;
		const size = this.#cells * 8;
		this.at = 0;
		this.#cells = 0;
		try {
			if (at) this.#wasm.blood_free(at, size);
		} catch (error) {
			// A module that trapped traps again at every call. Its memory goes with it.
			if (!(error instanceof WebAssembly.RuntimeError)) throw error;
		}
	}
}
