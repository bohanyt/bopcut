// Loads an opencut-wasm package folder the way the app's test setup does.
// A trap leaves the instance unusable and the glue caches views of its memory. Bun and Node keep
// one copy of an imported file, so `restart` evaluates the glue source again for a new instance.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export function muatRust(folder) {
	const source = readFileSync(join(folder, "opencut_wasm_bg.js"), "utf8");
	const names = [...source.matchAll(/^export function (\w+)/gm)].map((m) => m[1]);
	const glue = new Function(`${source.replace(/^export function /gm, "function ")}\nreturn { ${names.join(", ")} };`);
	const wasmPath = join(folder, "opencut_wasm_bg.wasm");
	const module = new WebAssembly.Module(readFileSync(wasmPath));
	const rust = { api: null, wasmPath };
	rust.restart = () => {
		const bg = glue();
		const instance = new WebAssembly.Instance(module, { "./opencut_wasm_bg.js": bg });
		bg.__wbg_set_wasm(instance.exports);
		instance.exports.__wbindgen_start();
		rust.api = bg;
	};
	rust.restart();
	return rust;
}
