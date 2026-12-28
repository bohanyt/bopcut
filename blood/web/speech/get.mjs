// Fetches the library the speech model runs with into lib/, for a release and for the checks:
//   node blood/web/speech/get.mjs
// Each file is one version, known by its SHA-256. It is not in the repository.
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";

const CDN = "https://cdn.jsdelivr.net/npm";
const RUNTIME = "onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist";
const LIBRARY = "@huggingface/transformers@4.3.2";
const FILES = [
	["transformers.min.js", `${LIBRARY}/dist/transformers.min.js`, "8b5a3171f8876bab2b1820a7d65eb87628e3d30bb5ea85b9dd398e76eb34decb"],
	["transformers.LICENSE", `${LIBRARY}/LICENSE`, "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30"],
	["ort-wasm-simd-threaded.mjs", `${RUNTIME}/ort-wasm-simd-threaded.mjs`, "c57ca56328877353a575e51bbca6f18450027d6c9bf2307a2cb2c41363b4de9f"],
	["ort-wasm-simd-threaded.wasm", `${RUNTIME}/ort-wasm-simd-threaded.wasm`, "06ba057753da3847e4c24f02d91ab133455b0817c69a44993a9a53a2146df9e3"],
];

const lib = new URL("./lib/", import.meta.url);
const sum = (bytes) => createHash("sha256").update(bytes).digest("hex");

await mkdir(lib, { recursive: true });
await Promise.all(
	FILES.map(async ([name, path, sha]) => {
		const to = new URL(name, lib);
		if (sum(await readFile(to).catch(() => "")) === sha) return;
		const answer = await fetch(`${CDN}/${path}`);
		if (!answer.ok) throw Error(`${path}: ${answer.status}`);
		const bytes = Buffer.from(await answer.arrayBuffer());
		if (sum(bytes) !== sha) throw Error(`${path} is not the file it was: ${sum(bytes)}`);
		await writeFile(new URL(`${name}.part`, lib), bytes);
		await rename(new URL(`${name}.part`, lib), to);
	}),
);
console.log(`The library is in ${lib.pathname}`);
