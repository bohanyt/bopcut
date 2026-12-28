// Fetches the library the cutouts run with into lib/, for a release and for the checks:
//   node blood/web/cutout/get.mjs
// Each file is one version, known by its SHA-256. It is not in the repository.
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";

const FROM = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist";
const FILES = [
	["ort.webgpu.min.mjs", "5dd65363be87d182ce0617665489cab4b78359cea9f04d813b2a423c9be651a1"],
	["ort-wasm-simd-threaded.asyncify.mjs", "0966b6105cd936744498aa60df7a22cbd47af3374dbc64a9ab561c08a71e3611"],
	["ort-wasm-simd-threaded.asyncify.wasm", "49871f5a4409519797e127440868a6d1923339d9185907f301a5b2a1d90af082"],
];

const lib = new URL("./lib/", import.meta.url);
const sum = (bytes) => createHash("sha256").update(bytes).digest("hex");

await mkdir(lib, { recursive: true });
await Promise.all(
	FILES.map(async ([name, sha]) => {
		const to = new URL(name, lib);
		if (sum(await readFile(to).catch(() => "")) === sha) return;
		const answer = await fetch(`${FROM}/${name}`);
		if (!answer.ok) throw Error(`${name}: ${answer.status}`);
		const bytes = Buffer.from(await answer.arrayBuffer());
		if (sum(bytes) !== sha) throw Error(`${name} is not the file it was: ${sum(bytes)}`);
		await writeFile(new URL(`${name}.part`, lib), bytes);
		await rename(new URL(`${name}.part`, lib), to);
	}),
);
console.log(`The library is in ${lib.pathname}`);
