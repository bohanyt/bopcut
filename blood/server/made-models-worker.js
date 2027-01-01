// The thread of made-models.js.

import { parentPort, workerData } from "node:worker_threads";
import { drawnFace } from "./blocks/drawn-face.js";
import { readPack } from "./blocks/face-pack.js";
import { personOf } from "./blocks/person.js";
import { faultOfSet, setOf } from "./blocks/sets.js";
import { drawSkin, faultOf } from "./blocks/skin.js";
import { withStickers } from "./blocks/stickers.js";

parentPort.on("message", () => parentPort.close());

async function made({ look, skin, set, sky, color, face, style, folder, hide, head, of }) {
	const need = (fault) => {
		if (fault) throw Error(fault);
	};
	if (set !== undefined) {
		need(faultOfSet({ set, sky, color }));
		return setOf({ set, sky, color });
	}
	if (skin) return personOf(skin);
	if (look) {
		need(faultOf(look));
		return personOf(drawSkin(look));
	}
	if (face === undefined) throw Error("There is nothing to make a model from.");
	if (!folder && style !== undefined) throw Error('"basic" has one style only. Leave "style" out.');
	return withStickers(of, folder ? await readPack(folder, style) : drawnFace(), { style, hide, head }).glb;
}

try {
	const glb = await made(workerData);
	parentPort.postMessage({ glb }, [glb.buffer]);
} catch (error) {
	parentPort.postMessage({ why: error.message });
}
