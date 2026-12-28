// The worker the speech model runs in, so that the page goes on meanwhile. Whoever stops it ends the
// worker: nothing here has to be asked to stop.
//
// In:  { id, do: "load", from, name } | { id, do: "doubt", sound } | { id, do: "write", sound, language, names }
// Out: { id, ok: true, got } | { id, ok: false, why }
import { Model } from "./model.js";

/** At most so many threads, and never more than half of what the computer has: a person goes on editing. */
const THREADS = 4;

let model = null;

const does = {
	async load({ from, name }) {
		const lib = await import("./lib/transformers.min.js");
		const { wasm } = lib.env.backends.onnx;
		const at = (file) => new URL(`./lib/${file}`, import.meta.url).href;
		wasm.wasmPaths = { mjs: at("ort-wasm-simd-threaded.mjs"), wasm: at("ort-wasm-simd-threaded.wasm") };
		// Without the two headers of a page of its own there is one thread, and it works as well.
		wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(THREADS, Math.floor((navigator.hardwareConcurrency || 2) / 2))) : 1;
		model = await Model.load(lib, { from, name });
		return { threads: wasm.numThreads };
	},
	doubt: ({ sound }) => model.doubt(sound),
	write: ({ sound, language, names }) => model.write(sound, language, names),
};

/** One after the other, in the order they came. */
let line = Promise.resolve();

self.onmessage = ({ data }) => {
	line = line.then(async () => {
		try {
			self.postMessage({ id: data.id, ok: true, got: await does[data.do](data) });
		} catch (error) {
			self.postMessage({ id: data.id, ok: false, why: String(error?.message ?? error) });
		}
	});
};
