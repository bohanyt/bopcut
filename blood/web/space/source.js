// Who draws 3D for the player: `Show.open({ …, space: space3d })`. It draws the 3D models that stand alone, and whole
// spaces with models and flat clips in them. What is asked of it, and what it gets, is in web/sources/README.md, "A
// source of its own: 3D". three.js, and all that draws with it, is loaded when the first model or space is asked for.
//
// A picture depends on the files, the settings and the clocks of its clips and on nothing else: not on what was drawn
// before. The same moment is the same picture in a preview of that size and in an export.

import { Flats, Shelf, contentOf } from "./flats.js";
import { lettersOf } from "./letters/place.js";
import { aboveAndBelow, pointsOf } from "./photo.js";
import { Made, hasCaster, kindsOf, thingsFor, wordsOf } from "./kinds.js";
import { atMoment, depthOf, isTool, nearness, sceneOf, unitsPerPixel, withPictures } from "./scene.js";
import { animationClock, animationTime, isModel, modelOf, shownOf, sizeOf } from "./settings.js";

/** No side of the picture of a model alone has more pixels than this, and none of a flat clip more than that. */
const MOST = 2048;
const MOST_FLAT = 8192;
/** The picture of a model alone is drawn in steps of this size: a clip that grows is not another size in each frame. */
const LADDER = 2 ** 0.25;
/** A flat clip near the camera is drawn larger, up to so many times, so that it stays sharp. */
const LARGEST = 4;
/** A model alone that turns while the shutter is open is drawn at so many moments at most. */
const MOMENTS = 32;
/** Where it goes from place to place meanwhile as well, they make so many pictures, each the mean of its share. */
const PARTS = 8;
/** A graphics card that is lost this often is not asked again. */
const TRIES = 3;
/** What was made ready for a picture to come stays for so many frames more than other things do. */
const EARLY = 240;
/** So many objects are got ready at once, or more where that would take more turns than this. */
const FEW = 3;
const MOST_TURNS = 10;

export const space3d = (given) => new Space3d(given);

const isText = (layer) => layer.source === "text" && layer.settings.get("text3d.enabled", false) === true;
const isSolid = (layer) => isModel(layer) || isText(layer);
const newLook = () => ({ x: 0, y: 0, z: 0, turn: 0, turnX: 0, turnY: 0, scaleX: 1, scaleY: 1, opacity: 1, effects: [], masks: [] });

export class Space3d {
	/** What could not be shown and why, in plain words: `{ name, problem }`. */
	notes = [];
	/** What had to be made in the middle of drawing, in words, since somebody emptied the list. */
	firsts = [];
	/** How many pictures were drawn: of models alone, and of spaces. */
	drawn = { models: 0, spaces: 0 };
	/** The camera somebody looks around with in the open scene, in place of its own (`cameraOf` of scene.js); or null. */
	view = null;
	#given;
	#device = null;
	#flats;
	#shelf = new Shelf((entry) => entry.answer.texture?.destroy());
	/** Where the pictures of a motion blur are drawn, one after the other, on their way to the card. */
	#sheet = null;
	/** Models by the name of their file, and pictures whose points a space needs. */
	#files = new Map();
	/** Goes up with each frame. */
	#frames = 0;
	/** The frame that had something in 3D last. */
	#shown = -1;
	/** Frames that what is taken now stays longer: for a picture to come. */
	#longer = 0;
	/** The words (kinds.js) of what was made for this painter: nothing of it has to be got ready again. */
	#made = new Made();
	/** What the painter had let go of when that was true. */
	#dropped = 0;
	/** The words of each space that shows, by its name, and in which frame it was asked for last. */
	#showing = new Map();
	#pointed = new Map();
	#nth = 0;
	/** The number of each model that is a text: two with the same words are two models. */
	#texts = new WeakMap();
	#waits = new Set();
	#painter = null;
	#starting = null;
	#lost = 0;
	/** Stand-ins for layers: a model in a space by itself, for its effects; two clips at a cut. Each is made once. */
	#standIns = new Map();
	/** Whether texts, shapes and emoji are painted with the quick pen now (`moves` in sources.js): what was painted so does not stay in a scene that stands still. */
	isQuick = false;
	/** The picture of each stand-in that is a model by itself. */
	#pictures = new WeakMap();
	#isClosed = false;

	/** `given`: see web/sources/README.md. */
	constructor(given) {
		this.#given = { address: () => null, changed: () => {}, exact: false, flat: () => null, standing: () => null, soon: null, arrived: () => 0, ...given };
		this.#flats = new Flats(this.#given);
	}

