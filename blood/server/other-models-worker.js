// The thread of other-models.js.

import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { LARGEST_MODEL } from "./other-models.js";

let pictures = 0;

/** What the readers expect of a page. A picture never comes: the part it is on keeps its color. */
function likeAPage() {
	globalThis.document = {
		createElementNS: () =>
			Object.assign(new EventTarget(), {
				set src(url) {
					if (/^blob:/i.test(url)) pictures += 1;
					setTimeout(() => this.dispatchEvent(new Event("error")));
				},
			}),
	};
	globalThis.FileReader = class {
		async readAsArrayBuffer(blob) {
			this.result = await blob.arrayBuffer();
			this.onloadend?.();
		}
	};
}

const toPage = "Let the person drag it into the open editor, or save it as .glb.";

async function made({ path }) {
	const gone = () => Promise.reject(Error("it can't be opened. It may have been moved or deleted: find it again first."));
	const { size } = await stat(path).catch(gone);
	if (size > LARGEST_MODEL) throw Error(`it is larger than ${LARGEST_MODEL / 1024 / 1024} MB.`);
	if (/\.dae$/i.test(path)) throw Error(`only a page reads this kind. ${toPage}`);
	const bytes = new Uint8Array(await readFile(path).catch(gone));
	const { glbFrom } = await import("../web/space/other.js").catch((error) => {
		throw Error(error.code === "ERR_MODULE_NOT_FOUND" ? "nothing here can read it: three.js is missing." : error.message);
	});
	likeAPage();
	// The readers say much for who programs with them.
	console.info = console.warn = () => {};
	try {
		return { glb: new Uint8Array(await glbFrom(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))), pictures };
	} catch (error) {
		// A fault of the writer, not of the file.
		throw error instanceof TypeError || /image/i.test(error.message) ? Error(`it has something in it that only a page reads. ${toPage}`) : Error(`${error.message}.`);
	}
}

parentPort.on("message", () => parentPort.close());
try {
	const answer = await made(workerData);
	parentPort.postMessage(answer, [answer.glb.buffer]);
} catch (error) {
	parentPort.postMessage({ why: `"${basename(workerData.path)}": ${error.message}` });
}
