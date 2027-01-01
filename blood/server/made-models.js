// Models that are made here from a few words or from a picture: a blocky character by its look or its skin, a place to act
// in, and a character with a face of stickers. It runs in a thread. `make` is what `model.add` and `model.stickers` say
// (model/README.md), one of:
//
//   { look: { hair: "black", shirt: "red" } }        { skin: "the bytes of a PNG" }
//   { set: "street", sky: "night" }                  { face: "basic", of: "the bytes of a GLB" }

import { Refusal } from "./refusal.js";
import { inThread } from "./thread.js";

/** The bytes of the model, as a GLB. What is wrong with `make` comes as a refusal. */
export async function madeModel(make, { signal } = {}) {
	const url = new URL("./made-models-worker.js", import.meta.url);
	const { glb } = await inThread(url, make, { signal, longest: 120000, tooLong: "This model takes too long to make.", fell: "This model can't be made" });
	if (!glb?.length) throw new Refusal("call", "This model can't be made.");
	return glb;
}
