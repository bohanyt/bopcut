// Checks the two builds of the module:  node web/host/tests/exports.mjs core.wasm core-check.wasm
// The one that ships has every function the host calls, nothing of the checks, and needs nothing
// from its host. The compiler leaves out an exported function its entry doesn't reach, and says
// nothing: the host would only find out when it calls it.
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const NEEDS = ["memory", "blood_alloc", "blood_free", "core_format", "core_open", "core_close", "core_call", "core_answer"];
const CHECKS = ["core_check_trap", "core_check_bytes"];
const [shipped, check] = process.argv.slice(2);
let failed = false;
const fail = (why) => {
	console.log(`FAIL ${why}`);
	failed = true;
};

function look(file, needs, never) {
	const bytes = readFileSync(file);
	const module = new WebAssembly.Module(bytes);
	const has = WebAssembly.Module.exports(module).map((e) => e.name);
	const imports = WebAssembly.Module.imports(module).map((e) => `${e.module}.${e.name}`);
	console.log(`${file}: ${bytes.length} bytes, ${gzipSync(bytes, { level: 9 }).length} compressed; exports ${has.join(" ")}`);
	for (const name of needs) if (!has.includes(name)) fail(`${file} has no ${name}`);
	for (const name of never) if (has.includes(name)) fail(`${file} has ${name}, which is for checks only`);
	if (imports.length) fail(`${file} asks its host for ${imports.join(", ")}`);
	if (!has.includes("__blood_last_trap_ptr")) console.log(`note: ${file} has no __blood_last_trap_ptr: a trap comes without its record`);
	const instance = new WebAssembly.Instance(module, {});
	instance.exports.__wasm_call_ctors?.();
	const format = instance.exports.core_format?.();
	if (format !== 1) fail(`${file} speaks format ${format}, this host speaks 1`);
	console.log(`  an empty module takes ${(instance.exports.memory.buffer.byteLength / 1048576).toFixed(1)} MB`);
}

look(shipped, NEEDS, CHECKS);
look(check, [...NEEDS, ...CHECKS], []);
process.exit(failed ? 1 : 0);
