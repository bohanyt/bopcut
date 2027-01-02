// The small picture of a 3D model, for its tile in the bin. It is drawn once, the first time the tile is seen, and kept
// while the page is open. One after the other, and only in a quiet moment: a slow computer needs seconds for the first.
import { wake } from "./bridge.js";
import { quiet } from "./quiet.js";
import { modelOf } from "./space/settings.js";

const WIDE = 256;
const HIGH = 144;
/** A larger file is not read for a picture alone, in bytes. */
const LARGEST = 80e6;
/** A little from the right and from above, so that it is seen to have a depth. */
const SEEN = { rotationX: 12, rotationY: -28, cameraDistance: 4.6 };

/** By the address of the file: its picture, or null where there is none. */
const made = new Map();
/** Those that could not be read. */
const failed = new Set();
const waiting = [];
let working = false;

/** Undefined while it is on its way: ask again with the next frame. */
export function modelPicture({ url }) {
	if (!url) return null;
	if (made.has(url)) return made.get(url);
	if (!waiting.includes(url)) waiting.push(url);
	if (!working) work();
	return undefined;
}

/** The server is heard again: those that could not be read meanwhile are tried once more. */
export function modelsAgain() {
	for (const url of failed) made.delete(url);
	failed.clear();
}

/** Milliseconds without a hand on the page before one is drawn. */
const REST = 700;
const idle = () => new Promise((done) => requestIdleCallback(done, { timeout: 1000 }));

async function work() {
	working = true;
	let painter = null;
	try {
		while (waiting.length) {
			await quiet(REST);
			await idle();
			const [url] = waiting;
			let picture = null;
			try {
				const bytes = await bytesOf(url);
				if (bytes) {
					const { Painter } = await import("./space/draw.js");
					painter ??= new Painter();
					const model = await painter.read(bytes);
					const canvas = Object.assign(document.createElement("canvas"), { width: WIDE, height: HIGH });
					if (painter.draw(model, modelOf(SEEN), 0, { width: WIDE, height: HIGH, sharp: 1, canvas })) picture = canvas;
					painter.release(model);
				}
			} catch (error) {
				// The sign of a model stays on the tile.
				console.info(`No picture of a model: ${error.message}`);
				failed.add(url);
			}
			made.set(url, picture);
			waiting.shift();
			wake();
		}
	} finally {
		working = false;
		painter?.close();
	}
}

/** The file, or null when it is too large to read for this. */
async function bytesOf(url) {
	const answer = await fetch(url);
	if (!answer.ok) throw Error(`the file answers ${answer.status}`);
	if (Number(answer.headers.get("content-length")) > LARGEST) {
		await answer.body?.cancel();
		return null;
	}
	return answer.arrayBuffer();
}
