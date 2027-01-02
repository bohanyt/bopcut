// What drawing a space needs that is made once: in words, one for each thing in it, for each light and so on. Two spaces with
// the same words need the same programs, textures and shapes, wherever their things stand. Without three.js.

const flag = (is, word) => (is ? word : "");

/** What the file of a model brings along for everybody in a space: the light of a place, which their materials take, and lamps. */
function broughtBy(model) {
	let brings = brought.get(model);
	if (brings) return brings;
	brings = { isPlace: false, lamps: [] };
	model.root?.traverse?.((part) => {
		if (part.userData?.bakedAir) brings.isPlace = true;
		if (part.isLight) brings.lamps.push({ kind: part.type, isInPlace: !!part.userData?.perBlock, isSun: !!(part.isDirectionalLight || part.isAmbientLight) });
	});
	brought.set(model, brings);
	return brings;
}
const brought = new WeakMap();

/** The lamps of files that light a space, in words. A sun that several clips of one file bring lights it once, and in a place its own lamps are in its light: see own-light.js. */
function lampsOf(models, inPlace) {
	const suns = new Set();
	const all = models.flatMap((model) =>
		broughtBy(model).lamps.filter((lamp) => {
			if (lamp.isInPlace && inPlace) return false;
			return !lamp.isSun || (!suns.has(lamp) && suns.add(lamp));
		}),
	);
	return all.map(({ kind }) => kind).sort().join();
}

/** What nobody sees is not drawn, so nothing is made for it. */
const isSeen = ({ places }) => places.some(({ opacity }) => opacity > 0);
/** Whether anything in a space casts a shadow: without it its lights are drawn as lights without shadows. */
export const hasCaster = (things) => things.some((thing) => thing.casts && thing.blend === "normal" && isSeen(thing));

/** What a model needs by its settings, alone or in a space. `nth` is the number of its file. */
export function wordsOf(nth, { shading, toon, pixelTextures, softEdge, wetParts, letters }) {
	const said = [nth, shading, flag(toon?.outline > 0, "line"), flag(pixelTextures, "hard"), flag(softEdge > 0, "soft"), [...(wetParts ?? [])].map(([name]) => name).join()];
	// The letters of a text are its shapes. How thick they are is set in the ones that are there.
	if (letters) said.push([...new Set(letters.letters.map(({ shape }) => shape))].join(), letters.edge, letters.round, flag(letters.metal > 0, "metal"));
	return said.join(" ");
}

/** So many words of what was made are kept. Letters that change all the time are others in each picture. */
const MOST = 1000;

/** The words of what was made. The ones said longest ago are forgotten when they are many, not those of the last call. */
export class Made {
	#all = new Set();

	get size() {
		return this.#all.size;
	}

	has(words) {
		return this.#all.has(words);
	}

	add(all) {
		for (const words of all) {
			this.#all.delete(words);
			this.#all.add(words);
		}
		for (const oldest of this.#all) {
			if (this.#all.size <= Math.max(MOST, all.length)) break;
			this.#all.delete(oldest);
		}
	}

	clear() {
		this.#all.clear();
	}
}

/**
 * `space` as `sceneOf` has it, with `model`, `nth`, `settings` and `hasFinish` of its models and `picture` of its cards;
 * `width` and `height` are its pixels. Answers `[{ words, thing }]`; `thing` is missing where it is for the whole.
 */
export function kindsOf({ space, width, height }) {
	const { lights, even, around } = space.lights;
	const { ground, moments } = space;
	const things = space.things.filter(isSeen);
	const models = things.flatMap(({ model }) => model ?? []);
	const [{ tone, look }] = space.cameras;
	const hasShadows = lights.some(({ shadow }) => shadow);
	const isLitAround = around?.strength > 0;
	const inPlace = models.some((model) => broughtBy(model).isPlace);
	const isCast = hasShadows && hasCaster(things);
	// The programs go by these: by the lights and by what is drawn a second time, for how deep it is or as a wet floor mirrors it.
	const isDeep = look?.blur > 0 || look?.corners > 0;
	const isMirrored = (ground?.opacity > 0 && ground.wet) || things.some(({ settings }) => settings?.wetParts?.length);
	const shown = lights.map(({ kind, shadow }) => `${kind}${flag(shadow && isCast, "+")}`).join();
	const lit = [`${width}x${height}`, shown, lampsOf(models, inPlace), flag(even.length, "even"), flag(isLitAround, around?.photo ? `around ${around.photo.name}` : "around"), tone?.kind ?? "", flag(isDeep, "deep"), flag(isMirrored, "mirrored")].join(" ");
	const out = [{ words: `${lit} view ${flag(look?.blur > 0, "blur")} ${flag(look?.glow > 0, "glow")} ${flag(look?.corners > 0, "corners")} ${flag(moments > 1, "moving")}` }];
	if (isLitAround) out.push({ words: `light ${around.photo ? `${around.photo.name} ${around.photo.isShown}` : `${around.room} ${around.color} ${around.ground}`}` });
	if (ground?.opacity > 0) out.push({ words: `${lit} ground ${ground.show} ${flag(ground.wet, "wet")} ${ground.wet?.mask ?? ""}` });
	const copies = new Map();
	for (const thing of things) {
		const faded = flag(thing.places.some(({ opacity }) => opacity > 0 && opacity < 1), "faded");
		const shaded = [flag(hasShadows && thing.casts && thing.blend === "normal", "casts"), flag(hasShadows && thing.receives, "takes")].join(" ");
		if (thing.model) {
			const copy = copies.get(thing.model) ?? 0;
			copies.set(thing.model, copy + 1);
			const { effects = [], masks = [] } = thing.hasFinish ? thing.layer.look : {};
			out.push({ thing, words: [lit, "model", wordsOf(thing.nth, thing.settings), copy, thing.blend, shaded, faded, flag(inPlace, "in a place"), ...effects.map(({ kind }) => kind), ...masks.map(({ kind }) => kind)].join(" ") });
		} else if (thing.picture) out.push({ thing, words: `${lit} card ${flag(thing.blend === "normal", "plain")} ${shaded}` });
	}
	return out;
}

/** The things to draw so that `lacking`, some of `kindsOf`, is made: those themselves, with all clips of the same model. */
export function thingsFor(lacking, things) {
	// The lamps and the place that a model brings light all of them, and its wet parts mirror all: nothing is made right without it.
	const bringsMore = ({ model, settings }) => model && (broughtBy(model).isPlace || broughtBy(model).lamps.length > 0 || settings?.wetParts?.length > 0);
	if (lacking.length && things.some((thing) => isSeen(thing) && bringsMore(thing))) return things;
	const wanted = new Set(lacking.map(({ thing }) => thing));
	const models = new Set([...wanted].map((thing) => thing?.model).filter(Boolean));
	return things.filter((thing) => wanted.has(thing) || models.has(thing.model));
}
