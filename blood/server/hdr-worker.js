// The thread of hdr.js: reads one photo and makes its picture.

import { readFileSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { photoOfHdr, pngOf } from "./hdr.js";

try {
	parentPort.postMessage({ png: pngOf(photoOfHdr(readFileSync(workerData.path))) });
} catch (error) {
	parentPort.postMessage({ why: error.name === "Refusal" ? error.message : `It can't be read: ${error.message}` });
}