	/** The device of WebGPU to answer textures of. */
	use(device) {
		this.#device = device;
		this.#forgetMade();
		this.#shelf.clear();
		this.#standIns.clear();
		if (this.#painter) this.#flats.use(device, !this.#painter.takes(device));
	}

	begin() {
		this.#frames++;
		this.#shelf.begin();
		this.#flats.begin();
	}

	/** `make(entry)` writes the canvas of an entry; an entry that has `key` already is answered as it is. */
	#answer(name, key, make) {
		const entry = this.#shelf.take(name, key, newEntry, this.#longer);
		if (entry.key === key && entry.answer.texture) return entry.answer;
		entry.key = null;
		const made = make(entry);
		if (!made) return null;
		const { canvas, size, isWhole = true } = made;
		const { width, height } = canvas;
		this.#sized(entry, width, height);
		this.#device.queue.copyExternalImageToTexture({ source: canvas }, { texture: entry.answer.texture, premultipliedAlpha: true }, [width, height]);
		entry.answer.size = size;
		if (isWhole) entry.key = key;
		return entry.answer;
	}

	/** Gives the texture of an entry its size. */
	#sized({ answer }, width, height) {
		const before = answer.texture;
		if (before?.width === width && before.height === height) return;
		before?.destroy();
		answer.texture = this.#device.createTexture({ size: [width, height], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST });
		this.firsts.push(`3D picture ${width}x${height}`);
	}

	/**
	 * The picture of a layer that stands alone: `{ texture, size }`, `size` in pixels of the frame. Nothing while its file
	 * is on its way. `scale`: pixels that are drawn for one pixel of the frame. With a motion blur `blur` has the pictures
	 * of it, one after the other, where they differ, or the only one where the layer stays in its place.
	 */
	layer(layer, frame, scale = 1) {
		if (this.#pictures.has(layer)) return this.#pictures.get(layer);
		const alone = this.#alone(layer, frame, scale);
		if (!alone) return null;
		const { model, nth, settings, name, size, sharp, width, height, clock } = alone;
		const picture = (turns = null) => {
			const key = JSON.stringify([nth, width, height, sharp, turns ? turns.map(({ key }) => key) : momentsOf(model, settings, clock), settings]);
			return this.#answer(`model ${layer.clip}`, key, (entry) => {
				const canvas = turns ? (this.#sheet ??= new OffscreenCanvas(width, height)) : (entry.canvas ??= new OffscreenCanvas(width, height));
				const isDrawn = this.#drawn(name, isModel(layer) ? "This 3D model" : "This text", () => this.#painter.draw(model, settings, clock, { width, height, sharp, canvas, turns }));
				if (!isDrawn) return null;
				this.drawn.models += turns?.length ?? 1;
				this.#made.add([aloneOf(alone, turns)]);
				return { canvas, size };
			});
		};
		const { stays, parts } = this.#blurOf(layer, model, settings);
		if (!parts) {
			const only = picture();
			return only && stays ? { ...only, blur: [only] } : only;
		}
		const blur = parts.map(picture);
		return blur.every(Boolean) ? { ...blur[0], blur } : null;
	}

	/** What a layer that stands alone shows, and how large its picture is. Nothing while its file is on its way. */
	#alone(layer, frame, scale) {
		const found = isModel(layer) ? this.#modelIn(layer) : this.#textIn(layer, frame, layer.clip);
		if (!found.model || !this.#painter || !this.#device) return null;
		const { settings } = found;
		const size = sizeOf(settings.placement, frame);
		const { look } = layer;
		const seen = scale * Math.max(Math.abs(look?.scaleX ?? 1), Math.abs(look?.scaleY ?? 1), 0.05);
		const sharp = Math.min(LADDER ** Math.ceil(Math.log(seen) / Math.log(LADDER) - 1e-9), MOST / Math.max(...size));
		const [width, height] = size.map((side) => Math.max(1, Math.round(side * sharp)));
		return { ...found, size, sharp, width, height, clock: animationClock(settings, layer.seconds ?? 0) };
	}

	/**
	 * What a motion blur needs of a model alone: whether it `stays` in its place meanwhile, and the moments it is drawn at,
	 * in `parts` that make one picture each; null when it looks the same all the time.
	 */
	#blurOf({ motion }, model, settings) {
		if (!motion?.some((look) => look.settings.size > 0)) return { stays: false, parts: null };
		const placed = ({ x, y, turn, scaleX, scaleY, opacity, effects, masks }) => JSON.stringify([x, y, turn, scaleX, scaleY, opacity, effects.map((each) => [each.kind, each.settings.all()]), masks.map((each) => [each.kind, each.mode, each.settings.all()])]);
		const place = placed(motion[0]);
		const stays = motion.every((look) => placed(look) === place);
		const turns = motion.map((look) => {
			const turn = this.#turnOf(look, settings);
			return { ...turn, key: JSON.stringify([turn.said, momentsOf(model, turn.settings, turn.clock)]) };
		});
		if (turns.every(({ key }) => key === turns[0].key)) return { stays, parts: null };
		const count = stays ? 1 : Math.min(PARTS, turns.length);
		// The looks from one of these to the next show one picture, as the drawer shares them out.
		const begins = (part) => Math.ceil((part * turns.length) / count - 0.5);
		const parts = Array.from({ length: count }, (_, part) => {
			const own = turns.slice(begins(part), begins(part + 1));
			const most = Math.min(own.length, MOMENTS / count);
			return Array.from({ length: most }, (_, i) => own[Math.floor(((i + 0.5) * own.length) / most)]);
		});
		return { stays, parts };
	}

	/** The model a layer shows, or none while its file is on its way: `{ model, nth, settings, name }`. */
	#modelIn(layer) {
		const { model, nth } = this.#file(layer.name);
		return { model, nth, name: layer.name, settings: model && modelOf(layer.settings.all()) };
	}

	/** The same for a text in 3D, whose letters are its model. `own` is the name to keep them by. */
	#textIn(layer, frame, own) {
		const name = "3D text";
		if (!this.#painter) {
			this.#start().catch((e) => this.#note(name, `${NO_LETTERS}: ${e?.message ?? e}.`));
			return { model: null };
		}
		const standing = this.#given.standing(layer, frame);
		if (!standing) return { model: null };
		const values = layer.settings.all();
		// It stands in the frame as the flat text does: the camera sees just the frame.
		const settings = { ...modelOf(values), placement: "file", letters: lettersOf(values, standing, frame.height) };
		const model = this.#painter.text(own, this.#frames, settings);
		if (!this.#texts.has(model)) this.#texts.set(model, ++this.#nth);
		return { model, nth: this.#texts.get(model), name, settings };
	}

	/** Has something drawn, and answers what it did; null when it cannot be, or the card is gone. */
	#drawn(name, what, draw) {
		let done = null;
		this.#shown = this.#frames;
		const before = this.#painter.held;
		try {
			done = draw();
		} catch (e) {
			this.#note(name, `${what} cannot be drawn: ${e?.message ?? e}.`);
			return null;
		}
		const now = done && this.#painter?.held;
		for (const what in now) if (now[what] > before[what]) this.firsts.push(`${now[what] - before[what]} 3D ${what}`);
		// The files are asked for again at once, so that an export waits for them.
		if (!done) {
			const names = [...this.#files.keys()];
			this.#again();
			if (this.#lost < TRIES) for (const each of names) this.#file(each);
		}
		return done;
	}

	/** The picture of a whole space: `layer` is the compound clip it is, or null. */
	space(frame, layer, scale = 1) {
		if (!this.#painter || !this.#device) {
			this.#start().catch((e) => this.#note("3D", `${NOT_SHOWN}: ${e?.message ?? e}.`));
			return null;
		}
		const stood = this.#stands(frame, layer, scale, (name, shown, within, sharp, key, hasVideo) => this.#flats.picture(name, shown, within, sharp, key, hasVideo));
		const { space, width, height, said, pictures, isWhole, within } = stood;
		space.moments = Math.max(space.cameras.length, ...space.things.map(({ places }) => places.length));
		// Until all of it is there an export waits. What cannot come at all is left out.
		if (!isWhole && this.#given.exact && this.waiting) return null;
		const key = JSON.stringify([width, height, frame.width, frame.height, space.cameras, space.lights, space.ground, space.things.map(({ blend, casts, receives, places, drawnAt }) => [blend, casts, receives, places, drawnAt]), said]);
		const answer = this.#answer(`space ${within}`, key, () => {
			for (const thing of space.things) if (thing.hasFinish) thing.finish = (moment, canvas) => this.#finished(thing, frame, scale, moment, canvas, key);
			const done = this.#drawn("3D", "This 3D scene", () => this.#painter.space(space, { width, height, canvas: { width: frame.width, height: frame.height } }));
			if (!done || (!done.isWhole && this.#given.exact)) return null;
			this.drawn.spaces++;
			if (done.isWhole && !this.#given.exact) this.#shows(within, kindsOf(stood));
			return done;
		});
		const shown = this.#showing.get(within);
		if (shown) shown.frame = this.#frames;
		if (answer) for (const picture of pictures) picture.used();
		return answer;
	}

	/**
	 * What stands in a space, with its models and the pictures of its flat clips. `pictureOf` is asked for these as `picture`
	 * of flats.js, and gets the thing it is for last.
	 */
	#stands(frame, layer, scale, pictureOf) {
		const [width, height] = [frame.width, frame.height].map((side) => Math.max(1, Math.min(MOST_FLAT, Math.round(side * scale))));
		const space = sceneOf(frame, isSolid);
		if (!layer && this.view) space.cameras = [this.view];
		const unit = unitsPerPixel(frame.height);
		const within = layer?.clip ?? "";
		let isWhole = true;
		withPictures(space, (name) => {
			const file = this.#points(name);
			if (file.isComing) isWhole = false;
			return file.picture;
		});
		const said = [];
		const pictures = [];
		const counts = new Map();
		for (const [order, thing] of space.things.entries()) {
			const { layer: read } = thing;
			counts.set(read.clip, (counts.get(read.clip) ?? 0) + 1);
			thing.name = `${within}/${read.clip}/${counts.get(read.clip)}`;
			if (isSolid(read)) {
				const { model, nth, settings } = isModel(read) ? this.#modelIn(read) : this.#textIn(read, frame, thing.name);
				if (!model) {
					isWhole = false;
					continue;
				}
				thing.model = model;
				thing.nth = nth;
				thing.settings = settings;
				thing.clock = animationClock(thing.settings, read.seconds ?? 0);
				thing.hasFinish = read.look.effects.length > 0 || read.look.masks.length > 0;
				// How it is turned at each moment of a motion blur, and where its animation is.
				thing.turns = read.motion.some((look) => look.settings.size > 0) ? read.motion.map((look) => this.#turnOf(look, settings)) : null;
				const turned = thing.turns?.map((turn) => JSON.stringify([turn.said, momentsOf(model, turn.settings, turn.clock)]));
				// Its file has no animation, and nothing else moves: one moment is enough.
				if (turned && [turned, thing.places.map((place) => JSON.stringify(place))].every((list) => new Set(list).size === 1)) {
					thing.places.length = 1;
					thing.turns = null;
				}
				said.push([order, nth, momentsOf(model, settings, thing.clock), thing.settings, thing.hasFinish && contentOf(read).key, thing.turns && turned]);
				continue;
			}
			const shown = thing.cut ? this.#cut(thing, frame) : read;
			const hasExtra = thing.cut || read.look.effects.length > 0 || read.look.masks.length > 0;
			// Effects, masks and cuts are worked out at the frame's own size.
			const near = hasExtra ? 1 : Math.max(1, Math.min(LARGEST, Math.ceil(nearness(space.cameras[0], depthOf(space.cameras[0], atMoment(thing.places, 0, 1), unit)) / 1.2)));
			const most = Math.max(1, Math.floor(MOST_FLAT / (Math.max(read.width ?? frame.width, read.height ?? frame.height) * Math.max(Math.abs(read.look.scaleX), Math.abs(read.look.scaleY), 1) * scale)));
			const { key, hasVideo } = contentOf(shown);
			const sharp = scale * Math.min(near, most);
			const picture = pictureOf(thing.name, shown, frame, sharp, `${sharp} ${this.isQuick ? "quick " : ""}${key}`, hasVideo, thing);
			if (!picture) {
				isWhole = false;
				continue;
			}
			thing.picture = picture;
			thing.size = picture.size;
			pictures.push(picture);
			said.push([order, picture.version]);
		}
		return { space, width, height, said, pictures, isWhole, within };
	}

	/**
	 * Gets a layer ready that stands alone and shows soon, one step for each call. `work` is kept by who calls, and has nothing at first but
	 * `isBehind(words)`, which may be missing: whether these words of 3D are made for an earlier moment now. Answers "more" when a step was done, "waits" when it waits for something (`work.isReady()` says when it is
	 * there, or `changed` is called), or "done".
	 */
	soonLayer(layer, frame, scale, work) {
		work.isReady = null;
		const alone = this.#alone(layer, frame, scale);
		if (!alone) return this.waiting ? "waits" : "done";
		const { model, settings, clock, width, height, sharp } = alone;
		const turns = this.#blurOf(layer, model, settings).parts?.[0] ?? null;
		this.#forgetDropped();
		const words = aloneOf(alone, turns);
		if (!work.round && this.#made.has(words)) {
			this.#roomFor(`model ${layer.clip}`, width, height);
			return "done";
		}
		if (!work.round && isMadeBefore(work, [words])) return "waits";
		work.round ??= { words: [words], state: {} };
		return this.#goOn(work, `model ${layer.clip}`, [width, height], [model], () => this.#painter.draw(model, settings, clock, { width, height, sharp, canvas: null, turns }));
	}

	/**
	 * The same for a space, which `frame` and `layer` are as for `space`: its models and its light, and its flat clips once
	 * `isNear` says that they may be asked for. Only what was not made before is drawn for that: where a text comes into a
	 * space that shows, its picture is sent to the card and nothing else.
	 */
	soonSpace(frame, layer, scale, work, isNear) {
		const { soon } = this.#given;
		work.isReady = null;
		if (!this.#painter || !this.#device) this.#start().catch(() => {});
		if (!soon || !this.#painter || !this.#device) return this.waiting ? "waits" : "done";
		let isComing = false;
		const flat = (...asked) => {
			const made = soon.flat(...asked);
			if (made === null) isComing = true;
			return made;
		};
		const flats = (work.flats ??= new Map());
		const pictureOf = (name, shown, within, sharp, key, hasVideo, thing) => {
			// Two clips at a cut are put together when they show; the picture of what was there before is there.
			if (isNear && !thing.cut && soon.isNew(thing.layer)) {
				// Once is enough: a video would be another picture each time.
				if (!flats.has(name)) {
					const picture = this.#flats.picture(name, shown, within, sharp, key, hasVideo, flat, EARLY);
					if (picture) flats.set(name, picture);
				}
				if (flats.has(name)) return flats.get(name);
				if (isComing || this.#flats.waiting) return null;
			}
			// Its card needs other programs in another light, whatever is on it: a card beside its own is got ready.
			thing.card = `${name} soon`;
			return { ...ONE_POINT, size: [frame.width, frame.height] };
		};
		const stood = this.#stands(frame, layer, scale, pictureOf);
		const { space, width, height, isWhole, within } = stood;
		const solids = space.things.filter((thing) => isSolid(thing.layer));
		const photo = [space.lights.around?.photo?.name, space.ground?.wet?.mask].some((name) => name && this.#pointed.get(name)?.isComing);
		if (isComing || (!isWhole && (photo || this.#flats.waiting || solids.some(({ model }) => !model)) && this.waiting)) return "waits";
		space.moments = Math.max(space.cameras.length, ...space.things.map(({ places }) => places.length));
		if (!work.round) {
			this.#forgetDropped();
			const met = new Set();
			// Of cards with the same words one is enough: only their pictures differ.
			const lacking = kindsOf(stood).filter(({ words, thing }) => !this.#made.has(words) && !(thing?.picture && met.has(words)) && met.add(words));
			if (!lacking.length) {
				if (!this.#showing.has(within)) this.#roomFor(`space ${within}`, width, height);
				return this.#sendCards(work, space);
			}
			const words = lacking.map((each) => each.words);
			if (isMadeBefore(work, words)) return "waits";
			work.round = { words, names: new Set(thingsFor(lacking, space.things).map(({ name }) => name)), state: {} };
		}
		const { round } = work;
		space.hasCaster = hasCaster(space.things);
		space.things = space.things.filter(({ name }) => round.names.has(name));
		// Of a motion blur one moment is drawn: one at which the thing is there, and fades if it does.
		for (const thing of space.things) {
			const { places } = thing;
			const place = places.find(({ opacity }) => opacity > 0 && opacity < 1) ?? places.find(({ opacity }) => opacity > 0);
			if (place) thing.places = [place];
		}
		const finished = space.things.filter(({ hasFinish, model }) => hasFinish && model);
		if (!round.hasEffects) {
			// All of them are asked for at once.
			if (finished.map((thing) => soon.effects(thing.layer, frame, scale)).includes(false)) return "waits";
			round.hasEffects = true;
		}
		for (const thing of finished) thing.finish = (moment, canvas) => this.#finished(thing, frame, scale, moment, canvas, "soon");
		const size = { width, height, canvas: { width: frame.width, height: frame.height } };
		const models = space.things.flatMap(({ model }) => model ?? []);
		return this.#goOn(work, `space ${within}`, [width, height], models, () => this.#painter.space(space, size, true), () => this.#painter.light(space));
	}

	/** Sends the pictures of flat clips to the card that are new in a space for which everything else is there, one for each call. */
	#sendCards(work, space) {
		const sent = (work.sent ??= new Set());
		for (const thing of space.things) {
			if (!thing.picture || thing.card || sent.has(thing.name)) continue;
			sent.add(thing.name);
			this.#painter.sendCard(thing, space);
			work.said = "card";
			return "more";
		}
		return "done";
	}

	/** Makes the texture that the picture of this name goes into, and answers it. Nothing when it has one, as one that shows now. */
	#roomFor(name, width, height) {
		const entry = this.#shelf.take(name, "soon", newEntry, EARLY);
		if (entry.answer.texture) return null;
		this.#sized(entry, width, height);
		return entry.answer.texture;
	}

	/** One step of the round of `work`. With the last one its words count as made. */
	#goOn(work, ...given) {
		const { state, words } = work.round;
		const said = this.#getReady(state, ...given);
		[work.isReady, work.said] = [state.isReady, state.said];
		if (state.step !== "done") return said;
		this.#made.add(words);
		work.round = work.isReady = null;
		return "more";
	}

	/** A space is drawn whole: all that it needs was made. */
	#shows(within, kinds) {
		const words = kinds.map((each) => each.words);
		this.#made.add(words);
		this.#showing.set(within, { words, frame: this.#frames });
	}

	/** Where the painter let go of something, only what shows now is surely there. */
	#forgetDropped() {
		for (const [within, { frame }] of this.#showing) if (this.#frames - frame > 1) this.#showing.delete(within);
		const { dropped } = this.#painter;
		if (dropped === this.#dropped) return;
		this.#dropped = dropped;
		this.#made.clear();
		this.#made.add([...this.#showing.values()].flatMap(({ words }) => words));
	}

	#forgetMade() {
		this.#made.clear();
		this.#showing.clear();
		this.#dropped = 0;
	}

	/**
	 * One step of getting something ready that `draw` draws unseen: the programs of its light and that light, its own programs,
	 * its textures, then the rest. `work.said` names the step.
	 */
	#getReady(work, name, size, models, draw, light = null) {
		const painter = this.#painter;
		const goesOn = (step) => Object.assign(work, { step, from: 0, count: FEW, materials: new Set() });
		if (work.painter !== painter) {
			Object.assign(work, { painter, sent: new Set() });
			// Who asks a busy card for anything waits for it: so each step begins when the card has done the one before.
			work.isReady = () => work.isDone() && painter.isReady(work.materials);
			work.isDone = painter.untilDone();
			goesOn(light ? "light programs" : "programs");
		}
		const isIdle = this.#frames - this.#shown > 1;
		/** The next few objects: true when those were the last. */
		const some = (make) => {
			const all = make({ from: work.from, count: work.count, materials: work.materials });
			work.from += work.count;
			work.count = Math.max(FEW, Math.ceil(all / MOST_TURNS));
			return work.from >= all;
		};
		if (work.step === "done") return "done";
		if (!work.isReady()) return "waits";
		work.said = work.step;
		this.#longer = EARLY;
		try {
			switch (work.step) {
				case "light programs":
					painter.compile(light, { materials: work.materials }, false);
					work.step = "light";
					return "more";
				case "light":
					light();
					goesOn("programs");
					return "more";
				case "programs":
					if (some((which) => painter.compile(draw, which, isIdle))) work.step = "textures";
					return "more";
				case "textures":
					if (painter.send(models, work.sent)) return "more";
					goesOn("shapes");
				// falls through
				case "shapes": {
					work.said = work.step;
					if (!some((which) => painter.glance(draw, which, size, isIdle))) return "more";
					work.step = "done";
					const texture = this.#roomFor(name, ...size);
					// The way from there to this texture is made with the first picture that goes it.
					if (texture && isIdle) this.#device.queue.copyExternalImageToTexture({ source: painter.canvas }, { texture, premultipliedAlpha: true }, size);
					return "more";
				}
			}
			return "done";
		} catch (error) {
			// What is wrong with it is said when it shows.
			work.step = "done";
			throw error;
		} finally {
			work.isDone = painter.untilDone();
			this.#longer = 0;
		}
	}

	/** Lets go of what was made ready and never shown. */
	letGoSoon(time) {
		if (time !== Infinity) return;
		this.#shelf.letGoSoon();
		this.#flats.letGoSoon();
		this.#painter?.letGoSoon();
	}

	/** What a model stands as at one moment of a motion blur, where that is not as the whole frame has it. */
	#turnOf(look, { placement, letters }) {
		const values = look.settings.all();
		const settings = { ...modelOf(values), placement, letters };
		return { settings, clock: animationClock(settings, look.seconds ?? 0), said: values };
	}

	/** One object for each name, so that who draws it can keep things by it. */
	#standIn(name, values) {
		if (!this.#standIns.has(name)) this.#standIns.set(name, {});
		return Object.assign(this.#standIns.get(name), values);
	}

	/** Two flat clips at a cut as one: a compound clip as large as the frame with the transition in it. */
	#cut({ name, layer, cut }, frame) {
		const middle = (which, read) => this.#standIn(`${name} ${which}`, { ...read, look: this.#standIn(`${name} ${which} look`, { ...read.look, x: 0, y: 0, turn: 0 }), motion: [] });
		const item = this.#standIn(`${name} item`, { ...cut, kind: "transition", layer: null, from: middle("from", cut.from), to: middle("to", cut.to) });
		const inner = this.#standIn(`${name} frame`, { width: frame.width, height: frame.height, isSpace: false, background: null, items: [item] });
		return this.#standIn(name, { ...layer, source: "scene", name: `${name} cut`, time: null, seconds: null, width: frame.width, height: frame.height, frame: inner, look: this.#standIn(`${name} look`, newLook()), motion: [], letters: null, words: [], settings: NONE });
	}

	/** The picture of a model by itself with its effects and masks, which the drawer puts on it: they are as large as the frame. */
	#finished({ name, layer }, frame, scale, moment, canvas, spaceKey) {
		const own = `${name} alone ${moment}`;
		const key = `${moment} ${spaceKey}`;
		const answer = this.#answer(own, key, () => ({ canvas }));
		const { effects, masks } = layer.look;
		const read = this.#standIn(own, { ...layer, width: frame.width, height: frame.height, look: this.#standIn(`${own} look`, { ...newLook(), effects, masks }), motion: [] });
		this.#pictures.set(read, { texture: answer.texture, size: [frame.width, frame.height] });
		const picture = this.#flats.picture(own, read, frame, scale, key, false, this.#given.flat, this.#longer);
		if (!picture) return null;
		// A glow reaches out of the frame.
		const [w, h] = [frame.width / picture.size[0], frame.height / picture.size[1]];
		return { take: picture.take, version: picture.version, part: [(1 - w) / 2, (1 - h) / 2, w, h] };
	}

	/** Has the files of a layer that shows soon read. */
	warm(layer) {
		if (isModel(layer)) this.#file(layer.name);
		if (isText(layer)) this.#start().catch(() => {});
		if (isTool(layer)) {
			const picture = layer.settings.get("mediaId", "");
			if (typeof picture === "string" && picture) this.#points(picture);
		}
		if (!layer.frame) return;
		if (layer.frame.isSpace) this.#start().catch(() => {});
		for (const { layer: one, from, to } of layer.frame.items) for (const each of [one, from, to]) if (each) this.warm(each);
	}

	/** The names of a model's animations, each once, and of its parts, as the file has them; null while it is not read. */
	names(name) {
		const { model } = this.#file(name);
		return model ? { animations: [...new Set(model.animations.map((a) => a.name))], parts: [...model.parts.keys()] } : null;
	}

	get waiting() {
		return this.#waits.size > 0 || this.#flats.waiting;
	}

	async settled() {
		while (this.waiting) await Promise.all([...this.#waits, ...this.#flats.waits]);
	}

	/** A file has other bytes, or is there now. */
	forget(name) {
		this.notes = this.notes.filter((n) => n.name !== name);
		this.#pointed.delete(name);
		const file = this.#files.get(name);
		if (!file) return;
		this.#files.delete(name);
		if (file.model) this.#painter?.release(file.model);
	}

	/** Lets go of the models, the textures and the graphics card. */
	close() {
		this.#isClosed = true;
		this.#sheet = null;
		this.#files.clear();
		this.#pointed.clear();
		this.#shelf.clear();
		this.#flats.close();
		this.#standIns.clear();
		this.#painter?.close();
		this.#painter = null;
	}

	#file(name) {
		let file = this.#files.get(name);
		if (!file) {
			file = { nth: ++this.#nth, model: null };
			this.#files.set(name, file);
			this.#wait(this.#load(file, name));
		}
		return file;
	}

	/** The points of a picture: a photo to light with, or where a ground is wet. */
	#points(name) {
		let file = this.#pointed.get(name);
		if (file) return file;
		file = { isComing: true, picture: null };
		this.#pointed.set(name, file);
		const nth = ++this.#nth;
		const read = async () => {
			try {
				const picture = await pointsOf(await this.#bytes(name));
				// In what a picture of the space depends on, it stands as a number.
				file.picture = { ...picture, colors: aboveAndBelow(picture), toJSON: () => nth };
			} catch (e) {
				if (this.#pointed.get(name) === file) this.#note(name, `This picture cannot be used in the 3D scene: ${e?.message ?? e}.`);
			}
			file.isComing = false;
			if (!this.#isClosed) this.#given.changed();
		};
		this.#wait(read());
		return file;
	}

	#wait(work) {
		const wait = work.finally(() => this.#waits.delete(wait));
		this.#waits.add(wait);
		return wait;
	}

	async #load(file, name) {
		try {
			const [painter, bytes] = await Promise.all([this.#start(), this.#bytes(name)]);
			const model = await painter.read(bytes);
			// Another file has come in its place, the card was lost or all is closed.
			if (this.#files.get(name) !== file || this.#painter !== painter) painter.release(model);
			else file.model = model;
		} catch (e) {
			if (this.#files.get(name) === file) this.#note(name, `This 3D model cannot be shown: ${e?.message ?? e}.`);
		}
		if (!this.#isClosed) this.#given.changed();
	}

	async #bytes(name) {
		const address = await this.#given.address("media", name);
		if (!address) throw Error("it has no address");
		const response = await fetch(address);
		if (!response.ok) throw Error(`the server answers ${response.status}`);
		return response.arrayBuffer();
	}

	#start() {
		if (this.#starting) return this.#starting;
		const starting = (async () => {
			const { Painter } = await import("./draw.js");
			if (this.#isClosed) throw Error("the film was closed");
			this.#painter = new Painter({ onLost: () => this.#again() });
			// It could not be loaded before, while the server was away.
			this.notes = this.notes.filter(({ problem }) => ![NOT_SHOWN, NO_LETTERS].some((why) => problem.startsWith(why)));
			if (this.#device) this.#flats.use(this.#device, !this.#painter.takes(this.#device));
			return this.#painter;
		})();
		this.#starting = starting;
		// A space has no file whose arrival tells the page to look again.
		this.#wait(starting.then(() => this.#isClosed || this.#given.changed(), () => this.#starting === starting && (this.#starting = null)));
		return starting;
	}

	/** The card was lost: what it held is gone, so the models are read anew. */
	#again() {
		this.#painter?.close();
		this.#painter = this.#starting = null;
		this.#forgetMade();
		if (this.#isClosed) return;
		if (++this.#lost >= TRIES) {
			this.#starting = Promise.reject(Error("the graphics card was lost too often"));
			this.#starting.catch(() => {});
			for (const [name, file] of this.#files) {
				file.model = null;
				this.#note(name, "This 3D model cannot be shown: the graphics card was lost too often.");
			}
			return;
		}
		this.#files.clear();
		this.#given.changed();
	}

	#note(name, problem) {
		if (!this.notes.some((n) => n.name === name && n.problem === problem)) this.notes.push({ name, problem });
	}
}

const NOT_SHOWN = "3D scenes cannot be shown";
const NO_LETTERS = "Text in 3D cannot be shown";

/** The words of a layer that stands alone. */
const aloneOf = ({ nth, settings, width, height }, turns) => `alone ${width}x${height} ${wordsOf(nth, settings)} ${settings.shadow.mode} ${settings.background.mode} ${turns ? "moving" : ""}`;

const newEntry = () => ({ key: null, stamp: 0, canvas: null, answer: { texture: null, size: undefined } });

/** Whether all these words are made for a moment before that of `work`, which waits for it then. */
function isMadeBefore(work, words) {
	if (!work.isBehind?.(words)) return false;
	work.isReady = () => !work.isBehind(words);
	return true;
}

/** The picture of a flat clip for which only its card is got ready. */
const ONE_POINT = { take: () => ({ data: new Uint8Array(4), width: 1, height: 1 }), version: "one point", used() {} };

/** Settings of a stand-in, which has none. */
const NONE = { has: () => false, get: (_, otherwise) => otherwise, all: () => ({}), number: (_, otherwise = 0) => otherwise, color: (_, otherwise = 0) => otherwise };

/** Where the animations of a model are, not its clock: one that is over shows the same from there on. */
const momentsOf = ({ animations }, settings, clock) => shownOf(animations, settings.animationName).map(({ length }) => animationTime(clock, length, settings.loop));
