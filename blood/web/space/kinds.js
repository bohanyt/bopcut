// What drawing a space needs that is made once: in words, one for each thing in it, for each light and so on. Two spaces with
// the same words need the same programs, textures and shapes, wherever their things stand. Without three.js.

const flag = (is, word) => (is ? word : "");

/** Whether a model brings the light of a place along, which the materials of everybody in it take. */
function isPlace({ root }) {
	let is = false;
	root?.traverse?.((part) => (is ||= !!part.userData?.bakedAir));
	return is;
}
const places = new WeakMap();

/** What a model needs by its settings, alone or in a space. `nth` is the number of its file. */
export function wordsOf(nth, { shading, toon, pixelTextures, softEdge, wetParts, letters }) {
	const said = [nth, shading, flag(toon?.outline > 0, "line"), flag(pixelTextures, "hard"), flag(softEdge > 0, "soft"), [...(wetParts ?? [])].map(([name]) => name).join()];
	// The letters of a text are its shapes.
	if (letters) said.push([...new Set(letters.letters.map(({ shape }) => shape))].join(), letters.depth, letters.edge, letters.round, flag(letters.metal > 0, "metal"));
	return said.join(" ");
}

/**
 * `space` as `sceneOf` has it, with `model`, `nth`, `settings` and `hasFinish` of its models and `picture` of its cards;
 * `width` and `height` are its pixels. Answers `[{ words, thing }]`; `thing` is missing where it is for the whole.
 */
export function kindsOf({ space, width, height }) {
	const { lights, even, around } = space.lights;
	const { ground, things, moments } = space;
	const [{ tone, look }] = space.cameras;
	const hasShadows = lights.some(({ shadow }) => shadow);
	const isLitAround = around?.strength > 0;
	// The programs go by these.
	const lit = [`${width}x${height}`, lights.map(({ kind, shadow }) => `${kind}${flag(shadow, "+")}`).join(), flag(even.length, "even"), flag(isLitAround, "around"), tone?.kind ?? ""].join(" ");
	const out = [{ words: `${lit} view ${flag(look?.blur > 0, "blur")} ${flag(look?.glow > 0, "glow")} ${flag(look?.corners > 0, "corners")} ${flag(moments > 1, "moving")}` }];
	if (isLitAround) out.push({ words: `light ${around.photo ? `${around.photo.name} ${around.photo.isShown}` : `${around.room} ${around.color} ${around.ground}`}` });
	if (ground?.opacity > 0) out.push({ words: `${lit} ground ${ground.show} ${flag(ground.wet, "wet")} ${ground.wet?.mask ?? ""}` });
	const copies = new Map();
	let inPlace = false;
	for (const { model } of things) {
		if (!model) continue;
		if (!places.has(model)) places.set(model, isPlace(model));
		inPlace ||= places.get(model);
	}
	for (const thing of things) {
		const faded = flag(thing.places.some(({ opacity }) => opacity < 1), "faded");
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
	const wanted = new Set(lacking.map(({ thing }) => thing));
	const models = new Set([...wanted].map((thing) => thing?.model).filter(Boolean));
	// What stands in a place is lit by it.
	if (models.size && things.some(({ model }) => places.get(model))) return things;
	return things.filter((thing) => wanted.has(thing) || models.has(thing.model));
}
